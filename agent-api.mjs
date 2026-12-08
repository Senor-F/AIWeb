// AIWeb agent API: what a session may do through the /agent endpoint with its own key
// (list sessions, message them).

import { timingSafeEqual } from "node:crypto";
import { AGENT_MESSAGE_LIMIT, AGENT_MESSAGE_MAX_CHARS, AGENT_MESSAGE_WINDOW_MS, fail, ok } from "./config.mjs";
import { sessions } from "./sessions.mjs";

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
