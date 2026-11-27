// AIWeb chat history: past pi chats saved next to the current one.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HISTORY_LIMIT, fail, ok } from "./config.mjs";

function describePiHistoryFile(file) {
  let name = "";
  let firstPrompt = "";
  let messages = 0;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "session_info") name = entry.name || "";
    if (entry.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant")) {
      messages++;
      if (!firstPrompt && entry.message.role === "user") {
        const c = entry.message.content;
        firstPrompt = typeof c === "string" ? c : (c || []).filter((p) => p.type === "text").map((p) => p.text).join(" ");
      }
    }
  }
  return { title: name || firstPrompt.replace(/\s+/g, " ").trim().slice(0, 90) || "(empty chat)", messages };
}

export function listPiHistory(current, openFiles) {
  if (!current) return fail("This session is not being saved, so there is no history.");
  const dir = dirname(current);
  let files;
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ path: join(dir, f), modified: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.modified - a.modified)
      .slice(0, HISTORY_LIMIT);
  } catch {
    files = []; // no chats saved in this folder yet
  }
  const chats = [];
  for (const f of files) {
    try {
      const d = describePiHistoryFile(f.path);
      if (!d.messages) continue;
      chats.push({ file: basename(f.path), modified: f.modified, ...d, current: f.path === current, openElsewhere: openFiles.has(f.path) });
    } catch {
      // unreadable file: skip
    }
  }
  return ok({ chats });
}
