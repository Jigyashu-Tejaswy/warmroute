import { useCallback, useEffect, useRef, useState } from "react";
import { api, ready, DEMO } from "./api.js";
import MapView from "./MapView.jsx";
import ReportForm from "./ReportForm.jsx";
import RunList from "./RunList.jsx";
import { t } from "./i18n.js";
import { CITIES, cityName } from "./cities.js";
import { Icon } from "./icons.jsx";
import { fmtItems } from "./demo.js";
import Menu from "./Menu.jsx";

const EMPTY = { needs: [], matchedNeeds: [], offers: [], shelters: [], matches: [] };
const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
const itemsCount = (items) => Object.values(items || {}).reduce((a, b) => a + b, 0);

// Live Delhi temperature from Open-Meteo (free, no key).
function useWeather(city) {
  const [w, setW] = useState(null);
  useEffect(() => {
    setW(null);
    const [lat, lng] = (CITIES[city] || CITIES.delhi).center;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=1`;
    fetch(url)
      .then((r) => r.json())
      .then((d) => setW({ now: Math.round(d.current.temperature_2m), low: Math.round(d.daily.temperature_2m_min[0]) }))
      .catch(() => setW(null));
  }, [city]);
  return w;
}

// Animate a number from its last value to the new one.
function CountUp({ value }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current, diff = value - start;
    if (!diff) return;
    const t0 = performance.now(), dur = 700;
    let raf;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      setShown(Math.round(start + diff * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value]);
  return <>{shown}</>;
}

export default function App() {
  const [data, setData] = useState(EMPTY);
  const [tab, setTab] = useState("need");
  const [pin, setPin] = useState(null);
  const [focus, setFocus] = useState(null);
  const [selectedRun, setSelectedRun] = useState(null);
  const selectRun = (m) => {
    setSelectedRun(m.id);
    setFocus({ bounds: [[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]] });
  };
  const [error, setError] = useState("");
  const [lang, setLang] = useState(() => localStorage.getItem("wr-lang") || "en");
  const [city, setCity] = useState(() => (CITIES[localStorage.getItem("wr-city")] ? localStorage.getItem("wr-city") : "delhi"));
  const weather = useWeather(city);
  const tr = (k) => t(lang, k);
  const [toasts, setToasts] = useState([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fresh, setFresh] = useState({});
  const seen = useRef(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api.map(city);
      // New matches since the last load: announce them and let the map draw their route.
      const ids = new Set(d.matches.map((m) => m.id));
      if (seen.current) {
        const added = d.matches.filter((m) => !seen.current.has(m.id));
        if (added.length) {
          const now = Date.now();
          setToasts((ts) => [...ts, ...added.map((m) => ({ id: m.id, m, at: now }))].slice(-3));
          setFresh((f) => ({ ...f, ...Object.fromEntries(added.map((m) => [m.id, now])) }));
          added.forEach((m) => setTimeout(() => {
            setToasts((ts) => ts.filter((x) => x.id !== m.id));
            setFresh((f) => { const c = { ...f }; delete c[m.id]; return c; });
          }, 9000));
        }
      }
      seen.current = ids;
      setData(d);
      setError("");
    } catch (e) {
      setError(`Could not load the map: ${e.message}`);
    }
  }, [city]);

  useEffect(() => {
    setData(EMPTY);
    seen.current = null;
    setToasts([]);
    setPin(null);
    setSelectedRun(null);
    localStorage.setItem("wr-city", city);
    ready.then(refresh);
    const id = setInterval(refresh, 10000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => localStorage.setItem("wr-lang", lang), [lang]);

  const placePin = (p, fly = false) => {
    setPin(p);
    if (fly) setFocus({ ...p });
  };

  const waiting = sum(data.needs, (n) => n.people);
  const bedsFree = sum(data.shelters, (s) => s.bedsFree);
  const openRuns = data.matches.filter((m) => m.status !== "delivered").length;
  const stats = [
    { k: "openNeeds", v: data.needs.length },
    { k: "peopleWaiting", v: waiting },
    { k: "itemsMatched", v: sum(data.matches, (m) => itemsCount(m.items)) },
    { k: "itemsDelivered", v: sum(data.matches.filter((m) => m.status === "delivered"), (m) => itemsCount(m.deliveredItems || m.items)) },
  ];
  // Prefer the backend's hourly reading (it also drives the urgency boost); fall back to a direct fetch.
  const w = data.weather ? { now: Math.round(data.weather.nowC), low: Math.round(data.weather.lowC), auto: true } : weather;
  const cold = data.weather ? !!data.weather.coldAlert : !!(w && w.low < 8);

  return (
    <div className={`app lang-${lang}`}>
      <header className="top">
        <button className="icon-btn menu-btn" onClick={() => setMenuOpen(true)} aria-label={tr("menu")}><Icon name="menu" size={22} /></button>
        <div className="brand">
          <span className="logo"><Icon name="snowflake" size={22} className="flake" /> WarmRoute</span>
          <span className="tag">{tr("tagline")}</span>
        </div>
        <span className="live" title={tr("liveHint")}><i /> {tr("live")}</span>
        <div className="stats">
          {stats.map((s) => (
            <div key={s.k} className="stat"><b><CountUp value={s.v} /></b><span>{tr(s.k)}</span></div>
          ))}
        </div>
        <select className="cityset" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
          {Object.keys(CITIES).map((k) => <option key={k} value={k}>{cityName(k, lang)}</option>)}
        </select>
        <div className="langs" role="group" aria-label="Language">
          <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>EN</button>
          <button className={lang === "hi" ? "on" : ""} onClick={() => setLang("hi")}>हिं</button>
        </div>
        <a href="tel:112" className="sos-btn" aria-label="112"><Icon name="phone" size={14} /> SOS</a>
      </header>
      <Menu open={menuOpen} onClose={() => setMenuOpen(false)} lang={lang} setLang={setLang} city={city} setCity={setCity}
            tab={tab} setTab={(k) => { setTab(k); setSelectedRun(null); }} openRuns={openRuns} />

      {DEMO && <div className="demo">{tr("demo")}</div>}
      {error && <div className="error">{error}</div>}
      {city === "delhi" && [...data.needs, ...data.offers, ...data.matches].some((x) => x.sample) &&
        <div className="demo"><Icon name="info" size={14} /> {tr("sampleBanner")}</div>}
      {city !== "delhi" && !data.needs.length && !data.offers.length && !data.matches.length &&
        <div className="demo">{tr("emptyCity")(cityName(city, lang))}</div>}
      {cold && <div className="coldbar"><Icon name="thermo" size={16} /> {tr("coldBanner")(w ? w.low : "")}</div>}

      <main className="body">
        <aside className="panel">
          <div className={`tonight ${cold ? "cold" : ""}`}>
            <div className="tonight-temp">
              <span className="big">{w ? `${w.now}°` : "–"}</span>
              <span className="small">{tr("now")}{w ? ` · ${w.low}° ${tr("low")}` : ""}</span>
            </div>
            <div className="tonight-text">
              <b>{tr("tonightIn")(cityName(city, lang))}</b>
              <span>{cold ? tr("coldAlert") : tr("chilly")}</span>
              {w && w.auto && <span className="auto"><Icon name="auto" size={12} /> {tr("autopilot")}</span>}
              <span className="tonight-nums"><Icon name="users" size={13} /> {waiting} {tr("waiting")} · <Icon name="bed" size={13} /> {bedsFree} {tr("bedsEst")}</span>
            </div>
          </div>

          <div className="sosbar">
            <div className="sos-head"><Icon name="alert" size={15} /> <span className="sos-long">{tr("sos")}</span><span className="sos-short">{tr("sosShort")}</span></div>
            <div className="sos-line">
              <a href="tel:112" className="call"><Icon name="phone" size={13} /> 112 <small className="sos-short">{tr("s112")}</small></a>
              <span className="sos-label">{tr("n112")}</span>
              <a className="src" href="https://112.gov.in/" target="_blank" rel="noreferrer" title="112.gov.in"><Icon name="external" size={12} /></a>
            </div>
            {city === "delhi" && (
              <div className="sos-line">
                <a href="tel:14461" className="call alt"><Icon name="phone" size={13} /> 14461 <small className="sos-short">{tr("s14461")}</small></a>
                <span className="sos-label">{tr("n14461")}</span>
                <a className="src" href="https://delhishelterboard.in/" target="_blank" rel="noreferrer" title="delhishelterboard.in"><Icon name="external" size={12} /></a>
              </div>
            )}
          </div>

          <nav className="tabs">
            <button className={tab === "need" ? "on" : ""} onClick={() => { setTab("need"); setSelectedRun(null); }}><Icon name="report" /> {tr("tabNeed")}</button>
            <button className={tab === "offer" ? "on" : ""} onClick={() => { setTab("offer"); setSelectedRun(null); }}><Icon name="package" /> {tr("tabOffer")}</button>
            <button className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
              <Icon name="truck" /> {tr("tabRuns")} {openRuns > 0 && <span className="count">{openRuns}</span>}
            </button>
          </nav>

          {tab === "runs" ? (
            <RunList lang={lang} matches={data.matches} needs={[...data.needs, ...data.matchedNeeds]} selected={selectedRun} onDeliver={async (id, extra) => { await api.deliver(id, extra); refresh(); }} onSelect={selectRun} />
          ) : (
            <ReportForm key={tab + city} city={city} lang={lang} kind={tab} pin={pin} onPin={placePin} onSaved={() => { setPin(null); refresh(); [1500, 3500, 7000].forEach((ms) => setTimeout(refresh, ms)); }} />
          )}
        </aside>

        <section className="mapwrap">
          <MapView key={city} city={city} data={data} pin={pin} onPick={(p) => placePin(p)} focus={focus} lang={lang}
                   mode={tab} selectedRun={selectedRun} onSelectRun={selectRun} fresh={fresh} />
          <div className="toasts">
            {toasts.map(({ id, m }) => (
              <button key={id} className="toast" onClick={() => { setTab("runs"); selectRun(m); }}>
                <Icon name="check" size={16} />
                <span><b>{tr("matched")}</b> {fmtItems(m.items)} → {m.drop.note || tr("pinned")} · {m.distanceKm} km</span>
              </button>
            ))}
          </div>
          <div className="legend">
            {tab === "need" && <>
              <span><i className="lg need" /> {tr("lNeed")} <em className="lg-long">{tr("lNeedKey")}</em></span>
              <span><i className="lg shelter" /> {tr("lShelter")}</span>
              <span><i className="line blue" /> {tr("lNearest")}</span>
              <span className="faint"><i className="lg offer" /> {tr("lOffer")}</span>
            </>}
            {tab === "offer" && <>
              <span><i className="glow" /> {tr("lGlow")}</span>
              <span><i className="ring" /> {tr("lReach")}</span>
              <span><i className="lg offer" /> {tr("lOffer")}</span>
            </>}
            {tab === "runs" && <>
              <span><i className="lg offer" /> {tr("pickup")}</span>
              <span><i className="lg lg-run" /> {tr("drop")}</span>
              <span><i className="line" /> {tr("lRun")}</span>
              <span><i className="line green" /> {tr("delivered")}</span>
            </>}
            <span className="lenshint">{tr("lensHint")}</span>
          </div>
        </section>
      </main>

      {/* Phone bottom navigation */}
      <nav className="bottomnav">
        <button className={tab === "need" ? "on" : ""} onClick={() => { setTab("need"); setSelectedRun(null); }}><Icon name="report" size={20} /><span>{tr("tabNeed")}</span></button>
        <button className={tab === "offer" ? "on" : ""} onClick={() => { setTab("offer"); setSelectedRun(null); }}><Icon name="package" size={20} /><span>{tr("tabOffer")}</span></button>
        <button className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
          <Icon name="truck" size={20} /><span>{tr("tabRuns")}</span>{openRuns > 0 && <em>{openRuns}</em>}
        </button>
        <button onClick={() => setMenuOpen(true)}><Icon name="menu" size={20} /><span>{tr("menu")}</span></button>
      </nav>
    </div>
  );
}
