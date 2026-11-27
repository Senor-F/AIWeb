"use strict";

// ---------- helpers ----------

const $ = (id) => document.getElementById(id);
const log = $("log");
const input = $("input");
const sendBtn = $("send");
const stopBtn = $("stop");
const statusDot = $("statusDot");
const subtitle = $("subtitle");
const thinkingSelect = $("thinking");
const modelSelect = $("modelSelect");
const attachmentsEl = $("attachments");

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};

// Carry over what this browser saved before the rename from PiWeb (token, recent folders, choices).
try {
  for (const key of ["token", "recent", "active", "auth", "engine"]) {
    const before = localStorage.getItem(`piweb-${key}`);
    if (before !== null && localStorage.getItem(`aiweb-${key}`) === null) localStorage.setItem(`aiweb-${key}`, before);
    localStorage.removeItem(`piweb-${key}`);
  }
} catch {
  // storage unavailable: nothing to carry over
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Plain http on another device is not a secure context: fall back.
    const ta = el("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function copyButton(getText, label = "Copy") {
  const b = el("button", "ghost", label);
  b.type = "button";
  b.addEventListener("click", async () => {
    b.textContent = (await copyText(getText())) ? "Copied" : "Copy failed";
    setTimeout(() => (b.textContent = label), 1500);
  });
  return b;
}

// ---------- minimal, safe markdown ----------

function inline(s) {
  const codes = [];
  s = s.replace(/\u0000/g, "");
  s = s.replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[i])}</code>`);
  return s;
}

function markdown(src) {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      i++;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>` +
          rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>",
      );
      continue;
    }
    const listMatch = line.match(/^\s*([-*+]|\d+[.)])\s+/);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (m) items.push(m[2]);
        else if (lines[i].match(/^\s{2,}\S/) && items.length) items[items.length - 1] += " " + lines[i].trim();
        else break;
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${markdown(quote.join("\n"))}</blockquote>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(\s*(```|~~~|#{1,4}\s|>|[-*+]\s|\d+[.)]\s))/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}

function renderMarkdownInto(node, text) {
  node.innerHTML = markdown(text);
  for (const pre of node.querySelectorAll("pre")) {
    const b = copyButton(() => pre.querySelector("code").textContent);
    b.classList.add("copy-code");
    pre.append(b);
  }
  linkFilePaths(node);
}

// A path to a file: absolute, ~/..., ./... or a/b.ext, ending in an extension; not a URL.
const PATH_RE = /(?:~\/|\.{1,2}\/|\/)?(?:[\w.@+-]+\/)*[\w@+-][\w.@+-]*\.[A-Za-z0-9]{1,8}/g;
const isFilePath = (t) => !/^[a-z]+:\/\//i.test(t) && (t.includes("/") || /\.(png|jpe?g|gif|webp|svg|pdf|html?|md|txt|json|log|csv|mp4|webm|mp3|wav|ogg)$/i.test(t));

function fileLink(path, label = path) {
  const a = el("span", "file-link", label);
  a.title = `Open ${path}`;
  a.addEventListener("click", () => openFile(path));
  return a;
}

// Inline code that is a path becomes tappable; so do paths in plain text.
function linkFilePaths(node) {
  for (const code of node.querySelectorAll("code")) {
    if (code.closest("pre")) continue;
    const t = code.textContent.trim();
    if (/^[^\s]+$/.test(t) && t.match(PATH_RE)?.[0] === t && isFilePath(t)) {
      code.classList.add("file-link");
      code.title = `Open ${t}`;
      code.addEventListener("click", () => openFile(t));
    }
  }
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("code, pre, a, .file-link") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const tn of texts) {
    const str = tn.nodeValue;
    const parts = [];
    let last = 0;
    for (const m of str.matchAll(PATH_RE)) {
      const before = str[m.index - 1];
      if ((before && /[\w:]/.test(before)) || !isFilePath(m[0]) || !(m[0].startsWith("/") || m[0].startsWith("~/") || m[0].includes("/"))) continue;
      parts.push(document.createTextNode(str.slice(last, m.index)), fileLink(m[0]));
      last = m.index + m[0].length;
    }
    if (!parts.length) continue;
    parts.push(document.createTextNode(str.slice(last)));
    tn.replaceWith(...parts);
  }
}

// ---------- connection ----------

let token = null;
let events = null;
let busy = false;
let model = null;
let pendingImages = [];
let cwd = "";
let sessions = [];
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
  scrollToEnd(true);
}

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

// ---------- rendering ----------

const toolEls = new Map(); // toolCallId -> details element
let streaming = null; // { node, blocks: Map(contentIndex -> {kind, node, text}) }

function nearBottom() {
  return log.scrollHeight - log.scrollTop - log.clientHeight < 120;
}
function scrollToEnd(force) {
  if (force || nearBottom()) requestAnimationFrame(() => (log.scrollTop = log.scrollHeight));
}

function systemLine(text, isError) {
  const stick = nearBottom();
  log.append(el("div", `msg system${isError ? " error" : ""}`, text));
  scrollToEnd(stick);
}

function contentText(content) {
  if (typeof content === "string") return content;
  return (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
}

function renderUser(message) {
  const node = el("div", "msg user");
  node.append(document.createTextNode(contentText(message.content)));
  if (Array.isArray(message.content)) {
    for (const c of message.content) {
      if (c.type === "image") {
        const img = el("img");
        img.src = `data:${c.mimeType};base64,${c.data}`;
        img.alt = "Attached image";
        node.append(img);
      }
    }
  }
  const stamp = timeTag(message.timestamp);
  if (stamp) node.append(stamp);
  log.append(node);
  markDay(node, message.timestamp);
}

function toolSummary(name, args) {
  if (!args) return "";
  return args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.url ?? args.query ?? JSON.stringify(args);
}

const toolPath = (args) => (args && typeof (args.path ?? args.file_path) === "string" ? args.path ?? args.file_path : null);

// File tools get an "open" button in their summary line.
function setToolOpen(d, args) {
  d.querySelector(".open")?.remove();
  const path = toolPath(args);
  if (!path) return;
  const b = el("button", "ghost open", "open");
  b.type = "button";
  b.title = `Open ${path}`;
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openFile(path);
  });
  d.querySelector(".state").before(b);
}

function makeTool(id, name, args) {
  const d = el("details", "tool running");
  const s = el("summary");
  s.append(el("span", "name", name), el("span", "arg", String(toolSummary(name, args)).split("\n")[0]), el("span", "state", "…"));
  const body = el("div", "body");
  d.append(s, body);
  d.dataset.args = args ? JSON.stringify(args, null, 2) : "";
  toolEls.set(id, d);
  setToolOpen(d, args);
  fillTool(d);
  return d;
}

function fillTool(d, resultText) {
  const body = d.querySelector(".body");
  body.replaceChildren();
  if (d.dataset.args) body.append(el("div", "section", "Input"), document.createTextNode(d.dataset.args));
  if (resultText !== undefined) body.append(el("div", "section", "Result"), document.createTextNode(resultText || "(no output)"));
}

// Images a tool returned (e.g. an agent looking at a screenshot) show under the tool line.
function showToolImages(d, content) {
  const images = Array.isArray(content) ? content.filter((c) => c.type === "image" && c.data) : [];
  d.toolImages?.remove();
  d.toolImages = null;
  if (!images.length) return;
  const strip = el("div", "tool-images");
  images.forEach((img, n) => {
    const tag = el("img");
    tag.src = `data:${img.mimeType};base64,${img.data}`;
    tag.alt = `Image from ${d.querySelector(".name").textContent}`;
    tag.addEventListener("click", () => openBlob(base64Blob(img.data, img.mimeType), `${d.querySelector(".arg").textContent || "image"}${images.length > 1 ? ` (${n + 1})` : ""}`));
    strip.append(tag);
  });
  d.after(strip);
  d.toolImages = strip;
}

function setToolResult(id, content, isError) {
  const d = toolEls.get(id);
  if (!d) return;
  fillTool(d, contentText(content));
  showToolImages(d, content);
  d.className = `tool ${isError ? "error" : "done"}`;
  d.querySelector(".state").textContent = isError ? "failed" : "done";
}

function renderAssistantBody(node, message) {
  node.replaceChildren();
  for (const c of message.content || []) {
    if (c.type === "text" && c.text.trim()) {
      const t = el("div", "text");
      renderMarkdownInto(t, c.text);
      node.append(t);
    } else if (c.type === "thinking" && (c.thinking || "").trim()) {
      const d = el("details", "thinking");
      d.append(el("summary", "", "Thinking"), el("div", "body", c.thinking));
      node.append(d);
    } else if (c.type === "toolCall") {
      const existing = toolEls.get(c.id);
      if (existing) {
        existing.dataset.args = JSON.stringify(c.arguments, null, 2);
        existing.querySelector(".arg").textContent = String(toolSummary(c.name, c.arguments)).split("\n")[0];
        setToolOpen(existing, c.arguments);
        node.append(existing);
        if (existing.toolImages) existing.after(existing.toolImages);
      } else node.append(makeTool(c.id, c.name, c.arguments));
    }
  }
  if (message.stopReason === "error" && message.errorMessage) node.append(el("div", "msg system error", message.errorMessage));
  if (message.stopReason === "aborted") node.append(el("div", "msg system", "Stopped."));
  const text = contentText(message.content);
  if (text.trim() || message.usage) {
    const meta = el("div", "meta");
    const stamp = text.trim() && timeTag(message.timestamp);
    if (stamp) meta.append(stamp);
    if (message.usage?.cost?.total) meta.append(el("span", "", `$${message.usage.cost.total.toFixed(4)}`));
    if (text.trim()) meta.append(copyButton(() => text));
    if (meta.childElementCount) node.append(meta);
  }
}

function renderMessage(message) {
  if (message.role === "user") renderUser(message);
  else if (message.role === "assistant") {
    const node = el("div", "msg assistant");
    log.append(node);
    markDay(node, message.timestamp);
    renderAssistantBody(node, message);
  } else if (message.role === "toolResult") {
    setToolResult(message.toolCallId, message.content, message.isError);
  }
}

// Streaming: build blocks as deltas arrive; message_end replaces them with the final message.
let renderQueued = false;
function queueStreamRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (!streaming) return;
    const stick = nearBottom();
    for (const b of streaming.blocks.values()) {
      if (b.kind === "text") renderMarkdownInto(b.node, b.text);
      else if (b.kind === "thinking") b.node.querySelector(".body").textContent = b.text;
    }
    scrollToEnd(stick);
  });
}

function onAssistantUpdate(ev) {
  if (!streaming) return;
  const i = ev.contentIndex;
  const blocks = streaming.blocks;
  switch (ev.type) {
    case "text_start": {
      const node = el("div", "text");
      blocks.set(i, { kind: "text", node, text: "" });
      streaming.node.append(node);
      break;
    }
    case "thinking_start": {
      const node = el("details", "thinking");
      node.append(el("summary", "", "Thinking…"), el("div", "body"));
      blocks.set(i, { kind: "thinking", node, text: "" });
      streaming.node.append(node);
      break;
    }
    case "text_delta":
    case "thinking_delta": {
      const b = blocks.get(i);
      if (b) {
        b.text += ev.delta;
        queueStreamRender();
      }
      break;
    }
    case "toolcall_start": {
      const node = makeTool(ev.id, ev.toolName, null);
      blocks.set(i, { kind: "tool", node });
      streaming.node.append(node);
      scrollToEnd();
      break;
    }
    case "toolcall_end": {
      const d = toolEls.get(ev.toolCall.id);
      if (d) {
        d.dataset.args = JSON.stringify(ev.toolCall.arguments, null, 2);
        d.querySelector(".arg").textContent = String(toolSummary(ev.toolCall.name, ev.toolCall.arguments)).split("\n")[0];
        setToolOpen(d, ev.toolCall.arguments);
        fillTool(d);
      }
      break;
    }
  }
}

function handleEvent(e) {
  if (e.type === "aiweb_sessions") return onSessions(e);
  if (e.sid !== activeId) return; // other sessions only update the list (via aiweb_sessions)
  switch (e.type) {
    case "aiweb_status":
      if (e.status === "pi_exited") setStatus("down", "Pi stopped; restarting…");
      if (e.status === "pi_started" && loadedId === activeId) {
        loadedId = null;
        setTimeout(() => activate(activeId), 1000);
      }
      break;
    case "agent_start":
      setBusy(true);
      break;
    case "agent_settled":
      setBusy(false);
      describeModel();
      break;
    case "message_start":
      if (e.message.role === "user") {
        const stick = nearBottom();
        renderUser(e.message);
        scrollToEnd(stick || true);
      } else if (e.message.role === "assistant") {
        const node = el("div", "msg assistant");
        log.append(node);
        markDay(node, e.message.timestamp);
        streaming = { node, blocks: new Map() };
      }
      break;
    case "message_update":
      if (e.assistantMessageEvent) onAssistantUpdate(e.assistantMessageEvent);
      break;
    case "message_end":
      if (e.message.role === "assistant") {
        const stick = nearBottom();
        if (!streaming) {
          streaming = { node: el("div", "msg assistant"), blocks: new Map() };
          log.append(streaming.node);
        }
        renderAssistantBody(streaming.node, e.message);
        streaming = null;
        scrollToEnd(stick);
      } else if (e.message.role === "toolResult") {
        setToolResult(e.message.toolCallId, e.message.content, e.message.isError);
      }
      break;
    case "tool_execution_start": {
      const d = toolEls.get(e.toolCallId);
      if (d) d.querySelector(".state").textContent = "running";
      break;
    }
    case "tool_execution_end":
      setToolResult(e.toolCallId, e.result?.content, e.isError);
      break;
    case "queue_update": {
      const n = (e.steering?.length || 0) + (e.followUp?.length || 0);
      $("hint").textContent = n ? `${n} message${n > 1 ? "s" : ""} queued for Pi` : "Enter to send · Shift+Enter for a new line";
      break;
    }
    case "compaction_start":
      systemLine("Compacting the conversation to save context…");
      break;
    case "compaction_end":
      systemLine(e.aborted ? "Compaction stopped." : "Conversation compacted.");
      break;
    case "auto_retry_start":
      systemLine(`Provider error, retrying${e.attempt ? ` (attempt ${e.attempt})` : ""}…`);
      break;
    case "thinking_level_changed":
      thinkingSelect.value = e.level;
      break;
    case "aiweb_notice":
      systemLine(e.text, e.error);
      break;
    case "extension_error":
      systemLine(`Extension error: ${e.error}`, true);
      break;
    case "extension_ui_request":
      handleUiRequest(e);
      break;
  }
}

function handleUiRequest(r) {
  const reply = (fields) => command({ type: "extension_ui_response", id: r.id, ...fields }).catch(() => {});
  switch (r.method) {
    case "notify":
      systemLine(r.message, r.notifyType === "error");
      break;
    case "confirm":
      reply({ confirmed: window.confirm([r.title, r.message].filter(Boolean).join("\n\n")) });
      break;
    case "select": {
      const list = r.options.map((o, n) => `${n + 1}. ${o}`).join("\n");
      const answer = window.prompt(`${r.title}\n\n${list}\n\nType a number:`);
      const choice = r.options[Number(answer) - 1];
      reply(choice === undefined ? { cancelled: true } : { value: choice });
      break;
    }
    case "input":
    case "editor": {
      const value = window.prompt(r.title, r.prefill || r.placeholder || "");
      reply(value === null ? { cancelled: true } : { value });
      break;
    }
    case "set_editor_text":
      input.value = r.text || "";
      autosize();
      break;
  }
}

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
      if (engine === "pi") store.set("aiweb-auth", auth);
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

const folderName = (path) => path.split("/").pop() || path;
const sessionLabel = (s) => s.name || folderName(s.cwd);

function onSessions(e) {
  sessions = e.sessions;
  if (e.max) maxSessions = e.max;
  if (e.auth) authStatus = e.auth;
  if (!activeSession()) activeId = sessions[0]?.id ?? null;
  renderSessions();
  if (activeId !== loadedId) activate(activeId);
  else updateActiveHeader();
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
      s.engine === "claude" ? el("span", "tag claude", "Claude Code") : el("span", `tag ${s.auth}`, s.auth === "subscription" ? "plan" : "API"),
    );
    open.append(row, el("span", "where", `${s.id} · ${shortPath(s.cwd)}`));
    open.addEventListener("click", () => {
      closeDrawer();
      if (s.id !== activeId) activate(s.id);
    });
    const rename = el("button", "close rename", "✎");
    rename.type = "button";
    rename.title = "Rename this session";
    rename.setAttribute("aria-label", `Rename session ${sessionLabel(s)}`);
    rename.addEventListener("click", () => renameSession(s));
    const close = el("button", "close", "×");
    close.type = "button";
    close.title = "Close this session";
    close.setAttribute("aria-label", `Close session ${sessionLabel(s)}`);
    close.addEventListener("click", () => closeSession(s));
    li.append(open, rename, close);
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
    document.title = "AIWeb";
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
  document.title = `${sessionLabel(s)} · AIWeb`;
  if (s.busy !== busy) setBusy(s.busy);
}

async function activate(id) {
  activeId = id;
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
    await command({ type: "set_session_name", name: clean, session: s.id });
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

// Default for new sessions: last choice on this device, else whichever login works (plan first).
function preferredAuth() {
  const saved = store.get("aiweb-auth");
  if (saved && authStatus[saved]) return saved;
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
    store.set("aiweb-auth", auth);
    loadedId = null;
    await activate(activeId);
  } catch (err) {
    systemLine(err.message, true);
    e.target.value = s.auth;
  } finally {
    e.target.disabled = false;
  }
});

// ---------- file viewer ----------

const viewer = $("viewer");
const viewerBody = $("viewerBody");
let viewerUrl = null;
let viewerFile = null; // { blob, name, path } of what the viewer shows

const humanSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function base64Blob(data, type) {
  const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
  return new Blob([bytes], { type });
}

function closeViewer() {
  viewer.hidden = true;
  viewerBody.replaceChildren();
  $("viewerModes").replaceChildren();
  if (viewerUrl) URL.revokeObjectURL(viewerUrl);
  viewerUrl = null;
  viewerFile = null;
}
$("viewerClose").addEventListener("click", closeViewer);
// A tap on the empty area around the picture (or other content) closes the viewer too.
viewerBody.addEventListener("click", (e) => {
  if (e.target === viewerBody) closeViewer();
});

const TYPE_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/bmp": ".bmp", "image/avif": ".avif", "image/svg+xml": ".svg" };

// File name to save under, with an extension the phone's gallery recognises.
function saveName(name, type) {
  const base = (name.split("/").pop() || "file").replace(/[\\/:*?"<>|]/g, "_");
  return /\.\w{1,5}$/.test(base) || !TYPE_EXT[type] ? base : base + TYPE_EXT[type];
}

// Download through a short-lived server link answered as an attachment: phones save that to
// Downloads/Files, where a blob link often does nothing.
$("viewerDownload").addEventListener("click", async (e) => {
  if (!viewerFile) return;
  const { blob, name, path } = viewerFile;
  e.target.disabled = true;
  try {
    const res = path
      ? await fetch(`download?${new URLSearchParams({ path, base: cwd })}`, { method: "POST", headers: { "X-AIWeb-Token": token } })
      : await fetch("download", {
          method: "POST",
          headers: { "X-AIWeb-Token": token, "Content-Type": blob.type || "application/octet-stream", "X-File-Name": encodeURIComponent(saveName(name, blob.type)) },
          body: blob,
        });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    const a = el("a");
    a.href = data.url;
    a.download = saveName(name, blob.type);
    document.body.append(a);
    a.click();
    a.remove();
  } catch (err) {
    systemLine(`Download failed: ${err.message}`, true);
  } finally {
    e.target.disabled = false;
  }
});

// Share sheet (save to Photos, send to another app or device). Browsers offer it only on HTTPS or localhost.
function shareableFile() {
  if (!viewerFile || !navigator.canShare) return null;
  const file = new File([viewerFile.blob], saveName(viewerFile.name, viewerFile.blob.type), { type: viewerFile.blob.type });
  return navigator.canShare({ files: [file] }) ? file : null;
}
$("viewerShare").addEventListener("click", async () => {
  const file = shareableFile();
  if (!file) return;
  try {
    await navigator.share({ files: [file], title: file.name });
  } catch (err) {
    if (err.name !== "AbortError") systemLine(`Share failed: ${err.message}`, true);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !viewer.hidden) closeViewer();
});

function setModes(modes) {
  const box = $("viewerModes");
  box.replaceChildren();
  if (modes.length < 2) return modes[0]?.show();
  const buttons = modes.map((m) => {
    const b = el("button", "ghost", m.label);
    b.type = "button";
    b.addEventListener("click", () => {
      buttons.forEach((x) => x.classList.toggle("on", x === b));
      m.show();
    });
    return b;
  });
  box.append(...buttons);
  buttons[0].click();
}

async function showText(blob) {
  const limit = 1024 * 1024;
  const text = await blob.slice(0, limit).text();
  const pre = el("pre", "", text + (blob.size > limit ? `\n\n… (first ${humanSize(limit)} of ${humanSize(blob.size)} shown; use Download for all)` : ""));
  viewerBody.replaceChildren(pre);
}

// Show any blob: images, HTML (scripts off), PDF, audio/video, text; otherwise offer the download.
// `path` is set when the blob is a file on the server, so Download need not upload it again.
async function openBlob(blob, name, info = "", path = null) {
  closeViewer();
  viewerUrl = URL.createObjectURL(blob);
  viewerFile = { blob, name, path };
  $("viewerName").textContent = name.split("/").pop() || name;
  $("viewerInfo").textContent = [info, humanSize(blob.size)].filter(Boolean).join(" · ");
  $("viewerShare").hidden = !shareableFile();
  viewer.hidden = false;
  const type = blob.type;
  if (type.startsWith("image/")) {
    const img = el("img");
    img.src = viewerUrl;
    img.alt = name;
    img.addEventListener("click", () => img.classList.toggle("actual"));
    viewerBody.replaceChildren(img);
  } else if (type === "text/html") {
    setModes([
      {
        label: "Page",
        show: () => {
          const frame = el("iframe");
          frame.setAttribute("sandbox", ""); // no scripts, no access to AIWeb
          frame.title = name;
          frame.src = viewerUrl;
          viewerBody.replaceChildren(frame);
        },
      },
      { label: "Source", show: () => showText(blob) },
    ]);
  } else if (type === "application/pdf") {
    const frame = el("iframe");
    frame.title = name;
    frame.src = viewerUrl;
    viewerBody.replaceChildren(frame);
  } else if (type.startsWith("video/") || type.startsWith("audio/")) {
    const media = el(type.startsWith("video/") ? "video" : "audio");
    media.controls = true;
    media.src = viewerUrl;
    viewerBody.replaceChildren(media);
  } else {
    // Unknown type: show it as text if it looks like text.
    const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
    const binary = head.some((b) => b === 0);
    if (!binary) await showText(blob);
    else viewerBody.replaceChildren(el("div", "vnote", "No preview for this kind of file. Use Download to save it."));
  }
}

async function openFile(path) {
  try {
    const res = await fetch(`file?${new URLSearchParams({ path, base: cwd })}`, { headers: { "X-AIWeb-Token": token } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`${path}: ${err.error || res.statusText}`);
    }
    const full = decodeURIComponent(res.headers.get("X-File-Path") || path);
    await openBlob(await res.blob(), full, shortPath(full.split("/").slice(0, -1).join("/") || "/"), full);
  } catch (err) {
    systemLine(err.message, true);
  }
}

// ---------- files panel ----------

const filesSheet = $("filesSheet");
let filesAt = null;

async function listFiles(path) {
  const params = new URLSearchParams({ path });
  if ($("filesHidden").checked) params.set("hidden", "1");
  const res = await fetch(`files?${params}`, { headers: { "X-AIWeb-Token": token } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Cannot open folder");
  filesAt = data;
  $("filesPath").textContent = shortPath(data.path);
  $("filesUp").disabled = !data.parent;
  const list = $("filesList");
  list.replaceChildren();
  for (const d of data.dirs) {
    const li = el("li", "dir");
    const b = el("button");
    b.type = "button";
    b.append(el("span", "fname", d.name));
    b.addEventListener("click", () => listFiles(`${data.path}/${d.name}`).catch((err) => systemLine(err.message, true)));
    li.append(b);
    list.append(li);
  }
  for (const f of data.files) {
    const li = el("li");
    const b = el("button");
    b.type = "button";
    b.append(el("span", "fname", f.name), el("span", "fmeta", `${humanSize(f.size)} · ${ago(f.modified)}`));
    b.addEventListener("click", () => openFile(`${data.path}/${f.name}`));
    li.append(b);
    list.append(li);
  }
  if (!data.dirs.length && !data.files.length) list.append(el("li", "empty", "This folder is empty."));
  $("filesCount").textContent = `${data.dirs.length} folders · ${data.files.length} files`;
  list.scrollTop = 0;
}

$("filesBtn").addEventListener("click", async () => {
  try {
    await listFiles(cwd);
    filesSheet.hidden = false;
  } catch (err) {
    systemLine(err.message, true);
  }
});
$("filesClose").addEventListener("click", () => (filesSheet.hidden = true));
filesSheet.addEventListener("click", (e) => {
  if (e.target === filesSheet) filesSheet.hidden = true;
});
$("filesUp").addEventListener("click", () => filesAt?.parent && listFiles(filesAt.parent).catch(() => {}));
$("filesHidden").addEventListener("change", () => filesAt && listFiles(filesAt.path).catch(() => {}));

// ---------- composer ----------

function autosize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}
input.addEventListener("input", autosize);

const touch = matchMedia("(pointer: coarse)").matches;
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !touch && !e.isComposing) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});

// Wait until the active session reports idle (Claude Code's stop returns before it settles).
async function waitIdle(ms = 15000) {
  const end = Date.now() + ms;
  while (busy && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
}

// now=false: send, or steer if Pi is busy. now=true: stop the current work first, then send.
async function sendMessage(now) {
  let message = input.value.trim();
  if (!message && !pendingImages.length) return;
  const cmd = { type: "prompt", message };
  if (pendingImages.length) cmd.images = pendingImages.map(({ data, mimeType }) => ({ type: "image", data, mimeType }));
  sendBtn.disabled = true;
  $("sendNow").disabled = true;
  try {
    if (now && busy) {
      // Earlier queued messages go first, so nothing typed is lost.
      const queued = await command({ type: "clear_queue" });
      const earlier = [...(queued?.steering || []), ...(queued?.followUp || [])];
      if (earlier.length) cmd.message = message = [...earlier, message].filter(Boolean).join("\n\n");
      await command({ type: "abort" });
      await waitIdle();
    }
    if (busy) cmd.streamingBehavior = "steer";
    const result = await command(cmd);
    input.value = "";
    pendingImages = [];
    attachmentsEl.replaceChildren();
    autosize();
    if (result?.disposition === "started") setBusy(true);
    const current = activeSession();
    if (chatIsEmpty && message && current && !current.name) {
      chatIsEmpty = false;
      command({ type: "set_session_name", name: message.replace(/\s+/g, " ").slice(0, 48) }).catch(() => {});
    }
  } catch (err) {
    const s = activeSession();
    if (/No API key found/.test(err.message) && s?.engine === "pi") {
      systemLine(
        s.auth === "subscription"
          ? "Claude plan is not logged in. In a terminal run: PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic, or switch Billing to API credits."
          : "API credits are not set up. In a terminal run: pi auth login anthropic --api-key, or switch Billing to Claude plan.",
        true,
      );
    } else systemLine(err.message, true);
  } finally {
    sendBtn.disabled = false;
    $("sendNow").disabled = false;
    input.focus();
  }
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  sendMessage(false);
});
$("sendNow").addEventListener("click", () => sendMessage(true));

stopBtn.addEventListener("click", async () => {
  stopBtn.disabled = true;
  try {
    const queued = await command({ type: "clear_queue" });
    const restored = [...(queued?.steering || []), ...(queued?.followUp || [])].join("\n");
    if (restored) {
      input.value = restored + (input.value ? `\n${input.value}` : "");
      autosize();
    }
    await command({ type: "abort" });
  } catch (err) {
    systemLine(err.message, true);
  } finally {
    stopBtn.disabled = false;
  }
});

$("newChat").addEventListener("click", async () => {
  if (busy && !window.confirm("Pi is still working. Stop and start a new chat?")) return;
  try {
    if (busy) await command({ type: "abort" });
    const r = await command({ type: "new_session" });
    if (r?.cancelled) return systemLine("New chat was cancelled by an extension.");
    await refreshState();
    await loadHistory();
  } catch (err) {
    systemLine(err.message, true);
  }
});

modelSelect.addEventListener("change", async () => {
  const key = modelSelect.value;
  const cut = key.indexOf("/");
  try {
    await command({ type: "set_model", provider: key.slice(0, cut), modelId: key.slice(cut + 1) });
    await refreshState(); // name and thinking levels follow the model
  } catch (err) {
    systemLine(err.message, true);
    if (model) modelSelect.value = modelKey(model);
  }
});

thinkingSelect.addEventListener("change", () => {
  command({ type: "set_thinking_level", level: thinkingSelect.value }).catch((err) => systemLine(err.message, true));
});

function addImages(files) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = () => {
      const [, data] = String(reader.result).split(",");
      const item = { data, mimeType: file.type };
      pendingImages.push(item);
      const thumb = el("div", "thumb");
      const img = el("img");
      img.src = reader.result;
      img.alt = file.name;
      const remove = el("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove image");
      remove.addEventListener("click", () => {
        pendingImages = pendingImages.filter((p) => p !== item);
        thumb.remove();
      });
      thumb.append(img, remove);
      attachmentsEl.append(thumb);
    };
    reader.readAsDataURL(file);
  }
}
$("fileInput").addEventListener("change", (e) => {
  addFiles(e.target.files);
  e.target.value = "";
});
input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});

// ---------- start ----------

token = readToken();
if (token) connect();
else showGate();
