// Waking sessions: a message to a stopped session starts it again (its process exited, or it was closed
// and only its sticky name is left in names.json) before the message is delivered.

import { basename } from "node:path";
import { existsSync } from "node:fs";
import { fail, ok } from "./config.mjs";
import { applySticky } from "./names.mjs";
import { createSession, openFilesExcept, publishSessions, sessions, stoppedSessions } from "./sessions.mjs";

// A stopped named session by name (ignoring case): ok(entry with stopped: true), a failure if the
// name is ambiguous, or null.
export function stoppedByName(name) {
  const found = stoppedSessions().filter((e) => e.name.toLowerCase() === name.toLowerCase());
  if (found.length > 1) return fail(`Several stopped sessions are named "${name}"; start one by hand`);
  return found.length ? ok({ ...found[0], stopped: true }) : null;
}

// The stopped sessions as agents and the page see them (no id).
export const stoppedList = () => stoppedSessions().map(({ name, cwd, engine }) => ({ stopped: true, name, cwd, engine }));

// Open session whose process is gone (Claude Code exited; pi waiting to auto-restart): start it again.
async function restartProcess(session) {
  if (session.engine === "claude") {
    if (session.sessionId) session.resumeId = session.sessionId;
    await session.restart();
    return Boolean(session.sessionId);
  }
  clearTimeout(session.restartTimer);
  session.start();
  await applySticky(session);
  return false;
}

// Recreates a closed named session in its folder, slot and engine, then reopens its last chat.
async function recreate(entry) {
  const created = createSession(entry.cwd, entry.auth, entry.engine, entry.slot);
  if (!created.success) {
    const why = created.error.charAt(0).toLowerCase() + created.error.slice(1);
    return fail(`"${entry.name}" is stopped and cannot be woken: ${why}`);
  }
  const session = sessions.get(created.data.id);
  session.name = entry.name; // at once, so a second message finds this session
  let resumed = false;
  if (entry.chat && existsSync(entry.chat)) {
    resumed = Boolean((await session.resume(basename(entry.chat), await openFilesExcept(session))).success);
  }
  if (session.name !== entry.name) {
    session.name = entry.name;
    if (session.engine === "pi") await session.send({ type: "set_session_name", name: entry.name });
  }
  publishSessions();
  return ok({ session, resumed });
}

const note = (resumed) => `it was stopped, so AIWeb started it again${resumed ? " (chat resumed)" : ""}`;

// Makes the target ready to take a message. `target` is an open session or a stopped entry.
// Returns ok({ session, note }); note is empty when nothing had to be started.
export async function wake(from, target) {
  if (!target.stopped && target.child) return ok({ session: target, note: "" });
  const woken = target.stopped ? await recreate(target) : ok({ session: target, resumed: await restartProcess(target) });
  if (!woken.success) return woken;
  const { session, resumed } = woken.data;
  console.log(`[${from.id}] woke ${session.id} (${session.name})`);
  return ok({ session, note: note(resumed) });
}
