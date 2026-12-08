// Sticky session names: a ✎ rename is kept per folder and slot, across new chats, resumes and restarts.
// <config dir>/aiweb/names.json: { "<real folder path>": ["name of slot 0", "name of slot 1", ...] }

import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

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

// The lowest slot in the session's folder that no other open session holds.
export function assignSlot(session, allSessions) {
  const folder = realFolder(session.cwd);
  const taken = new Set();
  for (const other of allSessions) {
    if (other !== session && other.slot !== undefined && realFolder(other.cwd) === folder) taken.add(other.slot);
  }
  let slot = 0;
  while (taken.has(slot)) slot++;
  session.slot = slot;
}

function stickyName(session) {
  const list = readNames()[realFolder(session.cwd)];
  const name = Array.isArray(list) ? list[session.slot] : "";
  return typeof name === "string" ? name : "";
}

// An explicit rename: store it for (folder, slot); an empty name clears it.
export function rememberName(session, name) {
  if (session.slot === undefined) return;
  try {
    const data = readNames();
    const folder = realFolder(session.cwd);
    const list = Array.isArray(data[folder]) ? data[folder] : [];
    while (list.length <= session.slot) list.push("");
    list[session.slot] = String(name || "");
    if (list.every((n) => !n)) delete data[folder];
    else data[folder] = list;
    writeNames(data);
  } catch (err) {
    console.error(`[${session.id}] could not save the session name: ${err.message}`);
  }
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
