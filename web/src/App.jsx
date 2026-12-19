import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, ready, DEMO } from "./api.js";
import MapView from "./MapView.jsx";
import ReportForm from "./ReportForm.jsx";
const RunList = lazy(() => import("./RunList.jsx")); // only volunteers open this tab
import { t } from "./i18n.js";
import { CITIES, cityName } from "./cities.js";
import { orderRuns } from "./runs.js";
import { Icon } from "./icons.jsx";
import { fmtItems, km as kmBetween } from "./demo.js";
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
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m&hourly=temperature_2m&timezone=Asia%2FKolkata&forecast_days=2`;
    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        const start = d.current.time.slice(0, 13);
        const next = d.hourly.time.map((ts, i) => [ts, d.hourly.temperature_2m[i]]).filter(([ts]) => ts.slice(0, 13) >= start).slice(0, 13);
        setW({ now: Math.round(d.current.temperature_2m), low: Math.round(Math.min(...next.map(([, v]) => v))) });
      })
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
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setShown(value); from.current = value; return; }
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
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [sheet, setSheet] = useState(false);          // "Call emergency services?" sheet
  const [flash, setFlash] = useState("");             // short confirmation over the map
  const [sosOpen, setSosOpen] = useState(() => !localStorage.getItem("wr-sos-seen"));
  useEffect(() => { const id = setTimeout(() => localStorage.setItem("wr-sos-seen", "1"), 6000); return () => clearTimeout(id); }, []);
  const say = (m) => { setFlash(m); setTimeout(() => setFlash(""), 3500); };
  const [lastOk, setLastOk] = useState(null);
  const [, tick] = useState(0);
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
      setLastOk(Date.now());
      setError("");
    } catch (e) {
      setError(e.message || "offline");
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

  useEffect(() => {
    localStorage.setItem("wr-lang", lang);
    document.documentElement.lang = lang;
    document.title = t(lang, "title");
  }, [lang]);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(id); }, []);

  // Opening the Runs tab frames every open pickup and drop, not just whatever the map showed before.
  useEffect(() => {
    if (tab !== "runs") return;
    const pts = orderRuns([...data.matches], [...data.needs, ...data.matchedNeeds]).flatMap((m) => [[m.pickup.lat, m.pickup.lng], [m.drop.lat, m.drop.lng]]);
    if (pts.length) setFocus({ bounds: pts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const volunteer = () => localStorage.getItem("wr-volunteer") || "";
  const startRun = async (id, extra) => { await api.start(id, extra); refresh(); };
  const failRun = async (id, extra) => { await api.fail(id, extra); refresh(); };
  const helpWith = (n) => { setTab("offer"); setSelectedRun(null); const p = { lat: n.lat, lng: n.lng, label: n.note || "" }; setPin(p); setFocus({ ...p }); };
  const stillThere = async (n) => {
    try {
      await api.createNeed({ city, lat: n.lat, lng: n.lng, items: n.items, people: n.people, hasChildren: n.hasChildren, hasElderly: n.hasElderly, confirm: true });
      say(tr("stillThanks")); refresh();
    } catch (e) { say(e.message); }
  };

  // Frame what matters for the active tab: pin + nearest shelter when reporting, the 8 km reach when giving.
  const placePin = (p, fly = false) => {
    setPin(p);
    if (!fly) return;
    if (tab === "need") {
      const free = data.shelters.filter((s) => s.bedsFree > 0);
      const near = free.sort((s1, s2) => kmBetween(p, s1) - kmBetween(p, s2))[0];
      if (near && kmBetween(p, near) < 15) return setFocus({ bounds: [[p.lat, p.lng], [near.lat, near.lng]] });
    }
    if (tab === "offer") {
      const dLat = 8 / 111, dLng = 8 / (111 * Math.cos((p.lat * Math.PI) / 180));
      return setFocus({ bounds: [[p.lat - dLat, p.lng - dLng], [p.lat + dLat, p.lng + dLng]] });
    }
    setFocus({ ...p });
  };

  const waiting = sum(data.needs, (n) => n.people);
  const bedsFree = sum(data.shelters, (s) => s.bedsFree);
  const openRuns = data.matches.filter((m) => m.status === "reserved" || m.status === "in_progress").length;
  const stats = [
    { k: "openNeeds", v: data.needs.length },
    { k: "peopleWaiting", v: waiting },
    { k: "itemsMatched", v: sum(data.matches.filter((m) => m.status !== "failed"), (m) => itemsCount(m.items)) },
    { k: "itemsDelivered", v: sum(data.matches.filter((m) => m.status === "delivered"), (m) => itemsCount(m.deliveredItems || m.items)) },
  ];
  // Prefer the backend's hourly reading (it also drives the urgency boost); fall back to a direct fetch.
  const w = data.weather ? { now: Math.round(data.weather.nowC), low: Math.round(data.weather.lowC), auto: true } : weather;
  const cold = data.weather ? !!data.weather.coldAlert : !!(w && w.low < 8);
  // Three honest states instead of always saying "cold night".
  const nightText = !w ? "" : cold || w.low < 8 ? tr("severeNight") : w.low <= 12 ? tr("coolNight") : tr("mildNight");
  const helpline = (CITIES[city] || CITIES.delhi).helpline;
  const kidGroups = data.needs.filter((n) => n.hasChildren).length;
  const wClock = data.weather?.updatedAt ? new Date(data.weather.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const noData = !data.needs.length && !data.shelters.length && !data.offers.length;
  const secsAgo = lastOk ? Math.max(0, Math.round((Date.now() - lastOk) / 1000)) : null;
  const lastClock = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <div className={`app lang-${lang}`}>
      <header className="top">
        <button className="icon-btn menu-btn" onClick={() => setMenuOpen(true)} aria-label={tr("menu")}><Icon name="menu" size={22} /></button>
        <div className="brand">
          <h1 className="logo"><Icon name="snowflake" size={22} className="flake" /> WarmRoute</h1>
          <span className="tag">{tr("tagline")}</span>
        </div>
        <span className={`live ${error ? "off" : ""}`} title={error ? tr("cantReach")(lastClock) : tr("liveHint")} role="status">
          <i /> {error ? (lastOk ? tr("reconnecting") : tr("offline")) : tr("live")}{!error && secsAgo !== null && secsAgo > 20 ? ` · ${tr("updatedAgo")(secsAgo)}` : ""}
        </span>
        <div className="stats">
          {stats.map((s) => (
            <div key={s.k} className="stat"><b><CountUp value={s.v} /></b><span>{tr(s.k)}</span></div>
          ))}
        </div>
        <select className="cityset" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
          {Object.keys(CITIES).map((k) => <option key={k} value={k}>{cityName(k, lang)}{k !== "delhi" ? ` · ${tr("noShelterYet")}` : ""}</option>)}
        </select>
        <div className="langs" role="group" aria-label="Language">
          <button className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
          <button className={lang === "hi" ? "on" : ""} aria-pressed={lang === "hi"} onClick={() => setLang("hi")} lang="hi">हिं</button>
        </div>
        <button className="lang-chip" onClick={() => setLang(lang === "en" ? "hi" : "en")} aria-label="Language" lang={lang === "en" ? "hi" : "en"}>{lang === "en" ? "हिं" : "EN"}</button>
        <button type="button" className="sos-btn" aria-label={tr("callEmergency")} onClick={() => setSheet(true)}><Icon name="phone" size={14} /> SOS</button>
      </header>
      <Menu open={menuOpen} onClose={closeMenu} lang={lang} setLang={setLang} city={city} setCity={setCity}
            tab={tab} setTab={(k) => { setTab(k); setSelectedRun(null); }} openRuns={openRuns} />

      {DEMO && <div className="demo">{tr("demo")}</div>}
      {error && <div className="error" role="alert">{tr("cantReach")(lastClock)}</div>}
      {city === "delhi" && [...data.needs, ...data.offers, ...data.matches].some((x) => x.sample) &&
        <div className="demo"><Icon name="info" size={14} /> {tr("sampleBanner")}</div>}
      {city !== "delhi" && !data.needs.length && !data.offers.length && !data.matches.length &&
        <div className="demo">{tr("emptyCity")(cityName(city, lang))} <button type="button" className="link" onClick={() => setCity("delhi")}>{tr("seeDemo")}</button></div>}
      {cold && <div className="coldbar"><Icon name="thermo" size={16} /> {tr("coldBanner")(w ? w.low : "")}</div>}

      <main className="body">
        <aside className="panel">
          <div className={`tonight ${cold ? "cold" : ""}`}>
            <div className="tonight-temp">
              <span className="big">{w ? `${w.now}°` : "–"}</span>
              <span className="small">{tr("now")}{w ? ` · ${w.low}° ${tr("low")}` : ""}</span>
              {w && <span className="small wsrc">{tr("weatherSrc")(wClock)}</span>}
            </div>
            <div className="tonight-text">
              <b>{tr("tonightIn")(cityName(city, lang))}</b>
              <span>{nightText}</span>
              {w && w.auto && <span className="auto"><Icon name="auto" size={12} /> {tr("autopilot")}</span>}
              <span className="tonight-nums">{noData
                ? tr("noReportsYet")
                : <><Icon name="users" size={13} /> {kidGroups > 0 ? tr("groupsKids")(kidGroups) : `${waiting} ${tr("waiting")}`} · <Icon name="bed" size={13} /> ~{bedsFree} {tr("bedsEst")}</>}</span>
            </div>
          </div>

          <div className={`sosbar ${sosOpen ? "" : "compact"}`}>
            <div className="sos-head"><Icon name="alert" size={15} /> <span className="sos-long">{tr("sos")}</span><span className="sos-short">{tr("sosShort")}</span>
              <button type="button" className="sos-toggle" aria-expanded={sosOpen} onClick={() => setSosOpen(!sosOpen)}>{sosOpen ? "–" : "+"}</button></div>
            <div className="sos-line">
              <a href="tel:112" className="call"><Icon name="phone" size={13} /> 112 <small className="sos-short">{tr("s112")}</small></a>
              <span className="sos-label">{tr("n112")}</span>
              <a className="src" href="https://112.gov.in/" target="_blank" rel="noreferrer" title="112.gov.in" aria-label="Open 112.gov.in (new tab)"><Icon name="external" size={12} /></a>
            </div>
            {helpline ? (
              <div className="sos-line">
                <a href={`tel:${helpline.num}`} className="call alt"><Icon name="phone" size={13} /> {helpline.num} <small className="sos-short">{tr(helpline.short)}</small></a>
                <span className="sos-label">{tr(helpline.name)}</span>
                <a className="src" href={helpline.url} target="_blank" rel="noreferrer" title={helpline.url} aria-label={`Open source for ${helpline.num} (new tab)`}><Icon name="external" size={12} /></a>
              </div>
            ) : <div className="sos-note">{tr("noLocalLine")}</div>}
          </div>

          <nav className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "need"} className={tab === "need" ? "on" : ""} onClick={() => { setTab("need"); setSelectedRun(null); }}><Icon name="report" /> {tr("tabNeed")}</button>
            <button role="tab" aria-selected={tab === "offer"} className={tab === "offer" ? "on" : ""} onClick={() => { setTab("offer"); setSelectedRun(null); }}><Icon name="package" /> {tr("tabOffer")}</button>
            <button role="tab" aria-selected={tab === "runs"} className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
              <Icon name="truck" /> {tr("tabRuns")} {openRuns > 0 && <span className="count">{openRuns}</span>}
            </button>
          </nav>

          {tab === "runs" ? (
            <Suspense fallback={<p className="hint pad">…</p>}><RunList lang={lang} matches={data.matches} needs={[...data.needs, ...data.matchedNeeds]} selected={selectedRun} onDeliver={async (id, extra) => { await api.deliver(id, extra); refresh(); }}
                     onStart={startRun} onFail={failRun} onSelect={selectRun} /></Suspense>
          ) : (
            <ReportForm key={tab + city} city={city} lang={lang} kind={tab} pin={pin} onPin={placePin} onSwitchCity={setCity} shelters={data.shelters}
                        onSaved={() => { setPin(null); refresh(); [1500, 3500, 7000].forEach((ms) => setTimeout(refresh, ms)); }} />
          )}
        </aside>

        <section className="mapwrap">
          <MapView key={city} city={city} data={data} pin={pin} onPick={(p) => placePin(p)} focus={focus} lang={lang}
                   mode={tab} selectedRun={selectedRun} onSelectRun={selectRun} fresh={fresh} onHelp={helpWith} onStillThere={stillThere} />
          {flash && <div className="flash" role="status">{flash}</div>}
          <div className="toasts" role="status" aria-live="polite">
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
              <span className="faint lg-long">{tr("lFaded")}</span>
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

      {sheet && (
        <div className="sheet-wrap" onClick={() => setSheet(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label={tr("sheetTitle")} onClick={(e) => e.stopPropagation()}>
            <h2>{tr("sheetTitle")}</h2>
            <a href="tel:112" className="sheet-call"><Icon name="phone" size={18} /> 112 · {tr("n112")}</a>
            {helpline && <a href={`tel:${helpline.num}`} className="sheet-call alt"><Icon name="phone" size={18} /> {helpline.num} · {tr(helpline.name)}</a>}
            <button type="button" className="sheet-cancel" onClick={() => setSheet(false)}>{tr("sheetCancel")}</button>
          </div>
        </div>
      )}

      {/* Phone bottom navigation */}
      <nav className="bottomnav" aria-label="Main">
        <button aria-current={tab === "need" ? "page" : undefined} className={tab === "need" ? "on" : ""} onClick={() => { setTab("need"); setSelectedRun(null); }}><Icon name="report" size={20} /><span>{tr("tabNeed")}</span></button>
        <button aria-current={tab === "offer" ? "page" : undefined} className={tab === "offer" ? "on" : ""} onClick={() => { setTab("offer"); setSelectedRun(null); }}><Icon name="package" size={20} /><span>{tr("tabOffer")}</span></button>
        <button aria-current={tab === "runs" ? "page" : undefined} className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
          <Icon name="truck" size={20} /><span>{tr("tabRuns")}</span>{openRuns > 0 && <em>{openRuns}</em>}
        </button>
        <button onClick={() => setMenuOpen(true)}><Icon name="menu" size={20} /><span>{tr("menu")}</span></button>
      </nav>
    </div>
  );
}
