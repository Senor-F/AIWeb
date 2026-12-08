// Reply receipts: a caller that sent with waitForReply gets the target's answer posted into its own
// session when the target's turn ends (or the target stops, closes, exits or stays silent too long).

import { RECEIPT_MAX_PER_CALLER, RECEIPT_REPLY_MAX_CHARS, RECEIPT_TIMEOUT_MS } from "./config.mjs";

const pending = new Map(); // target id -> [{ caller, since, timer }]

export function receiptCount(caller) {
  let n = 0;
  for (const list of pending.values()) n += list.filter((r) => r.caller === caller).length;
  return n;
}

// Registers a receipt; null when the caller already has too many. Call before delivering the message.
export function addReceipt(caller, target, timeoutMs = RECEIPT_TIMEOUT_MS) {
  if (receiptCount(caller) >= RECEIPT_MAX_PER_CALLER) return null;
  const receipt = { caller, target, since: Date.now(), timer: null };
  receipt.timer = setTimeout(() => finish(receipt, `No reply within ${Math.round(timeoutMs / 60_000)} minutes.`), timeoutMs);
  receipt.timer.unref?.();
  if (!pending.has(target.id)) pending.set(target.id, []);
  pending.get(target.id).push(receipt);
  return receipt;
}

// Forget a receipt without telling anyone (the message was never delivered).
export function dropReceipt(receipt) {
  clearTimeout(receipt.timer);
  const list = pending.get(receipt.target.id) || [];
  const i = list.indexOf(receipt);
  if (i !== -1) list.splice(i, 1);
  if (!list.length) pending.delete(receipt.target.id);
}

// Post the note into the caller, queued if it is busy. A caller that is gone is dropped silently.
function finish(receipt, body) {
  dropReceipt(receipt);
  const { caller, target } = receipt;
  if (caller.closing) return;
  const who = target.name ? `"${target.name}" (id ${target.id})` : `id ${target.id}`;
  const message =
    `[Reply from AIWeb session ${who} to your message. ` +
    `It answers what you asked; do not acknowledge it. Check it with aiweb_inspect before acting on it if unsure.]\n\n${body}`;
  Promise.resolve(caller.send({ type: "prompt", message, streamingBehavior: "followUp" })).catch(() => {});
}

const textOf = (m) =>
  (Array.isArray(m.content) ? m.content.filter((b) => b?.type === "text").map((b) => b.text) : [m.content])
    .filter((t) => typeof t === "string")
    .join("\n")
    .trim();

// The latest assistant text written after `since`, or "" when there is none.
function latestReply(messages, since) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || !(m.timestamp >= since)) continue;
    const text = textOf(m);
    if (text) return text.slice(0, RECEIPT_REPLY_MAX_CHARS);
  }
  return "";
}

// Called by the session hooks when a turn is over (idle, nothing queued).
export async function onTurnEnded(session, { aborted = false } = {}) {
  const list = [...(pending.get(session.id) || [])];
  if (!list.length) return;
  if (aborted) {
    for (const r of list) finish(r, "The session was stopped before it answered (aborted).");
    return;
  }
  const res = await session.send({ type: "get_messages" }).catch(() => null);
  const messages = res?.success ? res.data?.messages || [] : [];
  for (const r of list) finish(r, latestReply(messages, r.since) || "The turn ended with no text reply.");
}

// Called when a session closes ("closed") or its process exits ("exited").
export function onSessionGone(session, why) {
  const text =
    why === "closed" ? "The session was closed before it answered." : "The session's process exited before it answered; its turn is lost.";
  for (const r of [...(pending.get(session.id) || [])]) finish(r, text);
}
