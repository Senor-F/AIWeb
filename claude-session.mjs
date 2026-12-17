// A AIWeb session backed by Claude Code (`claude -p` with stream-json in and out).
// It translates Claude Code's stream into the pi-style events and commands the page already uses.

import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { ClaudeAsks } from "./claude-asks.mjs";
import { ClaudeUsage } from "./claude-usage.mjs";
import { AIWEB_MCP, agentUrl } from "./config.mjs";
import { applySticky } from "./names.mjs";
import { spawnTool } from "./spawn-util.mjs";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const ok = (data) => ({ type: "response", success: true, data });
const fail = (error) => ({ type: "response", success: false, error });

// Claude Code keeps each folder's chats in ~/.claude/projects/<folder with non-alphanumerics as "-">.
const projectDir = (cwd) => join(CLAUDE_DIR, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

const textOf = (content) =>
  typeof content === "string" ? content : (content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

// Claude Code content block -> pi content block.
function toPiBlock(block) {
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "thinking") return { type: "thinking", thinking: block.thinking || "" };
  if (block.type === "tool_use") return { type: "toolCall", id: block.id, name: block.name, arguments: block.input || {} };
  return null;
}

// Text or image content (prompts and tool results) -> pi content.
function toPiContent(c) {
  if (c.type === "text") return { type: "text", text: c.text };
  if (c.type === "image" && c.source?.type === "base64") return { type: "image", data: c.source.data, mimeType: c.source.media_type };
  return null;
}

// A user line in Claude Code's transcript is either a typed prompt or tool results.
function userEntryToMessages(message) {
  const content = message.content;
  if (typeof content === "string") {
    if (content.startsWith("<command-") || content.startsWith("<local-command")) return [];
    return [{ role: "user", content }];
  }
  const out = [];
  const results = (content || []).filter((c) => c.type === "tool_result");
  for (const r of results) {
    const parts = typeof r.content === "string" ? [{ type: "text", text: r.content }] : (r.content || []).map(toPiContent).filter(Boolean);
    out.push({ role: "toolResult", toolCallId: r.tool_use_id, content: parts, isError: Boolean(r.is_error) });
  }
  if (!results.length) {
    const parts = (content || []).map(toPiContent).filter(Boolean);
    if (parts.length) out.push({ role: "user", content: parts });
  }
  return out;
}

// Read a saved Claude Code chat into pi-style messages plus its title.
function readTranscript(file) {
  const messages = [];
  let title = "";
  let firstPrompt = "";
  let lastAssistant = null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "ai-title" && entry.aiTitle) title = entry.aiTitle;
    if (entry.type === "custom-title" && entry.customTitle) title = entry.customTitle;
    if (entry.isSidechain || entry.isMeta || !entry.message) continue;
    const timestamp = Date.parse(entry.timestamp) || undefined;
    if (entry.type === "user") {
      for (const m of userEntryToMessages(entry.message)) {
        if (m.role === "user" && !firstPrompt) firstPrompt = textOf(m.content);
        messages.push({ ...m, timestamp });
      }
      lastAssistant = null;
    } else if (entry.type === "assistant") {
      const blocks = (entry.message.content || []).map(toPiBlock).filter(Boolean);
      // Claude Code writes one line per content block; join lines of the same API message.
      if (lastAssistant && lastAssistant.id === entry.message.id) lastAssistant.content.push(...blocks);
      else {
        lastAssistant = { role: "assistant", id: entry.message.id, content: blocks, stopReason: "stop", timestamp };
        messages.push(lastAssistant);
      }
    }
  }
  return { messages, title: title || firstPrompt.replace(/\s+/g, " ").trim().slice(0, 90) || "(empty chat)" };
}

export class ClaudeSession {
  // hooks: { broadcast(record), publish(), isShuttingDown(), log(text), turnEnded(session, {aborted}), gone(session, why) }
  constructor(cwd, hooks, settings) {
    this.engine = "claude";
    this.id = randomUUID().slice(0, 8);
    this.cwd = cwd;
    this.auth = "claude-code";
    this.name = "";
    this.busy = false;
    this.created = Date.now();
    this.child = null;
    this.buffer = Buffer.alloc(0);
    this.restartTimer = null;
    this.closing = false;
    this.hooks = hooks;
    this.asks = new ClaudeAsks((record) => this.emit(record)); // guard hook confirms (POST /agent confirm)
    this.promptsInFlight = 0; // prompts sent and not yet answered by a result
    this.agentKey = randomBytes(24).toString("base64url"); // for the aiweb MCP tools (agent-api.mjs)
    this.sentMessages = []; // send times, for the message limit
    this.settings = settings; // { claude, permissionMode, model }
    this.sessionId = null; // Claude Code's own id, known after init
    this.resumeId = null; // chat to reopen on the next start
    this.model = ""; // resolved model id, as Claude Code reports it
    this.models = null; // models Claude Code offers (from its initialize response)
    this.modelsReady = Promise.resolve();
    this.controls = new Map(); // control request id -> { done, timer }
    this.messages = []; // pi-style transcript for get_messages
    this.current = null; // assistant message being streamed
    this.warnedLimit = false;
    this.usage = new ClaudeUsage();
  }

