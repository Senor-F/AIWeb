// Token, cost and plan-limit tracking for one Claude Code session: logs each finished turn to the
// usage log and keeps the figures the Stats page shows for the open chat.

import { recordLimits, recordReply } from "./usage-store.mjs";

const WINDOW_NAMES = { five_hour: "5h", seven_day: "7d", seven_day_opus: "7d_opus", seven_day_sonnet: "7d_sonnet" };

export class ClaudeUsage {
  constructor() {
    this.reset();
    this.totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    this.cost = 0;
    this.turns = 0;
  }

  // A new Claude Code process starts its running cost from zero.
  reset() {
    this.costSeen = 0;
    this.contextTokens = null;
    this.contextWindow = null;
  }

  // Each API call's usage: what it read is the current context size.
  onAssistant(usage) {
    if (!usage) return;
    this.contextTokens = (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.output_tokens || 0);
  }

  // End of a turn: usage covers the turn; total_cost_usd runs over the whole process.
  onResult(r, { sessionId, model, cwd }) {
    const u = r.usage || {};
    const total = Number(r.total_cost_usd) || 0;
    const cost = total >= this.costSeen ? total - this.costSeen : total;
    this.costSeen = total;
    const windows = Object.values(r.modelUsage || {}).map((m) => m.contextWindow).filter(Boolean);
    if (windows.length) this.contextWindow = Math.max(...windows);
    const line = { in: u.input_tokens || 0, out: u.output_tokens || 0, cr: u.cache_read_input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cost };
    this.turns += 1;
    this.cost += cost;
    Object.assign(this.totals, {
      input: this.totals.input + line.in, output: this.totals.output + line.out,
      cacheRead: this.totals.cacheRead + line.cr, cacheWrite: this.totals.cacheWrite + line.cw,
    });
    this.totals.total = this.totals.input + this.totals.output + this.totals.cacheRead + this.totals.cacheWrite;
    recordReply({ id: `cc-${sessionId}-${r.uuid || Date.now()}`, engine: "claude", billing: "plan", provider: "claude-code", model, cwd, ...line });
  }

  onRateLimit(info) {
    if (!info?.rateLimitType) return;
    const name = WINDOW_NAMES[info.rateLimitType] || info.rateLimitType;
    const w = { status: info.status };
    if (info.utilization != null) w.used = Number(info.utilization);
    if (info.resetsAt) w.resets = Number(info.resetsAt) * 1000;
    recordLimits({ [name]: w }, "claude");
  }

  stats(model) {
    const percent = this.contextTokens != null && this.contextWindow ? Math.round((this.contextTokens / this.contextWindow) * 100) : null;
    return {
      context: this.contextTokens != null ? { tokens: this.contextTokens, contextWindow: this.contextWindow, percent } : null,
      tokens: this.totals, cost: this.cost, replies: this.turns, model,
    };
  }
}
