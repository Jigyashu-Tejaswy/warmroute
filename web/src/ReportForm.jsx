import { useRef, useState } from "react";
import { api } from "./api.js";
import { t } from "./i18n.js";

const EXAMPLES = {
  need: "6 log Moolchand flyover ke neeche, 2 bachche, kambal chahiye",
  offer: "Hamare paas 15 razai aur 20 chai hai, aaj raat 11 baje tak",
};

import { CITIES } from "./cities.js";
import { Icon } from "./icons.jsx";

// Place search is limited to the selected city's area.
const viewbox = (city) => {
  const [lat, lng] = (CITIES[city] || CITIES.delhi).center;
  return `${lng - 0.3},${lat + 0.3},${lng + 0.3},${lat - 0.3}`;
};

const Speech = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);

export default function ReportForm({ kind, pin, onPin, onSaved, lang, city = "delhi" }) {
  const tr = (k) => t(lang, k);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [locMsg, setLocMsg] = useState("");
  const [listening, setListening] = useState(false);
  const recRef = useRef(null);
  const isNeed = kind === "need";

  function useMyLocation() {
    if (!navigator.geolocation) return setLocMsg(tr("noLocation"));
    setLocMsg(tr("locating"));
    navigator.geolocation.getCurrentPosition(
      (p) => { onPin({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) }, true); setLocMsg(""); },
      () => setLocMsg(tr("noLocation")),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function search(e) {
    e.preventDefault();
    if (!q.trim()) return;
    setLocMsg("");
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&viewbox=${viewbox(city)}&bounded=1&q=${encodeURIComponent(q)}`;
      const r = await (await fetch(url, { headers: { "Accept-Language": lang === "hi" ? "hi,en" : "en" } })).json();
      setResults(r);
      if (!r.length) setLocMsg(tr("noResults"));
    } catch {
      setLocMsg(tr("noResults"));
    }
  }

  function pick(r) {
    onPin({ lat: +(+r.lat).toFixed(5), lng: +(+r.lon).toFixed(5), label: r.display_name.split(",").slice(0, 2).join(",") }, true);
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
      setPreview(null);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  async function doPreview() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      setPreview(await api.parse(text));
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (!pin) return setMsg({ ok: false, text: tr("needPin") });
    if (!text.trim()) return setMsg({ ok: false, text: tr("needText") });
    setBusy(true);
    setMsg(null);
    try {
      const body = { city, lat: pin.lat, lng: pin.lng, text };
      if (pin.label) body.note = pin.label;
      if (!isNeed && name) body.donorName = name;
      const saved = isNeed ? await api.createNeed(body) : await api.createOffer(body);
      setMsg({ ok: true, text: !isNeed ? tr("savedOffer") : saved.merged ? tr("savedMerged")(saved.reports) : tr("savedNeed")(saved.urgency) });
      setText("");
      setPreview(null);
      onSaved();
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <p className="hint">{isNeed ? tr("needHint") : tr("offerHint")}</p>

      <div className="step">
        <div className="step-title"><span className="num">1</span>{tr("where")}</div>
        <button type="button" className="big-btn" onClick={useMyLocation}><Icon name="pin" /> {tr("useLocation")}</button>
        <div className="searchrow">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("searchPlace")} onKeyDown={(e) => e.key === "Enter" && search(e)} />
          <button type="button" onClick={search} aria-label="Search"><Icon name="search" /></button>
        </div>
        {results.length > 0 && (
          <ul className="results">
            {results.map((r) => (
              <li key={r.place_id}><button type="button" onClick={() => pick(r)}>{r.display_name.split(",").slice(0, 3).join(",")}</button></li>
            ))}
          </ul>
        )}
        <div className={pin ? "loc ok" : "loc todo"}>
          {pin ? <><Icon name="check" size={14} /> {tr("pinSet")}{pin.label ? `: ${pin.label}` : ""}</> : tr("orTap")}
        </div>
        {locMsg && <div className="small">{locMsg}</div>}
      </div>

      {!isNeed && (
        <div className="step">
          <label className="step-title" htmlFor="donor"><span className="num">2</span>{tr("yourName")}</label>
          <input id="donor" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("namePh")} />
        </div>
      )}

      <div className="step">
        <div className="step-title"><span className="num">{isNeed ? 2 : 3}</span>{tr("what")}</div>
        <div className="textwrap">
          <textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} placeholder={EXAMPLES[kind]} />
          <button type="button" className={`mic ${listening ? "on" : ""}`} onClick={toggleMic} title={tr("speak")}>
            {listening ? <Icon name="stop" size={18} /> : <Icon name="mic" size={18} />}
          </button>
        </div>
        {listening && <div className="small listening">{tr("listening")}</div>}
        <div className="row">
          <button type="button" className="link" onClick={() => { setText(EXAMPLES[kind]); setPreview(null); }}>{tr("example")}</button>
          <button type="button" className="ghost" onClick={doPreview} disabled={busy || !text.trim()}>{tr("check")}</button>
        </div>
      </div>

      {preview && (
        <div className="preview">
          <div className="small">{tr("understood")}:</div>
          <div className="chips">
            {Object.entries(preview.items).map(([k, v]) => <span key={k} className="chip">{v} × {k}</span>)}
            {preview.people > 0 && <span className="chip">{preview.people} {tr("people")}</span>}
            {preview.hasChildren && <span className="chip warn">{tr("children")}</span>}
            {preview.hasElderly && <span className="chip warn">{tr("elderly")}</span>}
            {preview.availableUntil && <span className="chip">{tr("until")} {preview.availableUntil}</span>}
          </div>
        </div>
      )}

      <button type="submit" className={`primary submit ${isNeed ? "need" : "offer"}`} disabled={busy}>
        {isNeed ? <><Icon name="report" size={18} /> {tr("reportBtn")}</> : <><Icon name="package" size={18} /> {tr("offerBtn")}</>}
      </button>

      {msg && <div className={msg.ok ? "msg" : "msg bad"}>{msg.text}</div>}
    </form>
  );
}
