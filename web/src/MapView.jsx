import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { km } from "./demo.js";
import { orderRuns, fmtL } from "./runs.js";
import { level, t } from "./i18n.js";
import { CITIES, inCity } from "./cities.js";
import { svg } from "./icons.jsx";

const hoursAgo = (iso) => (iso ? Math.max(0, (Date.now() - new Date(iso).getTime()) / 36e5) : 999);

function urgencyColor(u) {
  if (u >= 45) return "#d32f2f";
  if (u >= 25) return "#f57c00";
  return "#fbc02d";
}

// Round badge with a line icon; size and colour carry meaning.
function badge(icon, bg, size, extra = "", label = "") {
  return L.divIcon({
    className: "wr-icon",
    html: `<div class="wr-badge ${extra}" style="--bg:${bg};--sz:${size}px">${svg(icon, Math.round(size * 0.5), 2.4)}${label ? `<em>${label}</em>` : ""}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

const shelterIcon = badge("home", "#1565c0", 30);
const offerIcon = badge("package", "#2e7d32", 30);
const helpIcon = badge("check", "#66bb6a", 24, "muted");
const doneIcon = badge("check", "#2e7d32", 24, "muted");
const pinIcon = L.divIcon({ className: "wr-icon", html: `<div class="wr-pin">${svg("pin", 34, 2)}</div>`, iconSize: [36, 36], iconAnchor: [18, 34] });

function needIcon(n) {
  const u = n.urgency || 0;
  const size = 30 + Math.round(Math.min(u, 100) / 6);
  return badge("users", urgencyColor(u), size, u >= 45 ? "pulse" : "", n.people > 1 ? String(n.people) : "");
}

function Picker({ onPick }) {
  useMapEvents({ click: (e) => onPick({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }) });
  return null;
}

function FlyTo({ focus }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    if (focus.bounds) map.flyToBounds(L.latLngBounds(focus.bounds).pad(0.35), { duration: 0.8, maxZoom: 15 });
    else map.flyTo([focus.lat, focus.lng], 15, { duration: 0.8 });
  }, [focus, map]);
  return null;
}

// Track zoom so markers can be grouped when zoomed out.
function useZoom() {
  const map = useMap();
  const [z, setZ] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZ(map.getZoom()) });
  return [z, map];
}

const CLUSTER_BELOW = 14; // zoom level at which every marker is shown on its own
const CELL_PX = 56;

// Simple screen-grid clustering: points that would overlap on screen become one bubble with a count.
function Clustered({ items, render, color, icon, weight = () => 1, faded = false, tip = null }) {
  const [zoom, map] = useZoom();
  const groups = useMemo(() => {
    if (zoom >= CLUSTER_BELOW) return items.map((i) => [i]);
    const cells = new Map();
    for (const it of items) {
      const pt = map.project([it.lat, it.lng], zoom);
      const key = `${Math.floor(pt.x / CELL_PX)}:${Math.floor(pt.y / CELL_PX)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(it);
    }
    return [...cells.values()];
  }, [items, zoom, map]);
  return groups.map((g) => {
    if (g.length === 1) return render(g[0]);
    const lat = g.reduce((a, x) => a + x.lat, 0) / g.length;
    const lng = g.reduce((a, x) => a + x.lng, 0) / g.length;
    const total = g.reduce((a, x) => a + weight(x), 0);
    const size = 34 + Math.min(16, g.length * 2);
    return (
      <Marker key={`c-${g[0].id}`} position={[lat, lng]} icon={badge(icon, color(g), size, "cluster", String(total))}
              opacity={faded ? 0.35 : 1} title={tip ? tip(g.length, total) : undefined} alt={tip ? tip(g.length, total) : ""}
              eventHandlers={{ click: () => map.flyToBounds(L.latLngBounds(g.map((x) => [x.lat, x.lng])).pad(0.4), { maxZoom: 15 }) }} />
    );
  });
}

