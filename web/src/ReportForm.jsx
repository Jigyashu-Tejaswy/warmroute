import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { t } from "./i18n.js";
import { isEmergency } from "./emergency.js";
import { CITIES, cityAt, cityName, inCity } from "./cities.js";
import { km as kmBetween } from "./demo.js";
import { fmtL } from "./runs.js";
import { Icon } from "./icons.jsx";

// Three examples per kind, rotated on each click so "Use example" visibly does something.
const EXAMPLES = {
  need: [
    "6 log Moolchand flyover ke neeche, 2 bachche, kambal chahiye",
    "2 bachche aur ek budhi amma bus stand par, bahut thand, khana bhi nahi",
    "4 people sleeping outside the station, no blankets, need tea",
  ],
  offer: [
    "Hamare paas 15 razai aur 20 chai hai, aaj raat 11 baje tak",
    "I can give 10 sweaters and 5 pairs of shoes till 10pm",
    "20 blankets and 30 khana packets available till 9 pm",
  ],
};
const EXAMPLES_HI = {
  need: ["६ लोग फ्लाईओवर के नीचे, दो बच्चे, कंबल चाहिए"],
  offer: ["हमारे पास १५ कंबल और २० चाय है, रात ११ बजे तक"],
};
const ITEM_TYPES = ["blanket", "jacket", "sweater", "food", "tea", "socks", "cap", "shoes", "medicine", "mattress"];
const MAX_TEXT = 500;

// Place search is limited to the selected city's area.
const viewbox = (city) => {
  const [lat, lng] = (CITIES[city] || CITIES.delhi).center;
  return `${lng - 0.3},${lat + 0.3},${lng + 0.3},${lat - 0.3}`;
};

const Speech = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);

