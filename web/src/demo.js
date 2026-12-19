// In-browser demo backend. Mirrors the AWS API so the app runs with no account.
// Same rules as src/report_parser.py (fallback) and src/matcher.py.

const ITEMS = ["blanket", "jacket", "sweater", "food", "tea", "socks", "cap", "shoes", "medicine", "mattress"];
const MAX_KM = 8;
// Mirrors parse_with_rules in src/report_parser.py: English, Hinglish and Devanagari.
const NUM_WORDS = {
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8,
  "नौ": 9, "दस": 10, "बारह": 12, "पंद्रह": 15, "बीस": 20, "पच्चीस": 25, "तीस": 30, "पचास": 50,
  teen: 3, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8,
  das: 10, barah: 12, pandrah: 15, bees: 20, pachees: 25, tees: 30, pachaas: 50,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50,
};
const SYN = {
  razai: "blanket", rajai: "blanket", kambal: "blanket", quilt: "blanket", "कंबल": "blanket", "कम्बल": "blanket", "रजाई": "blanket",
  khana: "food", khaana: "food", roti: "food", "खाना": "food", "भोजन": "food", chai: "tea", "चाय": "tea",
  "जैकेट": "jacket", swetar: "sweater", "स्वेटर": "sweater", moze: "socks", moje: "socks", "मोज़े": "socks", "मोजे": "socks",
  topi: "cap", "टोपी": "cap", joote: "shoes", joota: "shoes", "जूते": "shoes", chappal: "shoes",
  dawai: "medicine", dawa: "medicine", "दवाई": "medicine", "दवा": "medicine", gadda: "mattress", "गद्दा": "mattress", "गद्दे": "mattress",
};
const OFFER_WORDS = ["i have", "we have", "can donate", "donate", "giving", "can give", "can drop", "available", "spare",
  "mere paas", "hamare paas", "humare paas", "de sakte", "de sakta", "de sakti", "dena hai", "daan",
  "मेरे पास", "हमारे पास", "दे सकते", "दे सकता", "दे सकती", "देना है", "दान"];
const PEOPLE = "(people|persons|log|logon|logo|men|women|families|parivar|लोग|लोगों|व्यक्ति|परिवार)";
const CHILD = ["kid", "child", "bachch", "bachh", "bacche", "bache", "baby", "bachha", "बच्च", "शिशु"];
const ELDER = ["old", "elder", "budh", "buddh", "buzurg", "bujurg", "bujhurg", "senior", "बुज़ुर्ग", "बुजुर्ग", "बूढ़", "बुड्ढ"];
const NIGHT = ["raat", "rat ", "tonight", "रात", "shaam", "शाम"];
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const UNIT = { food: "food packet", tea: "cup of tea", socks: "pair of socks" };
export function fmtItems(items) {
  return Object.entries(items || {})
    .map(([k, v]) => {
      const u = UNIT[k] || k;
      const plural = v === 1 ? u : u === "cup of tea" ? "cups of tea" : u === "pair of socks" ? "pairs of socks" : `${u}s`;
      return `${v} ${plural}`;
    })
    .join(", ");
}

let seq = 0;
const id = () => `${Date.now()}${(seq++).toString().padStart(4, "0")}`;
const now = () => new Date().toISOString();

