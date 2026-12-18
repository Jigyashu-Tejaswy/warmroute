import { useCallback, useEffect, useState } from "react";
import { api, ready, DEMO } from "./api.js";
import MapView from "./MapView.jsx";
import ReportForm from "./ReportForm.jsx";
import RunList from "./RunList.jsx";

const EMPTY = { needs: [], matchedNeeds: [], offers: [], shelters: [], matches: [] };

function itemsCount(items) {
  return Object.values(items || {}).reduce((a, b) => a + b, 0);
}

export default function App() {
  const [data, setData] = useState(EMPTY);
  const [tab, setTab] = useState("need");
  const [pin, setPin] = useState(null);
  const [focus, setFocus] = useState(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setData(await api.map());
      setError("");
    } catch (e) {
      setError(`Could not load the map: ${e.message}`);
    }
  }, []);

  useEffect(() => {
    ready.then(refresh);
    const t = setInterval(refresh, 10000);
    return () => clearInterval(t);
  }, [refresh]);

  const delivered = data.matches.filter((m) => m.status === "delivered");
  const stats = [
    { label: "open needs", value: data.needs.length },
    { label: "people waiting", value: data.needs.reduce((a, n) => a + (n.people || 0), 0) },
    { label: "items matched", value: data.matches.reduce((a, m) => a + itemsCount(m.items), 0) },
    { label: "items delivered", value: delivered.reduce((a, m) => a + itemsCount(m.items), 0) },
  ];

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">WarmRoute</span>
          <span className="tag">Winter relief, matched and routed before the coldest hours</span>
        </div>
        <div className="stats">
          {stats.map((s) => (
            <div key={s.label} className="stat">
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      </header>

      {DEMO && <div className="demo">Demo mode: data lives in your browser. Set VITE_API_URL to use the AWS backend.</div>}
      {error && <div className="error">{error}</div>}

      <main className="body">
        <aside className="panel">
          <nav className="tabs">
            <button className={tab === "need" ? "on" : ""} onClick={() => setTab("need")}>Report a need</button>
            <button className={tab === "offer" ? "on" : ""} onClick={() => setTab("offer")}>Offer help</button>
            <button className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
              Volunteer runs <span className="count">{data.matches.filter((m) => m.status === "assigned").length}</span>
            </button>
          </nav>
          {tab === "runs" ? (
            <RunList matches={data.matches} onDeliver={async (id) => { await api.deliver(id); refresh(); }} onFocus={setFocus} />
          ) : (
            <ReportForm key={tab} kind={tab} pin={pin} onSaved={() => { setPin(null); refresh(); }} />
          )}
        </aside>
        <section className="mapwrap">
          <MapView data={data} pin={pin} onPick={setPin} focus={focus} />
          <div className="legend">
            <span><i className="dot need" /> need (red = most urgent)</span>
            <span><i className="dot offer" /> offer</span>
            <span><i className="dot shelter" /> shelter</span>
            <span><i className="dot done" /> matched</span>
            <span><i className="line" /> delivery run</span>
          </div>
        </section>
      </main>
    </div>
  );
}
