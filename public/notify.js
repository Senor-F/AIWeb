// Desktop notifications for the web page (browser / desktop app window); mirrors android Alerts.java.
// Inactive inside the Android app (window.AIWebApp), which notifies natively.

const NOTIFY_PREFIX = "[Message from AIWeb session ";
const NOTIFY_MAX = 600;
const NOTIFY_KEYS = { master: "aiweb-notify", reply: "aiweb-notify-replies", message: "aiweb-notify-messages", question: "aiweb-notify-questions" };
const NOTIFY_HINT_INSECURE = `Notifications need HTTPS or localhost; open AIWeb via the desktop app or http://localhost:${location.port || 80}.`;
const NOTIFY_HINT_DENIED = "Notifications are blocked in the browser; allow them for this site and try again.";
const notifyLastReply = new Map(); // session id -> last assistant text

const notifySupported = () => window.isSecureContext && "Notification" in window;
const notifyKindOn = (kind) => store.get(NOTIFY_KEYS[kind]) !== "0";
const notifyMasterOn = () => store.get(NOTIFY_KEYS.master) === "1" && notifySupported() && Notification.permission === "granted";

function notifyLabel(sid) {
  const s = sessions.find((x) => x.id === sid);
  return (s && sessionLabel(s)) || sid;
}

// Text parts of a message, joined.
function notifyText(m) {
  if (typeof m.content === "string") return m.content.trim();
  if (!Array.isArray(m.content)) return "";
  return m.content.filter((p) => p && p.type === "text").map((p) => p.text || "").join("\n").trim();
}

function notifyPost(a) {
  if (!document.hidden && document.hasFocus()) return; // the page is being looked at
  const body = a.body.length > NOTIFY_MAX ? a.body.slice(0, NOTIFY_MAX) + "…" : a.body;
  try {
    const n = new Notification(a.title, { body, tag: `aiweb-${a.sid}${a.slot}`, icon: "icon.svg" });
    n.onclick = () => {
      window.focus();
      if (a.sid !== activeId && sessions.some((s) => s.id === a.sid)) activate(a.sid);
      n.close();
    };
  } catch { /* notifications unavailable here */ }
}

function notifyUserMessage(sid, m) {
  const text = notifyText(m);
  if (!text.startsWith(NOTIFY_PREFIX)) return null;
  const q1 = text.indexOf('"'), q2 = text.indexOf('"', q1 + 1), body = text.indexOf("]\n\n");
  const from = q1 > 0 && q2 > q1 && q2 < body ? text.slice(q1 + 1, q2) : "another session";
  return { sid, slot: "", kind: "message", title: `${notifyLabel(sid)}: message from ${from}`, body: body > 0 ? text.slice(body + 3) : text };
}

function notifyQuestion(sid, e) {
  if (!["confirm", "select", "input", "editor"].includes(e.method)) return null;
  return { sid, slot: "-q", kind: "question", title: `${notifyLabel(sid)} is asking`, body: `${e.title || ""}\n${e.message || ""}`.trim() };
}

// One alert ({sid, slot, kind, title, body}) for an event, or null. Independent of the notification settings.
function notifyDetect(e) {
  if (e.type === "message_update") return null;
  try {
    if (e.type === "aiweb_notice") return { sid: null, slot: "notice", kind: "message", title: e.title || "AIWeb", body: e.text || "" };
    const sid = e.sid;
    if (!sid) return null;
    if (e.type === "message_end" && e.message && e.message.role === "assistant") {
      const text = notifyText(e.message);
      if (text) notifyLastReply.set(sid, text);
    } else if (e.type === "agent_settled") {
      const reply = notifyLastReply.get(sid);
      notifyLastReply.delete(sid);
      if (!e.aborted) return { sid, slot: "", kind: "reply", title: `${notifyLabel(sid)} replied`, body: reply || "Finished." };
    } else if (e.type === "message_start" && e.message && e.message.role === "user") {
      return notifyUserMessage(sid, e.message);
    } else if (e.type === "extension_ui_request") {
      return notifyQuestion(sid, e);
    }
  } catch { /* never break event handling */ }
  return null;
}

// Counts every alert as unread; posts a desktop notification only when enabled (never inside the Android app).
function notifyEvent(e) {
  const a = notifyDetect(e);
  if (!a) return;
  if (a.sid) unreadAdd(a);
  if (!window.AIWebApp && notifyMasterOn() && notifyKindOn(a.kind)) notifyPost(a);
}

function notifyRefreshUi() {
  const master = $("notifyMaster");
  master.checked = notifyMasterOn();
  for (const kind of ["reply", "message", "question"]) {
    $(`notifyKind-${kind}`).checked = notifyKindOn(kind);
    $(`notifyKind-${kind}`).disabled = !master.checked;
  }
}

async function notifyToggleMaster() {
  const hint = $("notifyHint");
  hint.hidden = true;
  if ($("notifyMaster").checked) {
    let perm = "denied";
    try { perm = await Notification.requestPermission(); } catch { /* old signature or blocked */ }
    if (perm !== "granted") {
      hint.textContent = NOTIFY_HINT_DENIED;
      hint.hidden = false;
    }
    store.set(NOTIFY_KEYS.master, perm === "granted" ? "1" : "0");
  } else {
    store.set(NOTIFY_KEYS.master, "0");
  }
  notifyRefreshUi();
}

function notifyInitUi() {
  const box = $("notifySection");
  if (!box || window.AIWebApp) return;
  box.hidden = false;
  if (!notifySupported()) {
    $("notifyMaster").disabled = true;
    $("notifyHint").textContent = NOTIFY_HINT_INSECURE;
    $("notifyHint").hidden = false;
  }
  $("notifyMaster").addEventListener("change", notifyToggleMaster);
  for (const kind of ["reply", "message", "question"]) {
    $(`notifyKind-${kind}`).addEventListener("change", (ev) => store.set(NOTIFY_KEYS[kind], ev.target.checked ? "1" : "0"));
  }
  notifyRefreshUi();
}

notifyInitUi();
