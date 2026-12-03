// AIWeb usage: reads the reply log and plan limits that pi-usage.ts (pi) and claude-session.mjs (Claude Code)
// write, sums them for the Stats page, and keeps the API credit budget the owner enters.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DATA_DIR = process.platform === "win32"
  ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
  : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
export const USAGE_DIR = process.env.AIWEB_USAGE_DIR || join(DATA_DIR, "aiweb", "usage");
const LIMITS_FILE = join(USAGE_DIR, "plan-limits.json");
const BUDGET_FILE = join(USAGE_DIR, "budget.json");
const DAY_MS = 86_400_000;

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const dayKey = (d) => `${monthKey(d)}-${String(d.getDate()).padStart(2, "0")}`;

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  mkdirSync(USAGE_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

// ---------- writing (Claude Code sessions; pi writes through pi-usage.ts) ----------

export function recordReply(line) {
  try {
    mkdirSync(USAGE_DIR, { recursive: true });
    appendFileSync(join(USAGE_DIR, `usage-${monthKey(new Date())}.jsonl`), `${JSON.stringify({ t: Date.now(), ...line })}\n`);
  } catch (err) {
    console.error(`usage log: ${err.message}`);
  }
}

export function recordLimits(windows, source) {
  const old = readJson(LIMITS_FILE, {});
  const at = Date.now();
  const stamped = Object.fromEntries(Object.entries(windows).map(([k, v]) => [k, { ...old.windows?.[k], ...v, at, source }]));
  try {
    writeJson(LIMITS_FILE, { ...old, windows: { ...old.windows, ...stamped }, at });
  } catch (err) {
    console.error(`plan limits: ${err.message}`);
  }
}

// ---------- budget ----------

export function setBudget(amount, since) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return false;
  writeJson(BUDGET_FILE, { amount: value, since: Number(since) || Date.now() });
  return true;
}

// ---------- reading ----------

function readReplies(fromMs) {
  const seen = new Set();
  const out = [];
  const d = new Date(fromMs);
  for (let m = new Date(d.getFullYear(), d.getMonth(), 1); m <= new Date(); m.setMonth(m.getMonth() + 1)) {
    const file = join(USAGE_DIR, `usage-${monthKey(m)}.jsonl`);
    if (!existsSync(file)) continue;
    for (const text of readFileSync(file, "utf8").split("\n")) {
      if (!text) continue;
      try {
        const r = JSON.parse(text);
        if (r.t < fromMs || seen.has(r.id)) continue;
        seen.add(r.id);
        out.push(r);
      } catch {
        // a line cut short by a crash
      }
    }
  }
  return out;
}

const emptyTotals = () => ({ replies: 0, in: 0, out: 0, cr: 0, cw: 0, cost: 0 });
function add(totals, r) {
  totals.replies += 1;
  for (const k of ["in", "out", "cr", "cw", "cost"]) totals[k] += Number(r[k]) || 0;
}

// Totals per billing kind ("plan", "api", "unknown") for each period, plus per model and per day.
export function usageSummary() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const budget = readJson(BUDGET_FILE, null);
  const periods = { today, week: today - 6 * DAY_MS, month: new Date(now.getFullYear(), now.getMonth(), 1).getTime() };
  if (budget) periods.budget = budget.since;
  const from = Math.min(...Object.values(periods), today - 13 * DAY_MS);
  const totals = Object.fromEntries(Object.keys(periods).map((p) => [p, {}]));
  const models = {};
  const days = {};
  for (const r of readReplies(from)) {
    const kind = r.billing || "unknown";
    for (const [p, start] of Object.entries(periods)) if (r.t >= start) add((totals[p][kind] ||= emptyTotals()), r);
    if (r.t >= periods.month) add((models[`${kind}|${r.model || "?"}`] ||= emptyTotals()), r);
    if (r.t >= today - 13 * DAY_MS) add(((days[dayKey(new Date(r.t))] ||= {})[kind] ||= emptyTotals()), r);
  }
  return { limits: readJson(LIMITS_FILE, null), totals, models, days, budget, periods, now: Date.now(), dir: USAGE_DIR };
}
