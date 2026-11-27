// Uploads: files dropped on (or picked in) the page that are not images are saved in the
// session's folder under .aiweb-uploads/, so the agent can read them by path.
// Names are cleaned and an upload never overwrites an earlier one.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, extname, join, sep } from "node:path";

export const UPLOAD_DIR = ".aiweb-uploads";

// The page sends the name URI-encoded in a header; keep only a safe last path part.
export function cleanName(raw) {
  let name = "";
  try {
    name = basename(decodeURIComponent(raw || ""));
  } catch {
    // badly encoded name: fall back below
  }
  name = name.replace(/[\x00-\x1f\\/:*?"<>|]/g, "_").replace(/^[.\s]+/, "").slice(-120);
  return name || "file";
}

// Save `data` and return the absolute path of the new file.
export function saveUpload(cwd, rawName, data) {
  const dir = join(cwd, UPLOAD_DIR);
  mkdirSync(dir, { recursive: true });
  const real = realpathSync(dir);
  if (!real.startsWith(realpathSync(cwd) + sep)) throw new Error(`${UPLOAD_DIR} points outside the session folder`);
  const name = cleanName(rawName);
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let file = join(real, name);
  for (let n = 2; existsSync(file); n++) file = join(real, `${stem} (${n})${ext}`);
  writeFileSync(file, data, { flag: "wx" });
  return file;
}
