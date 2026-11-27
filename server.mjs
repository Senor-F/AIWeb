#!/usr/bin/env node
// AIWeb: a small browser chat for the pi coding agent.
// Runs one `pi --mode rpc` child process per session and relays them to a web page.
// Pi sessions can also list and message each other through the /agent endpoint (see pi-bridge.ts).
// No dependencies beyond Node itself.

import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeSession } from "./claude-session.mjs";
import { saveUpload } from "./uploads.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, "public");
const PI_BRIDGE = join(HERE, "pi-bridge.ts");
const MAX_BODY_BYTES = 25 * 1024 * 1024; // room for a few pasted images
const COMMAND_TIMEOUT_MS = 120_000;
const HISTORY_LIMIT = 30;
const AGENT_MESSAGE_LIMIT = 20; // messages one session may send to others ...
const AGENT_MESSAGE_WINDOW_MS = 10 * 60_000; // ... within this time, so two agents cannot loop forever
const AGENT_MESSAGE_MAX_CHARS = 100_000;
const MAX_FILE_BYTES = 200 * 1024 * 1024; // largest file the viewer will fetch
const FILE_TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".bmp": "image/bmp", ".avif": "image/avif", ".ico": "image/x-icon", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".html": "text/html", ".htm": "text/html",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4",
};
const AUTH_MODES = ["api", "subscription"];
const ENGINES = ["pi", "claude"];
const CLAUDE_PERMISSION_MODES = ["auto", "acceptEdits", "plan", "dontAsk", "bypassPermissions"];

// Pi commands the page may send to a session. Everything else is refused.
const ALLOWED_COMMANDS = new Set([
  "prompt",
  "abort",
  "clear_queue",
  "new_session",
  "get_state",
  "get_messages",
  "get_available_models",
  "set_model",
  "set_thinking_level",
  "get_available_thinking_levels",
  "get_session_stats",
  "get_commands",
  "set_session_name",
  "extension_ui_response",
]);

