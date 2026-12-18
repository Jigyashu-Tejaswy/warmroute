import { useState } from "react";
import { api } from "./api.js";

const EXAMPLES = {
  need: "6 log Moolchand flyover ke neeche, 2 bachche, kambal chahiye",
  offer: "I have 20 blankets in Lajpat Nagar, can drop by 9 pm",
};

export default function ReportForm({ kind, pin, onSaved }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const isNeed = kind === "need";

  async function doPreview() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      setPreview(await api.parse(text));
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (!pin) return setMsg("Click the map to drop a pin first.");
    if (!text.trim()) return setMsg("Describe the need or offer in a sentence.");
    setBusy(true);
    setMsg("");
    try {
      const body = { lat: pin.lat, lng: pin.lng, text };
      if (!isNeed && name) body.donorName = name;
      const saved = isNeed ? await api.createNeed(body) : await api.createOffer(body);
      setMsg(isNeed ? `Saved. Urgency ${saved.urgency}/100. The matcher is looking for nearby offers.` : "Saved. The matcher is assigning it to the most urgent needs nearby.");
      setText("");
      setPreview(null);
      onSaved();
    } catch (e2) {
      setMsg(e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <p className="hint">
        {isNeed
          ? "Seen people out in the cold? Describe it in any language, English, Hindi or Hinglish."
          : "Have blankets, warm clothes or food to give? Say what and until when."}
      </p>

      <label>1. Where? <span className={pin ? "ok" : "todo"}>{pin ? `Pin at ${pin.lat}, ${pin.lng}` : "Click the map"}</span></label>

      {!isNeed && (
        <label>
          Your name or group
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hauz Khas RWA" />
        </label>
      )}

      <label>
        2. What's happening?
        <textarea rows={4} value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} placeholder={EXAMPLES[kind]} />
      </label>
      <button type="button" className="link" onClick={() => { setText(EXAMPLES[kind]); setPreview(null); }}>Use example</button>

      <div className="row">
        <button type="button" onClick={doPreview} disabled={busy || !text.trim()}>Preview with AI</button>
        <button type="submit" className="primary" disabled={busy}>{isNeed ? "Report need" : "Offer help"}</button>
      </div>

      {preview && (
        <div className="preview">
          <div className="small">Understood as a <b>{preview.kind}</b> ({preview.parsedBy})</div>
          <div className="chips">
            {Object.entries(preview.items).map(([k, v]) => <span key={k} className="chip">{v} × {k}</span>)}
            {preview.people > 0 && <span className="chip">{preview.people} people</span>}
            {preview.hasChildren && <span className="chip warn">children</span>}
            {preview.hasElderly && <span className="chip warn">elderly</span>}
            {preview.availableUntil && <span className="chip">until {preview.availableUntil}</span>}
          </div>
          {preview.summary && <div className="small">{preview.summary}</div>}
        </div>
      )}

      {msg && <div className="msg">{msg}</div>}
    </form>
  );
}
