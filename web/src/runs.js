import { fmtItems } from "./demo.js";
import { t } from "./i18n.js";

// One ordering for the list and the map's numbered pills: most urgent need first, then nearest.
export function orderRuns(matches, needs) {
  const urg = Object.fromEntries(needs.map((n) => [n.id, n.urgency || 0]));
  return matches
    .filter((m) => m.status === "reserved" || m.status === "in_progress")
    .sort((a, b) => (urg[b.needId] || 0) - (urg[a.needId] || 0) || a.distanceKm - b.distanceKm);
}

// Item list in the current language (Hindi names in Hindi mode).
export function fmtL(lang, items) {
  if (lang !== "hi") return fmtItems(items);
  return Object.entries(items || {}).map(([k, v]) => `${v} ${t("hi", "itemName")(k)}`).join(", ");
}

// Old stored reasons end with "(priority: x)" or "(urgency n)". The card shows a badge instead.
export const cleanReason = (r) => (r || "").replace(/\s*\((priority|urgency)[^)]*\)\.?$/, ".").replace(/\.\.$/, ".");

// "2 blankets from Ananya, 0.8 km away, for 6 people including children": built from fields, so it follows the language.
export function reasonFor(m, need, lang) {
  if (!need) return cleanReason(m.reason);
  const donor = (m.pickup.donorName || "").trim() || t(lang, "donor");
  const n = need.people || 1;
  const kids = need.hasChildren, old = need.hasElderly;
  const what = fmtL(lang, m.items);
  if (lang === "hi") {
    const who = [kids && "बच्चों", old && "बुज़ुर्गों"].filter(Boolean).join(" और ");
    return `${donor} से ${what}, ${m.distanceKm} किमी दूर, ${t(lang, "peopleN")(n)} के लिए${who ? ` (${who} सहित)` : ""}।`;
  }
  const who = [kids && "children", old && "elderly people"].filter(Boolean).join(" and ");
  return `${what} from ${donor}, ${m.distanceKm} km away, for ${t(lang, "peopleN")(n)}${who ? ` including ${who}` : ""}.`;
}

export const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lng - b.lng) < 1e-5;

// One Google Maps route for several drops that share a pickup: pickup, then each drop in turn.
export function multiStopUrl(runs) {
  const pts = [runs[0].pickup, ...runs.map((r) => r.drop)];
  const last = pts[pts.length - 1];
  const via = pts.slice(0, -1).map((p) => `${p.lat},${p.lng}`).join("|");
  return `https://www.google.com/maps/dir/?api=1&waypoints=${via}&destination=${last.lat},${last.lng}&travelmode=driving&dir_action=navigate`;
}
