// AIWeb pi session: one `pi --mode rpc` child process, relayed as events through hooks.

import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { applySticky } from "./names.mjs";
import { COMMAND_TIMEOUT_MS, PI_BRIDGE, PI_USAGE, agentUrl, fail, ok, opts } from "./config.mjs";
import { USAGE_DIR } from "./usage-store.mjs";
import { listPiHistory } from "./history.mjs";
import { execTool, spawnTool } from "./spawn-util.mjs";

// Dialog methods of pi's extension UI: they wait for one answer.
const ASK_METHODS = new Set(["confirm", "select", "input", "editor"]);

// ---------- billing: which pi config folder (and so which login) a session uses ----------

function piEnv(auth) {
  const env = { ...process.env };
  if (auth === "subscription") env.PI_CODING_AGENT_DIR = opts.subscriptionDir;
  // The shell may default pi to the plan folder; API credits must still use pi's normal folder.
  else if (env.PI_CODING_AGENT_DIR && resolve(env.PI_CODING_AGENT_DIR) === opts.subscriptionDir) delete env.PI_CODING_AGENT_DIR;
  return env;
}

// Ask pi whether a billing mode has a working Anthropic login. Never reads the credentials itself.
export function checkAuth(auth) {
  if (auth === "subscription" && !existsSync(opts.subscriptionDir)) return Promise.resolve(false);
  return new Promise((done) => {
    execTool(opts.pi, ["auth", "check", "--provider", "anthropic"], { env: piEnv(auth), timeout: 30_000 }, (err, stdout) =>
      done(!err && stdout.trim() === "ready"),
    );
  });
}

// hooks: { broadcast(record), publish(), isShuttingDown(), log(text), turnEnded(session, {aborted}), gone(session, why) }, as for ClaudeSession.
export class Session {
  constructor(cwd, auth, hooks) {
    this.hooks = hooks;
    this.engine = "pi";
    this.id = randomUUID().slice(0, 8);
    this.cwd = cwd;
    this.auth = auth;
    this.name = "";
    this.busy = false;
    this.created = Date.now();
    this.child = null;
    this.pending = new Map(); // command id -> { done, timer }
    this.buffer = Buffer.alloc(0);
    this.restartTimer = null;
    this.closing = false;
    this.restarting = false;
    this.agentKey = randomBytes(24).toString("base64url");
    this.sentMessages = []; // send times, for the message limit
    this.asks = new Map(); // open dialog request id -> { timer (or null), record } (record re-shown on session open)
  }

  info() {
    return { id: this.id, engine: this.engine, cwd: this.cwd, auth: this.auth, name: this.name, busy: this.busy, running: Boolean(this.child), created: this.created };
  }

