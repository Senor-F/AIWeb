// Other AIWeb machines whose usage joins this one's Stats page (combined stats).
// <config dir>/aiweb/peers.json: { "name": "Desktop", "peers": [{ "name": "Deck", "url": "http://host:8787", "token": "…" }] }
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
    return { name: cfg.name || hostname(), peers: (cfg.peers || []).filter((p) => p.url && p.token) };
  } catch {
    return { name: hostname(), peers: [] };
  }
}

export const machineName = () => readPeers().name;

async function call(peer, command) {
  const res = await fetch(new URL("command", peer.url.replace(/\/?$/, "/")), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AIWeb-Token": peer.token },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({ success: false, error: `answered ${res.status}` }));
  if (!data.success) throw new Error(data.error || "refused");
  return data.data;
}

// Ask every peer at once; an unreachable machine gives { name, error } instead of stopping the rest.
export function askPeers(command) {
  return Promise.all(readPeers().peers.map(async (peer) => {
    try {
      return { name: peer.name || peer.url, ...(await call(peer, command)) };
    } catch (err) {
      return { name: peer.name || peer.url, error: err.name === "TimeoutError" ? "no answer" : err.message === "fetch failed" ? "not reachable" : err.message };
    }
  }));
}
