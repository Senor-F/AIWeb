"use strict";

// ---------- folder picker ----------

const picker = $("picker");
const pickerList = $("pickerList");
let browsing = null; // current listing
let pickerMode = "move"; // "move" the active session, or "create" a new one

const recentFolders = {
  get() {
    try { return JSON.parse(store.get("aiweb-recent") || "[]"); } catch { return []; }
  },
  add(path) {
    store.set("aiweb-recent", JSON.stringify([path, ...this.get().filter((p) => p !== path)].slice(0, 6)));
  },
};

async function browse(path) {
  const params = new URLSearchParams({ path });
  if ($("pickerHidden").checked) params.set("hidden", "1");
  const res = await fetch(`folders?${params}`, { headers: { "X-AIWeb-Token": token } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Cannot open folder");
  browsing = data;
  $("pickerPath").textContent = shortPath(data.path);
  $("pickerUp").disabled = !data.parent;
  pickerList.replaceChildren();
  for (const name of data.dirs) {
    const li = el("li");
    const b = el("button", "", name);
    b.type = "button";
    b.addEventListener("click", () => browse(`${data.path}/${name}`).catch((err) => systemLine(err.message, true)));
    li.append(b);
    pickerList.append(li);
  }
  if (!data.dirs.length) pickerList.append(el("li", "empty", "No folders inside. Use this folder, or go up."));
  pickerList.scrollTop = 0;
}

function renderRecent() {
  const box = $("recent");
  box.replaceChildren();
  for (const path of recentFolders.get()) {
    if (path === cwd) continue;
    const b = el("button", "", shortPath(path));
    b.type = "button";
    b.title = `Browse ${path}`;
    b.addEventListener("click", () => browse(path).catch(() => {}));
    box.append(b);
  }
}

async function openPicker(mode = "move") {
  pickerMode = mode;
  $("pickerTitle").textContent = mode === "create" ? "Folder for the new session" : "Move this session to a folder";
  $("pickerUse").textContent = mode === "create" ? "Start here" : "Use this folder";
  $("pickerEngineRow").hidden = mode !== "create";
  $("pickerAuthRow").hidden = mode !== "create";
  if (mode === "create") {
    $("pickerEngine").value = store.get("aiweb-engine") || "pi";
    $("pickerAuthRow").hidden = $("pickerEngine").value !== "pi";
    await refreshAuth();
    renderAuthOptions($("pickerAuth"), preferredAuth());
  }
  try {
    await browse(cwd || "");
  } catch (err) {
    return systemLine(err.message, true);
  }
  renderRecent();
  picker.hidden = false;
  $("pickerUse").focus();
}

function closePicker() {
  picker.hidden = true;
}

$("folderBtn").addEventListener("click", () => activeId && openPicker("move"));
$("pickerClose").addEventListener("click", closePicker);
picker.addEventListener("click", (e) => {
  if (e.target === picker) closePicker();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !picker.hidden) closePicker();
});
$("pickerEngine").addEventListener("change", () => {
  $("pickerAuthRow").hidden = $("pickerEngine").value !== "pi";
});
$("pickerUp").addEventListener("click", () => browsing?.parent && browse(browsing.parent).catch(() => {}));
$("pickerHidden").addEventListener("change", () => browsing && browse(browsing.path).catch(() => {}));

$("pickerUse").addEventListener("click", async () => {
  const target = browsing?.path;
  if (!target) return;
  if (pickerMode === "move" && target === cwd) return closePicker();
  if (pickerMode === "move" && busy && !window.confirm("Pi is still working. Stop it and switch folders?")) return;
  const useBtn = $("pickerUse");
  useBtn.disabled = true;
  try {
    if (pickerMode === "create") {
      const engine = $("pickerEngine").value;
      const auth = $("pickerAuth").value;
      store.set("aiweb-engine", engine);
      const info = await command({ type: "aiweb_create_session", path: target, auth, engine });
      sessions = [...sessions.filter((x) => x.id !== info.id), info];
      closePicker();
      closeDrawer();
      await activate(info.id);
    } else {
      await command({ type: "aiweb_set_cwd", path: target });
      closePicker();
      loadedId = null;
      await activate(activeId);
    }
  } catch (err) {
    systemLine(err.message, true);
  } finally {
    useBtn.disabled = false;
  }
});

// ---------- sessions ----------

const drawer = $("drawer");
const scrim = $("scrim");

function openDrawer() {
  drawer.classList.add("open");
  scrim.hidden = false;
}
function closeDrawer() {
  drawer.classList.remove("open");
  scrim.hidden = true;
}
$("sessionsBtn").addEventListener("click", openDrawer);
$("drawerClose").addEventListener("click", closeDrawer);
scrim.addEventListener("click", closeDrawer);

// Android app only: machine picker and notification settings (window.AIWebApp comes from the app's WebView).
if (window.AIWebApp) {
  if (window.AIWebApp.openMachines) { // older app builds lack the picker
    $("appMachine").hidden = false;
    $("appMachine").textContent = `Machine: ${window.AIWebApp.machineName()}…`;
  }
  $("appMachine").addEventListener("click", () => {
    closeDrawer();
    window.AIWebApp.openMachines();
  });
  $("appSettings").hidden = false;
  $("appSettings").addEventListener("click", () => {
    closeDrawer();
    window.AIWebApp.openSettings();
  });
}

const folderName = (path) => path.split("/").pop() || path;
const sessionLabel = (s) => s.name || folderName(s.cwd);

function onSessions(e) {
  sessions = e.sessions;
  stoppedNames = e.stopped || [];
  machineNames = e.machines || [];
  if (e.max) maxSessions = e.max;
  if (e.auth) authStatus = e.auth;
  if (!activeSession()) activeId = sessions[0]?.id ?? null;
  renderSessions();
  if (activeId !== loadedId) activate(activeId);
  else updateActiveHeader();
}

// Row buttons: rename, restart pi (pi sessions only), close.
function sessionButtons(s) {
  const button = (text, cls, title, label, action) => {
    const b = el("button", cls, text);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", `${label} ${sessionLabel(s)}`);
    b.addEventListener("click", action);
    return b;
  };
  return [
    button("✎", "close rename", "Rename this session", "Rename session", () => renameSession(s)),
    ...(s.engine === "pi" ? [button("↻", "close rename", "Restart pi (reopen this chat, loads changed extensions)", "Restart pi for session", () => restartPi(s))] : []),
    button("×", "close", "Close this session", "Close session", () => closeSession(s)),
  ];
}

function renderSessions() {
  const list = $("sessionList");
  list.replaceChildren();
  for (const s of sessions) {
    const li = el("li", `sess${s.id === activeId ? " active" : ""}`);
    const open = el("button", "open");
    open.type = "button";
    const row = el("span", "row1");
    row.append(
      el("span", `dot ${s.busy ? "busy" : s.running ? "idle" : "down"}`),
      el("span", "label", sessionLabel(s)),
      unreadPill(s.id),
      s.engine === "claude" ? el("span", "tag claude", "Claude Code") : el("span", `tag ${s.auth}`, s.auth === "subscription" ? "plan" : "API"),
    );
    open.append(row, el("span", "where", `${s.id} · ${shortPath(s.cwd)}`));
    open.addEventListener("click", () => {
      closeDrawer();
      if (s.id !== activeId) activate(s.id);
    });
    li.append(open, ...sessionButtons(s));
    list.append(li);
  }
  $("sessionCount").textContent = `${sessions.length}/${maxSessions}`;
  const busyCount = sessions.filter((s) => s.busy).length;
  const badge = $("sessionBadge");
  badge.textContent = sessions.length > 1 ? String(sessions.length) : "";
  badge.classList.toggle("busy", busyCount > 0 && !sessions.find((s) => s.id === activeId)?.busy);
  $("newSession").disabled = sessions.length >= maxSessions;
}

function updateActiveHeader() {
  const s = activeSession();
  const hasSession = Boolean(s);
  $("folderBtn").hidden = !hasSession;
  document.querySelector(".billing").hidden = !hasSession;
  $("composer").hidden = !hasSession;
  $("newChat").hidden = !hasSession;
  thinkingSelect.hidden = !hasSession || thinkingSelect.options.length < 2;
  modelSelect.hidden = !hasSession || modelSelect.options.length < 2;
  if (!s) {
    $("sessionTitle").textContent = "AIWeb";
    unreadApplyTitle();
    setStatus("down", "No session running");
    return;
  }
  setCwd(s.cwd);
  const isClaude = s.engine === "claude";
  input.placeholder = isClaude ? "Message Claude Code…" : "Message Pi…";
  $("workingText").textContent = isClaude ? "Claude Code is working…" : "Pi is working…";
  $("authSelect").hidden = isClaude;
  document.querySelector('label[for="authSelect"]').hidden = isClaude;
  $("ccNote").hidden = !isClaude;
  if (!isClaude) renderAuthOptions($("authSelect"), s.auth);
  $("authNote").textContent = isClaude || authStatus[s.auth] ? "" : "not logged in";
  describeModel();
  $("sessionTitle").textContent = sessionLabel(s);
  unreadApplyTitle();
  if (s.busy !== busy) setBusy(s.busy);
}

async function activate(id) {
  activeId = id;
  unreadClear();
  if (id) store.set("aiweb-active", id);
  loadedId = id;
  streaming = null;
  $("historyList").replaceChildren();
  renderSessions();
  updateActiveHeader();
  if (!id) {
    log.replaceChildren();
    resetStamps();
    const box = el("div", "empty-state");
    const start = el("button", "send", "Start a session");
    start.type = "button";
    start.addEventListener("click", () => openPicker("create"));
    box.append(el("div", "", "No Pi sessions are running."), start);
    log.append(box);
    return;
  }
  try {
    await refreshState();
    await loadHistory();
  } catch (err) {
    if (loadedId === id) setStatus("down", err.message);
  }
}

// The name shows in the list and is how other sessions can address this one.
async function renameSession(s) {
  const name = window.prompt("Session name", s.name || "");
  const clean = (name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean || clean === s.name) return;
  try {
    await command({ type: "set_session_name", name: clean, keep: true, session: s.id });
  } catch (err) {
    systemLine(err.message, true);
  }
}

// New pi process on the same chat; the server refuses while pi is working.
async function restartPi(s) {
  if (s.busy) return systemLine(`"${sessionLabel(s)}" is still working: wait for the reply or stop it, then restart.`, true);
  if (!window.confirm(`Restart pi for "${sessionLabel(s)}"? The chat is reopened; changed extensions load.`)) return;
  try {
    await command({ type: "aiweb_restart_pi", session: s.id });
    if (s.id === activeId) {
      loadedId = null;
      await activate(activeId);
    }
    systemLine(`Pi restarted for "${sessionLabel(s)}".`);
  } catch (err) {
    systemLine(err.message, true);
  }
}

async function closeSession(s) {
  const what = s.busy ? `"${sessionLabel(s)}" is still working. Stop it and close the session?` : `Close the session "${sessionLabel(s)}"? Its chat stays saved and can be reopened from past chats.`;
  if (!window.confirm(what)) return;
  try {
    await command({ type: "aiweb_close_session", session: s.id });
  } catch (err) {
    systemLine(err.message, true);
  }
}

$("newSession").addEventListener("click", () => openPicker("create"));

const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString();
};

