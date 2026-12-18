import { fmtItems } from "./demo.js";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";

const DELHI = [28.6, 77.225];
const fmt = (items) => fmtItems(items) || "nothing left";

function urgencyColor(u) {
  if (u >= 40) return "#c62828";
  if (u >= 25) return "#ef6c00";
  return "#f9a825";
}

function Picker({ onPick }) {
  useMapEvents({ click: (e) => onPick({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }) });
  return null;
}

function FlyTo({ focus }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], 14, { duration: 0.8 });
  }, [focus, map]);
  return null;
}

export default function MapView({ data, pin, onPick, focus }) {
  return (
    <MapContainer center={DELHI} zoom={12} className="map">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Picker onPick={onPick} />
      <FlyTo focus={focus} />

      {data.shelters.map((s) => (
        <CircleMarker key={s.id} center={[s.lat, s.lng]} radius={9} pathOptions={{ color: "#1565c0", fillColor: "#42a5f5", fillOpacity: 0.85 }}>
          <Popup>
            <b>{s.name}</b><br />
            Beds free: {s.bedsFree} of {s.bedsTotal}<br />
            Stock: {fmt(s.stock)}
          </Popup>
        </CircleMarker>
      ))}

      {data.matches.map((m) => (
        <Polyline
          key={m.id}
          positions={[[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]}
          pathOptions={{ color: m.status === "delivered" ? "#2e7d32" : "#6a1b9a", weight: 3, dashArray: m.status === "delivered" ? null : "6 6" }}
        >
          <Tooltip sticky>{m.reason}</Tooltip>
        </Polyline>
      ))}

      {data.offers.map((o) => (
        <CircleMarker key={o.id} center={[o.lat, o.lng]} radius={10} pathOptions={{ color: "#1b5e20", fillColor: "#43a047", fillOpacity: 0.9 }}>
          <Popup>
            <b>Offer: {o.donorName || "Donor"}</b><br />
            Still available: {fmt(o.items)}<br />
            {o.availableUntil && <>Until {o.availableUntil}<br /></>}
          </Popup>
        </CircleMarker>
      ))}

      {data.matchedNeeds.map((n) => (
        <CircleMarker key={n.id} center={[n.lat, n.lng]} radius={8} pathOptions={{ color: "#2e7d32", fillColor: "#a5d6a7", fillOpacity: 0.9 }}>
          <Popup><b>{n.status === "delivered" ? "Delivered" : "Help on the way"}</b><br />{n.note}</Popup>
        </CircleMarker>
      ))}

      {data.needs.map((n) => (
        <CircleMarker
          key={n.id}
          center={[n.lat, n.lng]}
          radius={7 + Math.round(n.urgency / 12)}
          pathOptions={{ color: "#7f0000", fillColor: urgencyColor(n.urgency), fillOpacity: 0.9 }}
        >
          <Popup>
            <b>Need: {n.people} people</b> (urgency {n.urgency}/100)<br />
            {n.hasChildren && "Children · "}{n.hasElderly && "Elderly · "}Needs {fmt(n.items)}<br />
            <i>{n.rawText || n.note}</i>
          </Popup>
        </CircleMarker>
      ))}

      {pin && (
        <CircleMarker center={[pin.lat, pin.lng]} radius={12} pathOptions={{ color: "#000", dashArray: "3 3", fillOpacity: 0 }}>
          <Tooltip permanent direction="top">New pin</Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