export default function ReportForm({ kind, pin, onPin, onSaved, onSwitchCity, shelters = [], lang, city = "delhi" }) {
  const tr = (k) => t(lang, k);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [parsed, setParsed] = useState(null); // editable copy of what the parser understood
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [locErr, setLocErr] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [locMsg, setLocMsg] = useState("");
  const [listening, setListening] = useState(false);
  const recRef = useRef(null);
  const exRef = useRef(0);
  const errRef = useRef(null);
  const locRef = useRef(null);
  const emRef = useRef(null);
  const carried = useRef(!!pin); // location came over from another tab
  const [guess, setGuess] = useState(null);
  const [done, setDone] = useState(null); // rich success panel
  const isNeed = kind === "need";
  const emergency = isNeed && isEmergency(text);

  // Errors are announced, scrolled into view, and cleared as soon as the person fixes the cause.
  useEffect(() => { if (msg && !msg.ok) errRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [msg]);
  useEffect(() => { if (locErr) locRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [locErr]);
  useEffect(() => { if (pin) setLocErr(""); }, [pin]);
  useEffect(() => { if (text) setDone(null); }, [text]);
  useEffect(() => { if (emergency) emRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [emergency]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (text.trim() && msg && !msg.ok) setMsg(null); }, [text]);

  // Parse automatically a moment after typing stops.
  useEffect(() => {
    if (text.trim().length < 4) { setParsed(null); return; }
    const id = setTimeout(async () => {
      try {
        const p = await api.parse(text);
        setParsed({ items: { ...p.items }, people: p.people, hasChildren: p.hasChildren, hasElderly: p.hasElderly,
                    availableUntil: p.availableUntil, understood: p.understood !== false, edited: false,
                    parsedBy: p.parsedBy || "rules", evidence: p.evidence || [] });
      } catch { /* the explicit button shows the error */ }
    }, 600);
    return () => clearTimeout(id);
  }, [text]);

  // A tapped pin gets a place name, so people can tell whether it is in the right spot.
  useEffect(() => {
    if (!pin || pin.label) return;
    const { lat, lng } = pin;
    fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&lat=${lat}&lon=${lng}`, { headers: { "Accept-Language": lang === "hi" ? "hi,en" : "en" } })
      .then((r) => r.json())
      .then((d) => {
        const label = (d.display_name || "").split(",").slice(0, 2).join(",").trim();
        if (label) onPin({ lat, lng, label }, false);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin?.lat, pin?.lng]);

  function useMyLocation() {
    if (!navigator.geolocation) return setLocMsg(tr("locUnsupported"));
    setLocMsg(tr("locating"));
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const lat = +p.coords.latitude.toFixed(5), lng = +p.coords.longitude.toFixed(5);
        const g = cityAt(lat, lng);
        setGuess(g && g !== city ? g : null);
        onPin({ lat, lng }, true); setLocMsg("");
      },
      (err) => setLocMsg(err.code === 1 ? tr("locDenied") : err.code === 3 ? tr("locTimeout") : tr("noLocation")),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  const pickedQ = useRef("");
  const seq = useRef(0);
  async function lookup(query, auto) {
    const my = ++seq.current;
    setLocMsg("");
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&viewbox=${viewbox(city)}&bounded=1&q=${encodeURIComponent(query)}`;
      const r = await (await fetch(url, { headers: { "Accept-Language": lang === "hi" ? "hi,en" : "en" } })).json();
      if (my !== seq.current) return; // a newer search replaced this one
      if (auto && r.length === 1) return pick(r[0]); // pressed Enter and only one match: no need to ask
      setResults(r);
      if (!r.length) setLocMsg(tr("noResults"));
    } catch {
      if (my === seq.current) setLocMsg(tr("noResults"));
    }
  }
  function search(e) {
    e.preventDefault();
    if (!q.trim()) return;
    lookup(q, true);
  }
  // Suggestions while typing: wait for a pause (the free geocoder allows about one request a second).
  useEffect(() => {
    const v = q.trim();
    if (v.length < 4 || v === pickedQ.current) { if (v.length < 4) setResults([]); return undefined; }
    const t = setTimeout(() => lookup(v, false), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  function pick(r) {
    onPin({ lat: +(+r.lat).toFixed(5), lng: +(+r.lon).toFixed(5), label: r.display_name.split(",").slice(0, 2).join(",") }, true);
    seq.current++;
    pickedQ.current = r.display_name.split(",")[0].trim();
    setResults([]);
    setQ(r.display_name.split(",")[0]);
  }

  function toggleMic() {
    if (!Speech) return setMsg({ ok: false, text: tr("noMic") });
    if (listening) { recRef.current?.stop(); return; }
    const rec = new Speech();
    rec.lang = lang === "hi" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = Array.from(e.results).map((r) => r[0].transcript).join(" ");
      setText((prev) => (prev ? `${prev} ${said}` : said));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  function nextExample() {
    const list = [...(lang === "hi" ? EXAMPLES_HI[kind] : []), ...EXAMPLES[kind]];
    setText(list[exRef.current++ % list.length]);
  }

  // Editable "we understood" chips: the person can fix a wrong parse before sending.
  const edit = (fn) => setParsed((p) => ({ ...fn(p), edited: true }));
  const bump = (k, d) => edit((p) => {
    const items = { ...p.items, [k]: Math.max(1, (p.items[k] || 1) + d) };
    return { ...p, items };
  });
  const drop = (k) => edit((p) => { const items = { ...p.items }; delete items[k]; return { ...p, items }; });
  const addItem = (k) => k && edit((p) => ({ ...p, items: { ...p.items, [k]: p.items[k] || Math.max(1, p.people || 1) } }));
  const setPeople = (d) => edit((p) => ({ ...p, people: Math.max(1, Math.min(200, (p.people || 1) + d)) }));

  async function submit(e) {
    e.preventDefault();
    if (!pin) { setLocErr(tr("needPin")); return; }
    if (!inCity(city, pin)) { setLocErr(tr("farPin")(cityName(city, lang))); return; }
    if (!text.trim()) return setMsg({ ok: false, text: tr("needText") });
    setBusy(true);
    setMsg(null);
    try {
      const body = { city, lat: pin.lat, lng: pin.lng, text };
      if (pin.label) body.note = pin.label;
      if (!isNeed && name.trim()) body.donorName = name.trim();
      if (parsed?.edited) {
        body.items = parsed.items; body.people = parsed.people;
        body.hasChildren = parsed.hasChildren; body.hasElderly = parsed.hasElderly;
      }
      const where = { lat: pin.lat, lng: pin.lng, label: pin.label };
      const saved = isNeed ? await api.createNeed(body) : await api.createOffer(body);
      const text0 = !isNeed ? tr("savedOffer") : saved.merged ? tr("savedMerged")(saved.reports) : tr("savedNeed")(saved.urgency);
      const free = shelters.filter((s) => s.bedsFree > 0).sort((a, b) => kmBetween(where, a) - kmBetween(where, b))[0];
      setDone({ kind, text: text0, where, people: saved.people, shelter: free && kmBetween(where, free) < 15 ? { s: free, d: kmBetween(where, free) } : null,
                payoff: isNeed ? null : "waiting" });
      setText("");
      setParsed(null);
      onSaved();
      if (!isNeed) pollPayoff(saved.id);
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    } finally {
      setBusy(false);
    }
  }

  // After an offer is saved the matcher runs in the background: look for the match for a few seconds and show it.
  async function pollPayoff(offerId) {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 1600));
      try {
        const d = await api.map(city);
        const mine = d.matches.filter((m) => m.offerId === offerId && m.status !== "failed");
        if (mine.length) {
          const needs = [...d.needs, ...d.matchedNeeds];
          const items = {};
          mine.forEach((m) => Object.entries(m.items).forEach(([k, v]) => { items[k] = (items[k] || 0) + v; }));
          const ids = [...new Set(mine.map((m) => m.needId))];
          const people = ids.reduce((a, id) => a + ((needs.find((n) => n.id === id) || {}).people || 0), 0);
          setDone((x) => (x ? { ...x, payoff: tr("payoffDone")(fmtL(lang, items), ids.length, people) } : x));
          return;
        }
      } catch { /* keep waiting */ }
    }
    setDone((x) => (x ? { ...x, payoff: tr("payoffWait") } : x));
  }

  const summary = !emergency && parsed && parsed.understood && Object.keys(parsed.items).length
    ? tr("summary")(isNeed, parsed, pin?.label) : "";

  return (
    <form className="form" onSubmit={submit} noValidate>
      {emergency && (
        <div className="emergency-card" role="alert" ref={emRef}>
          <div className="em-title"><Icon name="alert" size={20} /> {tr("emTitle")}</div>
          <p>{tr("emBody")}</p>
          <a href="tel:112" className="em-call"><Icon name="phone" size={18} /> {tr("emCall")}</a>
          {city === "delhi" && <a href="tel:14461" className="em-call alt"><Icon name="phone" size={16} /> 14461 · {tr("n14461")}</a>}
        </div>
      )}

      <h2 className="sr">{isNeed ? tr("srReport") : tr("srOffer")}</h2>
      <p className="hint">{isNeed ? tr("needHint") : tr("offerHint")}</p>

      <div className="step">
        <div className="step-title"><span className="num">1</span>{tr("where")}</div>
        <button type="button" className="big-btn" onClick={useMyLocation}><Icon name="pin" /> {tr("useLocation")}</button>
        <div className="searchrow">
          <label className="sr" htmlFor="placeq">{tr("searchPlace")}</label>
          <input id="placeq" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("searchPlace")} onKeyDown={(e) => e.key === "Enter" && search(e)} />
          <button type="button" onClick={search} aria-label={tr("search")}><Icon name="search" /></button>
        </div>
        {results.length > 0 && (
          <ul className="results">
            {results.map((r) => (
              <li key={r.place_id}><button type="button" onClick={() => pick(r)}>{r.display_name.split(",").slice(0, 3).join(",")}</button></li>
            ))}
          </ul>
        )}
        <div className={pin ? "loc ok" : "loc todo"} role="status">
          {pin ? <><Icon name="check" size={14} /> {tr("pinSet")}{pin.label ? `: ${pin.label}` : ""}</> : tr("orTap")}
        </div>
        {locMsg && <div className="small" role="status">{locMsg}</div>}
        {pin && <div className="small hintline">{tr("moveHint")}</div>}
        {pin && carried.current && !isNeed && (
          <div className="small hintline">{tr("usingLoc")} · <button type="button" className="link" onClick={() => { carried.current = false; onPin(null); }}>{tr("change")}</button></div>
        )}
        {guess && <div className="msg inline" role="status">{tr("cityGuess")(cityName(guess, lang))} <button type="button" className="link" onClick={() => { onSwitchCity(guess); setGuess(null); }}>{tr("switchCity")}</button></div>}
        {pin && !inCity(city, pin) && (
          <div className="msg bad inline" role="alert">{tr("farPin")(cityName(city, lang))}
            {cityAt(pin.lat, pin.lng) && cityAt(pin.lat, pin.lng) !== city && <> <button type="button" className="link" onClick={() => onSwitchCity(cityAt(pin.lat, pin.lng))}>{tr("switchCity")}</button></>}
          </div>
        )}
        {locErr && <div className="msg bad inline" role="alert" ref={locRef}>{locErr}</div>}
      </div>

      {!isNeed && (
        <div className="step">
          <label className="step-title" htmlFor="donor"><span className="num">2</span>{tr("yourName")}</label>
          <input id="donor" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={tr("namePh")} />
        </div>
      )}

      <div className="step">
        <label className="step-title" htmlFor="what"><span className="num">{isNeed ? 2 : 3}</span>{isNeed ? tr("what") : tr("whatOffer")}</label>
        <div className="textwrap">
          <textarea id="what" rows={3} maxLength={MAX_TEXT} value={text} onChange={(e) => setText(e.target.value)}
                    placeholder={(lang === "hi" ? EXAMPLES_HI : EXAMPLES)[kind][0]} aria-invalid={msg && !msg.ok ? "true" : undefined} />
          <button type="button" className={`mic ${listening ? "on" : ""}`} onClick={toggleMic} title={tr("speak")} aria-label={tr("speak")}>
            {listening ? <Icon name="stop" size={18} /> : <Icon name="mic" size={18} />}
          </button>
        </div>
        {listening && <div className="small listening" role="status">{tr("listening")}</div>}
        {!isNeed && (
          <div className="chips timechips">
            {["till 9 pm", "till 11 pm", "till 7 am"].map((v, i) => (
              <button key={v} type="button" className="chip tog" onClick={() => setText((x) => `${x.replace(/\s*,?\s*(till|until) \d+ (pm|am)\s*$/i, "").trim()}${x.trim() ? ", " : ""}${v}`)}>{tr("timeChips")[i]}</button>
            ))}
          </div>
        )}
        <div className="row">
          <button type="button" className="link" onClick={nextExample}>{tr("example")}</button>
          <span className="small count-chars">{text.length}/{MAX_TEXT}</span>
        </div>
      </div>

      {parsed && !parsed.understood && !emergency && <div className="msg bad inline" role="status">{tr("notUnderstood")}</div>}

      {parsed && parsed.understood && !emergency && (
        <div className="preview" role="status">
          <div className="small">{tr("understood")} <span className="partag">{tr("parsedBy")(parsed.parsedBy)}</span></div>
          <div className="chips">
            {Object.entries(parsed.items).map(([k, v]) => (
              <span key={k} className="chip edit">
                <button type="button" aria-label={`− ${k}`} onClick={() => bump(k, -1)}>−</button>
                {v} × {tr("itemName")(k)}
                <button type="button" aria-label={`+ ${k}`} onClick={() => bump(k, 1)}>+</button>
                <button type="button" className="x" aria-label={`${tr("remove")} ${k}`} onClick={() => drop(k)}><Icon name="x" size={12} /></button>
              </span>
            ))}
            {isNeed && parsed.people > 0 && (
              <span className="chip edit">
                <button type="button" aria-label="− people" onClick={() => setPeople(-1)}>−</button>
                {tr("peopleN")(parsed.people)}
                <button type="button" aria-label="+ people" onClick={() => setPeople(1)}>+</button>
              </span>
            )}
            {isNeed && (
              <>
                <button type="button" aria-pressed={!!parsed.hasChildren} className={`chip tog ${parsed.hasChildren ? "warn" : ""}`}
                        onClick={() => edit((p) => ({ ...p, hasChildren: !p.hasChildren }))}>{tr("children")}</button>
                <button type="button" aria-pressed={!!parsed.hasElderly} className={`chip tog ${parsed.hasElderly ? "warn" : ""}`}
                        onClick={() => edit((p) => ({ ...p, hasElderly: !p.hasElderly }))}>{tr("elderlyOrSick")}</button>
              </>
            )}
            {parsed.availableUntil && <span className="chip">{tr("until")} {parsed.availableUntil}</span>}
            <select className="chip addsel" aria-label={tr("addItem")} value="" onChange={(e) => addItem(e.target.value)}>
              <option value="">+ {tr("addItem")}</option>
              {ITEM_TYPES.filter((k) => !(k in parsed.items)).map((k) => <option key={k} value={k}>{tr("itemName")(k)}</option>)}
            </select>
          </div>
          {parsed.evidence?.length > 0 && !parsed.edited && (
            <div className="small evid">{tr("sawTitle")} {parsed.evidence.map((e) => `"${e.said}" → ${tr("evMeans")(e.means)}`).join(" · ")}</div>
          )}
          {summary && <div className="summary">{summary}</div>}
        </div>
      )}

      <button type="submit" className={`primary submit ${isNeed ? "need" : "offer"}`} disabled={busy || (!!parsed && !parsed.understood && !emergency)}>
        {emergency ? <><Icon name="report" size={18} /> {tr("reportAfterCall")}</> : isNeed ? <><Icon name="report" size={18} /> {tr("reportBtn")}</> : <><Icon name="package" size={18} /> {tr("offerBtn")}</>}
      </button>

      {done && (
        <div className="msg done-panel" role="status">
          <b>{done.text}</b>
          {done.kind === "need" && done.shelter && (
            <div className="small">{tr("nearest")(done.shelter.s.name, done.shelter.d.toFixed(1), done.shelter.s.bedsFree)} ·{" "}
              <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${done.shelter.s.lat},${done.shelter.s.lng}`}>{tr("route")}</a></div>
          )}
          {done.kind === "need" && (
            <a className="wa-link" target="_blank" rel="noreferrer"
               href={`https://wa.me/?text=${encodeURIComponent(tr("shareReportText")(done.people, done.where.label || "", `https://www.google.com/maps/search/?api=1&query=${done.where.lat},${done.where.lng}`))}`}>
              <Icon name="share" size={13} /> {tr("shareReport")}
            </a>
          )}
          {done.kind === "offer" && done.payoff && <div className="payoff">{done.payoff === "waiting" ? "…" : done.payoff}</div>}
        </div>
      )}

      {msg && <div ref={errRef} className={msg.ok ? "msg" : "msg bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
    </form>
  );
}