// Fit the map to the data once, the first time it arrives.
function FitOnce({ data, city }) {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    // Only Delhi-area points, so one stray test pin elsewhere can't zoom the map out.
    const pts = [...data.needs, ...data.offers, ...data.shelters, ...data.matchedNeeds]
      .filter((p) => inCity(city, p))
      .map((p) => [p.lat, p.lng]);
    if (pts.length < 2) return;
    // The container may have just been laid out (phones): measure it first, then pick a city-level zoom.
    map.invalidateSize();
    const b = L.latLngBounds(pts).pad(0.08);
    const z = Math.max(12, Math.min(14, map.getBoundsZoom(b)));
    map.setView(b.getCenter(), z, { animate: false });
    done.current = true;
  }, [data, map]);
  return null;
}

function nearestShelter(pin, shelters) {
  let best = null;
  for (const s of shelters) {
    if (!(s.bedsFree > 0)) continue;
    const d = km(pin, s);
    if (!best || d < best.d) best = { s, d };
  }
  return best && best.d <= 15 ? best : null;
}

// Pill marker for numbered run stops, e.g. [box] 1,2 when one donor serves two runs.
const runIcon = (icon, text, bg) => {
  const w = 40 + text.length * 7;
  return L.divIcon({
    className: "wr-icon",
    html: `<div class="wr-pill" style="--bg:${bg}">${svg(icon, 13, 2.4)}<span>${text}</span></div>`,
    iconSize: [w, 26], iconAnchor: [w / 2, 13],
  });
};

// Runs sharing a pickup (or drop) spot share one numbered marker.
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lng - b.lng) < 1e-5;
const firstAt = (runs, m, end) => runs.findIndex((r) => sameSpot(r[end], m[end]));
function runsAt(runs, m, end, onlyId) {
  const nums = runs.map((r, i) => (sameSpot(r[end], m[end]) ? { id: r.id, n: i + 1 } : null)).filter(Boolean);
  if (onlyId !== undefined) return nums.some((x) => x.id === onlyId);
  return nums.map((x) => x.n).join(",");
}

// One map, three lenses: the active tab decides what stands out and what fades.
// Keep Leaflet's idea of the map size in step with the layout (rotation, panel resize, mobile toolbars).
function KeepSized() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

// Place names. Esri only publishes these up to zoom 13, so stop drawing them (instead of stretching
// blurry tiles) once the map is closer than that.
function RefLabels() {
  const map = useMap();
  const [z, setZ] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZ(map.getZoom()) });
  if (z > 14) return null;
  return <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
                    maxNativeZoom={13} maxZoom={16} />;
}

