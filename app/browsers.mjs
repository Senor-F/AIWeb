// AIWeb app: find a Chromium-family browser that can open the page as its own app window
// (`--app=URL`: no tabs or address bar, own taskbar entry) on Linux or Windows.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const WINDOWS = process.platform === "win32";

const LINUX_COMMANDS = [
  "chromium", "chromium-browser", "google-chrome-stable", "google-chrome",
  "brave-browser", "brave", "microsoft-edge-stable", "microsoft-edge", "vivaldi-stable", "vivaldi",
];
const LINUX_FLATPAKS = [
  "org.chromium.Chromium", "com.google.Chrome", "com.brave.Browser",
  "com.microsoft.Edge", "io.github.ungoogled_software.ungoogled_chromium", "com.vivaldi.Vivaldi",
];

function windowsCandidates() {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const tails = [
    ["Microsoft", "Edge", "Application", "msedge.exe"], // part of Windows 10 and 11
    ["Google", "Chrome", "Application", "chrome.exe"],
    ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
    ["Chromium", "Application", "chrome.exe"],
  ];
  return tails.flatMap((t) => roots.map((r) => join(r, ...t)));
}

function onPath(name) {
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  return null;
}

function installedFlatpaks() {
  if (!onPath("flatpak")) return new Set();
  const out = spawnSync("flatpak", ["list", "--app", "--columns=application"], { encoding: "utf8" });
  return new Set((out.stdout || "").split("\n").map((s) => s.trim()).filter(Boolean));
}

// Returns { cmd, args, profile } where args come before the browser flags, or null.
// `profile` is a folder the browser may write to (a Flatpak only sees its own data folder).
export function findBrowser(dataDir, override) {
  const profile = join(dataDir, "app-profile");
  if (override) return { cmd: override, args: [], profile, name: override };
  if (WINDOWS) {
    const exe = windowsCandidates().find((p) => existsSync(p));
    return exe ? { cmd: exe, args: [], profile, name: exe } : null;
  }
  for (const name of LINUX_COMMANDS) {
    const path = onPath(name);
    if (path) return { cmd: path, args: [], profile, name };
  }
  const flatpaks = installedFlatpaks();
  const id = LINUX_FLATPAKS.find((f) => flatpaks.has(f));
  if (!id) return null;
  const sandboxed = join(homedir(), ".var", "app", id, "aiweb-app-profile");
  return { cmd: "flatpak", args: ["run", id], profile: sandboxed, name: `flatpak ${id}` };
}

// Flags for one app window with its own profile, so it never mixes with the user's browsing
// and the browser process lives exactly as long as the window.
export function appArgs(browser, url) {
  // Notifications need a secure context; Chromium only trusts localhost by itself, so a LAN/remote
  // http: origin is declared secure for this window's own profile.
  const u = new URL(url);
  const lan = u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  return [
    ...browser.args,
    `--app=${url}`,
    `--user-data-dir=${browser.profile}`,
    "--class=AIWeb", // Linux window class, matched by the desktop entry's StartupWMClass
    "--no-first-run",
    "--no-default-browser-check",
    ...(lan ? [`--unsafely-treat-insecure-origin-as-secure=${u.origin}`] : []),
  ];
}

// Chromium holds this lock while a profile is open, also when a second launch handed over to it.
export function profileOpen(profile) {
  try {
    lstatSync(join(profile, WINDOWS ? "lockfile" : "SingletonLock")); // on Linux a symlink to nowhere
    return true;
  } catch {
    return false;
  }
}

// Last resort: the system's default browser, as a normal tab.
export function openDefault(url) {
  const [cmd, args] = WINDOWS ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  spawnSync(cmd, args, { stdio: "ignore", windowsHide: true });
}
