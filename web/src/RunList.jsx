import { useState } from "react";
import { t, level } from "./i18n.js";
import { orderRuns, fmtL, reasonFor, sameSpot, multiStopUrl } from "./runs.js";
import { Icon } from "./icons.jsx";

const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
const trimName = (s) => (s || "").trim();

// Inline delivery record: quantity actually handed over + optional volunteer name. No photos, on purpose.
function DeliverForm({ m, lang, onDone, onCancel }) {
  const tr = (k) => t(lang, k);
  const fmt = (items) => fmtL(lang, items) || "-";
  const [qty, setQty] = useState({ ...m.items });
  const [name, setName] = useState(localStorage.getItem("wr-volunteer") || "");
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.stopPropagation();
    setBusy(true);
    if (name) localStorage.setItem("wr-volunteer", name);
    try { await onDone(m.id, { items: qty, volunteer: name }); } finally { setBusy(false); }
  }
  return (
    <div className="deliver" onClick={(e) => e.stopPropagation()}>
      <div className="small">{tr("howMany")}</div>
      {Object.entries(m.items).map(([k, max]) => (
        <label key={k} className="qty">
          <input type="number" min="0" max={max} value={qty[k]}
                 onChange={(e) => setQty({ ...qty, [k]: Math.max(0, Math.min(max, Number(e.target.value) || 0)) })} />
          <span>/ {fmt({ [k]: max })}</span>
        </label>
      ))}
      <input className="vname" aria-label={tr("yourNameOpt")} placeholder={tr("yourNameOpt")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <div className="row">
        <button onClick={(e) => { e.stopPropagation(); onCancel(); }}>{tr("cancel")}</button>
        <button className="primary" disabled={busy} onClick={save}><Icon name="check" /> {tr("confirm")}</button>
      </div>
    </div>
  );
}

// "Couldn't deliver": pick a reason, the need goes back to open and the blankets back to the donor.
function FailForm({ lang, onPick, onCancel }) {
  const tr = (k) => t(lang, k);
  return (
    <div className="deliver" onClick={(e) => e.stopPropagation()}>
      <div className="small">{tr("failBtnTitle")}</div>
      <div className="chips">
        {tr("failReasons").map((r) => <button key={r} type="button" className="chip tog" onClick={() => onPick(r)}>{r}</button>)}
      </div>
      <button onClick={onCancel}>{tr("cancel")}</button>
    </div>
  );
}

const mapsUrl = (m) => `https://www.google.com/maps/dir/?api=1&waypoints=${m.pickup.lat},${m.pickup.lng}&destination=${m.drop.lat},${m.drop.lng}&travelmode=driving&dir_action=navigate`;

// Report-to-delivery times in minutes for delivered runs.
function impact(matches, needs, sample) {
  const byId = Object.fromEntries(needs.map((n) => [n.id, n]));
  const done = matches.filter((m) => m.status === "delivered" && m.deliveredAt && !!m.sample === sample);
  const people = new Set(), mins = [];
  let reached = 0;
  for (const m of done) {
    const n = byId[m.needId];
    if (n && !people.has(n.id)) { people.add(n.id); reached += n.people || 1; }
    if (n && n.createdAt) mins.push((new Date(m.deliveredAt) - new Date(n.createdAt)) / 60000);
  }
  mins.sort((a, b) => a - b);
  const median = mins.length ? mins[Math.floor(mins.length / 2)] : null;
  return { reached, median, runs: done.length };
}