export default function MapView({ data, pin, onPick, focus, lang, mode = "need", selectedRun, onSelectRun, city = "delhi", fresh = {}, onHelp, onStillThere }) {
  const tr = (k) => t(lang, k);
  const fmt = (items) => fmtL(lang, items) || "-";
  const isNeed = mode === "need", isOffer = mode === "offer", isRuns = mode === "runs";
  const openRuns = orderRuns([...data.matches], [...data.needs, ...data.matchedNeeds]);
  const doneRuns = data.matches.filter((m) => m.status === "delivered");
  const near = isNeed && pin ? nearestShelter(pin, data.shelters) : null;
  const reach = isOffer && pin
    ? data.needs.filter((n) => km(n, pin) <= 8).reduce((a, n) => a + (n.people || 1), 0)
    : 0;

  const shelterMarker = (s) => (
    <Marker key={s.id} position={[s.lat, s.lng]} icon={shelterIcon} opacity={isOffer ? 0.45 : 1} title={`${tr("lShelter")}: ${s.name}`}>
      <Popup>
        <b>{s.name}</b><br />
        {tr("beds")}: <b>{s.bedsFree}</b> / {s.bedsTotal}<br />
        {tr("stock")}: {fmt(s.stock)}<br />
        <span className="fresh">{tr("updated")(hoursAgo(s.updatedAt))}</span><br />
        {s.bedsConfirmed && hoursAgo(s.updatedAt) < 24
          ? <span className="fresh">{tr("bedsConfirmed")}</span>
          : <span className="warn">{tr("bedsUnconfirmed")}</span>}
        {s.phone
          ? <><br />{tr("phone")}: <a href={`tel:${s.phone}`}>{s.phone}</a></>
          : city === "delhi" && <><br />{tr("shelterCall")}: <a href="tel:14461">14461</a></>}
        <br /><a className="pop-act" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`}>{tr("route")}</a>
      </Popup>
    </Marker>
  );
  const offerMarker = (o) => (
    <Marker key={o.id} position={[o.lat, o.lng]} icon={offerIcon} opacity={isNeed ? 0.4 : 1} title={`${tr("offerPop")} ${(o.donorName || "").trim() || tr("donor")}`}>
      <Popup>
        <b>{tr("offerPop")} {(o.donorName || "").trim() || tr("donor")}</b>{o.sample && <span className="sampletag">{tr("sample")}</span>}<br />
        {tr("stillAvail")}: {fmt(o.items)}<br />
        {o.availableUntil && <>{tr("until")} {o.availableUntil}</>}
      </Popup>
    </Marker>
  );
  const needMarker = (n) => (
    <Marker key={n.id} position={[n.lat, n.lng]} icon={needIcon(n)} zIndexOffset={500 + (n.urgency || 0)}
            title={`${tr("peopleN")(n.people)}, ${tr("levelName")(n.urgency || 0)}`}>
      <Popup>
        <b>{tr("peopleN")(n.people)} {tr("needPop")}</b>{n.emergency && <span className="lvl lvl-critical">{tr("emTag")}</span>}{n.sample && <span className="sampletag">{tr("sample")}</span>}<br />
        <span className={`lvl lvl-${level(n.urgency || 0)}`} title={`score ${n.urgency}/100`}>{tr("levelName")(n.urgency || 0)}</span>
        {n.urgencyWhy && n.urgencyWhy.length > 0 && (
          <div className="why">
            <i>{tr("because")}</i>
            {n.urgencyWhy.map((w) => <span key={w.k} title={`+${w.pts}`}>{tr("why")[w.k] ? tr("why")[w.k](w.v) : w.k}</span>)}
          </div>
        )}
        {n.reports > 1 && <div className="fresh">{tr("reports")(n.reports)}</div>}
        {fmt(n.items)}<br />
        <i>{n.rawText || n.note}</i><br />
        <a className="pop-act" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lng}`}>{tr("route")}</a>
        <div className="pop-btns">
          {onHelp && <button type="button" className="pop-btn" onClick={() => onHelp(n)}>{tr("iCanHelp")}</button>}
          {onStillThere && <button type="button" className="pop-btn alt" onClick={() => onStillThere(n)}>{tr("stillThere")}</button>}
        </div>
      </Popup>
    </Marker>
  );
  const maxUrg = (g) => urgencyColor(Math.max(...g.map((n) => n.urgency || 0)));

  return (
    <MapContainer center={(CITIES[city] || CITIES.delhi).center} zoom={12} className="map">
      <TileLayer
        attribution='Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        maxZoom={16}
      />
      <RefLabels />
      <Picker onPick={onPick} />
      <FlyTo focus={focus} />
      <KeepSized />
      <FitOnce data={data} city={city} />

      {/* Runs lens: only delivery runs, numbered like the list; the selected one stands out. */}
      {isRuns && doneRuns.map((m) => (
        <Polyline key={m.id} positions={[[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]}
                  pathOptions={{ color: "#2e7d32", weight: 3, opacity: 0.35 }} />
      ))}
      {isRuns && openRuns.map((m, i) => {
        const sel = selectedRun === m.id;
        const dim = selectedRun && !sel;
        return [
          <Polyline key={m.id} positions={[[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]}
                    eventHandlers={{ click: () => onSelectRun && onSelectRun(m) }}
                    pathOptions={{ color: "#7b1fa2", weight: sel ? 7 : 4, opacity: dim ? 0.2 : 0.9, dashArray: sel ? null : "8 8" }}>
            <Tooltip sticky>{tr("run")} {i + 1}: {m.reason}</Tooltip>
          </Polyline>,
          firstAt(openRuns, m, "pickup") === i && (
            <Marker key={`p-${m.id}`} position={[m.pickup.lat, m.pickup.lng]}
                    icon={runIcon("package", runsAt(openRuns, m, "pickup"), "#2e7d32")}
                    opacity={dim && !runsAt(openRuns, m, "pickup", selectedRun) ? 0.3 : 1}
                    eventHandlers={{ click: () => onSelectRun && onSelectRun(m) }}>
              <Tooltip>{tr("pickup")}: {m.pickup.donorName || tr("donor")}</Tooltip>
            </Marker>
          ),
          firstAt(openRuns, m, "drop") === i &&
          <Marker key={`d-${m.id}`} position={[m.drop.lat, m.drop.lng]} icon={runIcon("users", runsAt(openRuns, m, "drop"), "#7b1fa2")}
                  opacity={dim ? 0.3 : 1} zIndexOffset={sel ? 1000 : 0} eventHandlers={{ click: () => onSelectRun && onSelectRun(m) }}>
            <Tooltip>{tr("drop")}: {m.drop.note || tr("pinned")}</Tooltip>
          </Marker>,
        ];
      })}

      {/* Just-matched runs draw themselves on every tab for a few seconds. */}
      {!isRuns && data.matches.filter((m) => fresh[m.id]).map((m) => (
        <Polyline key={`f-${m.id}`} positions={[[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]}
                  pathOptions={{ color: "#f59e0b", weight: 5, opacity: 0.95, className: "draw" }} />
      ))}

      {/* Give-help lens: a soft glow where people are waiting, and the donor's 8 km reach. */}
      {isOffer && data.needs.map((n) => (
        <Circle key={`h-${n.id}`} center={[n.lat, n.lng]} radius={300 + 60 * Math.min(n.people || 1, 20)}
                pathOptions={{ stroke: false, fillColor: "#e53935", fillOpacity: 0.16 }} interactive={false} />
      ))}
      {isOffer && pin && (
        <Circle center={[pin.lat, pin.lng]} radius={8000}
                pathOptions={{ color: "#2e7d32", weight: 2, dashArray: "6 6", fillColor: "#2e7d32", fillOpacity: 0.05 }} interactive={false}>
          <Tooltip permanent direction="top">{tr("reach")(reach)}</Tooltip>
        </Circle>
      )}

      {/* Report lens: the nearest shelter with free beds, from the pin. */}
      {near && (
        <Polyline positions={[[pin.lat, pin.lng], [near.s.lat, near.s.lng]]}
                  pathOptions={{ color: "#1976d2", weight: 3, dashArray: "4 8" }}>
          <Tooltip permanent direction="center" className="neartip">
            {tr("nearest")(near.s.name, near.d.toFixed(1), near.s.bedsFree)}
          </Tooltip>
        </Polyline>
      )}

      {!isRuns && (
        <Clustered tip={(n) => tr("clusterShelters")(n)} items={data.shelters} render={shelterMarker} icon="home" color={() => "#1565c0"}
                   faded={isOffer} />
      )}
      {!isRuns && isOffer && <Clustered tip={(n) => tr("clusterOffers")(n)} items={data.offers} render={offerMarker} icon="package" color={() => "#2e7d32"} />}
      {isNeed && data.offers.map(offerMarker)}
      {isNeed && data.matchedNeeds.map((n) => (
        <Marker key={n.id} position={[n.lat, n.lng]} icon={n.status === "delivered" ? doneIcon : helpIcon} opacity={0.6}>
          <Popup><b>{n.status === "delivered" ? tr("deliveredPop") : tr("helpOnWay")}</b><br />{n.note}</Popup>
        </Marker>
      ))}
      {!isRuns && (
        <Clustered tip={(n, total) => tr("clusterNeeds")(n, total)} items={data.needs} render={needMarker} icon="users" color={maxUrg} weight={(n) => n.people || 1} />
      )}

      {pin && (
        <Marker position={[pin.lat, pin.lng]} icon={pinIcon} zIndexOffset={2000} draggable={!isRuns} title={tr("moveHint")}
                eventHandlers={{ dragend: (e) => { const ll = e.target.getLatLng(); onPick({ lat: +ll.lat.toFixed(5), lng: +ll.lng.toFixed(5) }); } }} />
      )}
    </MapContainer>
  );
}
