import { useEffect, useRef } from "react";
import { CITIES, cityName } from "./cities.js";
import { Icon } from "./icons.jsx";
import { t } from "./i18n.js";

// Slide-in menu: navigation, city, language, emergency numbers, how it works, about.
export default function Menu({ open, onClose, lang, setLang, city, setCity, tab, setTab, openRuns }) {
  const tr = (k) => t(lang, k);
  const helpline = (CITIES[city] || CITIES.delhi).helpline;
  const go = (k) => { setTab(k); onClose(); };
  const drawer = useRef(null);
  const closeBtn = useRef(null);

  // Keyboard: Escape closes, focus moves in on open and back to the Menu button on close, Tab stays inside.
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement;
    closeBtn.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab" || !drawer.current) return;
      const f = [...drawer.current.querySelectorAll("a[href],button:not([disabled]),select,input")].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); back?.focus?.(); };
  }, [open, onClose]);

  return (
    <div className={`drawer-wrap ${open ? "open" : ""}`} inert={!open}>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" ref={drawer} role="dialog" aria-modal="true" aria-label={tr("menu")}>
        <div className="drawer-head">
          <span className="logo drawer-logo"><Icon name="snowflake" size={20} className="flake" /> WarmRoute</span>
          <button className="icon-btn" ref={closeBtn} onClick={onClose} aria-label={tr("close")}><Icon name="x" size={20} /></button>
        </div>

        <nav className="drawer-nav">
          <button className={tab === "need" ? "on" : ""} onClick={() => go("need")}><Icon name="report" size={18} /> {tr("tabNeed")}</button>
          <button className={tab === "offer" ? "on" : ""} onClick={() => go("offer")}><Icon name="package" size={18} /> {tr("tabOffer")}</button>
          <button className={tab === "runs" ? "on" : ""} onClick={() => go("runs")}>
            <Icon name="truck" size={18} /> {tr("tabRuns")} {openRuns > 0 && <span className="count">{openRuns}</span>}
          </button>
        </nav>

        <section>
          <h4><Icon name="pin" size={14} /> {tr("cityLabel")}</h4>
          <div className="seg">
            {Object.keys(CITIES).map((k) => (
              <button key={k} className={city === k ? "on" : ""} onClick={() => { setCity(k); onClose(); }}>{cityName(k, lang)}</button>
            ))}
          </div>
        </section>

        <section>
          <h4><Icon name="globe" size={14} /> {tr("langLabel")}</h4>
          <div className="seg">
            <button className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
            <button className={lang === "hi" ? "on" : ""} aria-pressed={lang === "hi"} onClick={() => setLang("hi")} lang="hi">हिन्दी</button>
          </div>
        </section>

        <section className="drawer-sos">
          <h4><Icon name="alert" size={14} /> {tr("emergencyTitle")}</h4>
          <a href="tel:112" className="sos-row"><b>112</b><span>{tr("n112")}</span><Icon name="phone" size={16} /></a>
          <a className="src-link" href="https://112.gov.in/" target="_blank" rel="noreferrer">112.gov.in <Icon name="external" size={11} /></a>
          {helpline
            ? <>
                <a href={`tel:${helpline.num}`} className="sos-row alt"><b>{helpline.num}</b><span>{tr(helpline.name)}</span><Icon name="phone" size={16} /></a>
                <a className="src-link" href={helpline.url} target="_blank" rel="noreferrer">{new URL(helpline.url).hostname} <Icon name="external" size={11} /></a>
              </>
            : <p className="about">{tr("noLocalLine")}</p>}
        </section>

        <section>
          <h4><Icon name="book" size={14} /> {tr("howTitle")}</h4>
          <ol className="how">
            {tr("howSteps").map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </section>

        <section>
          <h4><Icon name="info" size={14} /> {tr("aboutTitle")}</h4>
          <p className="about">{tr("aboutText")}</p>
          <a className="src-link" href="https://github.com/Jigyashu-Tejaswy/warmroute" target="_blank" rel="noreferrer"><Icon name="code" size={13} /> {tr("sourceCode")}</a>
        </section>
      </aside>
    </div>
  );
}
