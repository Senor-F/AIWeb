"use strict";

// ---------- connection ----------

let token = null;
let events = null;
let busy = false;
let model = null;
let pendingImages = [];
let cwd = "";
let sessions = [];
let machineNames = []; // other machines that take messages ("Bee@Deck" in the @-mention)
let stoppedNames = []; // named sessions that are not open: [{ name, cwd, engine }], for the @-mention list
let maxSessions = 6;
let activeId = store.get("aiweb-active");
let loadedId = null; // session whose chat is on screen
let chatIsEmpty = false;
let authStatus = { api: true, subscription: false };
const AUTH_LABEL = { api: "API credits", subscription: "Claude plan" };
const activeSession = () => sessions.find((s) => s.id === activeId);

function readToken() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("t");
  if (fromHash) {
    store.set("aiweb-token", fromHash);
    history.replaceState(null, "", location.pathname);
    return fromHash;
  }
  return store.get("aiweb-token");
}

async function command(cmd) {
  const res = await fetch("command", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AIWeb-Token": token },
    body: JSON.stringify(cmd.type === "aiweb_create_session" || cmd.session ? cmd : { ...cmd, session: activeId }),
  });
  if (res.status === 401) {
    showGate();
    throw new Error("Bad token");
  }
  const data = await res.json();
  if (!data.success) throw new Error(data.error || "Command failed");
  return data.data;
}

function setStatus(state, text) {
  statusDot.className = `dot ${state}`;
  if (text) subtitle.textContent = text;
}

function setBusy(value) {
  busy = value;
  $("busyActions").hidden = !value;
  sendBtn.textContent = value ? "Steer" : "Send";
  sendBtn.title = value ? "Queue it; Pi reads it before its next step" : "";
  setStatus(value ? "busy" : "idle");
}

function describeModel() {
  const s = activeSession();
  subtitle.textContent = [model ? model.name || model.id : "Ready", s?.engine === "pi" && AUTH_LABEL[s.auth]].filter(Boolean).join(" · ");
}

// Home becomes "~"; long paths keep their last folders, which matter most.
function shortPath(p, max = 34) {
  const short = p.replace(/^\/(home|Users)\/[^/]+/, "~");
  if (short.length <= max) return short;
  const parts = short.split("/");
  let tail = parts.pop();
  while (parts.length && tail.length + parts[parts.length - 1].length + 3 <= max) tail = `${parts.pop()}/${tail}`;
  return `…/${tail}`;
}

function setCwd(path) {
  if (!path) return;
  cwd = path;
  recentFolders.add(path);
  $("folderPath").textContent = shortPath(path);
  document.dispatchEvent(new CustomEvent("aiweb:cwd", { detail: path }));
}

async function refreshState() {
  const state = await command({ type: "get_state" });
  model = state.model || null;
  describeModel();
  setBusy(Boolean(state.isStreaming));
  try {
    const { levels } = await command({ type: "get_available_thinking_levels" });
    thinkingSelect.replaceChildren(...levels.map((l) => new Option(l === "off" ? "no thinking" : l, l)));
    thinkingSelect.value = state.thinkingLevel;
    thinkingSelect.hidden = levels.length < 2;
  } catch {
    thinkingSelect.hidden = true;
  }
  refreshModels();
}

// Models the session's agent offers; value is "provider/id". Grouped by provider when there are several.
const modelKey = (m) => `${m.provider}/${m.id}`;

async function refreshModels() {
  const sid = activeId;
  let models = [];
  try {
    ({ models } = await command({ type: "get_available_models" }));
  } catch {
    // agent not ready or does not offer a list
  }
  if (sid !== activeId) return;
  if (model && !models.some((m) => modelKey(m) === modelKey(model))) models = [model, ...models];
  const groups = new Map();
  for (const m of models) {
    if (!groups.has(m.provider)) groups.set(m.provider, []);
    groups.get(m.provider).push(new Option(m.name || m.id, modelKey(m)));
  }
  const nodes = groups.size > 1
    ? [...groups].map(([provider, options]) => {
        const g = document.createElement("optgroup");
        g.label = provider;
        g.append(...options);
        return g;
      })
    : [...groups.values()].flat();
  modelSelect.replaceChildren(...nodes);
  if (model) modelSelect.value = modelKey(model);
  modelSelect.hidden = !activeSession() || models.length < 2;
}

async function loadHistory() {
  const { messages } = await command({ type: "get_messages" });
  log.replaceChildren();
  resetStamps();
  toolEls.clear();
  for (const m of messages) renderMessage(m);
  chatIsEmpty = !messages.some((m) => m.role === "user");
  if (chatIsEmpty) systemLine("New chat. Ask Pi anything about this folder.");
  replayCommandResult();
  scrollToEnd(true);
  await askResync();
}

// Questions sent while another session was shown, or while a sleeping phone's event stream was dead,
// are not in the history: show the open ones and drop any that closed meanwhile.
async function askResync() {
  const sid = activeId;
  const { asks } = await command({ type: "aiweb_open_asks" }).catch(() => ({}));
  if (!asks || sid !== activeId) return;
  for (const [id, sheet] of openAsks) if (sheet.dataset.sid === sid && !asks.some((r) => r.id === id)) askDrop(id);
  for (const r of asks) if (!openAsks.has(r.id)) handleUiRequest(r);
}

// Back on screen (tab shown, app resumed from a notification): the stream may have missed a question.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && token && loadedId && loadedId === activeId) askResync();
});

function connect() {
  if (events) events.close();
  events = new EventSource(`events?t=${encodeURIComponent(token)}`);
  events.onmessage = (e) => handleEvent(JSON.parse(e.data));
  events.onerror = () => setStatus("down", "Reconnecting…");
  events.onopen = () => {
    loadedId = null; // the first aiweb_sessions record reloads the view
  };
}

function showGate() {
  $("tokenGate").hidden = false;
  $("tokenInput").focus();
}

$("tokenForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = $("tokenInput").value.trim();
  const m = raw.match(/[#&?]t=([\w-]+)/);
  token = m ? m[1] : raw;
  if (!token) return;
  store.set("aiweb-token", token);
  $("tokenGate").hidden = true;
  connect();
});

