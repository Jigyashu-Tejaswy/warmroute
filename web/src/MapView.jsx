import { useEffect, useRef } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { fmtItems } from "./demo.js";
import { t } from "./i18n.js";

const DELHI = [28.6, 77.225];
const fmt = (items) => fmtItems(items) || "-";

const hoursAgo = (iso) => (iso ? Math.max(0, (Date.now() - new Date(iso).getTime()) / 36e5) : 999);

function urgencyColor(u) {
  if (u >= 40) return "#d32f2f";
  if (u >= 25) return "#f57c00";
  return "#fbc02d";
}

// Round badge with an emoji; size and colour carry meaning.
function badge(emoji, bg, size, extra = "", label = "") {
  return L.divIcon({
    className: "wr-icon",
    html: `<div class="wr-badge ${extra}" style="--bg:${bg};--sz:${size}px"><span>${emoji}</span>${label ? `<em>${label}</em>` : ""}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

const shelterIcon = badge("🏠", "#1976d2", 30);
const offerIcon = badge("🎁", "#2e7d32", 32);
const helpIcon = badge("✓", "#66bb6a", 24, "muted");
const doneIcon = badge("✓", "#2e7d32", 24, "muted");
const pinIcon = L.divIcon({ className: "wr-icon", html: '<div class="wr-pin">📍</div>', iconSize: [36, 36], iconAnchor: [18, 34] });

function needIcon(n) {
  const u = n.urgency || 0;
  const size = 30 + Math.round(Math.min(u, 100) / 6);
  return badge("🆘", urgencyColor(u), size, u >= 40 ? "pulse" : "", n.people > 1 ? String(n.people) : "");
}

function Picker({ onPick }) {
  useMapEvents({ click: (e) => onPick({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }) });
  return null;
}

function FlyTo({ focus }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], 15, { duration: 0.8 });
  }, [focus, map]);
  return null;
}

// Fit the map to the data once, the first time it arrives.
function FitOnce({ data }) {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    // Only Delhi-area points, so one stray test pin elsewhere can't zoom the map out.
    const pts = [...data.needs, ...data.offers, ...data.shelters, ...data.matchedNeeds]
      .filter((p) => p.lat > 28.35 && p.lat < 28.95 && p.lng > 76.8 && p.lng < 77.45)
      .map((p) => [p.lat, p.lng]);
    if (pts.length < 2) return;
    map.fitBounds(L.latLngBounds(pts).pad(0.08), { maxZoom: 14 });
    if (map.getZoom() < 12) map.setZoom(12);
    done.current = true;
  }, [data, map]);
  return null;
}

export default function MapView({ data, pin, onPick, focus, lang }) {
  const tr = (k) => t(lang, k);
  return (
    <MapContainer center={DELHI} zoom={12} className="map">
      <TileLayer
        attribution='Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        maxZoom={16}
      />
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
        maxZoom={16}
      />
      <Picker onPick={onPick} />
      <FlyTo focus={focus} />
      <FitOnce data={data} />

      {data.matches.map((m) => (
        <Polyline
          key={m.id}
          positions={[[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]}
          pathOptions={{ color: m.status === "delivered" ? "#2e7d32" : "#7b1fa2", weight: 4, opacity: 0.85, dashArray: m.status === "delivered" ? null : "8 8" }}
        >
          <Tooltip sticky>{m.reason}</Tooltip>
        </Polyline>
      ))}

      {data.shelters.map((s) => (
        <Marker key={s.id} position={[s.lat, s.lng]} icon={shelterIcon}>
          <Popup>
            <b>{s.name}</b><br />
            {tr("beds")}: <b>{s.bedsFree}</b> / {s.bedsTotal}<br />
            {tr("stock")}: {fmt(s.stock)}<br />
            <span className="fresh">🕒 {tr("updated")(hoursAgo(s.updatedAt))}</span><br />
            {s.bedsConfirmed && hoursAgo(s.updatedAt) < 24
              ? <span className="fresh">✔️ {tr("bedsConfirmed")}</span>
              : <span className="warn">⚠️ {tr("bedsUnconfirmed")}</span>}
            {s.phone && <><br />📞 <a href={`tel:${s.phone}`}>{s.phone}</a></>}
          </Popup>
        </Marker>
      ))}

      {data.matchedNeeds.map((n) => (
        <Marker key={n.id} position={[n.lat, n.lng]} icon={n.status === "delivered" ? doneIcon : helpIcon}>
          <Popup><b>{n.status === "delivered" ? tr("deliveredPop") : tr("helpOnWay")}</b><br />{n.note}</Popup>
        </Marker>
      ))}

      {data.offers.map((o) => (
        <Marker key={o.id} position={[o.lat, o.lng]} icon={offerIcon}>
          <Popup>
            <b>{tr("offerPop")} {o.donorName || tr("donor")}</b><br />
            {tr("stillAvail")}: {fmt(o.items)}<br />
            {o.availableUntil && <>{tr("until")} {o.availableUntil}</>}
          </Popup>
        </Marker>
      ))}

      {data.needs.map((n) => (
        <Marker key={n.id} position={[n.lat, n.lng]} icon={needIcon(n)} zIndexOffset={500 + (n.urgency || 0)}>
          <Popup>
            <b>{n.people} {tr("needPop")}</b><br />
            {tr("urgency")} <b>{n.urgency}/100</b>
            {n.urgencyWhy && n.urgencyWhy.length > 0 && (
              <div className="why">
                {n.urgencyWhy.map((w) => <span key={w.k}>{tr("why")[w.k] ? tr("why")[w.k](w.v) : w.k} +{w.pts}</span>)}
              </div>
            )}
            {n.reports > 1 && <div className="fresh">👥 {tr("reports")(n.reports)}</div>}
            {fmt(n.items)}<br />
            <i>{n.rawText || n.note}</i>
          </Popup>
        </Marker>
      ))}

      {pin && <Marker position={[pin.lat, pin.lng]} icon={pinIcon} zIndexOffset={2000} />}
    </MapContainer>
  );
}
