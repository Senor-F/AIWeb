// AIWeb settings: command-line options, limits, allowed commands and the access token.

import { randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = join(HERE, "public");
export const PI_BRIDGE = join(HERE, "pi-bridge.ts");
export const PI_USAGE = join(HERE, "pi-usage.ts");
export const AIWEB_MCP = join(HERE, "aiweb-mcp.mjs"); // the same tools for Claude Code sessions
export const MAX_BODY_BYTES = 25 * 1024 * 1024; // room for a few pasted images
export const COMMAND_TIMEOUT_MS = 120_000;
export const HISTORY_LIMIT = 30;
export const AGENT_MESSAGE_LIMIT = 20; // messages one session may send to others ...
export const AGENT_MESSAGE_WINDOW_MS = 10 * 60_000; // ... within this time, so two agents cannot loop forever
export const AGENT_MESSAGE_MAX_CHARS = 100_000;
export const MAX_FILE_BYTES = 200 * 1024 * 1024; // largest file the viewer will fetch
export const FILE_TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".bmp": "image/bmp", ".avif": "image/avif", ".ico": "image/x-icon", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".html": "text/html", ".htm": "text/html",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4",
};
export const AUTH_MODES = ["api", "subscription"];
export const ENGINES = ["pi", "claude"];

// Reply receipts (waitForReply) and inspect limits, see receipts.mjs and agent-api.mjs.
export const RECEIPT_MAX_PER_CALLER = 5;
export const RECEIPT_TIMEOUT_MS = 30 * 60_000;
export const RECEIPT_REPLY_MAX_CHARS = 20_000;
export const INSPECT_COUNT = { def: 10, min: 1, max: 30 };
export const INSPECT_CHARS = { def: 2000, min: 200, max: 8000 };
export const INSPECT_TOTAL_MAX_CHARS = 40_000;
const CLAUDE_PERMISSION_MODES = ["auto", "acceptEdits", "plan", "dontAsk", "bypassPermissions"];

// Pi commands the page may send to a session. Everything else is refused.
export const ALLOWED_COMMANDS = new Set([
  "prompt",
  "abort",
  "clear_queue",
  "new_session",
  "get_state",
  "get_messages",
  "get_available_models",
  "set_model",
  "set_thinking_level",
  "get_available_thinking_levels",
  "get_session_stats",
  "get_commands",
  "set_session_name",
  "extension_ui_response",
]);

function parseArgs(argv) {
  const opts = {
    cwd: process.cwd(),
    root: homedir(),
    host: "127.0.0.1",
    port: 8787,
    pi: "pi",
    piArgs: [],
    max: 10,
    auth: "subscription",
    engine: "pi",
    claude: "claude",
    claudePermissionMode: "auto",
    claudeModel: "",
    subscriptionDir: join(homedir(), ".pi", "agent-subscription"),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--cwd") opts.cwd = next();
    else if (arg === "--root") opts.root = next();
    else if (arg === "--host") opts.host = next();
    else if (arg === "--port") opts.port = Number(next());
    else if (arg === "--max-sessions") opts.max = Number(next());
    else if (arg === "--pi") opts.pi = next();
    else if (arg === "--auth") opts.auth = next();
    else if (arg === "--subscription-dir") opts.subscriptionDir = next();
    else if (arg === "--engine") opts.engine = next();
    else if (arg === "--claude") opts.claude = next();
    else if (arg === "--claude-permission-mode") opts.claudePermissionMode = next();
    else if (arg === "--claude-model") opts.claudeModel = next();
    else if (arg === "--") {
      opts.piArgs = argv.slice(i + 1);
      break;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: aiweb [--cwd DIR] [--root DIR] [--port N] [--host ADDR] [--max-sessions N] [--auth api|subscription]\n" +
          "             [--subscription-dir DIR] [--engine pi|claude] [--claude PATH]\n" +
          "             [--claude-permission-mode MODE] [--claude-model MODEL] [--pi PATH] [-- extra pi args]\n" +
          "Serves a chat page for pi on http://HOST:PORT (default 127.0.0.1:8787).\n" +
          "The first session starts in --cwd; the page can open sessions in any folder under --root (default: home).\n" +
          "Sessions bill either pi's normal login (api) or a second pi config folder logged in with a\n" +
          "Claude subscription (subscription, default folder ~/.pi/agent-subscription).\n" +
          "Sessions can also run Claude Code itself (engine claude), with its own login and settings.\n" +
          "Claude Code permission mode defaults to auto; anything that would need approval is denied.\n" +
          "In a terminal, the page URL printed at start contains the access token.",
      );
      process.exit(0);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  opts.root = realpathSync(resolve(opts.root));
  opts.cwd = realpathSync(resolve(opts.cwd));
  if (!statSync(opts.cwd).isDirectory()) throw new Error(`Not a folder: ${opts.cwd}`);
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error("Bad --port");
  if (!Number.isInteger(opts.max) || opts.max < 1) throw new Error("Bad --max-sessions");
  if (!AUTH_MODES.includes(opts.auth)) throw new Error("--auth must be api or subscription");
  if (!ENGINES.includes(opts.engine)) throw new Error("--engine must be pi or claude");
  if (!CLAUDE_PERMISSION_MODES.includes(opts.claudePermissionMode)) throw new Error(`--claude-permission-mode must be one of ${CLAUDE_PERMISSION_MODES.join(", ")}`);
  opts.subscriptionDir = resolve(opts.subscriptionDir);
  return opts;
}

export const opts = parseArgs(process.argv.slice(2));
const fixedToken = process.env.AIWEB_TOKEN;
export const token = fixedToken || randomBytes(18).toString("base64url");
delete process.env.AIWEB_TOKEN; // every agent inherits this environment; each gets only its own /agent key

// The address printed at start. A fixed token stays out of service logs; a random one is only known from here.
export function startLink(isTerminal) {
  const host = opts.host === "0.0.0.0" ? "localhost" : opts.host;
  const link = `http://${host.includes(":") ? `[${host}]` : host}:${opts.port}/`;
  return fixedToken && !isTerminal ? `${link} (token: AIWEB_TOKEN)` : `${link}#t=${token}`;
}

export const ok = (data) => ({ type: "response", success: true, data });
export const fail = (error) => ({ type: "response", success: false, error });

// Where a session's bridge reaches this server. The key only allows the /agent actions (agent-api.mjs).
export function agentUrl() {
  const host = opts.host === "0.0.0.0" ? "127.0.0.1" : opts.host === "::" ? "::1" : opts.host;
  return `http://${host.includes(":") ? `[${host}]` : host}:${opts.port}`;
}
