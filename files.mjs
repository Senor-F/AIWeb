// AIWeb files: folders and files inside --root, the Files panel and folder picker listings,
// file sending and one-off download links.

import { randomBytes } from "node:crypto";
import { createReadStream, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { FILE_TYPES, MAX_FILE_BYTES, opts } from "./config.mjs";
import { send } from "./http-util.mjs";

// A path relative to --root stays inside it. On Windows another drive gives an absolute path.
const inside = (rel) => rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);

// Resolve a requested folder (following links) and refuse anything outside --root.
export function folderInRoot(path) {
  let real;
  try {
    real = realpathSync(resolve(opts.root, path || "."));
    if (!statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  const rel = relative(opts.root, real);
  return rel === "" || inside(rel) ? real : null;
}

// Like folderInRoot, for a file. Relative paths resolve against `base` (the session folder).
export function fileInRoot(path, base) {
  if (typeof path !== "string" || !path) return null;
  const expanded = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  let real;
  try {
    real = realpathSync(resolve(base && folderInRoot(base) ? base : opts.root, expanded));
    if (!statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  const rel = relative(opts.root, real);
  return inside(rel) ? real : null;
}

// Folder contents for the Files panel: folders first, then files newest first.
export function listFiles(path, showHidden) {
  const dir = folderInRoot(path);
  if (!dir) return null;
  const dirs = [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!showHidden && entry.name.startsWith(".")) continue;
    try {
      const st = statSync(join(dir, entry.name)); // follows links
      if (st.isDirectory()) {
        if (folderInRoot(join(dir, entry.name))) dirs.push({ name: entry.name, modified: st.mtimeMs });
      } else if (st.isFile() && (!entry.isSymbolicLink() || fileInRoot(join(dir, entry.name)))) {
        files.push({ name: entry.name, size: st.size, modified: st.mtimeMs });
      }
    } catch {
      // broken link or no permission: skip
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  files.sort((a, b) => b.modified - a.modified);
  return { path: dir, parent: dir === opts.root ? null : dirname(dir), dirs, files };
}

export function sendFile(res, file) {
  const st = statSync(file);
  if (st.size > MAX_FILE_BYTES) return send(res, 413, { error: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB` });
  const type = FILE_TYPES[extname(file).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": st.size,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    // Opened directly, HTML and SVG get no scripts and no access to this site.
    "Content-Security-Policy": "sandbox",
    "X-File-Path": encodeURIComponent(file),
  });
  createReadStream(file).pipe(res);
}

export function listFolders(path, showHidden) {
  const dir = folderInRoot(path);
  if (!dir) return null;
  const dirs = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!showHidden && entry.name.startsWith(".")) continue;
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) isDir = Boolean(folderInRoot(join(dir, entry.name)));
    if (isDir) dirs.push(entry.name);
  }
  dirs.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  return { path: dir, root: opts.root, parent: dir === opts.root ? null : dirname(dir), dirs };
}

// Download links: a phone saves a file most reliably by opening a plain URL that answers
// "Content-Disposition: attachment" (blob links fail in some mobile browsers). The page asks for
// a link with its token in a header; the link holds a random one-off id, never the token, and expires.
const DOWNLOAD_TTL_MS = 5 * 60_000;
const DOWNLOAD_MAX_HELD_BYTES = 100 * 1024 * 1024;
const downloads = new Map(); // id -> { file } or { data, type }, plus name and expires

function pruneDownloads() {
  const now = Date.now();
  for (const [id, d] of downloads) if (d.expires < now) downloads.delete(id);
  let held = 0;
  for (const [id, d] of [...downloads].reverse()) {
    held += d.data?.length || 0;
    if (held > DOWNLOAD_MAX_HELD_BYTES) downloads.delete(id); // drop the oldest first
  }
}

export function addDownload(entry) {
  pruneDownloads();
  const id = randomBytes(18).toString("base64url");
  downloads.set(id, { ...entry, expires: Date.now() + DOWNLOAD_TTL_MS });
  return `download/${id}/${encodeURIComponent(entry.name)}`;
}

export function sendDownload(res, id) {
  pruneDownloads();
  const d = downloads.get(id);
  if (!d) return send(res, 404, { error: "Download link expired; tap Download again" });
  const ascii = d.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const headers = {
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(d.name)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "sandbox",
  };
  if (d.file) {
    let st;
    try {
      st = statSync(d.file);
    } catch {
      return send(res, 404, { error: "File no longer exists" });
    }
    res.writeHead(200, { ...headers, "Content-Type": FILE_TYPES[extname(d.file).toLowerCase()] || "application/octet-stream", "Content-Length": st.size });
    return createReadStream(d.file).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Type": d.type, "Content-Length": d.data.length });
  res.end(d.data);
}
