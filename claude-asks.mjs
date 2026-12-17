// Owner confirm dialogs for Claude Code sessions. Claude runs with --permission-prompts none, so its
// PreToolUse guard hook asks through POST /agent {action: "confirm"} instead; the question goes to every
// client as a pi-style extension_ui_request, the first answer wins, the others' dialogs close.
import { randomUUID } from "node:crypto";

const MAX_TIMEOUT_MS = 15 * 60 * 1000;

export class ClaudeAsks {
  constructor(emit) {
    this.emit = emit; // record -> broadcast with the session id
    this.open = new Map(); // id -> { done, timer, record }
  }

  // Resolves true (allowed) or false (refused, timed out, session gone).
  confirm(title, message, timeout) {
    const ms = Math.min(Math.max(Number(timeout) || MAX_TIMEOUT_MS, 1000), MAX_TIMEOUT_MS);
    const id = randomUUID();
    const record = { type: "extension_ui_request", id, method: "confirm", title: String(title || "Confirm"), message: String(message || ""), timeout: ms };
    return new Promise((done) => {
      const timer = setTimeout(() => this.close(id, false), ms);
      this.open.set(id, { done, timer, record });
      this.emit(record);
    });
  }

  // Open dialogs, for a client that opens the session after they were sent (aiweb_open_asks).
  list() {
    return [...this.open.values()].map((a) => a.record);
  }

  answer(response) {
    this.close(response.id, response.confirmed === true && !response.cancelled);
  }

  close(id, result) {
    const ask = this.open.get(id);
    if (!ask) return;
    clearTimeout(ask.timer);
    this.open.delete(id);
    this.emit({ type: "aiweb_ui_closed", id });
    ask.done(result);
  }

  closeAll() {
    for (const id of [...this.open.keys()]) this.close(id, false);
  }
}
