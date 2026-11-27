#!/usr/bin/env node
// AIWeb desktop app (Linux and Windows): opens AIWeb in its own window.
// Uses the running AIWeb server if there is one (e.g. the user service); otherwise starts one
// and stops it again when the window closes. No dependencies beyond Node and a Chromium-family
// browser (Edge ships with Windows); without one it falls back to the default browser.
//
// Settings come from the same env file as the service (AIWEB_TOKEN, AIWEB_HOST, AIWEB_PORT),
// overridden by the environment. Options: --print (show what would run), --browser PATH,
// --cwd DIR (first session's folder if a server is started; default: home).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appArgs, findBrowser, openDefault, profileOpen } from "./browsers.mjs";

const WINDOWS = process.platform === "win32";
const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const CONFIG_DIR = WINDOWS
  ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "aiweb")
  : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "aiweb");
const DATA_DIR = WINDOWS
  ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "aiweb")
  : join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "aiweb");
const ENV_FILE = join(CONFIG_DIR, "env");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const o = { print: false, browser: process.env.AIWEB_BROWSER || "", cwd: homedir() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--print") o.print = true;
    else if (argv[i] === "--browser" && argv[i + 1]) o.browser = argv[++i];
    else if (argv[i] === "--cwd" && argv[i + 1]) o.cwd = argv[++i];
    else throw new Error(`Unknown option ${argv[i]} (use --print, --browser PATH, --cwd DIR)`);
  }
  return o;
}

// KEY=VALUE lines; the environment wins. A missing token is created once and saved privately.
function loadSettings() {
  const file = {};
  if (existsSync(ENV_FILE)) {
    for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m) file[m[1]] = m[2];
    }
  }
  const get = (k, d) => process.env[k] || file[k] || d;
  const s = { token: get("AIWEB_TOKEN", ""), host: get("AIWEB_HOST", "127.0.0.1"), port: Number(get("AIWEB_PORT", "8787")) };
  if (!s.token) {
    s.token = randomBytes(18).toString("base64url");
    mkdirSync(CONFIG_DIR, { recursive: true });
    const old = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8").replace(/\n?$/, "\n") : "";
    writeFileSync(ENV_FILE, `${old.trim() ? old : ""}AIWEB_TOKEN=${s.token}\n`, { mode: 0o600 });
    chmodSync(ENV_FILE, 0o600); // the token gives full access to the agents
  }
  return s;
}

const urlHost = (h) => (h === "0.0.0.0" ? "127.0.0.1" : h === "::" ? "::1" : h);
const hostPart = (s) => { const h = urlHost(s.host); return h.includes(":") ? `[${h}]` : h; };

// Ask the event stream: "ok" (AIWeb with this token), "token" (AIWeb, other token), "down" (nothing listening).
function probe(s) {
  return new Promise((done) => {
    const path = `/events?t=${encodeURIComponent(s.token)}`;
    const req = request({ host: urlHost(s.host), port: s.port, path, timeout: 2000 }, (res) => {
      const events = res.statusCode === 200 && String(res.headers["content-type"]).startsWith("text/event-stream");
      done(events ? "ok" : res.statusCode === 401 ? "token" : "other");
      req.destroy(); // only the answer's headers matter, not the event stream
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => done("down"));
    req.end();
  });
}

async function startServer(s, cwd) {
  const child = spawn(process.execPath, [SERVER, "--cwd", cwd, "--host", s.host, "--port", String(s.port)], {
    env: { ...process.env, AIWEB_TOKEN: s.token },
    stdio: ["ignore", "inherit", "inherit"],
    windowsHide: true,
  });
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw new Error(`AIWeb server exited (code ${child.exitCode})`);
    if ((await probe(s)) === "ok") return child;
    await sleep(200);
  }
  child.kill();
  throw new Error("AIWeb server did not answer within 10 s");
}

function runBrowser(browser, url) {
  const child = spawn(browser.cmd, appArgs(browser, url), { stdio: "ignore", windowsHide: false });
  return new Promise((done) => { child.on("exit", done); child.on("error", (e) => { console.error(`${browser.name}: ${e.message}`); done(null); }); });
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const s = loadSettings();
  const url = `http://${hostPart(s)}:${s.port}/#t=${s.token}`;
  const browser = findBrowser(DATA_DIR, o.browser);
  if (o.print) {
    const shown = url.replace(s.token, "<token>");
    console.log(`server:  ${await probe(s)} at ${hostPart(s)}:${s.port} (settings: ${ENV_FILE})`);
    console.log(`browser: ${browser ? [browser.cmd, ...appArgs(browser, shown)].join(" ") : `none, default browser opens ${shown}`}`);
    return;
  }
  const state = await probe(s);
  if (state === "token") throw new Error(`An AIWeb server on port ${s.port} uses another token; set AIWEB_TOKEN in ${ENV_FILE}`);
  if (state === "other") throw new Error(`Port ${s.port} is used by something else; set AIWEB_PORT in ${ENV_FILE}`);
  const server = state === "ok" ? null : await startServer(s, o.cwd);
  const stopServer = () => server?.exitCode === null && server.kill("SIGTERM");
  process.on("SIGINT", stopServer);
  process.on("SIGTERM", stopServer);

  if (!browser) {
    openDefault(url);
    if (server) console.log("Opened in the default browser. The server runs until you press Ctrl+C.");
    return;
  }
  await runBrowser(browser, url);
  // A second launch hands the window to the open profile and exits at once: wait for that window too.
  while (server && profileOpen(browser.profile)) await sleep(2000);
  stopServer();
}

main().catch((e) => {
  console.error(`AIWeb: ${e.message}`);
  process.exit(1);
});
