// Voice: Android mic button (window.AIWebApp.startVoice) and read-aloud button on replies (app TextToSpeech or speechSynthesis).
const appVoice = window.AIWebApp;
const hasBrowserTts = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
const canSpeak = () => !!appVoice?.speak || hasBrowserTts;

// Markdown to plain words; code blocks are dropped entirely.
function speakableText(md) {
  return md
    .replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?(\n\s*\1[^\n]*|$)/gm, "\n")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[`*_~]+/g, "")
    .replace(/\s*\n\s*/g, ". ").replace(/\.\s*\./g, ".").replace(/[ \t]+/g, " ").trim();
}

// Sentences grouped into chunks of about 200 characters (speechSynthesis cuts long utterances).
function speechChunks(text, max = 200) {
  const out = [];
  let cur = "";
  for (const s of text.match(/[^.!?]+[.!?]*\s*/g) || []) {
    if (cur && cur.length + s.length > max) { out.push(cur.trim()); cur = ""; }
    cur += s;
    while (cur.length > max * 1.5) { out.push(cur.slice(0, max).trim()); cur = cur.slice(max); }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

let speaking = null; // { button, label } of the reply being read

function stopSpeaking() {
  if (!speaking) return;
  if (appVoice?.speak) appVoice.stopSpeaking?.();
  else speechSynthesis.cancel();
  speaking.button.textContent = speaking.label;
  speaking.button.classList.remove("on");
  speaking = null;
}

function startSpeaking(button, label, text) {
  const chunks = speechChunks(speakableText(text));
  if (!chunks.length) return;
  speaking = { button, label };
  button.textContent = "Stop";
  button.classList.add("on");
  const me = speaking;
  const done = () => { if (speaking === me) stopSpeaking(); };
  if (appVoice?.speak) chunks.forEach((c, i) => appVoice.speak(c, i === 0)); // the app sends "spoken" at the end
  else chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c);
    if (i === chunks.length - 1) u.onend = u.onerror = done;
    speechSynthesis.speak(u);
  });
}

function speakButton(getText, label = "Read aloud") {
  const b = el("button", "ghost speak", label);
  b.type = "button";
  b.addEventListener("click", () => {
    const wasMe = speaking?.button === b;
    stopSpeaking();
    if (!wasMe) startSpeaking(b, label, getText());
  });
  return b;
}

// Events from the Android app (window.AIWebApp): "spoken" when read-aloud ends; the mic adds its own below.
let micEvent = null;
window.aiwebVoice = (e) => {
  if (e.type !== "spoken") return micEvent?.(e);
  if (!speaking) return;
  speaking.button.textContent = speaking.label;
  speaking.button.classList.remove("on");
  speaking = null;
};

// ---------- mic (Android app only) ----------

if (appVoice?.startVoice) {
  const input = $("input");
  const mic = el("button", "ghost mic", "🎤");
  mic.type = "button";
  mic.title = "Dictate";
  const placeholder = input.placeholder;
  let recording = false;
  const setRecording = (on) => {
    recording = on;
    mic.classList.toggle("rec", on);
    if (!on) input.placeholder = placeholder;
  };
  const insert = (text) => {
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? a;
    const pad = a > 0 && !/\s$/.test(input.value.slice(0, a)) ? " " : "";
    input.setRangeText(pad + text, a, b, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  mic.addEventListener("click", () => {
    if (recording) { appVoice.stopVoice?.(); setRecording(false); return; }
    setRecording(true);
    input.placeholder = "Listening…";
    appVoice.startVoice();
  });
  micEvent = (e) => {
    if (e.type === "partial") input.placeholder = e.text;
    else if (e.type === "final") insert(e.text);
    else if (e.type === "error") { setRecording(false); input.placeholder = e.text; setTimeout(() => { if (!recording) input.placeholder = placeholder; }, 4000); }
    else if (e.type === "end") setRecording(false);
  };
  input.after(mic);
}
