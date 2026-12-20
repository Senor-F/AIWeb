// Test runner (rules: ~/.pi/agent/guard/TESTS.md; mapping in tools/agents/project.md).
//   node tests/run.mjs [quick|long|full|probes] [name ...]
// Kinds by file name: tests/*.test.mjs quick, *.long.mjs long, *.probe.mjs probe (never in full).
// Each file is one case, run as its own process, in shuffled order, $TEST_SLOTS at a time (from testrun.py).
// CPU limit per case: quick over 1 CPU s fails ("tag it long or make it faster"), long over 60 CPU s warns.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HERE = new URL(".", import.meta.url).pathname;
const KINDS = { quick: ".test.mjs", long: ".long.mjs", probes: ".probe.mjs" };
const LIMIT = { quick: 1, long: 60, probes: Infinity }; // CPU s per case
const [mode = "quick", ...only] = process.argv.slice(2);
const kinds = mode === "full" ? ["quick", "long"] : KINDS[mode] ? [mode] : null;
if (!kinds) {
  console.error("usage: node tests/run.mjs [quick|long|full|probes] [name ...]");
  process.exit(2);
}

const files = readdirSync(HERE);
const cases = kinds
  .flatMap((kind) => files.filter((f) => f.endsWith(KINDS[kind])).map((file) => ({ kind, file, name: file.slice(0, -KINDS[kind].length) })))
  .filter((c) => !only.length || only.includes(c.name))
  .sort(() => Math.random() - 0.5); // cases must not depend on order
const slots = Math.max(1, Number(process.env.TEST_SLOTS) || 1);
const scratch = mkdtempSync(join(tmpdir(), "aiweb-tests-"));

function runCase(c, i) {
  const cpuFile = join(scratch, `cpu-${i}`);
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--import", join(HERE, "cpu-exit.mjs"), join(HERE, c.file)], {
      env: { ...process.env, AIWEB_CPU_FILE: cpuFile },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      let cpu = NaN;
      try {
        cpu = Number(readFileSync(cpuFile, "utf8"));
      } catch {}
      done({ ...c, code, cpu, wall: (Date.now() - started) / 1000, out });
    });
  });
}

const results = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(slots, cases.length) }, async () => {
  while (next < cases.length) {
    const i = next++;
    results.push(await runCase(cases[i], i));
  }
}));
rmSync(scratch, { recursive: true, force: true });

let failed = 0;
for (const r of results) {
  const over = r.cpu > LIMIT[r.kind];
  const bad = r.code !== 0 || (over && r.kind === "quick");
  if (bad) failed = 1;
  const why = r.code !== 0 ? "" : over ? (r.kind === "quick" ? "  over 1 CPU s: tag it long or make it faster" : "  WARN over 60 CPU s") : "";
  console.log(`${bad ? "FAIL" : "ok  "} ${r.kind} ${r.name}  ${r.cpu.toFixed(2)} CPU s  ${r.wall.toFixed(2)} s${why}`);
  if (r.code !== 0) console.log(r.out.split("\n").filter((l) => /FAIL|Error|error/.test(l)).slice(0, 20).join("\n"));
}
const cpu = results.reduce((a, r) => a + (r.cpu || 0), 0);
console.log(`tests ${mode}: ${results.length} cases, ${failed ? "FAIL" : "pass"}, ${cpu.toFixed(2)} CPU s in cases, ${slots} slot(s)`);
process.exit(failed);
