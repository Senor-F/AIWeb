// Sticky session names: a ✎ rename is kept per folder and slot, across new chats, resumes and restarts.
// <config dir>/aiweb/names.json: { "<real folder path>": [{ name, engine, auth, chat }, ...] } per slot
// (a plain string is read as a name). engine/auth/chat let a stopped session be woken again by name.

import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { opts } from "./config.mjs";

const NAMES_FILE = join(
  process.platform === "win32"
    ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "aiweb")
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "aiweb"),
  "names.json",
);

function readNames() {
  try {
    const data = JSON.parse(readFileSync(NAMES_FILE, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeNames(data) {
  mkdirSync(dirname(NAMES_FILE), { recursive: true });
  const tmp = `${NAMES_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, NAMES_FILE);
}

function realFolder(cwd) {
  try {
    return realpathSync(cwd);
  } catch {
    return cwd;
  }
}

// A names.json cell as { name, engine, auth, chat } (a plain string is only a name).
const entryOf = (cell) => (cell && typeof cell === "object" ? { ...cell, name: String(cell.name || "") } : { name: typeof cell === "string" ? cell : "" });

// The lowest slot in the session's folder that no other open session holds (or its wanted slot, if free).
// session.freshSlot (aiweb_spawn) also skips slots holding a stored name, so a stopped named session keeps its entry.
export function assignSlot(session, allSessions) {
  const folder = realFolder(session.cwd);
  const taken = new Set();
  for (const other of allSessions) {
    if (other !== session && other.slot !== undefined && realFolder(other.cwd) === folder) taken.add(other.slot);
  }
  const stored = session.freshSlot ? readNames()[folder] : null;
  if (Array.isArray(stored)) stored.forEach((cell, slot) => entryOf(cell).name && taken.add(slot));
  let slot = session.wantSlot !== undefined && !taken.has(session.wantSlot) ? session.wantSlot : 0;
  while (taken.has(slot)) slot++;
  session.slot = slot;
}

function stickyName(session) {
  const list = readNames()[realFolder(session.cwd)];
  return Array.isArray(list) ? entryOf(list[session.slot]).name : "";
}

// Writes the (folder, slot) cell of the session through `change(entry)`; an emptied folder is dropped.
function updateEntry(session, change) {
  const data = readNames();
  const folder = realFolder(session.cwd);
  const list = Array.isArray(data[folder]) ? data[folder] : [];
  while (list.length <= session.slot) list.push("");
  list[session.slot] = change(entryOf(list[session.slot]));
  if (list.every((c) => !entryOf(c).name)) delete data[folder];
  else data[folder] = list;
  writeNames(data);
}

// An explicit rename: store it for (folder, slot) with the engine and billing; an empty name clears it.
export function rememberName(session, name) {
  if (session.slot === undefined) return;
  try {
    updateEntry(session, () => (name ? { name: String(name), engine: session.engine, auth: session.auth } : ""));
  } catch (err) {
    console.error(`[${session.id}] could not save the session name: ${err.message}`);
  }
}

// Records the chat file of a session with a sticky name, so waking it later can resume the chat.
export async function rememberChat(session) {
  try {
    if (session.slot === undefined || !stickyName(session)) return;
    const file = await session.currentFile();
    if (!file || !existsSync(file)) return;
    updateEntry(session, (e) => (e.chat === file ? e : { ...e, engine: session.engine, auth: session.auth, chat: file }));
  } catch (err) {
    console.error(`[${session.id}] could not save the chat: ${err.message}`);
  }
}

// Named sessions of names.json that no open session holds (by slot or by name): [{ name, cwd, engine, auth, slot, chat }].
export function stoppedNames(open) {
  const held = new Set();
  const names = new Set();
  for (const s of open) {
    held.add(`${realFolder(s.cwd)}\0${s.slot}`);
    if (s.name) names.add(s.name.toLowerCase());
  }
  const out = [];
  for (const [cwd, list] of Object.entries(readNames())) {
    if (!Array.isArray(list)) continue;
    list.forEach((cell, slot) => {
      const e = entryOf(cell);
      if (!e.name || held.has(`${cwd}\0${slot}`) || names.has(e.name.toLowerCase())) return;
      out.push({ name: e.name, cwd, engine: e.engine || opts.engine, auth: e.auth || opts.auth, slot, chat: e.chat || "" });
    });
  }
  return out;
}

// Gives the session its sticky name again (after a new chat, resume, restart or folder change).
// pi also gets the name so the new chat file carries it. No sticky name: nothing changes.
export async function applySticky(session) {
  const name = stickyName(session);
  if (!name) return;
  session.name = name;
  if (session.engine === "pi" && session.child) await session.send({ type: "set_session_name", name });
  session.hooks.publish();
}
