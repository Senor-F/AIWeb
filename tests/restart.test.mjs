// "Restart pi": a new pi process reopens the same chat; refused while busy or already restarting (pi-session.mjs).
// Uses a fake pi (Node script speaking the RPC lines). Run: node tests/restart.test.mjs  (headless, ~1 s; exits 1 on failure)
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "aiweb-restart-"));
process.env.XDG_CONFIG_HOME = dir; // names.json stays in the scratch folder
const { opts } = await import("../config.mjs");
const { Session } = await import("../pi-session.mjs");

// Fake pi: opens a fresh chat file per process; switch_session moves to the given one; reports its pid.
const fake = join(dir, "fake-pi.mjs");
writeFileSync(fake, `#!/usr/bin/env node
import { createInterface } from "node:readline";
let file = ${JSON.stringify(dir)} + "/new-" + process.pid + ".jsonl";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
  const c = JSON.parse(l);
  if (c.type === "switch_session") file = c.sessionPath;
  const data = c.type === "get_state" ? { sessionFile: file, sessionName: file.endsWith("chat.jsonl") ? "old chat" : "", pid: process.pid } : {};
  out({ type: "response", id: c.id, success: true, data });
});
`);
chmodSync(fake, 0o755);
opts.pi = fake;
opts.piArgs = [];

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`); if (!ok) failed = 1; };
const hooks = { broadcast() {}, publish() {}, isShuttingDown: () => false, log() {}, turnEnded() {}, gone() {} };
const pid = async (s) => (await s.send({ type: "get_state" })).data?.pid;

const chat = join(dir, "chat.jsonl");
writeFileSync(chat, "{}\n");
const s = new Session(dir, "api", hooks);
s.start();
await s.send({ type: "switch_session", sessionPath: chat });
const first = await pid(s);

s.onRecord(JSON.stringify({ type: "agent_start" }));
const busy = await s.restart();
check("refused while pi works", !busy.success && /still working/.test(busy.error) && (await pid(s)) === first, JSON.stringify(busy));
s.onRecord(JSON.stringify({ type: "agent_settled" }));

const [a, b] = await Promise.all([s.restart(), s.restart()]);
check("second restart at once is refused", a.success && !b.success && /already restarting/.test(b.error), JSON.stringify([a, b]));
const second = await pid(s);
check("new pi process", second && second !== first, `${first} -> ${second}`);
const state = (await s.send({ type: "get_state" })).data;
check("same chat reopened, name kept", state.sessionFile === chat && s.name === "old chat", JSON.stringify({ file: state.sessionFile, name: s.name }));
check("old pi gone, no auto-restart pending", !s.restartTimer && s.child?.pid === second, s.child?.pid);

const fresh = new Session(dir, "api", hooks);
const down = await fresh.restart();
check("refused when pi is not running", !down.success && /not running/.test(down.error), JSON.stringify(down));

s.closing = true;
await s.stop();
rmSync(dir, { recursive: true, force: true });
check("scratch removed", !existsSync(dir), dir);
process.exit(failed);