$("historyBtn").addEventListener("click", async () => {
  const list = $("historyList");
  list.replaceChildren(el("li", "note", "Loading…"));
  try {
    const { chats } = await command({ type: "aiweb_history" });
    list.replaceChildren();
    if (!chats.length) list.append(el("li", "note", "No saved chats in this folder yet."));
    for (const c of chats) {
      const li = el("li");
      const b = el("button");
      b.type = "button";
      b.append(el("span", "t", c.title), el("span", "m", `${ago(c.modified)} · ${c.messages} messages${c.current ? " · open here" : c.openElsewhere ? " · open in another session" : ""}`));
      b.disabled = c.current || c.openElsewhere;
      b.addEventListener("click", async () => {
        if (busy && !window.confirm("Pi is still working in this session. Stop it and open the old chat?")) return;
        try {
          if (busy) await command({ type: "abort" });
          const r = await command({ type: "aiweb_resume", file: c.file });
          if (r?.cancelled) return systemLine("Opening the chat was cancelled by an extension.");
          closeDrawer();
          await activate(activeId);
        } catch (err) {
          systemLine(err.message, true);
        }
      });
      li.append(b);
      list.append(li);
    }
  } catch (err) {
    list.replaceChildren(el("li", "note", err.message));
  }
});

// ---------- billing ----------

