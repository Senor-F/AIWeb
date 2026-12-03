// AIWeb sessions: the running sessions, page event clients, billing status,
// and messages between sessions.

import { timingSafeEqual } from "node:crypto";
import { ClaudeSession } from "./claude-session.mjs";
import { AGENT_MESSAGE_LIMIT, AGENT_MESSAGE_MAX_CHARS, AGENT_MESSAGE_WINDOW_MS, AUTH_MODES, ENGINES, fail, ok, opts } from "./config.mjs";
import { folderInRoot } from "./files.mjs";
import { Session, checkAuth } from "./pi-session.mjs";

// ---------- billing status ----------

export let authStatus = { api: false, subscription: false };
export async function refreshAuthStatus() {
  const [api, subscription] = await Promise.all(AUTH_MODES.map(checkAuth));
  const changed = api !== authStatus.api || subscription !== authStatus.subscription;
  authStatus = { api, subscription };
  if (changed) publishSessions();
}

// ---------- SSE clients ----------

export const clients = new Set();

function broadcast(record) {
  const data = `data: ${JSON.stringify(record)}\n\n`;
  for (const res of clients) res.write(data);
}

// ---------- sessions: one pi or Claude Code process each ----------

export const sessions = new Map(); // id -> Session
let shuttingDown = false;

// Stops restarts and exit notices while the server shuts down. Returns false if already shutting down.
export function beginShutdown() {
  if (shuttingDown) return false;
  shuttingDown = true;
  return true;
}

export function sessionsRecord() {
  return { type: "aiweb_sessions", sessions: [...sessions.values()].map((s) => s.info()), max: opts.max, auth: authStatus };
}
export function publishSessions() {
  broadcast(sessionsRecord());
}

const hooks = {
  broadcast,
  publish: () => publishSessions(),
  isShuttingDown: () => shuttingDown,
  log: (text) => console.log(text),
};
const claudeSettings = () => ({ claude: opts.claude, permissionMode: opts.claudePermissionMode, model: opts.claudeModel });

export function newSession(dir, engine, auth) {
  return engine === "claude" ? new ClaudeSession(dir, hooks, claudeSettings()) : new Session(dir, auth, hooks);
}

export function createSession(path, auth = opts.auth, engine = opts.engine) {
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

export async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return fail("No such session");
  session.closing = true;
  sessions.delete(id);
  await session.stop();
  publishSessions();
  return ok();
}

// ---------- messages between sessions ----------

export function sessionByAgentKey(given) {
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

export async function runAgentRequest(from, body) {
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
export async function openFilesExcept(except) {
  const files = new Set();
  for (const other of sessions.values()) {
    if (other === except) continue;
    const f = await other.currentFile();
    if (f) files.add(f);
  }
  return files;
}

// Context and token figures of every running session, for the Stats page.
export async function sessionStats() {
  const list = [...sessions.values()].filter((s) => s.child);
  return Promise.all(list.map(async (s) => ({ ...s.info(), ...(await s.stats().catch(() => ({}))) })));
}
