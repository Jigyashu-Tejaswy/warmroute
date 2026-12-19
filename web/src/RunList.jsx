import { useState } from "react";
import { fmtItems } from "./demo.js";
import { t } from "./i18n.js";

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
        <button className="primary" disabled={busy} onClick={save}>✅ {tr("confirm")}</button>
      </div>
    </div>
  );
}

export default function RunList({ matches, onDeliver, onSelect, selected, lang }) {
  const tr = (k) => t(lang, k);
  const [open_, setOpen] = useState(null);
  const open = matches.filter((m) => m.status !== "delivered");
  const done = matches.filter((m) => m.status === "delivered");

  if (!matches.length) return <p className="hint pad">{tr("noRuns")}</p>;

  return (
    <div className="runs">
      {open.length > 0 && <h3>{tr("toDeliver")} ({open.length})</h3>}
      {open.map((m, i) => (
        <div key={m.id} className={`run ${selected === m.id ? "sel" : ""}`} onClick={() => onSelect(m)}>
          <div className="runhead">
            <b><span className="runno">{i + 1}</span> {fmt(m.items)}</b>
            <span className="km">{m.distanceKm} km</span>
          </div>
          <div className="small">🔒 {tr("reserved")}</div>
          <div className="leg"><span className="from">🎁 {tr("pickup")}</span> <b>{m.pickup.donorName || tr("donor")}</b></div>
          <div className="leg"><span className="to">🆘 {tr("drop")}</span> <b>{m.drop.note || tr("pinned")}</b></div>
          <div className="reason">{m.reason}</div>
          {open_ === m.id ? (
            <DeliverForm m={m} lang={lang} onCancel={() => setOpen(null)}
                         onDone={async (id, extra) => { await onDeliver(id, extra); setOpen(null); }} />
          ) : (
            <div className="row">
              <a className="btn-route" target="_blank" rel="noreferrer"
                 href={`https://www.google.com/maps/dir/?api=1&waypoints=${m.pickup.lat},${m.pickup.lng}&destination=${m.drop.lat},${m.drop.lng}&travelmode=driving&dir_action=navigate`}>
                🗺️ {tr("route")}
              </a>
              <button className="primary" onClick={(e) => { e.stopPropagation(); setOpen(m.id); }}>✅ {tr("markDelivered")}</button>
            </div>
          )}
        </div>
      ))}
      {done.length > 0 && <h3>{tr("delivered")} ({done.length})</h3>}
      {done.map((m) => (
        <div key={m.id} className="run done">
          <div>✅ <b>{fmt(m.deliveredItems || m.items)}</b> <span className="small">→ {m.drop.note || tr("pinned")}</span></div>
          {m.deliveredAt && (
            <span className="small">🕒 {tr("at")} {clock(m.deliveredAt)}{m.deliveredBy ? ` · ${tr("by")} ${m.deliveredBy}` : ""}</span>
          )}
        </div>
      ))}
    </div>
  );
}
