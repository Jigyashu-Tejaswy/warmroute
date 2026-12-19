import { fmtItems } from "./demo.js";
import { t } from "./i18n.js";

const fmt = (items) => fmtItems(items) || "-";

export default function RunList({ matches, onDeliver, onFocus, lang }) {
  const tr = (k) => t(lang, k);
  const open = matches.filter((m) => m.status === "assigned");
  const done = matches.filter((m) => m.status === "delivered");

  if (!matches.length) return <p className="hint pad">{tr("noRuns")}</p>;

  return (
    <div className="runs">
      {open.length > 0 && <h3>{tr("toDeliver")} ({open.length})</h3>}
      {open.map((m, i) => (
        <div key={m.id} className="run" onMouseEnter={() => onFocus(m.drop)} onClick={() => onFocus(m.drop)}>
          <div className="runhead">
            <b>🚚 {tr("run")} {i + 1}: {fmt(m.items)}</b>
            <span className="km">{m.distanceKm} km</span>
          </div>
          <div className="leg"><span className="from">🎁 {tr("pickup")}</span> <b>{m.pickup.donorName || tr("donor")}</b></div>
          <div className="leg"><span className="to">🆘 {tr("drop")}</span> <b>{m.drop.note || tr("pinned")}</b></div>
          <div className="reason">{m.reason}</div>
          <div className="row">
            <a className="btn-route" target="_blank" rel="noreferrer"
               href={`https://www.google.com/maps/dir/?api=1&waypoints=${m.pickup.lat},${m.pickup.lng}&destination=${m.drop.lat},${m.drop.lng}&travelmode=driving&dir_action=navigate`}>
              🗺️ {tr("route")}
            </a>
            <button className="primary" onClick={(e) => { e.stopPropagation(); onDeliver(m.id); }}>✅ {tr("markDelivered")}</button>
          </div>
        </div>
      ))}
      {done.length > 0 && <h3>{tr("delivered")} ({done.length})</h3>}
      {done.map((m) => (
        <div key={m.id} className="run done">
          ✅ <b>{fmt(m.items)}</b> <span className="small">→ {m.drop.note || tr("pinned")}</span>
        </div>
      ))}
    </div>
  );
}