// Logins can change outside AIWeb (pi auth login), so ask the server to re-check.
async function refreshAuth() {
  try {
    authStatus = await command({ type: "aiweb_check_auth" });
  } catch {
    // keep the last known status
  }
}
$("authSelect").addEventListener("focus", async () => {
  await refreshAuth();
  const s = activeSession();
  if (s) renderAuthOptions($("authSelect"), s.auth);
});

// Default for new sessions: the Claude plan; API credits only while the plan is not logged in.
function preferredAuth() {
  return authStatus.subscription ? "subscription" : "api";
}

function renderAuthOptions(select, value) {
  for (const opt of select.options) {
    const base = opt.dataset.base || (opt.dataset.base = opt.textContent);
    opt.textContent = authStatus[opt.value] ? base : `${base} (not logged in)`;
  }
  select.value = value;
}

$("authSelect").addEventListener("change", async (e) => {
  const s = activeSession();
  const auth = e.target.value;
  if (!s || auth === s.auth) return;
  if (!authStatus[auth] && !window.confirm(`${AUTH_LABEL[auth]} is not logged in, so Pi will fail to answer. Switch anyway?`)) {
    e.target.value = s.auth;
    return;
  }
  if (busy && !window.confirm("Pi is still working. Stop it and switch billing? The chat is kept.")) {
    e.target.value = s.auth;
    return;
  }
  e.target.disabled = true;
  try {
    await command({ type: "aiweb_set_auth", auth });
    loadedId = null;
    await activate(activeId);
  } catch (err) {
    systemLine(err.message, true);
    e.target.value = s.auth;
  } finally {
    e.target.disabled = false;
  }
});

