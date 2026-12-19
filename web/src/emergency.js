// Mirrors EMERGENCY_PATTERNS in src/report_parser.py. Runs while the person types, so the
// "call 112" card can appear before they even press a button. The server checks again on save.
const PATTERNS = [
  /behosh/, /बेहोश/, /unconscious/, /unresponsive/, /not responding/, /not moving/, /hil nahi/, /हिल नहीं/,
  /saans nahi/, /saans nhi/, /सांस नहीं/, /साँस नहीं/, /not breathing/, /can'?t breathe/, /cannot breathe/, /no pulse/,
  /bleeding/, /khoon/, /खून/, /\bfits?\b/, /seizure/, /daura/, /दौरा/,
  /hypothermi/, /shivering (badly|hard|a lot)/, /kaanp (raha|rahi|rahe)/, /कांप (रहा|रही|रहे)/,
  /dying/, /mar raha/, /mar rahi/, /mar rahe/, /मर रहा/, /मर रही/, /मर रहे/, /\bdead\b/, /mar gaya/, /मर गया/,
  /heart attack/, /dil ka daura/, /chest pain/, /bachcha akela/, /child alone/, /baby alone/,
];
export const isEmergency = (text) => {
  const t = (text || "").toLowerCase();
  return PATTERNS.some((p) => p.test(t));
};
