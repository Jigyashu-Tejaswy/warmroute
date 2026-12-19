import { demoApi, seedDemo } from "./demo.js";

const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
export const DEMO = !BASE;
const CITY = "delhi";

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const awsApi = {
  parse: (text) => call("POST", "/parse", { text }),
  createNeed: (body) => call("POST", "/needs", { city: CITY, ...body }),
  createOffer: (body) => call("POST", "/offers", { city: CITY, ...body }),
  deliver: (matchId, extra = {}) => call("POST", `/matches/${matchId}/deliver`, { city: CITY, ...extra }),
  map: () => call("GET", `/map?city=${CITY}`),
};

export const api = DEMO ? demoApi : awsApi;
export const ready = DEMO ? seedDemo() : Promise.resolve();