  info() {
    return { id: this.id, engine: this.engine, cwd: this.cwd, auth: this.auth, name: this.name, busy: this.busy, running: Boolean(this.child), created: this.created };
  }

  emit(record) {
    this.hooks.broadcast({ ...record, sid: this.id });
  }

  setBusy(value) {
    if (this.busy === value) return;
    this.busy = value;
    if (!value) this.asks.closeAll(); // the hook that asked is gone with the turn
    this.emit({ type: value ? "agent_start" : "agent_settled", aborted: false });
    this.hooks.publish();
  }

  start() {
    this.restartTimer = null;
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
    args.push("--permission-mode", this.settings.permissionMode, "--permission-prompts", "none");
    if (this.settings.model) args.push("--model", this.settings.model);
    if (this.resumeId) args.push("--resume", this.resumeId);
    // The aiweb_* tools, as for pi; the key reaches the MCP server through the environment, not the command line.
    const mcp = { mcpServers: { aiweb: { command: process.execPath, args: [AIWEB_MCP] } } };
    args.push(`--mcp-config=${JSON.stringify(mcp)}`, "--allowedTools=mcp__aiweb");
    const env = { ...process.env, AIWEB_AGENT_URL: agentUrl(), AIWEB_AGENT_KEY: this.agentKey };
    const child = spawnTool(this.settings.claude, args, { cwd: this.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.buffer = Buffer.alloc(0);
    this.current = null;
    this.usage.reset();
    this.hooks.log(`[${this.id}] claude started (pid ${child.pid}) in ${this.cwd}${this.resumeId ? ` resuming ${this.resumeId}` : ""}`);

    child.stdout.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      let nl;
      while ((nl = this.buffer.indexOf(0x0a)) !== -1) {
        const line = this.buffer.subarray(0, nl).toString("utf8").replace(/\r$/, "");
        this.buffer = this.buffer.subarray(nl + 1);
        if (line) this.onRecord(line);
      }
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[${this.id}] ${chunk}`));
    child.on("error", (err) => this.hooks.log(`[${this.id}] claude failed to start: ${err.message}`));
    child.on("exit", (code, signal) => {
      this.hooks.log(`[${this.id}] claude exited (code ${code}, signal ${signal})`);
      if (this.child === child) this.child = null;
      for (const [id, waiting] of this.controls) {
        clearTimeout(waiting.timer);
        waiting.done(fail("Claude Code exited"));
        this.controls.delete(id);
      }
      if (this.busy) this.setBusy(false);
      this.promptsInFlight = 0;
      this.hooks.gone(this, "exited");
      if (!this.hooks.isShuttingDown() && !this.closing) {
        this.emit({ type: "aiweb_status", status: "pi_exited", code, signal });
        // Come back in the same chat.
        if (this.sessionId) this.resumeId = this.sessionId;
        this.restartTimer = setTimeout(() => this.start(), 2000);
      }
      this.hooks.publish();
    });
    this.emit({ type: "aiweb_status", status: "pi_started", cwd: this.cwd });
    this.hooks.publish();
    if (!this.models) {
      this.modelsReady = this.control({ subtype: "initialize" }).then((r) => {
        if (r.success) this.models = r.data?.models || null;
      });
    }
  }

  // Send a control request and wait for Claude Code's control_response.
  control(request) {
    if (!this.child) return Promise.resolve(fail("Claude Code is not running"));
    const id = randomUUID();
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.controls.delete(id);
        done(fail(`Claude Code did not answer ${request.subtype}`));
      }, 30000);
      this.controls.set(id, { done, timer });
      this.writeLine({ type: "control_request", request_id: id, request });
    });
  }

  onControlResponse(response) {
    const waiting = this.controls.get(response?.request_id);
    if (!waiting) return;
    this.controls.delete(response.request_id);
    clearTimeout(waiting.timer);
    waiting.done(response.subtype === "success" ? ok(response.response) : fail(response.error || "Claude Code refused the request"));
  }

  async setModel(choice) {
    if (typeof choice !== "string" || !/^[\w.\[\]-]{1,80}$/.test(choice)) return fail("Bad model");
    const r = await this.control({ subtype: "set_model", model: choice });
    if (!r.success) return r;
    // Keep the choice for restarts and resumed chats.
    this.settings.model = choice === "default" ? "" : choice;
    this.model = r.data?.model || this.model;
    return ok(this.modelInfo());
  }

  modelInfo() {
    const choice = this.settings.model || "default";
    const known = (this.models || []).find((m) => m.value === choice);
    const shown = this.model || known?.resolvedModel || (choice === "default" ? "" : choice);
    return { provider: "claude-code", id: choice, name: shown ? `Claude Code · ${shown}` : "Claude Code" };
  }

  onRecord(line) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      return;
    }
    switch (r.type) {
      case "system":
        if (r.subtype === "init") {
          this.sessionId = r.session_id;
          this.model = r.model || this.model;
        }
        break;
      case "stream_event":
        this.onStreamEvent(r.event, r.parent_tool_use_id);
        break;
      case "assistant":
        this.onAssistant(r);
        break;
      case "user":
        if (r.parent_tool_use_id) break; // inside a subagent
        for (const m of userEntryToMessages(r.message)) {
          if (m.role !== "toolResult") continue; // our own prompts are recorded when sent
          this.messages.push(m);
          this.emit({ type: "tool_execution_end", toolCallId: m.toolCallId, result: { content: m.content }, isError: m.isError });
          this.emit({ type: "message_end", message: m });
        }
        break;
      case "result":
        this.usage.onResult(r, { sessionId: this.sessionId, model: this.model, cwd: this.cwd });
        if (r.is_error && r.subtype !== "error_during_execution") {
          this.emit({ type: "aiweb_notice", error: true, text: `Claude Code: ${r.result || r.subtype || "error"}` });
        }
        this.finishCurrent(r.subtype === "error_during_execution" ? "aborted" : "stop");
        this.setBusy(false);
        this.promptsInFlight = r.subtype === "error_during_execution" ? 0 : Math.max(0, this.promptsInFlight - 1);
        if (!this.promptsInFlight) this.hooks.turnEnded(this, { aborted: r.subtype === "error_during_execution" });
        break;
      case "rate_limit_event": {
        const info = r.rate_limit_info || {};
        this.usage.onRateLimit(info);
        if (info.status && info.status !== "allowed" && !this.warnedLimit) {
          this.warnedLimit = true;
          const pct = info.utilization != null ? ` ${Math.round(info.utilization * 100)}% of the` : " near the";
          this.emit({ type: "aiweb_notice", error: info.status === "rejected", text: `Claude plan:${pct} ${String(info.rateLimitType || "usage").replace("_", "-")} limit used.` });
        }
        break;
      }
      case "control_response":
        this.onControlResponse(r.response);
        break;
    }
  }

  // Partial output for live streaming (top level only, not subagents).
  onStreamEvent(ev, parent) {
    if (!ev || parent) return;
    if (ev.type === "message_start") {
      this.setBusy(true); // also covers queued prompts that start after a result
      this.finishCurrent("stop");
      this.current = { role: "assistant", id: ev.message?.id, content: [], stopReason: "pending", timestamp: Date.now() };
      this.emit({ type: "message_start", message: { role: "assistant", content: [], timestamp: this.current.timestamp } });
    } else if (ev.type === "content_block_start" && this.current) {
      const b = ev.content_block;
      const i = ev.index;
      if (b.type === "text") this.emit({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: i } });
      else if (b.type === "thinking") this.emit({ type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: i } });
      else if (b.type === "tool_use") this.emit({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", contentIndex: i, id: b.id, toolName: b.name } });
    } else if (ev.type === "content_block_delta" && this.current) {
      const d = ev.delta;
      if (d.type === "text_delta") this.emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: ev.index, delta: d.text } });
      else if (d.type === "thinking_delta" && d.thinking) this.emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: ev.index, delta: d.thinking } });
    } else if (ev.type === "message_stop") {
      this.finishCurrent("stop");
    }
  }

  // Complete blocks arrive one per line; collect them into the current message.
  onAssistant(r) {
    if (r.parent_tool_use_id) return;
    this.usage.onAssistant(r.message?.usage);
    const blocks = (r.message?.content || []).map(toPiBlock).filter(Boolean);
    if (!this.current || this.current.id !== r.message?.id) {
      this.finishCurrent("stop");
      this.current = { role: "assistant", id: r.message?.id, content: [], stopReason: "pending", timestamp: Date.now() };
      this.emit({ type: "message_start", message: { role: "assistant", content: [], timestamp: this.current.timestamp } });
    }
    for (const b of blocks) {
      this.current.content.push(b);
      if (b.type === "toolCall") {
        this.emit({ type: "message_update", assistantMessageEvent: { type: "toolcall_end", toolCall: b } });
        this.emit({ type: "tool_execution_start", toolCallId: b.id, toolName: b.name });
      }
    }
  }

  finishCurrent(stopReason) {
    if (!this.current) return;
    const message = { ...this.current, stopReason, model: this.model };
    this.current = null;
    this.messages.push(message);
    this.emit({ type: "message_end", message });
  }

  writeLine(obj) {
    this.child.stdin.write(JSON.stringify(obj) + "\n");
  }

  async send(command) {
    switch (command.type) {
      case "prompt": {
        if (!this.child) return fail("Claude Code is not running");
        const content = [];
        for (const img of command.images || []) content.push({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.data } });
        if (command.message) content.push({ type: "text", text: command.message });
        const wasBusy = this.busy;
        const userMessage = { role: "user", content: [...(command.images || []), ...(command.message ? [{ type: "text", text: command.message }] : [])], timestamp: Date.now() };
        this.messages.push(userMessage);
        this.promptsInFlight++;
        this.setBusy(true);
        this.emit({ type: "message_start", message: userMessage });
        this.writeLine({ type: "user", message: { role: "user", content } });
        return ok({ disposition: wasBusy ? "queued" : "started" });
      }
      case "abort":
        if (this.child && this.busy) this.writeLine({ type: "control_request", request_id: randomUUID(), request: { subtype: "interrupt" } });
        return ok();
      case "clear_queue":
        return ok({ steering: [], followUp: [] });
      case "new_session":
        this.resumeId = null;
        this.sessionId = null;
        this.messages = [];
        this.name = "";
        await this.restart();
        await applySticky(this);
        return ok({ cancelled: false });
      case "get_state":
        return ok({
          model: this.modelInfo(),
          isStreaming: this.busy,
          sessionFile: this.currentFile(),
          sessionName: this.name || undefined,
          messageCount: this.messages.length,
        });
      case "get_messages":
        return ok({ messages: this.messages });
      case "get_available_models": {
        await this.modelsReady;
        const models = (this.models || []).map((m) => ({ provider: "claude-code", id: m.value, name: m.displayName || m.value, description: m.description }));
        return ok({ models });
      }
      case "set_model":
        return this.setModel(command.modelId);
      case "get_available_thinking_levels":
        return ok({ levels: ["off"] });
      case "set_session_name":
        this.name = String(command.name || "");
        this.hooks.publish();
        return ok();
      case "extension_ui_response":
        this.asks.answer(command);
        return ok();
      default:
        return fail("Not available in Claude Code sessions");
    }
  }

  openAsks() {
    return this.asks.list().map((r) => ({ ...r, sid: this.id }));
  }

  async stats() {
    return this.usage.stats(this.model);
  }

  currentFile() {
    return this.sessionId ? join(projectDir(this.cwd), `${this.sessionId}.jsonl`) : undefined;
  }

  stop() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise((done) => {
      child.once("exit", done);
      child.stdin.end();
      setTimeout(() => child.kill("SIGTERM"), 5000).unref();
    });
  }

  async restart() {
    this.closing = true;
    await this.stop();
    this.closing = false;
    this.start();
  }

  async moveTo(dir) {
    this.cwd = dir;
    this.resumeId = null;
    this.sessionId = null;
    this.messages = [];
    this.name = "";
    await this.restart();
  }

  // Saved Claude Code chats for this folder (also those started in a terminal).
  history(openFiles) {
    const dir = projectDir(this.cwd);
    let files = [];
    try {
      files = readdirSync(dir)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({ path: join(dir, f), modified: statSync(join(dir, f)).mtimeMs }))
        .sort((a, b) => b.modified - a.modified)
        .slice(0, 30);
    } catch {
      // no chats in this folder yet
    }
    const current = this.currentFile();
    const chats = [];
    for (const f of files) {
      try {
        const t = readTranscript(f.path);
        const count = t.messages.filter((m) => m.role === "user" || m.role === "assistant").length;
        if (!count) continue;
        chats.push({ file: basename(f.path), modified: f.modified, title: t.title, messages: count, current: f.path === current, openElsewhere: openFiles.has(f.path) });
      } catch {
        // unreadable: skip
      }
    }
    return ok({ chats });
  }

  async resume(file, openFiles) {
    if (typeof file !== "string" || !/^[0-9a-f-]{36}\.jsonl$/.test(file)) return fail("Bad chat file");
    const path = join(projectDir(this.cwd), file);
    if (!existsSync(path)) return fail("Chat not found");
    if (openFiles.has(path)) return fail("That chat is already open in another session.");
    const t = readTranscript(path);
    this.resumeId = file.replace(/\.jsonl$/, "");
    this.sessionId = this.resumeId;
    this.messages = t.messages;
    this.name = t.title === "(empty chat)" ? "" : t.title;
    await this.restart();
    await applySticky(this);
    return ok({ cancelled: false });
  }
}
