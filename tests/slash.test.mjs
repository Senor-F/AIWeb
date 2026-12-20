// Typed /commands in pi sessions (slash-commands.mjs): built-ins become RPC commands, pi's own commands and
// paths pass through, unknown ones never reach the model. Fake pi. Run: node tests/slash.test.mjs  (headless, ~1 s)
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "aiweb-slash-"));
process.env.XDG_CONFIG_HOME = dir; // names.json stays in the scratch folder
const { opts } = await import("../config.mjs");
const { Session } = await import("../pi-session.mjs");
const { parseSlash, runSlash } = await import("../slash-commands.mjs");

// Fake pi: answers the RPC commands AIWeb uses and keeps every command it got (fake_log).
const fake = join(dir, "fake-pi.mjs");
writeFileSync(fake, `#!/usr/bin/env node
import { createInterface } from "node:readline";
const got = [];
let file = ${JSON.stringify(join(dir, "chat.jsonl"))};
const models = [{ provider: "anthropic", id: "claude-sonnet-9", name: "Sonnet" }, { provider: "anthropic", id: "claude-opus-9", name: "Opus" }];
const answers = {
  get_state: () => ({ sessionFile: file, sessionName: "", pid: process.pid, model: models[0], thinkingLevel: "low" }),
  get_commands: () => ({ commands: [{ name: "fix-tests", source: "prompt" }, { name: "skill:foo", source: "skill" }] }),
  compact: () => ({ tokensBefore: 150000, estimatedTokensAfter: 32000 }),
  get_available_models: () => ({ models }),
  export_html: (c) => ({ path: c.outputPath || "/out/chat.html" }),
  get_session_stats: () => ({ sessionFile: file, userMessages: 3, toolCalls: 2, tokens: { total: 4200 }, cost: 0.5 }),
  new_session: () => { file = file.replace(/(-\\d+)?\\.jsonl$/, "-" + got.length + ".jsonl"); return { cancelled: false }; },
  prompt: () => ({ disposition: "started" }),
  fake_log: () => got.splice(0),
};
createInterface({ input: process.stdin }).on("line", (l) => {
  const c = JSON.parse(l);
  if (c.type === "switch_session") file = c.sessionPath;
  if (c.type !== "fake_log") got.push(c);
  process.stdout.write(JSON.stringify({ type: "response", id: c.id, success: true, data: (answers[c.type] || (() => ({})))(c) }) + "\\n");
});
`);
chmodSync(fake, 0o755);
writeFileSync(join(dir, "chat.jsonl"), "{}\n");
opts.pi = fake;
opts.piArgs = [];

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`); if (!ok) failed = 1; };
const out = [];
const hooks = { broadcast: (r) => out.push(r), publish() {}, isShuttingDown: () => false, log() {}, turnEnded() {}, gone() {} };
const s = new Session(dir, "api", hooks);
s.start();
const log = async () => (await s.send({ type: "fake_log" })).data.map((c) => c.type);
const run = async (message, type = "prompt") => {
  out.length = 0;
  const r = await runSlash(s, { type, message });
  return { r, note: out.find((x) => x.type === "aiweb_command_result"), sent: await log() };
};

check("parse: path, bare slash and words", parseSlash("/home/user/x is broken") === null && parseSlash("/") === null && parseSlash("hi /new") === null && JSON.stringify(parseSlash(" /compact  keep code ")) === '{"name":"compact","arg":"keep code"}', "");
let t = await run("/home/user/x is broken");
check("a path goes to pi as text", t.r === null && !t.note, JSON.stringify(t));
t = await run("/fix-tests now");
check("prompt template passes through", t.r === null && t.sent.join() === "get_commands", t.sent);
t = await run("/skill:foo");
check("/skill:name passes through", t.r === null, JSON.stringify(t.r));
t = await run("/bogus thing");
check("unknown command: notice, nothing to the model", t.r.success && /Unknown command \/bogus/.test(t.note?.error) && /\/fix-tests/.test(t.note.error) && !t.sent.includes("prompt"), JSON.stringify(t));
t = await run("/resume");
check("terminal-only command says so", /only in pi's terminal; use Past chats/.test(t.note?.error), t.note?.error);
t = await run("//etc/hosts is odd");
check("// sends the rest as text", t.r.success && t.sent.join() === "prompt", t.sent);
t = await run("/new");
check("/new -> new_session, reload", t.sent[0] === "new_session" && t.note?.reload && /New chat started/.test(t.note.text), JSON.stringify(t));
t = await run("/compact keep code");
check("/compact -> compact with instructions", t.sent[0] === "compact" && t.note?.text === "Compacted: 150k -> 32k tokens.", JSON.stringify(t.note));
t = await run("/model opus");
check("/model <name> -> set_model", t.sent.includes("set_model") && t.note?.text === "Model: anthropic/claude-opus-9.", JSON.stringify(t.note));
t = await run("/model claude");
check("/model ambiguous: lists matches", /several models/.test(t.note?.error) && !t.sent.includes("set_model"), JSON.stringify(t.note));
t = await run("/name  My  work ");
check("/name -> set_session_name", t.sent.join() === "set_session_name" && t.note?.text === "Name: My work.", JSON.stringify(t));
t = await run("/export");
check("/export -> export_html", t.note?.text === "Exported: /out/chat.html", JSON.stringify(t.note));
t = await run("/thinking HIGH");
check("/thinking -> set_thinking_level", t.sent.join() === "set_thinking_level" && t.note?.text === "Thinking: high.", JSON.stringify(t));
t = await run("/session");
check("/session -> stats line", /3 messages, 2 tool calls, 4k tokens, \$0\.50/.test(t.note?.text), t.note?.text);
s.onRecord(JSON.stringify({ type: "agent_start" }));
t = await run("/new", "steer");
check("/new refused while busy", /still working/.test(t.note?.error) && !t.sent.length, JSON.stringify(t));
s.onRecord(JSON.stringify({ type: "agent_settled" }));
const before = (await s.send({ type: "get_state" })).data.pid;
t = await run("/reload");
const after = (await s.send({ type: "get_state" })).data.pid;
check("/reload -> new pi process", t.note?.reload && after && after !== before, `${before} -> ${after} ${JSON.stringify(t.note)}`);

s.closing = true;
await s.stop();
rmSync(dir, { recursive: true, force: true });
process.exit(failed);
