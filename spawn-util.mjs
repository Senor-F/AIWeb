// AIWeb: start agent programs (pi, claude) the same way on Linux and Windows.
// On Windows, npm installs them as `.cmd` shims, which Node can only start through cmd.exe,
// so there the command line is built with every argument quoted.

import { execFile as nodeExecFile, spawn as nodeSpawn } from "node:child_process";

const WINDOWS = process.platform === "win32";

// Quote one argument for cmd.exe. Characters cmd treats specially lose their meaning inside quotes,
// except `"` (doubled) and `%` (cannot be escaped there, so refused).
function quote(arg) {
  const s = String(arg);
  if (s.includes("%")) throw new Error(`Argument with % is not allowed on Windows: ${s}`);
  return `"${s.replace(/"/g, '""')}"`;
}

function viaShell(cmd, args) {
  return WINDOWS && !/\.exe$/i.test(cmd);
}

export function spawnTool(cmd, args, options) {
  if (!viaShell(cmd, args)) return nodeSpawn(cmd, args, options);
  return nodeSpawn([quote(cmd), ...args.map(quote)].join(" "), { ...options, shell: true, windowsHide: true });
}

export function execTool(cmd, args, options, callback) {
  if (!viaShell(cmd, args)) return nodeExecFile(cmd, args, options, callback);
  return nodeExecFile([quote(cmd), ...args.map(quote)].join(" "), { ...options, shell: true, windowsHide: true }, callback);
}
