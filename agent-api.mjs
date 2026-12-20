// AIWeb agent API: what a session may do through the /agent endpoint with its own key
// (list sessions, message them, read their latest messages, start new ones).

import { timingSafeEqual } from "node:crypto";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  AGENT_MESSAGE_LIMIT, AGENT_MESSAGE_MAX_CHARS, AGENT_MESSAGE_WINDOW_MS, ENGINES,
  INSPECT_CHARS, INSPECT_COUNT, INSPECT_TOTAL_MAX_CHARS, RECEIPT_MAX_PER_CALLER, fail, ok,
} from "./config.mjs";
import { addReceipt, dropReceipt, receiptCount } from "./receipts.mjs";
import { rememberName } from "./names.mjs";
import { createSession, sessions } from "./sessions.mjs";
import { acceptPeerMessage, peerHeader, peerSessions, relayMessage, splitAddress } from "./peer-messages.mjs";
import { stoppedByName, stoppedList, wake } from "./wake.mjs";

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

// Like findSession, but a stopped named session is found too (ok with `stopped: true`): send and mention wake it.
function findTarget(to) {
  const found = findSession(to);
  if (found.success || !found.error.startsWith("No session")) return found;
  return stoppedByName(to.trim()) ?? found;
}

const clamp = (v, { def, min, max }) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) && v != null ? Math.floor(Number(v)) : def));

// Message checks shared by send and spawn: text, rate limit and receipt cap, all before anything is delivered.
function checkOutgoing(from, body) {
  if (typeof body.message !== "string" || !body.message.trim()) return fail("Empty message");
  if (body.message.length > AGENT_MESSAGE_MAX_CHARS) return fail(`Message longer than ${AGENT_MESSAGE_MAX_CHARS} characters`);
  const now = Date.now();
  from.sentMessages = from.sentMessages.filter((t) => now - t < AGENT_MESSAGE_WINDOW_MS);
  if (from.sentMessages.length >= AGENT_MESSAGE_LIMIT) {
    return fail(`Message limit reached (${AGENT_MESSAGE_LIMIT} per ${AGENT_MESSAGE_WINDOW_MS / 60_000} minutes). Ask the user before sending more.`);
  }
  if (body.waitForReply && receiptCount(from) >= RECEIPT_MAX_PER_CALLER) {
    return fail(`Already waiting for ${RECEIPT_MAX_PER_CALLER} replies. Wait for one before asking for another.`);
  }
  return ok();
}

// The one place a message reaches a session. Ignored by an idle pi; a busy one queues it until it
// finishes (followUp) or its next step (steer).
async function push(target, message, urgent, woken = "") {
  const result = await target.send({ type: "prompt", message, streamingBehavior: urgent ? "steer" : "followUp" });
  if (!result.success) return fail(result.error || "The target session did not accept the message");
  const base = result.data?.disposition === "started" ? "it started working on it" : "it was busy, so the message is queued";
  const disposition = woken ? `${woken}; ${base}` : base;
  return ok({ id: target.id, name: target.name, disposition });
}

// Delivery for send and spawn. Returns the reply data, or a failure (a receipt is dropped then).
async function deliver(from, target, text, urgent, waitForReply, woken = "") {
  const sender = from.name ? `"${from.name}" (id ${from.id})` : `id ${from.id}`;
  const howToAnswer = waitForReply
    ? "Your reply at the end of this turn is passed back to the sender automatically; do not also send it with aiweb_send."
    : `To answer, use the aiweb_send tool with to="${from.id}"; your normal reply is seen only by the user. ` +
      "Answer only if the message asks for something; send no acknowledgements, thanks or status notes.";
  const message = `[Message from AIWeb session ${sender}, working in ${from.cwd}. ${howToAnswer}]\n\n${text}`;
  const receipt = waitForReply ? addReceipt(from, target) : null;
  const sent = await push(target, message, urgent, woken);
  if (!sent.success) {
    if (receipt) dropReceipt(receipt);
    return sent;
  }
  from.sentMessages.push(Date.now());
  console.log(`[${from.id}] sent a message to ${target.id}`);
  return ok({ ...sent.data, ...(receipt ? { receipt: true } : {}) });
}

// A target that is not on this machine: "name@machine" (checked after the local lookup). null when `to` has no @machine part.
function remoteAddress(found, to) {
  return !found.success && found.error.startsWith("No session") ? splitAddress(to) : null;
}

// A message relayed from another machine (aiweb_peer_message): delivered through the local path.
export async function peerMessageAction(cmd) {
  const accepted = acceptPeerMessage(cmd);
  if (!accepted.success) return accepted;
  const found = findTarget(cmd.to);
  if (!found.success) return found;
  const sender = { id: `${cmd.from.machine}:${cmd.from.id}` };
  const ready = await wake(sender, found.data);
  if (!ready.success) return ready;
  const sent = await push(ready.data.session, `${peerHeader(cmd)}\n\n${cmd.message}`, Boolean(cmd.urgent) && !cmd.user, ready.data.note);
  if (sent.success) console.log(`[${sender.id}] message from another machine to ${ready.data.session.id}`);
  return sent;
}

