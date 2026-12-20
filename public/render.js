"use strict";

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

// pi retries some provider errors (connection resets, overload) by itself: the failed attempt's red line is folded
// into one grey note. Errors that end the turn stay red. Retried attempts are left out of get_messages, so a
// reloaded chat never shows them.
function retryNote(e) {
  const red = [...log.querySelectorAll(".msg.system.error")].pop();
  if (red && red.textContent === e.errorMessage) {
    const node = red.parentElement;
    red.remove();
    if (node !== log && node.classList.contains("assistant") && !node.childElementCount) node.remove();
  }
  const err = e.errorMessage || "";
  const what = /ECONNRESET|connection error|socket hang up|ETIMEDOUT|terminated/i.test(err) ? "Connection reset"
    : /overloaded|\b529\b/i.test(err) ? "Provider overloaded"
    : /\b429\b|rate.?limit/i.test(err) ? "Rate limited" : "Provider error";
  const attempt = e.attempt ? ` (attempt ${e.attempt}${e.maxAttempts ? ` of ${e.maxAttempts}` : ""})` : "";
  systemLine(`${what}, retrying${attempt}…`);
  if (err) log.lastElementChild.title = err;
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
    if (text.trim() && canSpeak()) meta.append(speakButton(() => text));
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

// Typed /command results (slash-commands.mjs). One that changed the chat reloads it and is shown
// again after any reload in the next 20 s (pi's own restart notice also reloads).
const recentResults = new Map(); // sid -> { line, error, at }
function commandResult(e) {
  const line = e.error || e.text || `/${e.command} done.`;
  if (!e.reload) return systemLine(line, Boolean(e.error));
  recentResults.set(e.sid, { line, error: Boolean(e.error), at: Date.now() });
  loadedId = null;
  activate(activeId);
}
function replayCommandResult() {
  const r = recentResults.get(activeId);
  if (r && Date.now() - r.at < 20000) systemLine(r.line, r.error);
}

function handleEvent(e) {
  notifyEvent(e); // before the active-session filter: other sessions notify too
  if (e.type === "aiweb_ui_closed") return askDrop(e.id);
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
      retryNote(e);
      break;
    case "thinking_level_changed":
      thinkingSelect.value = e.level;
      break;
    case "aiweb_notice":
      systemLine(e.text, e.error);
      break;
    case "aiweb_command_result":
      commandResult(e);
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
  // Pinned to the asking session: the user may switch sessions before answering.
  const reply = (fields) => command({ type: "extension_ui_response", id: r.id, ...(r.sid ? { session: r.sid } : {}), ...fields }).catch(() => {});
  switch (r.method) {
    case "notify":
      systemLine(r.message, r.notifyType === "error");
      break;
    case "confirm":
    case "select":
    case "input":
    case "editor":
      askShow(r, reply);
      break;
    case "set_editor_text":
      input.value = r.text || "";
      autosize();
      break;
  }
}