export default function RunList({ matches, onDeliver, onStart, onFail, onSelect, selected, lang, needs = [] }) {
  const tr = (k) => t(lang, k);
  const fmt = (items) => fmtL(lang, items) || "-";
  const byId = Object.fromEntries(needs.map((n) => [n.id, n]));
  // Real deliveries count on their own. Demo data is only shown, clearly labelled, while nothing real exists yet.
  const real = impact(matches, needs, false);
  const imp = real.runs > 0 ? real : impact(matches, needs, true);
  const impSample = real.runs === 0 && imp.runs > 0;
  const dur = (m) => (m < 120 ? `${Math.max(1, Math.round(m))} ${tr("min")}` : `${(m / 60).toFixed(1)} ${tr("hr")}`);
  const [open_, setOpen] = useState(null);   // run with the delivery form open
  const [failing, setFailing] = useState(null);
  const [note, setNote] = useState("");
  const open = orderRuns([...matches], needs);
  const done = matches.filter((m) => m.status === "delivered");
  const vol = () => localStorage.getItem("wr-volunteer") || "";

  // Runs that share one pickup can be driven as a single trip.
  const groups = [];
  for (const m of open) {
    const g = groups.find((x) => sameSpot(x[0].pickup, m.pickup));
    g ? g.push(m) : groups.push([m]);
  }
  const multi = groups.filter((g) => g.length > 1);

  if (!matches.length) return <p className="hint pad">{tr("noRuns")}</p>;

  return (
    <div className="runs">
      <h2 className="sr">{tr("srRuns")}</h2>
      {note && <div className="msg" role="status">{note}</div>}
      {imp.runs > 0 && (
        <div className="impact">
          <b>{tr("impact")}</b>{impSample && <span className="sampletag">{tr("sample")}</span>}
          <div><span className="big">{imp.reached}</span> {tr("reached")}</div>
          {imp.median !== null && <div><span className="big">{dur(imp.median)}</span> {tr("median")}</div>}
        </div>
      )}
      {multi.map((g) => (
        <a key={g[0].id} className="multi-route" target="_blank" rel="noreferrer" href={multiStopUrl(g)}>
          <Icon name="nav" size={15} /> <b>{tr("combined")(g.length)}</b> · {tr("combinedRoute")}
        </a>
      ))}
      {open.length > 0 && <h3>{tr("toDeliver")} ({open.length})</h3>}
      {open.map((m, i) => {
        const need = byId[m.needId];
        return (
        <div key={m.id} className={`run ${selected === m.id ? "sel" : ""} ${m.status === "in_progress" ? "claimed" : ""}`} onClick={() => onSelect(m)}>
          <div className="runhead">
            <b role="heading" aria-level="4"><span className="runno">{i + 1}</span> {fmt(m.items)}</b>
            <span className="km">{m.distanceKm} km</span>
          </div>
          <div className="small">
            {need && <span className={`lvl lvl-${level(need.urgency || 0)}`}>{tr("levelName")(need.urgency || 0)}</span>}{" "}
            {need?.emergency && <span className="lvl lvl-critical">{tr("emTag")}</span>}{" "}
            {m.status === "in_progress"
              ? <span className="claimtag"><Icon name="truck" size={12} /> {tr("inProgress")(m.startedBy)}</span>
              : <><Icon name="lock" size={12} /> {tr("reserved")}</>}
            {m.sample && <span className="sampletag">{tr("sample")}</span>}
          </div>
          <div className="leg"><span className="from"><Icon name="package" size={13} /> {tr("pickup")}</span> <b>{trimName(m.pickup.donorName) || tr("donor")}</b></div>
          <div className="leg"><span className="to"><Icon name="users" size={13} /> {tr("drop")}</span> <b>{m.drop.note || tr("pinned")}</b></div>
          <div className="reason">{reasonFor(m, need, lang)}</div>
          {open_ === m.id ? (
            <DeliverForm m={m} lang={lang} onCancel={() => setOpen(null)}
                         onDone={async (id, extra) => { await onDeliver(id, extra); setOpen(null); }} />
          ) : failing === m.id ? (
            <FailForm lang={lang} onCancel={() => setFailing(null)}
                      onPick={async (reason) => { await onFail(m.id, { reason, volunteer: vol() }); setFailing(null); setNote(tr("failedDone")); setTimeout(() => setNote(""), 6000); }} />
          ) : (
            <>
              <div className="row">
                <a className="btn-route" target="_blank" rel="noreferrer"
                   href={mapsUrl(m)} onClick={(e) => e.stopPropagation()}>
                  <Icon name="nav" /> {tr("route")}
                </a>
                <button className="primary" onClick={(e) => { e.stopPropagation(); setOpen(m.id); }}><Icon name="check" /> {tr("markDelivered")}</button>
              </div>
              <div className="row minor">
                {m.status === "reserved" && <button type="button" className="link" onClick={(e) => { e.stopPropagation(); onStart(m.id, { volunteer: vol() }); }}>{tr("imOnIt")}</button>}
                <button type="button" className="link" onClick={(e) => { e.stopPropagation(); setFailing(m.id); }}>{tr("couldntDeliver")}</button>
              </div>
            </>
          )}
          <a className="wa-link" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
             href={`https://wa.me/?text=${encodeURIComponent(tr("shareText")(fmt(m.items), trimName(m.pickup.donorName) || tr("donor"), m.drop.note || tr("pinned"), mapsUrl(m)))}`}>
            <Icon name="share" size={13} /> {tr("share")}
          </a>
        </div>
        );
      })}
      {done.length > 0 && <h3>{tr("delivered")} ({done.length})</h3>}
      {done.map((m) => (
        <div key={m.id} className="run done">
          <div><Icon name="check" size={14} className="ok" /> <b>{fmt(m.deliveredItems || m.items)}</b> <span className="small">→ {m.drop.note || tr("pinned")}</span>{m.sample && <span className="sampletag">{tr("sample")}</span>}</div>
          {m.deliveredAt && (
            <span className="small"><Icon name="clock" size={12} /> {tr("at")} {clock(m.deliveredAt)}{m.deliveredBy ? ` · ${tr("by")} ${m.deliveredBy}` : ""}</span>
          )}
        </div>
      ))}
    </div>
  );
}
