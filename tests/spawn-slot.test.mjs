// A spawned session never takes over a stopped named session's names.json slot (names.mjs assignSlot, freshSlot).
// Uses a fake pi. Run: node tests/spawn-slot.test.mjs  (headless, < 1 s; exits 1 on failure)
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "aiweb-spawnslot-")));
process.env.XDG_CONFIG_HOME = dir; // names.json stays in the scratch folder
const work = join(dir, "work");
mkdirSync(work);
const namesFile = join(dir, "aiweb", "names.json");
mkdirSync(join(dir, "aiweb"));
const chat = join(dir, "old-chat.jsonl");
writeFileSync(chat, "{}\n");
writeFileSync(namesFile, JSON.stringify({ [work]: [{ name: "Stopped-One", engine: "pi", auth: "api", chat }] }));

const { opts } = await import("../config.mjs");
const fake = join(dir, "fake-pi.mjs");
writeFileSync(fake, `#!/usr/bin/env node
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (l) => {
  const c = JSON.parse(l);
  process.stdout.write(JSON.stringify({ type: "response", id: c.id, success: true, data: {} }) + "\\n");
});
`);
chmodSync(fake, 0o755);
Object.assign(opts, { pi: fake, piArgs: [], root: dir, max: 4 });
const { createSession, sessions, stoppedSessions } = await import("../sessions.mjs");
const { rememberName } = await import("../names.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${got}`}`); if (!ok) failed = 1; };

const spawned = sessions.get(createSession(work, "api", "pi", undefined, true).data.id);
rememberName(spawned, "New-One");
const list = JSON.parse(readFileSync(namesFile, "utf8"))[work];
check("spawn takes a free slot", spawned.slot === 1 && spawned.name !== "Stopped-One", `slot ${spawned.slot}, name ${spawned.name}`);
check("stopped entry kept with its chat", list[0]?.name === "Stopped-One" && list[0]?.chat === chat, JSON.stringify(list));
check("new name stored beside it", list[1]?.name === "New-One", JSON.stringify(list));
const stopped = stoppedSessions();
check("stopped name still wakeable", stopped.length === 1 && stopped[0].name === "Stopped-One" && stopped[0].slot === 0, JSON.stringify(stopped));

const opened = sessions.get(createSession(work, "api", "pi").data.id);
check("page-opened session still adopts the free sticky slot", opened.slot === 0, `slot ${opened.slot}`);

for (const s of sessions.values()) { s.closing = true; await s.stop(); }
rmSync(dir, { recursive: true, force: true });
process.exit(failed);
