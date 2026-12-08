// Other AIWeb machines whose usage joins this one's Stats page (combined stats).
// <config dir>/aiweb/peers.json: { "name": "Desktop", "peers": [{ "name": "Deck", "url": "http://host:8787", "token": "…" }] }
// A peer with "messages": true may exchange session messages (name@machine); the other machine must list this one the same way.
// Keep the file private (chmod 600): it holds the other machines' access tokens.

import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

const CONFIG_DIR = process.platform === "win32"
  ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "aiweb")
  : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "aiweb");
const PEERS_FILE = process.env.AIWEB_PEERS_FILE || join(CONFIG_DIR, "peers.json");
const PEER_TIMEOUT_MS = 6000;

function readPeers() {
  try {
    const cfg = JSON.parse(readFileSync(PEERS_FILE, "utf8"));
    return { name: cfg.name || hostname(), peers: (cfg.peers || []).filter((p) => p.url && p.token).map((p) => ({ ...p, name: p.name || p.url })) };
  } catch {
    return { name: hostname(), peers: [] };
  }
}

export const machineName = () => readPeers().name;

async function call(peer, command, timeout = PEER_TIMEOUT_MS) {
  const res = await fetch(new URL("command", peer.url.replace(/\/?$/, "/")), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AIWeb-Token": peer.token },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json().catch(() => ({ success: false, error: `answered ${res.status}` }));
  if (!data.success) throw new Error(data.error || "refused");
  return data.data;
}

const peerError = (err) => (err.name === "TimeoutError" ? "no answer" : err.message === "fetch failed" ? "not reachable" : err.message);

// Ask every peer at once; an unreachable machine gives { name, error } instead of stopping the rest.
export function askPeers(command) {
  return Promise.all(readPeers().peers.map(async (peer) => {
    try {
      return { name: peer.name, ...(await call(peer, command)) };
    } catch (err) {
      return { name: peer.name, error: peerError(err) };
    }
  }));
}

const sameName = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

// Peers this machine may exchange session messages with ("messages": true).
export const messagingPeers = () => readPeers().peers.filter((p) => p.messages === true);

// Does this machine accept messages from the machine called `name`?
export const acceptsMessagesFrom = (name) => messagingPeers().some((p) => sameName(p.name, name));

export const peerNamed = (name) => readPeers().peers.find((p) => sameName(p.name, name));

// One command to a named peer (any case); throws an Error with a readable reason.
export async function sendToPeer(name, command) {
  const peer = peerNamed(name);
  if (!peer) throw new Error(`Unknown machine "${name}" (not in peers.json)`);
  try {
    return await call(peer, command, 10_000);
  } catch (err) {
    const why = peerError(err);
    throw new Error(why === "not reachable" || why === "no answer" ? `Machine "${peer.name}" is ${why === "no answer" ? "not answering" : "not reachable"}` : why);
  }
}
