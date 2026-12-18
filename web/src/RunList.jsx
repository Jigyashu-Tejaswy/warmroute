import { fmtItems } from "./demo.js";
const fmt = (items) => fmtItems(items) || "nothing left";

export default function RunList({ matches, onDeliver, onFocus }) {
  const open = matches.filter((m) => m.status === "assigned");
  const done = matches.filter((m) => m.status === "delivered");

  if (!matches.length) return <p className="hint">No runs yet. Report a need and an offer close to each other and the matcher will create one.</p>;

  return (
    <div className="runs">
      {open.length > 0 && <h3>To deliver tonight ({open.length})</h3>}
      {open.map((m, i) => (
        <div key={m.id} className="run" onMouseEnter={() => onFocus(m.drop)}>
          <div className="runhead">
            <b>Run {i + 1}: {fmt(m.items)}</b>
            <span className="km">{m.distanceKm} km</span>
          </div>
          <div className="small">Pick up from <b>{m.pickup.donorName || "donor"}</b>, drop at <b>{m.drop.note || "the pinned spot"}</b></div>
          <div className="reason">{m.reason}</div>
          <div className="row">
            <a className="link" target="_blank" rel="noreferrer"
               href={`https://www.google.com/maps/dir/?api=1&origin=${m.pickup.lat},${m.pickup.lng}&destination=${m.drop.lat},${m.drop.lng}`}>
              Open route
            </a>
            <button className="primary" onClick={() => onDeliver(m.id)}>Mark delivered</button>
          </div>
        </div>
      ))}
      {done.length > 0 && <h3>Delivered ({done.length})</h3>}
      {done.map((m) => (
        <div key={m.id} className="run done">
          <b>{fmt(m.items)}</b> <span className="small">to {m.drop.note || "pinned spot"}</span>
        </div>
      ))}
    </div>
  );
}