  start() {
    this.restartTimer = null;
    const env = { ...piEnv(this.auth), AIWEB_AGENT_URL: agentUrl(), AIWEB_AGENT_KEY: this.agentKey };
    Object.assign(env, { AIWEB_USAGE_DIR: USAGE_DIR, AIWEB_BILLING: this.auth === "subscription" ? "plan" : "api" });
    const child = spawnTool(opts.pi, ["--mode", "rpc", "-e", PI_BRIDGE, "-e", PI_USAGE, ...opts.piArgs], { cwd: this.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.buffer = Buffer.alloc(0);
    console.log(`[${this.id}] pi started (pid ${child.pid}, ${this.auth}) in ${this.cwd}`);

    // Split only on LF: Unicode line separators are valid inside JSON strings.
    child.stdout.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      let nl;
      while ((nl = this.buffer.indexOf(0x0a)) !== -1) {
        let line = this.buffer.subarray(0, nl).toString("utf8");
        this.buffer = this.buffer.subarray(nl + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line) this.onRecord(line);
      }
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[${this.id}] ${chunk}`));
    child.on("error", (err) => console.error(`[${this.id}] pi failed to start: ${err.message}`));
    child.on("exit", (code, signal) => {
      console.log(`[${this.id}] pi exited (code ${code}, signal ${signal})`);
      if (this.child === child) this.child = null;
      this.busy = false;
      for (const [id, { done, timer }] of this.pending) {
        clearTimeout(timer);
        done({ type: "response", id, success: false, error: "pi exited" });
      }
      this.pending.clear();
      this.closeAsks();
      this.hooks.gone(this, "exited");
      if (!this.hooks.isShuttingDown() && !this.closing) {
        this.hooks.broadcast({ type: "aiweb_status", sid: this.id, status: "pi_exited", code, signal });
        this.restartTimer = setTimeout(() => {
          this.start();
          applySticky(this); // the restarted pi opens a new chat
        }, 2000);
      }
      this.hooks.publish();
    });
    this.hooks.broadcast({ type: "aiweb_status", sid: this.id, status: "pi_started", cwd: this.cwd });
    this.hooks.publish();
  }

  onRecord(line) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      return; // stdout is protocol-only; ignore anything malformed
    }
    if (record.type === "response" && record.id && this.pending.has(record.id)) {
      const { done, timer } = this.pending.get(record.id);
      clearTimeout(timer);
      this.pending.delete(record.id);
      done(record);
      return;
    }
    if (record.type === "agent_start" && !this.busy) {
      this.busy = true;
      this.hooks.publish();
    } else if (record.type === "agent_settled" && this.busy) {
      this.busy = false;
      this.hooks.publish();
      this.hooks.turnEnded(this, { aborted: Boolean(record.aborted) });
      this.closeAsks(); // pi no longer waits for them
    } else if (record.type === "extension_ui_request" && ASK_METHODS.has(record.method)) {
      const timer = record.timeout > 0 ? setTimeout(() => this.closeAsk(record.id), record.timeout) : null;
      this.asks.set(record.id, { timer, record: { ...record, sid: this.id } });
    } else if (record.type === "session_info_changed") {
      this.name = record.name || "";
      this.hooks.publish();
    }
    this.hooks.broadcast({ ...record, sid: this.id });
  }

  send(command) {
    return new Promise((done) => {
      if (!this.child) return done(fail("pi is not running"));
      // UI responses carry pi's own request id and get no reply.
      // Only the first answer from any client counts; the others' dialogs close.
      if (command.type === "extension_ui_response") {
        if (!this.asks.has(command.id)) return done(ok());
        this.closeAsk(command.id);
        this.child.stdin.write(JSON.stringify(command) + "\n");
        return done(ok());
      }
      const id = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        done({ type: "response", id, success: false, error: "Timed out waiting for pi" });
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(id, { done, timer });
      this.child.stdin.write(JSON.stringify({ ...command, id }) + "\n");
    });
  }

  // Tells every client to drop a dialog that was answered elsewhere, timed out or lost its turn.
  closeAsk(id) {
    if (!this.asks.has(id)) return;
    clearTimeout(this.asks.get(id).timer);
    this.asks.delete(id);
    this.hooks.broadcast({ type: "aiweb_ui_closed", sid: this.id, id });
  }

  // Open dialogs, for a client that opens this session after they were sent (aiweb_open_asks).
  openAsks() {
    return [...this.asks.values()].map((a) => a.record);
  }

  closeAsks() {
    for (const id of [...this.asks.keys()]) this.closeAsk(id);
  }

  // Context and token use of the open chat, for the Stats page. Pi answers even while busy.
  async stats() {
    const quick = (command) => Promise.race([this.send(command), new Promise((done) => setTimeout(() => done(fail("slow")), 5000))]);
    const [stats, state] = await Promise.all([quick({ type: "get_session_stats" }), quick({ type: "get_state" })]);
    const d = stats.data || {};
    return { context: d.contextUsage || null, tokens: d.tokens || null, cost: d.cost ?? null, replies: d.assistantMessages ?? null, model: state.data?.model?.id || null };
  }

  // Orderly shutdown: close stdin, then SIGTERM if pi takes too long.
  stop() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise((done) => {
      child.once("exit", done);
      child.stdin.end();
      setTimeout(() => child.kill("SIGTERM"), 5000).unref();
    });
  }

  // Pi cannot change folders while running, so stop it and start a new one there.
  async moveTo(dir) {
    this.closing = true;
    await this.stop();
    this.closing = false;
    this.cwd = dir;
    this.name = "";
    this.start();
  }

  // Real path, so the same chat compares equal from either pi config folder.
  async currentFile() {
    const state = await this.send({ type: "get_state" });
    const file = state.success ? state.data?.sessionFile : undefined;
    if (!file) return undefined;
    try {
      return realpathSync(file);
    } catch {
      return join(realpathSync(dirname(file)), basename(file)); // chat not written yet
    }
  }

  async history(openFiles) {
    return listPiHistory(await this.currentFile(), openFiles);
  }

  async resume(file, openFiles) {
    const current = await this.currentFile();
    if (!current) return fail("This session is not being saved, so it cannot resume chats.");
    // Only files from this folder's own history, by plain file name.
    if (typeof file !== "string" || basename(file) !== file || !file.endsWith(".jsonl")) return fail("Bad chat file");
    const target = join(dirname(current), file);
    if (openFiles.has(target)) return fail("That chat is already open in another session.");
    const result = await this.send({ type: "switch_session", sessionPath: target });
    if (result.success) {
      const state = await this.send({ type: "get_state" });
      this.name = state.data?.sessionName || "";
      this.hooks.publish();
      await applySticky(this);
    }
    return result;
  }

  // Restart with the other login, then reopen the same chat so nothing is lost.
  async changeAuth(auth) {
    await this.reopen(await this.currentFile(), auth);
  }

  // A new pi process on the same chat: extensions are read again (pi caches them per process).
  // Refused while a turn runs or another restart is under way, so no reply is cut off.
  async restart() {
    if (this.restarting) return fail("Pi is already restarting.");
    if (this.busy) return fail("Pi is still working: wait for the reply or stop it, then restart.");
    if (!this.child) return fail("Pi is not running; it restarts by itself.");
    this.restarting = true;
    try {
      const file = await this.currentFile();
      if (!file) return fail("This session is not being saved, so a restart would lose the chat.");
      if (this.busy) return fail("Pi is still working: wait for the reply or stop it, then restart.");
      await this.reopen(file, this.auth);
    } finally {
      this.restarting = false;
    }
    return ok(this.info());
  }

  async reopen(file, auth) {
    this.closing = true;
    await this.stop();
    this.closing = false;
    this.auth = auth;
    this.start();
    if (file && existsSync(file)) {
      await this.send({ type: "switch_session", sessionPath: file });
      const state = await this.send({ type: "get_state" });
      this.name = state.data?.sessionName || "";
    }
    await applySticky(this);
    this.hooks.publish();
  }
}
