// AIWeb sessions: the running sessions, page event clients and billing status.
// Messages between sessions are in agent-api.mjs.

import { ClaudeSession } from "./claude-session.mjs";
import { AUTH_MODES, ENGINES, fail, ok, opts } from "./config.mjs";
import { folderInRoot } from "./files.mjs";
import { applySticky, assignSlot, rememberChat, stoppedNames } from "./names.mjs";
import { Session, checkAuth } from "./pi-session.mjs";
import { onSessionGone, onTurnEnded } from "./receipts.mjs";
import { messagingPeers } from "./peers.mjs";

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

// Sticky-named sessions that are not open and whose folder is still usable: wakeable by name.
export function stoppedSessions() {
  return stoppedNames(sessions.values()).filter((e) => folderInRoot(e.cwd));
}

export function sessionsRecord() {
  const stopped = stoppedSessions().map(({ name, cwd, engine }) => ({ name, cwd, engine }));
  return { type: "aiweb_sessions", sessions: [...sessions.values()].map((s) => s.info()), stopped, machines: messagingPeers().map((p) => p.name), max: opts.max, auth: authStatus };
}
export function publishSessions() {
  broadcast(sessionsRecord());
}

// A machine-wide notice with no session (e.g. the nightly guard report); clients show it as a notification.
export function noticeRecord({ title, text }) {
  if (typeof title !== "string" || !title.trim() || typeof text !== "string") return null;
  return { type: "aiweb_notice", title: title.trim().slice(0, 120), text: text.slice(0, 2000) };
}
export function publishNotice(command) {
  const record = noticeRecord(command);
  if (record) broadcast(record);
  return record;
}

const hooks = {
  broadcast,
  publish: () => publishSessions(),
  isShuttingDown: () => shuttingDown,
  log: (text) => console.log(text),
  turnEnded: (session, info) => {
    onTurnEnded(session, info);
    rememberChat(session);
  },
  gone: (session, why) => {
    if (!shuttingDown) onSessionGone(session, why);
  },
};
const claudeSettings = () => ({ claude: opts.claude, permissionMode: opts.claudePermissionMode, model: opts.claudeModel });

export function newSession(dir, engine, auth) {
  return engine === "claude" ? new ClaudeSession(dir, hooks, claudeSettings()) : new Session(dir, auth, hooks);
}

// Registers and starts a session, with its slot and sticky name.
export function addSession(session) {
  assignSlot(session, sessions.values());
  sessions.set(session.id, session);
  session.start();
  applySticky(session);
}

// fresh: take a slot without a stored name (spawned sessions never take over a stopped named one).
export function createSession(path, auth = opts.auth, engine = opts.engine, slot = undefined, fresh = false) {
  if (sessions.size >= opts.max) return fail(`At most ${opts.max} sessions can run at once. Close one first.`);
  if (!ENGINES.includes(engine)) return fail("Unknown agent");
  if (engine === "pi" && !AUTH_MODES.includes(auth)) return fail("Unknown billing mode");
  const dir = folderInRoot(path);
  if (!dir) return fail("Folder not found or outside the allowed area");
  const session = newSession(dir, engine, auth);
  session.wantSlot = slot;
  session.freshSlot = fresh;
  addSession(session);
  return ok(session.info());
}

export async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return fail("No such session");
  await rememberChat(session);
  session.closing = true;
  sessions.delete(id);
  onSessionGone(session, "closed");
  await session.stop();
  publishSessions();
  return ok();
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