function parseArgs(argv) {
  const opts = {
    cwd: process.cwd(),
    root: homedir(),
    host: "127.0.0.1",
    port: 8787,
    pi: "pi",
    piArgs: [],
    max: 10,
    auth: "api",
    engine: "pi",
    claude: "claude",
    claudePermissionMode: "auto",
    claudeModel: "",
    subscriptionDir: join(homedir(), ".pi", "agent-subscription"),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--cwd") opts.cwd = next();
    else if (arg === "--root") opts.root = next();
    else if (arg === "--host") opts.host = next();
    else if (arg === "--port") opts.port = Number(next());
    else if (arg === "--max-sessions") opts.max = Number(next());
    else if (arg === "--pi") opts.pi = next();
    else if (arg === "--auth") opts.auth = next();
    else if (arg === "--subscription-dir") opts.subscriptionDir = next();
    else if (arg === "--engine") opts.engine = next();
    else if (arg === "--claude") opts.claude = next();
    else if (arg === "--claude-permission-mode") opts.claudePermissionMode = next();
    else if (arg === "--claude-model") opts.claudeModel = next();
    else if (arg === "--") {
      opts.piArgs = argv.slice(i + 1);
      break;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: aiweb [--cwd DIR] [--root DIR] [--port N] [--host ADDR] [--max-sessions N] [--auth api|subscription]\n" +
          "             [--subscription-dir DIR] [--engine pi|claude] [--claude PATH]\n" +
          "             [--claude-permission-mode MODE] [--claude-model MODEL] [--pi PATH] [-- extra pi args]\n" +
          "Serves a chat page for pi on http://HOST:PORT (default 127.0.0.1:8787).\n" +
          "The first session starts in --cwd; the page can open sessions in any folder under --root (default: home).\n" +
          "Sessions bill either pi's normal login (api) or a second pi config folder logged in with a\n" +
          "Claude subscription (subscription, default folder ~/.pi/agent-subscription).\n" +
          "Sessions can also run Claude Code itself (engine claude), with its own login and settings.\n" +
          "Claude Code permission mode defaults to auto; anything that would need approval is denied.\n" +
          "The page URL printed at start contains the access token.",
      );
      process.exit(0);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  opts.root = realpathSync(resolve(opts.root));
  opts.cwd = realpathSync(resolve(opts.cwd));
  if (!statSync(opts.cwd).isDirectory()) throw new Error(`Not a folder: ${opts.cwd}`);
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error("Bad --port");
  if (!Number.isInteger(opts.max) || opts.max < 1) throw new Error("Bad --max-sessions");
  if (!AUTH_MODES.includes(opts.auth)) throw new Error("--auth must be api or subscription");
  if (!ENGINES.includes(opts.engine)) throw new Error("--engine must be pi or claude");
  if (!CLAUDE_PERMISSION_MODES.includes(opts.claudePermissionMode)) throw new Error(`--claude-permission-mode must be one of ${CLAUDE_PERMISSION_MODES.join(", ")}`);
  opts.subscriptionDir = resolve(opts.subscriptionDir);
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const token = process.env.AIWEB_TOKEN || randomBytes(18).toString("base64url");

const ok = (data) => ({ type: "response", success: true, data });
const fail = (error) => ({ type: "response", success: false, error });

// ---------- folders ----------

// Resolve a requested folder (following links) and refuse anything outside --root.
function folderInRoot(path) {
  let real;
  try {
    real = realpathSync(resolve(opts.root, path || "."));
    if (!statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  const rel = relative(opts.root, real);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep)) ? real : null;
}

// Like folderInRoot, for a file. Relative paths resolve against `base` (the session folder).
function fileInRoot(path, base) {
  if (typeof path !== "string" || !path) return null;
  const expanded = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  let real;
  try {
    real = realpathSync(resolve(base && folderInRoot(base) ? base : opts.root, expanded));
    if (!statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  const rel = relative(opts.root, real);
  return !rel.startsWith("..") && !rel.startsWith(sep) ? real : null;
}

// Folder contents for the Files panel: folders first, then files newest first.
function listFiles(path, showHidden) {
  const dir = folderInRoot(path);
  if (!dir) return null;
  const dirs = [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!showHidden && entry.name.startsWith(".")) continue;
    try {
      const st = statSync(join(dir, entry.name)); // follows links
      if (st.isDirectory()) {
        if (folderInRoot(join(dir, entry.name))) dirs.push({ name: entry.name, modified: st.mtimeMs });
      } else if (st.isFile() && (!entry.isSymbolicLink() || fileInRoot(join(dir, entry.name)))) {
        files.push({ name: entry.name, size: st.size, modified: st.mtimeMs });
      }
    } catch {
      // broken link or no permission: skip
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  files.sort((a, b) => b.modified - a.modified);
  return { path: dir, parent: dir === opts.root ? null : dirname(dir), dirs, files };
}

function sendFile(res, file) {
  const st = statSync(file);
  if (st.size > MAX_FILE_BYTES) return send(res, 413, { error: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB` });
  const type = FILE_TYPES[extname(file).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": st.size,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    // Opened directly, HTML and SVG get no scripts and no access to this site.
    "Content-Security-Policy": "sandbox",
    "X-File-Path": encodeURIComponent(file),
  });
  createReadStream(file).pipe(res);
}

function listFolders(path, showHidden) {
  const dir = folderInRoot(path);
  if (!dir) return null;
  const dirs = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!showHidden && entry.name.startsWith(".")) continue;
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) isDir = Boolean(folderInRoot(join(dir, entry.name)));
    if (isDir) dirs.push(entry.name);
  }
  dirs.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  return { path: dir, root: opts.root, parent: dir === opts.root ? null : dirname(dir), dirs };
}

// ---------- billing: which pi config folder (and so which login) a session uses ----------

function piEnv(auth) {
  const env = { ...process.env };
  if (auth === "subscription") env.PI_CODING_AGENT_DIR = opts.subscriptionDir;
  return env;
}

// Where a session's bridge reaches this server. The key only allows listing and messaging sessions.
function agentUrl() {
  const host = opts.host === "0.0.0.0" ? "127.0.0.1" : opts.host === "::" ? "::1" : opts.host;
  return `http://${host.includes(":") ? `[${host}]` : host}:${opts.port}`;
}

// Ask pi whether each mode has a working Anthropic login. Never reads the credentials itself.
let authStatus = { api: false, subscription: false };
function checkAuth(auth) {
  if (auth === "subscription" && !existsSync(opts.subscriptionDir)) return Promise.resolve(false);
  return new Promise((done) => {
    execFile(opts.pi, ["auth", "check", "--provider", "anthropic"], { env: piEnv(auth), timeout: 30_000 }, (err, stdout) =>
      done(!err && stdout.trim() === "ready"),
    );
  });
}
async function refreshAuthStatus() {
  const [api, subscription] = await Promise.all(AUTH_MODES.map(checkAuth));
  const changed = api !== authStatus.api || subscription !== authStatus.subscription;
  authStatus = { api, subscription };
  if (changed) publishSessions();
}

// ---------- SSE clients ----------

const clients = new Set();

function broadcast(record) {
  const data = `data: ${JSON.stringify(record)}\n\n`;
  for (const res of clients) res.write(data);
}

// ---------- sessions: one pi process each ----------

const sessions = new Map(); // id -> Session
let shuttingDown = false;

class Session {
  constructor(cwd, auth) {
    this.engine = "pi";
    this.id = randomUUID().slice(0, 8);
    this.cwd = cwd;
    this.auth = auth;
    this.name = "";
    this.busy = false;
    this.created = Date.now();
    this.child = null;
    this.pending = new Map(); // command id -> { done, timer }
    this.buffer = Buffer.alloc(0);
    this.restartTimer = null;
    this.closing = false;
    this.agentKey = randomBytes(24).toString("base64url");
    this.sentMessages = []; // send times, for the message limit
  }

  info() {
    return { id: this.id, engine: this.engine, cwd: this.cwd, auth: this.auth, name: this.name, busy: this.busy, running: Boolean(this.child), created: this.created };
  }

  start() {
    this.restartTimer = null;
    const env = { ...piEnv(this.auth), AIWEB_AGENT_URL: agentUrl(), AIWEB_AGENT_KEY: this.agentKey };
    const child = spawn(opts.pi, ["--mode", "rpc", "-e", PI_BRIDGE, ...opts.piArgs], { cwd: this.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.buffer = Buffer.alloc(0);
    console.log(`[${this.id}] pi started (pid ${child.pid}, ${this.auth}) in ${this.cwd}`);

    // Split only on LF: Unicode line separators are valid inside JSON strings.
    child.stdout.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      let nl;
      while ((nl = this.buffer.indexOf(0x0a)) !== -1) {
        let line = this.buffer.subarray(0, nl).toString("utf8");
        this.buffer = this.buffer.subarray(nl + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line) this.onRecord(line);
      }
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[${this.id}] ${chunk}`));
    child.on("error", (err) => console.error(`[${this.id}] pi failed to start: ${err.message}`));
    child.on("exit", (code, signal) => {
      console.log(`[${this.id}] pi exited (code ${code}, signal ${signal})`);
      if (this.child === child) this.child = null;
      this.busy = false;
      for (const [id, { done, timer }] of this.pending) {
        clearTimeout(timer);
        done({ type: "response", id, success: false, error: "pi exited" });
      }
      this.pending.clear();
      if (!shuttingDown && !this.closing) {
        broadcast({ type: "aiweb_status", sid: this.id, status: "pi_exited", code, signal });
        this.restartTimer = setTimeout(() => this.start(), 2000);
      }
      publishSessions();
    });
    broadcast({ type: "aiweb_status", sid: this.id, status: "pi_started", cwd: this.cwd });
    publishSessions();
  }

  onRecord(line) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      return; // stdout is protocol-only; ignore anything malformed
    }
    if (record.type === "response" && record.id && this.pending.has(record.id)) {
      const { done, timer } = this.pending.get(record.id);
      clearTimeout(timer);
      this.pending.delete(record.id);
      done(record);
      return;
    }
    if (record.type === "agent_start" && !this.busy) {
      this.busy = true;
      publishSessions();
    } else if (record.type === "agent_settled" && this.busy) {
      this.busy = false;
      publishSessions();
    } else if (record.type === "session_info_changed") {
      this.name = record.name || "";
      publishSessions();
    }
    broadcast({ ...record, sid: this.id });
  }

  send(command) {
    return new Promise((done) => {
      if (!this.child) return done(fail("pi is not running"));
      // UI responses carry pi's own request id and get no reply.
      if (command.type === "extension_ui_response") {
        this.child.stdin.write(JSON.stringify(command) + "\n");
        return done(ok());
      }
      const id = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        done({ type: "response", id, success: false, error: "Timed out waiting for pi" });
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(id, { done, timer });
      this.child.stdin.write(JSON.stringify({ ...command, id }) + "\n");
    });
  }

  // Orderly shutdown: close stdin, then SIGTERM if pi takes too long.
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

  // Pi cannot change folders while running, so stop it and start a new one there.
  async moveTo(dir) {
    this.closing = true;
    await this.stop();
    this.closing = false;
    this.cwd = dir;
    this.name = "";
    this.start();
  }

  // Real path, so the same chat compares equal from either pi config folder.
  async currentFile() {
    const state = await this.send({ type: "get_state" });
    const file = state.success ? state.data?.sessionFile : undefined;
    if (!file) return undefined;
    try {
      return realpathSync(file);
    } catch {
      return join(realpathSync(dirname(file)), basename(file)); // chat not written yet
    }
  }

  async history(openFiles) {
    return listPiHistory(await this.currentFile(), openFiles);
  }

  async resume(file, openFiles) {
    const current = await this.currentFile();
    if (!current) return fail("This session is not being saved, so it cannot resume chats.");
    // Only files from this folder's own history, by plain file name.
    if (typeof file !== "string" || basename(file) !== file || !file.endsWith(".jsonl")) return fail("Bad chat file");
    const target = join(dirname(current), file);
    if (openFiles.has(target)) return fail("That chat is already open in another session.");
    const result = await this.send({ type: "switch_session", sessionPath: target });
    if (result.success) {
      const state = await this.send({ type: "get_state" });
      this.name = state.data?.sessionName || "";
      publishSessions();
    }
    return result;
  }

  // Restart with the other login, then reopen the same chat so nothing is lost.
  async changeAuth(auth) {
    const file = await this.currentFile();
    this.closing = true;
    await this.stop();
    this.closing = false;
    this.auth = auth;
    this.start();
    if (file && existsSync(file)) await this.send({ type: "switch_session", sessionPath: file });
    publishSessions();
  }
}

function sessionsRecord() {
  return { type: "aiweb_sessions", sessions: [...sessions.values()].map((s) => s.info()), max: opts.max, auth: authStatus };
}
function publishSessions() {
  broadcast(sessionsRecord());
}

const claudeHooks = {
  broadcast,
  publish: () => publishSessions(),
  isShuttingDown: () => shuttingDown,
  log: (text) => console.log(text),
};
const claudeSettings = () => ({ claude: opts.claude, permissionMode: opts.claudePermissionMode, model: opts.claudeModel });

function newSession(dir, engine, auth) {
  return engine === "claude" ? new ClaudeSession(dir, claudeHooks, claudeSettings()) : new Session(dir, auth);
}

function createSession(path, auth = opts.auth, engine = opts.engine) {
  if (sessions.size >= opts.max) return fail(`At most ${opts.max} sessions can run at once. Close one first.`);
  if (!ENGINES.includes(engine)) return fail("Unknown agent");
  if (engine === "pi" && !AUTH_MODES.includes(auth)) return fail("Unknown billing mode");
  const dir = folderInRoot(path);
  if (!dir) return fail("Folder not found or outside the allowed area");
  const session = newSession(dir, engine, auth);
  sessions.set(session.id, session);
  session.start();
  return ok(session.info());
}

async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return fail("No such session");
  session.closing = true;
  sessions.delete(id);
  await session.stop();
  publishSessions();
  return ok();
}

// ---------- messages between sessions ----------

function sessionByAgentKey(given) {
  if (typeof given !== "string") return null;
  const a = Buffer.from(given);
  for (const s of sessions.values()) {
    const b = Buffer.from(s.agentKey || "");
    if (b.length && a.length === b.length && timingSafeEqual(a, b)) return s;
  }
  return null;
}

// A target by id, or else by name (ignoring case); a name shared by two sessions is refused.
function findSession(to) {
  if (typeof to !== "string" || !to.trim()) return fail("Say which session: its id or name");
  const wanted = to.trim();
  if (sessions.has(wanted)) return ok(sessions.get(wanted));
  const named = [...sessions.values()].filter((s) => s.name && s.name.toLowerCase() === wanted.toLowerCase());
  if (named.length === 1) return ok(named[0]);
  return fail(named.length ? `Several sessions are named "${wanted}"; use the id` : `No session "${wanted}"`);
}

async function runAgentRequest(from, body) {
  if (body?.action === "list") return ok({ self: from.id, sessions: [...sessions.values()].map((s) => s.info()) });
  if (body?.action !== "send") return fail("Unknown action");
  const found = findSession(body.to);
  if (!found.success) return found;
  const target = found.data;
  if (target === from) return fail("That is this session itself");
  if (typeof body.message !== "string" || !body.message.trim()) return fail("Empty message");
  if (body.message.length > AGENT_MESSAGE_MAX_CHARS) return fail(`Message longer than ${AGENT_MESSAGE_MAX_CHARS} characters`);
  const now = Date.now();
  from.sentMessages = from.sentMessages.filter((t) => now - t < AGENT_MESSAGE_WINDOW_MS);
  if (from.sentMessages.length >= AGENT_MESSAGE_LIMIT) {
    return fail(`Message limit reached (${AGENT_MESSAGE_LIMIT} per ${AGENT_MESSAGE_WINDOW_MS / 60_000} minutes). Ask the user before sending more.`);
  }
  const sender = from.name ? `"${from.name}" (id ${from.id})` : `id ${from.id}`;
  const message =
    `[Message from AIWeb session ${sender}, working in ${from.cwd}. ` +
    `To answer, use the aiweb_send tool with to="${from.id}"; your normal reply is seen only by the user.]\n\n${body.message}`;
  // Ignored by an idle pi; a busy one queues it until it finishes (followUp) or its next step (steer).
  const result = await target.send({ type: "prompt", message, streamingBehavior: body.urgent ? "steer" : "followUp" });
  if (!result.success) return fail(result.error || "The target session did not accept the message");
  from.sentMessages.push(now);
  console.log(`[${from.id}] sent a message to ${target.id}`);
  const disposition = result.data?.disposition === "started" ? "it started working on it" : "it was busy, so the message is queued";
  return ok({ id: target.id, name: target.name, disposition });
}

// ---------- chat history ----------

// Files open in sessions other than `except`, so one chat is never driven by two processes.
async function openFilesExcept(except) {
  const files = new Set();
  for (const other of sessions.values()) {
    if (other === except) continue;
    const f = await other.currentFile();
    if (f) files.add(f);
  }
  return files;
}

function describePiHistoryFile(file) {
  let name = "";
  let firstPrompt = "";
  let messages = 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "session_info") name = entry.name || "";
    if (entry.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant")) {
      messages++;
      if (!firstPrompt && entry.message.role === "user") {
        const c = entry.message.content;
        firstPrompt = typeof c === "string" ? c : (c || []).filter((p) => p.type === "text").map((p) => p.text).join(" ");
      }
    }
  }
  return { title: name || firstPrompt.replace(/\s+/g, " ").trim().slice(0, 90) || "(empty chat)", messages };
}

function listPiHistory(current, openFiles) {
  if (!current) return fail("This session is not being saved, so there is no history.");
  const dir = dirname(current);
  let files;
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ path: join(dir, f), modified: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.modified - a.modified)
      .slice(0, HISTORY_LIMIT);
  } catch {
    files = []; // no chats saved in this folder yet
  }
  const chats = [];
  for (const f of files) {
    try {
      const d = describePiHistoryFile(f.path);
      if (!d.messages) continue;
      chats.push({ file: basename(f.path), modified: f.modified, ...d, current: f.path === current, openElsewhere: openFiles.has(f.path) });
    } catch {
      // unreadable file: skip
    }
  }
  return ok({ chats });
}

// ---------- HTTP ----------

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const STATIC = new Map(["/index.html", "/util.js", "/connection.js", "/render.js", "/sessions.js", "/viewer.js", "/app.js", "/timestamps.js", "/drop.js", "/style.css", "/icon.svg"].map((p) => [p, readFileSync(join(PUBLIC_DIR, p))]));

function tokenOk(given) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Block DNS-rebinding: only accept the Host names we are actually reachable as.
function hostOk(req) {
  const host = (req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return host === opts.host || host === "localhost" || host === "127.0.0.1" || host === "::1" || opts.host === "0.0.0.0";
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return readRawBody(req).then((buf) => buf.toString("utf8"));
}

function readRawBody(req) {
  return new Promise((done, failRead) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        failRead(new Error("Request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", failRead);
  });
}

async function runCommand(command) {
  if (!command || typeof command.type !== "string") return fail("Bad command");
  if (command.type === "aiweb_create_session") return createSession(command.path, command.auth, command.engine);
  if (command.type === "aiweb_check_auth") {
    await refreshAuthStatus();
    return ok(authStatus);
  }
  const { session: sid, ...rest } = command;
  const session = sessions.get(sid);
  if (!session) return fail("No such session (it may have been closed)");
  switch (rest.type) {
    case "aiweb_close_session":
      return closeSession(sid);
    case "aiweb_set_cwd": {
      const dir = folderInRoot(rest.path);
      if (!dir) return fail("Folder not found or outside the allowed area");
      await session.moveTo(dir);
      return ok(session.info());
    }
    case "aiweb_set_auth":
      if (session.engine !== "pi") return fail("Claude Code sessions always use Claude Code's own login");
      if (!AUTH_MODES.includes(rest.auth)) return fail("Unknown billing mode");
      if (rest.auth !== session.auth) await session.changeAuth(rest.auth);
      return ok(session.info());
    case "aiweb_history":
      return session.history(await openFilesExcept(session));
    case "aiweb_resume":
      return session.resume(rest.file, await openFilesExcept(session));
  }
  if (!ALLOWED_COMMANDS.has(rest.type)) return fail("Command not allowed");
  const result = await session.send(rest);
  if (session.engine === "pi" && rest.type === "new_session" && result.success) {
    // A fresh chat has no name yet; keep the session list in step.
    const state = await session.send({ type: "get_state" });
    session.name = state.data?.sessionName || "";
    publishSessions();
  }
  return result;
}

// Download links: a phone saves a file most reliably by opening a plain URL that answers
// "Content-Disposition: attachment" (blob links fail in some mobile browsers). The page asks for
// a link with its token in a header; the link holds a random one-off id, never the token, and expires.
const DOWNLOAD_TTL_MS = 5 * 60_000;
const DOWNLOAD_MAX_HELD_BYTES = 100 * 1024 * 1024;
const downloads = new Map(); // id -> { file } or { data, type }, plus name and expires

function pruneDownloads() {
  const now = Date.now();
  for (const [id, d] of downloads) if (d.expires < now) downloads.delete(id);
  let held = 0;
  for (const [id, d] of [...downloads].reverse()) {
    held += d.data?.length || 0;
    if (held > DOWNLOAD_MAX_HELD_BYTES) downloads.delete(id); // drop the oldest first
  }
}

function addDownload(entry) {
  pruneDownloads();
  const id = randomBytes(18).toString("base64url");
  downloads.set(id, { ...entry, expires: Date.now() + DOWNLOAD_TTL_MS });
  return `download/${id}/${encodeURIComponent(entry.name)}`;
}

function sendDownload(res, id) {
  pruneDownloads();
  const d = downloads.get(id);
  if (!d) return send(res, 404, { error: "Download link expired; tap Download again" });
  const ascii = d.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const headers = {
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(d.name)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "sandbox",
  };
  if (d.file) {
    let st;
    try {
      st = statSync(d.file);
    } catch {
      return send(res, 404, { error: "File no longer exists" });
    }
    res.writeHead(200, { ...headers, "Content-Type": FILE_TYPES[extname(d.file).toLowerCase()] || "application/octet-stream", "Content-Length": st.size });
    return createReadStream(d.file).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Type": d.type, "Content-Length": d.data.length });
  res.end(d.data);
}

const server = createServer(async (req, res) => {
  if (!hostOk(req)) return send(res, 421, { error: "Unknown host" });
  const url = new URL(req.url, "http://x");
  const path = url.pathname === "/" ? "/index.html" : url.pathname;

  if (req.method === "GET" && STATIC.has(path)) {
    const headers = {
      "Content-Type": MIME[extname(path)],
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (path === "/index.html") {
      headers["Content-Security-Policy"] =
        "default-src 'self'; img-src 'self' data: blob:; media-src blob:; frame-src blob:; object-src blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
    }
    res.writeHead(200, headers);
    return res.end(STATIC.get(path));
  }

  if (req.method === "GET" && path === "/events") {
    if (!tokenOk(url.searchParams.get("t"))) return send(res, 401, { error: "Bad token" });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify(sessionsRecord())}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  if (req.method === "GET" && (path === "/files" || path === "/file")) {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    if (path === "/files") {
      const listing = listFiles(url.searchParams.get("path") || opts.cwd, url.searchParams.get("hidden") === "1");
      return listing ? send(res, 200, listing) : send(res, 404, { error: "Folder not found or outside the allowed area" });
    }
    const file = fileInRoot(url.searchParams.get("path"), url.searchParams.get("base"));
    return file ? sendFile(res, file) : send(res, 404, { error: "File not found or outside the allowed area" });
  }

  if (req.method === "GET" && path.startsWith("/download/")) return sendDownload(res, path.split("/")[2]);

  if (req.method === "POST" && path === "/download") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    if (url.searchParams.has("path")) {
      const file = fileInRoot(url.searchParams.get("path"), url.searchParams.get("base"));
      if (!file) return send(res, 404, { error: "File not found or outside the allowed area" });
      return send(res, 200, { url: addDownload({ file, name: basename(file) }) });
    }
    // In-page data (e.g. an image a tool returned): the bytes come in the body.
    let data;
    try {
      data = await readRawBody(req);
    } catch (err) {
      return send(res, 413, { error: err.message });
    }
    let name = "file";
    try {
      name = basename(decodeURIComponent(req.headers["x-file-name"] || "")) || name;
    } catch {
      // badly encoded name: keep the default
    }
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(req.headers["content-type"] || "") ? req.headers["content-type"] : "application/octet-stream";
    return send(res, 200, { url: addDownload({ data, type, name }) });
  }

  if (req.method === "POST" && path === "/upload") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    const session = sessions.get(url.searchParams.get("session"));
    if (!session) return send(res, 404, { error: "No such session (it may have been closed)" });
    let data;
    try {
      data = await readRawBody(req);
    } catch (err) {
      return send(res, 413, { error: err.message });
    }
    try {
      return send(res, 200, { path: saveUpload(session.cwd, req.headers["x-file-name"], data) });
    } catch (err) {
      return send(res, 500, { error: `Could not save the file: ${err.message}` });
    }
  }

  if (req.method === "GET" && path === "/folders") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    const listing = listFolders(url.searchParams.get("path") || opts.cwd, url.searchParams.get("hidden") === "1");
    return listing ? send(res, 200, listing) : send(res, 404, { error: "Folder not found or outside the allowed area" });
  }

  if (req.method === "POST" && path === "/agent") {
    const from = sessionByAgentKey(req.headers["x-aiweb-agent"]);
    if (!from) return send(res, 401, { success: false, error: "Bad agent key" });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      return send(res, 400, { success: false, error: err.message });
    }
    return send(res, 200, await runAgentRequest(from, body));
  }

  if (req.method === "POST" && path === "/command") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    let command;
    try {
      command = JSON.parse(await readBody(req));
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
    return send(res, 200, await runCommand(command));
  }

  send(res, 404, { error: "Not found" });
});

// Keep SSE connections alive through proxies and sleeping phones.
setInterval(() => {
  for (const res of clients) res.write(": ping\n\n");
}, 25_000).unref();

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const res of clients) res.end();
  server.close();
  setTimeout(() => process.exit(0), 10_000).unref();
  await Promise.all([...sessions.values()].map((s) => s.stop()));
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(opts.port, opts.host, () => {
  refreshAuthStatus();
  const first = newSession(opts.cwd, opts.engine, opts.auth);
  sessions.set(first.id, first);
  first.start();
  const shownHost = opts.host === "0.0.0.0" ? "localhost" : opts.host;
  console.log(`AIWeb ready: http://${shownHost}:${opts.port}/#t=${token}`);
});
