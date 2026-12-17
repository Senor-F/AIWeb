// Agent questions: first answer wins and every client is told to close (pi-session.mjs + public/ask.js).
// Run: node tests/asks.test.mjs  (headless, < 1 s; exits 1 on failure)
import { readFileSync } from "node:fs";
import { ClaudeAsks } from "../claude-asks.mjs";
import { Session } from "../pi-session.mjs";
import { loadStatic } from "../http-util.mjs";

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`); if (!ok) failed = 1; };

async function server() {
  const out = [], written = [];
  const hooks = { broadcast: (r) => out.push(r), publish() {}, isShuttingDown: () => false, log() {}, turnEnded() {}, gone() {} };
  const s = new Session("/", "api", hooks);
  s.child = { stdin: { write: (l) => written.push(JSON.parse(l)) } };
  const ev = (o) => s.onRecord(JSON.stringify(o));
  ev({ type: "extension_ui_request", id: "a", method: "confirm", title: "x" });
  ev({ type: "extension_ui_request", id: "n", method: "notify", message: "hi" });
  const replay = s.openAsks().map((r) => r.id).join(",");
  check("server replays open asks (not notify)", replay === "a", replay);
  await s.send({ type: "extension_ui_response", id: "a", confirmed: true }); // phone answers
  await s.send({ type: "extension_ui_response", id: "a", confirmed: false }); // stale desktop answer
  ev({ type: "extension_ui_request", id: "b", method: "select", options: ["1"], timeout: 30 });
  await new Promise((r) => setTimeout(r, 60));
  ev({ type: "extension_ui_request", id: "c", method: "input" });
  ev({ type: "agent_start" });
  ev({ type: "agent_settled" });
  const closed = out.filter((r) => r.type === "aiweb_ui_closed").map((r) => r.id).join(",");
  check("server closes on answer, timeout, turn end", closed === "a,b,c", closed);
  check("server forwards only the first answer", JSON.stringify(written) === '[{"type":"extension_ui_response","id":"a","confirmed":true}]', JSON.stringify(written));
  check("server keeps no open asks", s.asks.size === 0, s.asks.size);
}
class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.on = {}; this.attrs = {}; this.dataset = {}; this.parent = null; this.value = ""; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { for (const c of k) { c.parent = this; this.kids.push(c); } }
  addEventListener(t, f) { this.on[t] = f; }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((c) => c !== this); this.parent = null; }
  all() { return this.kids.flatMap((c) => [c, ...c.all()]); }
  querySelector(sel) { return this.all().find((c) => sel.split(",").some((s) => { s = s.trim(); const [t, cl] = s.split("."); return c.tag === t && (!cl || (c.className || "").split(" ").includes(cl)); })) || null; }
  focus() {}
}


function web() {
  const body = new El("body");
  globalThis.document = { createElement: (t) => new El(t), body };
  const src = readFileSync(new URL("../public/ask.js", import.meta.url), "utf8");
  const api = new Function(`${src}; return { askShow, askDrop, openAsks };`)();
  const got = [];
  const btn = (label) => body.all().find((c) => c.tag === "button" && c.textContent === label);
  api.askShow({ id: "a", method: "confirm", title: "Push?", message: "git push" }, (f) => got.push(["a", f]));
  btn("Yes").on.click();
  api.askShow({ id: "b", method: "select", title: "Pick", options: ["x", "y"] }, (f) => got.push(["b", f]));
  api.askDrop("b"); // answered on another device
  api.askShow({ id: "c", method: "input", title: "Name", prefill: "p" }, (f) => got.push(["c", f]));
  body.all().find((c) => c.tag === "input").on.keydown({ key: "Enter" });
  api.askShow({ id: "d", method: "editor", title: "Edit" }, (f) => got.push(["d", f]));
  body.kids[0].on.keydown({ key: "Escape" });
  const want = [["a", { confirmed: true }], ["c", { value: "p" }], ["d", { cancelled: true }]];
  check("web sheets answer once; dropped ones stay unanswered", JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  check("web removes every sheet", body.kids.length === 0 && api.openAsks.size === 0, body.kids.length);
}

// Claude Code guard hook confirms (claude-asks.mjs): first answer wins, turn end refuses.
async function claude() {
  const out = [];
  const a = new ClaudeAsks((r) => out.push(r));
  const yes = a.confirm("Guard: x", "m", 60000);
  const id = out[0].id;
  check("claude confirm: open ask listed for replay", a.list().map((r) => r.id).join(",") === id, JSON.stringify(a.list()));
  a.answer({ id, confirmed: true });
  a.answer({ id, confirmed: false }); // stale second client
  const no = a.confirm("Guard: y", "m", 60000);
  a.closeAll(); // turn ended
  const got = [await yes, await no].join(",");
  check("claude confirm: first answer, then turn end refuses", got === "true,false", got);
  check("claude confirm: request + closed records", out.map((r) => r.type).join(",") === "extension_ui_request,aiweb_ui_closed,extension_ui_request,aiweb_ui_closed", out.map((r) => r.type).join(","));
  check("claude confirm: no open asks", a.open.size === 0, a.open.size);
}

// The page's dialogs live in ask.js; a script the server does not serve breaks every question (2026-12-17).
function served() {
  const dir = new URL("../public/", import.meta.url).pathname;
  const files = loadStatic(dir);
  const html = readFileSync(`${dir}index.html`, "utf8");
  const refs = [...html.matchAll(/(?:src|href)="([\w.-]+\.(?:js|css|svg))"/g)].map((m) => `/${m[1]}`);
  const missing = refs.filter((r) => !files.has(r));
  check("server serves every file index.html loads", refs.includes("/ask.js") && missing.length === 0, missing.join(","));
}

served();
await server();
await claude();
web();
process.exit(failed);
