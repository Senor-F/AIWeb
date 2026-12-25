// The page token never reaches an agent's environment or a service log; each agent gets its own /agent key.
// Starts a real server with a fake agent. Run: node tests/token-env.test.mjs  (headless, ~0.3 s; exits 1 on failure)
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "server.mjs");
const TOKEN = "test-page-token";
const dir = mkdtempSync(join(tmpdir(), "aiweb-token-"));
const seen = join(dir, "seen.jsonl");

// Fake pi and Claude Code: note what the environment holds, then wait like a real agent.
const fake = join(dir, "fake-agent.mjs");
writeFileSync(fake, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const kind = process.argv[2] === "auth" ? "auth" : process.argv.includes("rpc") ? "pi" : "claude";
const leaked = Object.values(process.env).includes(${JSON.stringify(TOKEN)});
const key = Boolean(process.env.AIWEB_AGENT_KEY);
appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ kind, leaked, key }) + "\\n");
if (kind !== "auth") process.stdin.resume();
`);
chmodSync(fake, 0o755);

const freePort = () => new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});

async function until(ready) {
  for (let i = 0; i < 100; i++) {
    if (ready()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`);
  if (!ok) failed = 1;
};

const port = await freePort();
const args = ["--cwd", dir, "--root", dir, "--port", String(port), "--pi", fake, "--claude", fake, "--auth", "api"];
const env = {
  ...process.env,
  AIWEB_TOKEN: TOKEN,
  XDG_CONFIG_HOME: dir,
  XDG_DATA_HOME: dir,
  CLAUDE_CONFIG_DIR: dir,
};
delete env.AIWEB_AGENT_KEY; // set when the test itself runs inside an AIWeb session
const server = spawn(process.execPath, [SERVER, ...args, "--subscription-dir", dir], { env });
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const lines = () => (existsSync(seen) ? readFileSync(seen, "utf8").trim().split("\n") : []);
const agents = () => lines().map((l) => JSON.parse(l));
const command = (token) => fetch(`http://127.0.0.1:${port}/command`, {
  method: "POST",
  headers: { "X-AIWeb-Token": token },
  body: JSON.stringify({ type: "aiweb_create_session", path: dir, engine: "claude" }),
});

check("server starts", await until(() => log.includes("AIWeb ready")), log);
check("a wrong token is refused", (await command("wrong")).status === 401);
check("the page token still works", (await (await command(TOKEN)).json()).success === true);
const kinds = ["pi", "claude", "auth"];
await until(() => kinds.every((k) => agents().some((a) => a.kind === k)));
for (const kind of kinds) {
  const found = agents().filter((a) => a.kind === kind);
  const clean = found.length > 0 && found.every((a) => !a.leaked);
  check(`${kind}: started without the page token`, clean, JSON.stringify(found));
}
const keyed = agents().filter((a) => a.kind !== "auth").every((a) => a.key);
check("agents get their own key", keyed, JSON.stringify(agents()));
check("the token is not logged", !log.includes(TOKEN), log);

const exited = new Promise((done) => server.once("exit", done));
server.kill("SIGTERM");
await exited;
rmSync(dir, { recursive: true, force: true });
process.exit(failed);
