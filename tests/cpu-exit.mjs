// Preloaded into each test case by tests/run.mjs (node --import): writes the case's CPU seconds, its reaped
// child processes (fake pi) included, to $AIWEB_CPU_FILE when it exits.
import { readFileSync, writeFileSync } from "node:fs";

function cpuSeconds() {
  try {
    // /proc/self/stat fields 14-17: utime, stime, cutime, cstime in clock ticks (100 per second on Linux).
    const f = readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ");
    return (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / 100;
  } catch {
    const u = process.cpuUsage(); // other systems: this process only
    return (u.user + u.system) / 1e6;
  }
}

if (process.env.AIWEB_CPU_FILE) process.on("exit", () => writeFileSync(process.env.AIWEB_CPU_FILE, String(cpuSeconds())));