export function parseRules(text) {
  let t = text.toLowerCase().replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  for (const [w, n] of Object.entries(NUM_WORDS)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{M}\\d])${esc(w)}(?![\\p{L}\\p{M}\\d])`, "gu"), String(n));
  const kind = OFFER_WORDS.some((w) => t.includes(w)) ? "offer" : "need";
  const items = {};
  let rest = t;
  for (const word of [...ITEMS, ...Object.keys(SYN)].sort((a, b) => b.length - a.length)) {
    const name = SYN[word] || word;
    const re = new RegExp(`(\\d+)\\s*${esc(word)}`, "gu");
    const counts = [...rest.matchAll(re)].map((m) => Number(m[1]));
    if (counts.length) { items[name] = (items[name] || 0) + counts.reduce((a, b) => a + b, 0); rest = rest.replace(re, " "); }
    if (rest.includes(word)) { if (!(name in items)) items[name] = 1; rest = rest.split(word).join(" "); }
  }
  const pm = t.match(new RegExp(`(\\d+)\\s*(?:[^\\s\\d,]+\\s+){0,2}?${PEOPLE}`, "u"));
  const people = pm ? Number(pm[1]) : kind === "offer" ? 0 : 1;
  if (kind === "need") for (const k of Object.keys(items)) items[k] = Math.max(items[k], people);
  let availableUntil = "";
  const tm = t.match(/(\d{1,2})\s*(pm|am|baje|बजे)/u);
  if (tm) {
    let h = Number(tm[1]) % 24;
    if (tm[2] === "pm" || ((tm[2] === "baje" || tm[2] === "बजे") && h < 12 && NIGHT.some((w) => t.includes(w)))) h = (h % 12) + 12;
    availableUntil = `${String(h).padStart(2, "0")}:00`;
  }
  return {
    kind,
    items: Object.keys(items).length ? items : { blanket: Math.max(people, 1) },
    people,
    hasChildren: CHILD.some((w) => t.includes(w)),
    hasElderly: ELDER.some((w) => t.includes(w)),
    placeText: "",
    availableUntil,
    summary: text.slice(0, 120),
    parsedBy: "rules (demo)",
  };
}

// Mirrors urgency_breakdown in src/db.py: a score plus the reasons behind it.
export function urgencyWhy(people, hasChildren, hasElderly) {
  const why = [{ k: "people", v: people, pts: Math.min(people, 20) * 3 }];
  if (hasChildren) why.push({ k: "children", pts: 15 });
  if (hasElderly) why.push({ k: "elderly", pts: 15 });
  return why;
}
export function urgency(people, hasChildren, hasElderly) {
  return Math.min(100, urgencyWhy(people, hasChildren, hasElderly).reduce((a, w) => a + w.pts, 0));
}

export function km(a, b) {
  const r = 6371, rad = Math.PI / 180;
  const dp = (b.lat - a.lat) * rad, dl = (b.lng - a.lng) * rad;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

const store = { needs: [], offers: [], shelters: [], matches: [] };

const overlap = (need, offer) => {
  const give = {};
  for (const [k, v] of Object.entries(need)) if (v > 0 && (offer[k] || 0) > 0) give[k] = Math.min(v, offer[k]);
  return give;
};
const subtract = (a, b) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v - (b[k] || 0)]).filter(([, v]) => v > 0));

function pair(need, offer) {
  const give = overlap(need.items, offer.items);
  if (!Object.keys(give).length) return null;
  const d = km(need, offer);
  const what = fmtItems(give);
  const who = [need.hasChildren && "children", need.hasElderly && "elderly people"].filter(Boolean).join(" and ");
  const reason = `${what} from ${offer.donorName || "a donor"} ${d.toFixed(1)} km away to ${need.people} people${who ? ` including ${who}` : ""} (priority: ${need.urgency >= 45 ? "critical" : need.urgency >= 25 ? "high" : "moderate"}).`;
  const match = {
    id: id(), offerId: offer.id, needId: need.id, items: give, distanceKm: Math.round(d * 100) / 100,
    pickup: { lat: offer.lat, lng: offer.lng, donorName: offer.donorName || "" },
    drop: { lat: need.lat, lng: need.lng, note: need.note || "" },
    reason, status: "reserved", createdAt: now(), sample: !!(need.sample || offer.sample),
  };
  store.matches.unshift(match);
  need.items = subtract(need.items, give);
  offer.items = subtract(offer.items, give);
  if (!Object.keys(need.items).length) need.status = "matched";
  if (!Object.keys(offer.items).length) offer.status = "matched";
  return match;
}

function matchOffer(offer) {
  const needs = store.needs
    .filter((n) => n.status === "open" && km(n, offer) <= MAX_KM)
    .sort((a, b) => b.urgency - a.urgency || km(a, offer) - km(b, offer));
  for (const n of needs) { if (offer.status !== "open") break; pair(n, offer); }
}

function matchNeed(need) {
  const offers = store.offers.filter((o) => o.status === "open" && km(o, need) <= MAX_KM).sort((a, b) => km(a, need) - km(b, need));
  for (const o of offers) { if (need.status !== "open") break; pair(need, o); }
}

function withParsed(body) {
  const d = { ...body };
  if (body.text) {
    const p = parseRules(body.text);
    for (const k of ["items", "people", "hasChildren", "hasElderly", "availableUntil"]) if (d[k] === undefined) d[k] = p[k];
    if (d.note === undefined) d.note = p.summary;
    d.rawText = body.text;
  }
  return d;
}

export const demoApi = {
  async parse(text) { return parseRules(text); },
  async createNeed(body) {
    const d = withParsed(body);
    // Same spot (200 m) within 2 hours: merge into the open report instead of duplicating it.
    const dup = store.needs.find((n) => n.status === "open" && km(n, d) <= 0.2 && Date.now() - new Date(n.createdAt) < 2 * 36e5);
    if (dup) {
      for (const [k, v] of Object.entries(d.items || {})) dup.items[k] = Math.max(dup.items[k] || 0, v);
      dup.people = Math.max(dup.people, d.people || 1);
      dup.hasChildren = dup.hasChildren || !!d.hasChildren;
      dup.hasElderly = dup.hasElderly || !!d.hasElderly;
      dup.urgency = urgency(dup.people, dup.hasChildren, dup.hasElderly);
      dup.urgencyWhy = urgencyWhy(dup.people, dup.hasChildren, dup.hasElderly);
      dup.reports = (dup.reports || 1) + 1;
      return { ...dup, merged: true };
    }
    const need = {
      id: id(), type: "NEED", city: d.city || "delhi", lat: d.lat, lng: d.lng, items: d.items || {}, people: d.people || 1,
      hasChildren: !!d.hasChildren, hasElderly: !!d.hasElderly, note: d.note || "", rawText: d.rawText || "",
      urgency: urgency(d.people || 1, d.hasChildren, d.hasElderly), urgencyWhy: urgencyWhy(d.people || 1, d.hasChildren, d.hasElderly),
      reports: 1, status: "open", createdAt: now(), sample: !!d.sample,
    };
    store.needs.push(need);
    matchNeed(need);
    return need;
  },
  async createOffer(body) {
    const d = withParsed(body);
    const offer = {
      id: id(), type: "OFFER", city: d.city || "delhi", lat: d.lat, lng: d.lng, items: d.items || {}, donorName: d.donorName || "",
      availableUntil: d.availableUntil || "", note: d.note || "", status: "open", createdAt: now(), sample: !!d.sample,
    };
    store.offers.push(offer);
    matchOffer(offer);
    return offer;
  },
  async createShelter(body) {
    const s = { id: id(), type: "SHELTER", bedsConfirmed: false, updatedAt: now(), ...body };
    store.shelters.push(s);
    return s;
  },
  async deliver(matchId, extra = {}) {
    const m = store.matches.find((x) => x.id === matchId);
    if (m && m.status !== "delivered") {
      m.status = "delivered";
      m.deliveredAt = now();
      m.deliveredItems = extra.items || m.items;
      m.deliveredBy = (extra.volunteer || "").slice(0, 40);
      const n = store.needs.find((x) => x.id === m.needId);
      if (n && n.status === "matched" && !store.matches.some((x) => x.needId === n.id && x.status !== "delivered")) n.status = "delivered";
    }
    return m;
  },
  async start(matchId, extra = {}) {
    const m = store.matches.find((x) => x.id === matchId);
    if (m && m.status === "reserved") { m.status = "in_progress"; m.startedBy = (extra.volunteer || "").slice(0, 40); }
    return m;
  },
  async fail(matchId, extra = {}) {
    const m = store.matches.find((x) => x.id === matchId);
    if (m && (m.status === "reserved" || m.status === "in_progress")) {
      m.status = "failed"; m.failReason = (extra.reason || "").slice(0, 80);
      const n = store.needs.find((x) => x.id === m.needId), o = store.offers.find((x) => x.id === m.offerId);
      for (const it of [n, o]) if (it) { for (const [k, v] of Object.entries(m.items)) it.items[k] = (it.items[k] || 0) + v; it.status = "open"; }
    }
    return m;
  },
  async map(city = "delhi") {
    const clone = (x) => JSON.parse(JSON.stringify(x));
    return clone({
      city: "delhi",
      needs: store.needs.filter((n) => n.city === city && n.status === "open").sort((a, b) => b.urgency - a.urgency),
      matchedNeeds: store.needs.filter((n) => n.city === city && n.status !== "open" && n.status !== "expired"),
      offers: store.offers.filter((o) => o.city === city && o.status === "open"),
      shelters: city === "delhi" ? store.shelters : [],
      matches: store.matches.filter((m) => (store.needs.find((n) => n.id === m.needId) || {}).city === city),
    });
  },
};

// Demo data around South and Central Delhi (same as scripts/seed.py)
const SHELTERS = [
  // Names from DUSIB coverage (Deccan Herald 1 Jan 2026, ThePrint/PTI 21 Jan 2026); coordinates approximate.
  { name: "DUSIB shelter, Sarai Kale Khan", lat: 28.5884, lng: 77.258, bedsTotal: 60, bedsFree: 8, stock: { blanket: 30 } },
  { name: "DUSIB shelters near AIIMS (16 units)", lat: 28.5672, lng: 77.21, bedsTotal: 350, bedsFree: 20, stock: { blanket: 40 } },
  { name: "Patient-family shelter, RML Hospital", lat: 28.6261, lng: 77.2006, bedsTotal: 200, bedsFree: 35, stock: { blanket: 25 } },
  { name: "Patient-family shelter, Lady Hardinge", lat: 28.6345, lng: 77.2096, bedsTotal: 200, bedsFree: 18, stock: { blanket: 12 } },
  { name: "DUSIB shelter, Nizamuddin", lat: 28.5893, lng: 77.2507, bedsTotal: 60, bedsFree: 12, stock: { blanket: 4 } },
  { name: "DUSIB shelter, Kashmere Gate", lat: 28.6675, lng: 77.228, bedsTotal: 120, bedsFree: 40, stock: { blanket: 15 } },
];
const NEEDS = [
  { lat: 28.5685, lng: 77.219, items: { blanket: 10, food: 10 }, people: 10, hasElderly: true, note: "Patients' families outside AIIMS gate 2" },
  { lat: 28.583, lng: 77.247, items: { blanket: 4, jacket: 2 }, people: 4, hasChildren: true, note: "Family near Nizamuddin railway station exit" },
  { lat: 28.551, lng: 77.251, text: "3 old men near Kalkaji mandir bus stop, need razai and chai" },
  { lat: 28.6328, lng: 77.2197, items: { blanket: 8 }, people: 8, note: "Rickshaw pullers at Connaught Place outer circle" },
  { lat: 28.642, lng: 77.219, items: { blanket: 5, food: 5 }, people: 5, note: "Under Minto Bridge" },
  { lat: 28.5733, lng: 77.26, items: { socks: 12, cap: 12 }, people: 12, hasChildren: true, note: "Construction workers' camp, Okhla road" },
  { lat: 28.592, lng: 77.227, items: { blanket: 2 }, people: 2, hasElderly: true, note: "Elderly couple, Jangpura footpath" },
];
const OFFERS = [
  { lat: 28.63, lng: 77.217, donorName: "CP Traders Association", items: { blanket: 10, food: 10 } },
  { lat: 28.581, lng: 77.24, donorName: "Ananya", items: { socks: 30, cap: 20, jacket: 5 } },
];

export async function seedDemo() {
  if (store.shelters.length) return;
  for (const s of SHELTERS) await demoApi.createShelter(s);
  for (const n of NEEDS) await demoApi.createNeed({ ...n, sample: true });
  for (const o of OFFERS) await demoApi.createOffer({ ...o, sample: true });
}
