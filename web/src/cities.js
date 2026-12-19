// Cities WarmRoute covers. Same keys as CITIES in src/weather.py.
// Delhi has demo data; the others start empty with their live forecast and hourly autopilot.
export const CITIES = {
  // helpline: a local number besides 112 that we have actually seen published. Delhi: DUSIB (delhishelterboard.in).
  // Patna: Bihar disaster management helpline as given in the Bihar government's cold-wave advisory (Dec 2024).
  delhi: { en: "Delhi", hi: "दिल्ली", center: [28.6, 77.225], helpline: { num: "14461", name: "n14461", short: "s14461", url: "https://delhishelterboard.in/" } },
  lucknow: { en: "Lucknow", hi: "लखनऊ", center: [26.85, 80.95] },
  patna: { en: "Patna", hi: "पटना", center: [25.6, 85.13], helpline: { num: "1070", name: "n1070", short: "s1070", url: "https://patnapress.com/cold-wave-alert-in-bihar-disaster-management-department-issues-guidelines-and-helpline-numbers/" } },
  chandigarh: { en: "Chandigarh", hi: "चंडीगढ़", center: [30.73, 76.78] },
};
export const cityName = (key, lang) => (CITIES[key] || CITIES.delhi)[lang === "hi" ? "hi" : "en"];
// Points further than this from the centre are ignored when fitting the map (keeps one stray pin from zooming out).
export const inCity = (key, p) => {
  const [lat, lng] = (CITIES[key] || CITIES.delhi).center;
  return Math.abs(p.lat - lat) < 0.35 && Math.abs(p.lng - lng) < 0.35;
};

// Which covered city is this point in (within 40 km of its centre)? Used to offer a city switch after "Use my location".
export function cityAt(lat, lng) {
  let best = null;
  for (const [k, v] of Object.entries(CITIES)) {
    const dy = (lat - v.center[0]) * 111, dx = (lng - v.center[1]) * 111 * Math.cos((lat * Math.PI) / 180);
    const d = Math.hypot(dx, dy);
    if (d <= 40 && (!best || d < best[1])) best = [k, d];
  }
  return best ? best[0] : null;
}
