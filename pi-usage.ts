// AIWeb usage log: pi extension that records each model reply (tokens, cost, billing) and the latest
// Claude plan limits, for AIWeb's Stats page. AIWeb loads it into its pi sessions; to count terminal pi
// sessions too, symlink it into <pi agent dir>/extensions/ (replies are de-duplicated by response id).
// Files: <data dir>/aiweb/usage/usage-YYYY-MM.jsonl (one line per reply) and plan-limits.json.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function usageDir() {
  if (process.env.AIWEB_USAGE_DIR) return process.env.AIWEB_USAGE_DIR;
  const data = process.platform === "win32"
    ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(data, "aiweb", "usage");
}

const LIMIT_HEADER = /^anthropic-ratelimit-unified-([0-9a-z_]+)-(utilization|reset|status)$/;
const SKIP_WINDOW = /overage|grace|fallback|representative/;

// "anthropic-ratelimit-unified-5h-utilization: 0.42" -> { "5h": { used: 0.42, ... } }
function parseLimits(headers: Record<string, string>) {
  const windows: Record<string, { used?: number; resets?: number; status?: string }> = {};
  for (const [rawKey, value] of Object.entries(headers || {})) {
    const m = LIMIT_HEADER.exec(rawKey.toLowerCase());
    if (!m || SKIP_WINDOW.test(m[1])) continue;
    const w = (windows[m[1]] ||= {});
    if (m[2] === "utilization") w.used = Number(value);
    else if (m[2] === "reset") w.resets = Number(value) * 1000;
    else w.status = String(value);
  }
  return windows;
}

function saveLimits(windows: object, status?: string) {
  const dir = usageDir();
  const file = join(dir, "plan-limits.json");
  mkdirSync(dir, { recursive: true });
  let old: { windows?: object } = {};
  try {
    old = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // first write
  }
  const at = Date.now();
  const stamped = Object.fromEntries(Object.entries(windows).map(([k, v]) => [k, { ...v, at, source: "pi" }]));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ windows: { ...old.windows, ...stamped }, status, at }));
  renameSync(tmp, file);
}

export default function (pi: ExtensionAPI) {
  let billing = process.env.AIWEB_BILLING || ""; // AIWeb knows; in a terminal the headers tell

  pi.on("after_provider_response", (event) => {
    try {
      const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const isPlan = Object.keys(headers).some((k) => k.startsWith("anthropic-ratelimit-unified-"));
      if (!process.env.AIWEB_BILLING && Object.keys(headers).length) billing = isPlan ? "plan" : "api";
      const windows = parseLimits(headers);
      if (Object.keys(windows).length) saveLimits(windows, headers["anthropic-ratelimit-unified-status"]);
    } catch {
      // usage logging must never disturb the session
    }
  });

  pi.on("message_end", (event, ctx) => {
    const m: any = event.message;
    if (m?.role !== "assistant" || !m.usage) return;
    try {
      const u = m.usage;
      const day = new Date();
      const month = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
      const line = {
        t: Date.now(), id: m.responseId || `${process.pid}-${Date.now()}`, engine: "pi",
        billing: billing || (m.provider === "anthropic" ? "unknown" : "api"),
        provider: m.provider, model: m.model, cwd: ctx.cwd,
        in: u.input || 0, out: u.output || 0, cr: u.cacheRead || 0, cw: u.cacheWrite || 0, cost: u.cost?.total || 0,
      };
      mkdirSync(usageDir(), { recursive: true });
      appendFileSync(join(usageDir(), `usage-${month}.jsonl`), `${JSON.stringify(line)}\n`);
    } catch {
      // usage logging must never disturb the session
    }
  });
}
