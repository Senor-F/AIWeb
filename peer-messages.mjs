// Session messages between AIWeb machines ("Bee@Deck"): sender side (address, relay, remote list) and the receiver's checks.
// Both machines must list each other in peers.json with "messages": true (see peers.mjs).

import { AGENT_MESSAGE_LIMIT, AGENT_MESSAGE_MAX_CHARS, AGENT_MESSAGE_WINDOW_MS, fail, ok } from "./config.mjs";
import { acceptsMessagesFrom, machineName, messagingPeers, peerNamed, sendToPeer } from "./peers.mjs";

// "Bee@Deck" -> { session: "Bee", machine: "Deck" }, or null when there is no "@machine" part.
export function splitAddress(to) {
  if (typeof to !== "string") return null;
  const i = to.lastIndexOf("@");
  const session = to.slice(0, i).trim();
  const machine = to.slice(i + 1).trim();
  return i > 0 && session && machine ? { session, machine } : null;
}

const from = (s) => ({ machine: machineName(), id: s.id, name: s.name || "", cwd: s.cwd });

// Sends one message to a session on another machine. `user` marks an @-mention typed by the user.
export async function relayMessage(addr, sender, text, urgent, user = false) {
  const peer = peerNamed(addr.machine);
  if (!peer) return fail(`Unknown machine "${addr.machine}" (not in peers.json)`);
  if (peer.messages !== true) return fail(`Machine "${peer.name}" does not take messages (set "messages": true for it in peers.json)`);
  try {
    const data = await sendToPeer(peer.name, { type: "aiweb_peer_message", from: from(sender), to: addr.session, message: text, urgent: Boolean(urgent), ...(user ? { user: true } : {}) });
    return ok({ ...data, id: `${data.id}@${peer.name}`, machine: peer.name });
  } catch (err) {
    return fail(err.message);
  }
}

// The sessions of every messaging peer, asked in parallel: [{ name, sessions } | { name, error }].
export function peerSessions() {
  return Promise.all(messagingPeers().map(async (p) => {
    try {
      return { name: p.name, ...(await sendToPeer(p.name, { type: "aiweb_peer_list", from: { machine: machineName() } })) };
    } catch (err) {
      return { name: p.name, error: `unreachable (${err.message})` };
    }
  }));
}

// ---------- receiving ----------

const recent = new Map(); // "<machine>:<id>" -> send times

// The receiver's checks for a relayed message; ok() or a failure the sender gets back.
export function acceptPeerList(cmd) {
  const machine = cmd?.from?.machine;
  if (acceptsMessagesFrom(machine)) return ok();
  return fail(`Machine "${machineName()}" does not accept messages from "${machine}" (set "messages": true for it in its peers.json)`);
}

export function acceptPeerMessage(cmd) {
  const machine = cmd?.from?.machine;
  const known = acceptPeerList(cmd);
  if (!known.success) return known;
  if (typeof cmd.message !== "string" || !cmd.message.trim()) return fail("Empty message");
  if (cmd.message.length > AGENT_MESSAGE_MAX_CHARS) return fail(`Message longer than ${AGENT_MESSAGE_MAX_CHARS} characters`);
  if (cmd.user) return ok();
  const key = `${machine}:${cmd.from.id}`;
  const now = Date.now();
  const times = (recent.get(key) || []).filter((t) => now - t < AGENT_MESSAGE_WINDOW_MS);
  if (times.length >= AGENT_MESSAGE_LIMIT) return fail(`Message limit reached for ${key} (${AGENT_MESSAGE_LIMIT} per ${AGENT_MESSAGE_WINDOW_MS / 60_000} minutes)`);
  recent.set(key, [...times, now]);
  return ok();
}

// The prompt header naming the remote sender.
export function peerHeader(cmd) {
  const { machine, id, name, cwd } = cmd.from;
  const who = name ? `"${name}" (id ${id})` : `id ${id}`;
  if (cmd.user) return `[Message from the user, typed in the chat of AIWeb session ${who} on machine ${machine}. Answer it normally; the user reads your reply here.]`;
  return `[Message from AIWeb session ${who} on machine ${machine}, working in ${cwd}. To answer, use the aiweb_send tool with to="${id}@${machine}"; your normal reply is seen only by the user. ` +
    "Answer only if the message asks for something; send no acknowledgements, thanks or status notes.]";
}
