// Cities WarmRoute covers. Same keys as CITIES in src/weather.py.
// Delhi has demo data; the others start empty with their live forecast and hourly autopilot.
export const CITIES = {
  delhi: { en: "Delhi", hi: "दिल्ली", center: [28.6, 77.225] },
  lucknow: { en: "Lucknow", hi: "लखनऊ", center: [26.85, 80.95] },
  patna: { en: "Patna", hi: "पटना", center: [25.6, 85.13] },
  chandigarh: { en: "Chandigarh", hi: "चंडीगढ़", center: [30.73, 76.78] },
};
export const cityName = (key, lang) => (CITIES[key] || CITIES.delhi)[lang === "hi" ? "hi" : "en"];
// Points further than this from the centre are ignored when fitting the map (keeps one stray pin from zooming out).
export const inCity = (key, p) => {
  const [lat, lng] = (CITIES[key] || CITIES.delhi).center;
  return Math.abs(p.lat - lat) < 0.35 && Math.abs(p.lng - lng) < 0.35;
};