// The user typed "@name text" in session `from`'s chat: same delivery, but the sender is the user.
export async function mentionAction(from, to, text) {
  const found = findTarget(to);
  if (typeof text !== "string" || !text.trim()) return fail("Empty message");
  if (text.length > AGENT_MESSAGE_MAX_CHARS) return fail(`Message longer than ${AGENT_MESSAGE_MAX_CHARS} characters`);
  const addr = remoteAddress(found, to);
  if (addr) return relayMessage(addr, from, text, false, true);
  if (!found.success) return found;
  if (found.data === from) return fail("That is this session itself");
  const who = from.name ? `"${from.name}" (id ${from.id})` : `id ${from.id}`;
  const header = `[Message from the user, typed in the chat of AIWeb session ${who}. Answer it normally; the user reads your reply here.]`;
  const ready = await wake(from, found.data);
  if (!ready.success) return ready;
  const target = ready.data.session;
  const sent = await push(target, `${header}\n\n${text}`, false, ready.data.note);
  if (sent.success) console.log(`[${from.id}] user message to ${target.id}`);
  return sent;
}

async function sendAction(from, body) {
  const found = findTarget(body.to);
  const addr = remoteAddress(found, body.to);
  if (addr && body.waitForReply) return fail("waitForReply does not work across machines; send without it and the answer arrives as a new message");
  if (!addr && !found.success) return found;
  if (found.data === from) return fail("That is this session itself");
  const checked = checkOutgoing(from, body);
  if (!checked.success) return checked;
  if (addr) {
    const sent = await relayMessage(addr, from, body.message, body.urgent);
    if (sent.success) from.sentMessages.push(Date.now());
    return sent;
  }
  const ready = await wake(from, found.data);
  if (!ready.success) return ready;
  return deliver(from, ready.data.session, body.message, body.urgent, body.waitForReply, ready.data.note);
}

// "~/x", an absolute path, or a path relative to the caller's folder; folderInRoot checks it later.
function spawnFolder(from, folder) {
  if (typeof folder !== "string" || !folder.trim()) return null;
  const f = folder.trim();
  return resolve(from.cwd, f === "~" || f.startsWith("~/") ? homedir() + f.slice(1) : f);
}

// A spawned session bills like its spawner: pi uses its chosen mode; Claude Code always runs on the Claude plan.
const billingOf = (session) => (session.engine === "pi" ? session.auth : "subscription");

async function spawnAction(from, body) {
  const dir = spawnFolder(from, body.folder);
  if (!dir) return fail("Say which folder to work in");
  const engine = body.engine ?? from.engine;
  if (!ENGINES.includes(engine)) return fail("Unknown agent");
  const auth = billingOf(from);
  if (engine === "claude" && auth !== "subscription") return fail("Claude Code runs only on the Claude plan and you are on API credits: spawn engine \"pi\" instead");
  const checked = checkOutgoing(from, body);
  if (!checked.success) return checked;
  const created = createSession(dir, auth, engine, undefined, true);
  if (!created.success) return created;
  const target = sessions.get(created.data.id);
  if (typeof body.name === "string" && body.name.trim()) {
    rememberName(target, body.name.trim()); // an explicit name sticks like a rename
    await target.send({ type: "set_session_name", name: body.name.trim() });
  }
  const sent = await deliver(from, target, body.message, false, body.waitForReply);
  if (!sent.success) return fail(`Session ${target.id} was started but did not take the message: ${sent.error}`);
  return ok({ ...sent.data, cwd: target.cwd, engine: target.engine });
}

// ---------- inspect: a read-only look at a session's latest messages ----------

const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}… [truncated]` : text);

function blockText(b) {
  if (b?.type === "text") return b.text || "";
  if (b?.type === "toolCall") return `[tool call: ${b.name}]`;
  return "";
}

function inspectMessage(m, maxChars) {
  const role = m.role === "toolResult" ? "tool" : m.role;
  if (!["user", "assistant", "tool"].includes(role)) return null;
  const blocks = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }];
  let text;
  if (role === "tool") text = `[tool result: ${blocks.map(blockText).join("\n").slice(0, 200)}]`;
  else text = cut(blocks.map(blockText).filter(Boolean).join("\n"), maxChars);
  const time = Number.isFinite(m.timestamp) ? new Date(m.timestamp).toISOString() : null;
  return { role, time, text };
}

async function inspectAction(from, body) {
  const found = findSession(body.to);
  if (!found.success) return found;
  const target = found.data;
  if (!target.child) return fail(`Session ${target.id} is not running`);
  const res = await target.send({ type: "get_messages" });
  if (!res?.success) return fail(res?.error || "Could not read the messages");
  const all = res.data?.messages || [];
  const maxChars = clamp(body.maxChars, INSPECT_CHARS);
  const messages = all.slice(-clamp(body.count, INSPECT_COUNT)).map((m) => inspectMessage(m, maxChars)).filter(Boolean);
  while (messages.length > 1 && JSON.stringify(messages).length > INSPECT_TOTAL_MAX_CHARS) messages.shift();
  const info = target.info();
  return ok({ id: target.id, name: target.name, engine: info.engine, busy: info.busy, running: info.running, total: all.length, messages });
}

export async function runAgentRequest(from, body) {
  switch (body?.action) {
    case "list":
      return ok({ self: from.id, sessions: [...sessions.values()].map((s) => s.info()), stopped: stoppedList(), machines: await peerSessions() });
    case "send":
      return sendAction(from, body);
    case "inspect":
      return inspectAction(from, body);
    case "spawn":
      return spawnAction(from, body);
    case "confirm": // a Claude Code guard hook asking the owner (claude-asks.mjs)
      if (!from.asks?.confirm) return fail("confirm is only for Claude Code sessions");
      return ok({ confirmed: await from.asks.confirm(body.title, body.message, body.timeout) });
    default:
      return fail("Unknown action");
  }
}
