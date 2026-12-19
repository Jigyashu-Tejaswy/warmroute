import { useState } from "react";
import { fmtItems } from "./demo.js";
import { t } from "./i18n.js";
import { Icon } from "./icons.jsx";

const fmt = (items) => fmtItems(items) || "-";
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");

// Inline delivery record: quantity actually handed over + optional volunteer name. No photos, on purpose.
function DeliverForm({ m, lang, onDone, onCancel }) {
  const tr = (k) => t(lang, k);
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
      <input className="vname" placeholder={tr("yourNameOpt")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <div className="row">
        <button onClick={(e) => { e.stopPropagation(); onCancel(); }}>{tr("cancel")}</button>
        <button className="primary" disabled={busy} onClick={save}><Icon name="check" /> {tr("confirm")}</button>
      </div>
    </div>
  );
}

const mapsUrl = (m) => `https://www.google.com/maps/dir/?api=1&waypoints=${m.pickup.lat},${m.pickup.lng}&destination=${m.drop.lat},${m.drop.lng}&travelmode=driving&dir_action=navigate`;

// Report-to-delivery times in minutes for delivered runs.
function impact(matches, needs) {
  const byId = Object.fromEntries(needs.map((n) => [n.id, n]));
  const done = matches.filter((m) => m.status === "delivered" && m.deliveredAt);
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

export default function RunList({ matches, onDeliver, onSelect, selected, lang, needs = [] }) {
  const tr = (k) => t(lang, k);
  const imp = impact(matches, needs);
  const dur = (m) => (m < 120 ? `${Math.max(1, Math.round(m))} ${tr("min")}` : `${(m / 60).toFixed(1)} ${tr("hr")}`);
  const [open_, setOpen] = useState(null);
  const open = matches.filter((m) => m.status !== "delivered");
  const done = matches.filter((m) => m.status === "delivered");

  if (!matches.length) return <p className="hint pad">{tr("noRuns")}</p>;

  return (
    <div className="runs">
      {imp.runs > 0 && (
        <div className="impact">
          <b>{tr("impact")}</b>
          <div><span className="big">{imp.reached}</span> {tr("reached")}</div>
          {imp.median !== null && <div><span className="big">{dur(imp.median)}</span> {tr("median")}</div>}
        </div>
      )}
      {open.length > 0 && <h3>{tr("toDeliver")} ({open.length})</h3>}
      {open.map((m, i) => (
        <div key={m.id} className={`run ${selected === m.id ? "sel" : ""}`} onClick={() => onSelect(m)}>
          <div className="runhead">
            <b><span className="runno">{i + 1}</span> {fmt(m.items)}</b>
            <span className="km">{m.distanceKm} km</span>
          </div>
          <div className="small"><Icon name="lock" size={12} /> {tr("reserved")}{m.sample && <span className="sampletag">{tr("sample")}</span>}</div>
          <div className="leg"><span className="from"><Icon name="package" size={13} /> {tr("pickup")}</span> <b>{m.pickup.donorName || tr("donor")}</b></div>
          <div className="leg"><span className="to"><Icon name="users" size={13} /> {tr("drop")}</span> <b>{m.drop.note || tr("pinned")}</b></div>
          <div className="reason">{m.reason}</div>
          {open_ === m.id ? (
            <DeliverForm m={m} lang={lang} onCancel={() => setOpen(null)}
                         onDone={async (id, extra) => { await onDeliver(id, extra); setOpen(null); }} />
          ) : (
            <div className="row">
              <a className="btn-route" target="_blank" rel="noreferrer"
                 href={mapsUrl(m)} onClick={(e) => e.stopPropagation()}>
                <Icon name="nav" /> {tr("route")}
              </a>

              <button className="primary" onClick={(e) => { e.stopPropagation(); setOpen(m.id); }}><Icon name="check" /> {tr("markDelivered")}</button>
            </div>
          )}
          <a className="wa-link" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
             href={`https://wa.me/?text=${encodeURIComponent(tr("shareText")(fmt(m.items), m.pickup.donorName || tr("donor"), m.drop.note || tr("pinned"), mapsUrl(m)))}`}>
            <Icon name="share" size={13} /> {tr("share")}
          </a>
        </div>
      ))}
      {done.length > 0 && <h3>{tr("delivered")} ({done.length})</h3>}
      {done.map((m) => (
        <div key={m.id} className="run done">
          <div><Icon name="check" size={14} className="ok" /> <b>{fmt(m.deliveredItems || m.items)}</b> <span className="small">→ {m.drop.note || tr("pinned")}</span></div>
          {m.deliveredAt && (
            <span className="small"><Icon name="clock" size={12} /> {tr("at")} {clock(m.deliveredAt)}{m.deliveredBy ? ` · ${tr("by")} ${m.deliveredBy}` : ""}</span>
          )}
        </div>
      ))}
    </div>
  );
}
