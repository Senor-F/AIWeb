#!/usr/bin/env node
// AIWeb: a small browser chat for the pi coding agent.
// Runs one `pi --mode rpc` child process per session and relays them to a web page.
// Sessions can also list, inspect, message and spawn each other through the /agent endpoint (agent-api.mjs).
// No dependencies beyond Node itself.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, extname, join } from "node:path";
import { ALLOWED_COMMANDS, AUTH_MODES, PUBLIC_DIR, fail, ok, opts, token } from "./config.mjs";
import { applySticky, assignSlot, rememberChat, rememberName } from "./names.mjs";
import { addDownload, fileInRoot, folderInRoot, listFiles, listFolders, sendDownload, sendFile } from "./files.mjs";
import { mentionAction, peerMessageAction, runAgentRequest, sessionByAgentKey } from "./agent-api.mjs";
import { hostOk, readBody, readRawBody, send, tokenOk } from "./http-util.mjs";
import {
  authStatus,
  beginShutdown,
  clients,
  closeSession,
  addSession,
  createSession,
  newSession,
  openFilesExcept,
  publishNotice,
  publishSessions,
  refreshAuthStatus,
  sessionStats,
  sessions,
  sessionsRecord,
} from "./sessions.mjs";
import { saveUpload } from "./uploads.mjs";
import { acceptPeerList } from "./peer-messages.mjs";
import { askPeers, machineName } from "./peers.mjs";
import { exportUsage, setBudget, usageStart, usageSummary } from "./usage-store.mjs";

// ---------- HTTP ----------

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const STATIC = new Map(["/index.html", "/util.js", "/connection.js", "/render.js", "/sessions.js", "/viewer.js", "/filetree.js", "/app.js", "/mention.js", "/unread.js", "/notify.js", "/voice.js", "/timestamps.js", "/drop.js", "/stats.js", "/style.css", "/filetree.css", "/icon.svg"].map((p) => [p, readFileSync(join(PUBLIC_DIR, p))]));

// This machine's usage plus every reachable peer's (see peers.mjs), as one Stats page.
async function combinedStats() {
  const self = machineName();
  const [local, peers] = await Promise.all([sessionStats(), askPeers({ type: "aiweb_usage_export", since: usageStart() })]);
  const reached = peers.filter((p) => !p.error);
  const sessions = [...local.map((x) => ({ ...x, machine: self })), ...reached.flatMap((p) => (p.sessions || []).map((x) => ({ ...x, machine: p.name })))];
  const machines = [{ name: self }, ...peers.map((p) => ({ name: p.name, error: p.error }))];
  return ok({ usage: usageSummary(self, reached), sessions, machines });
}

async function runCommand(command) {
  if (!command || typeof command.type !== "string") return fail("Bad command");
  if (command.type === "aiweb_create_session") return createSession(command.path, command.auth, command.engine);
  if (command.type === "aiweb_stats") return combinedStats();
  if (command.type === "aiweb_usage_export") return ok({ ...exportUsage(command.since), sessions: await sessionStats() });
  if (command.type === "aiweb_set_budget") {
    const updated = command.updated || Date.now();
    if (!setBudget(command.amount, command.since, updated)) return fail("Enter the credit amount in dollars");
    // The credits belong to the account, so every machine keeps the same budget.
    if (!command.fromPeer) await askPeers({ type: "aiweb_set_budget", amount: command.amount, since: command.since, updated, fromPeer: true });
    return ok();
  }
  if (command.type === "aiweb_peer_message") return peerMessageAction(command);
  if (command.type === "aiweb_notice") return publishNotice(command) ? ok() : fail("A notice needs a title and text");
  if (command.type === "aiweb_peer_list") {
    const accepted = acceptPeerList(command);
    const slim = ({ id, name, engine, cwd, busy, running }) => ({ id, name, engine, cwd, busy, running });
    return accepted.success ? ok({ sessions: [...sessions.values()].map((s) => slim(s.info())) }) : accepted;
  }
  if (command.type === "aiweb_check_auth") {
    await refreshAuthStatus();
    return ok(authStatus);
  }
  const { session: sid, ...rest } = command;
  const session = sessions.get(sid);
  if (!session) return fail("No such session (it may have been closed)");
  switch (rest.type) {
    case "aiweb_mention":
      return mentionAction(session, rest.to, rest.message);
    case "aiweb_close_session":
      return closeSession(sid);
    case "aiweb_set_cwd": {
      const dir = folderInRoot(rest.path);
      if (!dir) return fail("Folder not found or outside the allowed area");
      await session.moveTo(dir);
      assignSlot(session, sessions.values());
      await applySticky(session);
      return ok(session.info());
    }
    case "aiweb_set_auth":
      if (session.engine !== "pi") return fail("Claude Code sessions always use Claude Code's own login");
      if (!AUTH_MODES.includes(rest.auth)) return fail("Unknown billing mode");
      if (rest.auth !== session.auth) await session.changeAuth(rest.auth);
      return ok(session.info());
    case "aiweb_history":
      return session.history(await openFilesExcept(session));
    case "aiweb_resume":
      return session.resume(rest.file, await openFilesExcept(session));
    case "aiweb_open_asks": // dialogs sent while the client showed another session
      return ok({ asks: session.openAsks?.() ?? [] });
  }
  if (!ALLOWED_COMMANDS.has(rest.type)) return fail("Command not allowed");
  if (rest.type === "set_session_name") {
    if (rest.keep) rememberName(session, rest.name);
    delete rest.keep;
  }
  const result = await session.send(rest);
  if (session.engine === "pi" && rest.type === "new_session" && result.success) {
    // A fresh chat has no name yet; keep the session list in step.
    const state = await session.send({ type: "get_state" });
    session.name = state.data?.sessionName || "";
    await applySticky(session);
    publishSessions();
  }
  return result;
}

const server = createServer(async (req, res) => {
  if (!hostOk(req)) return send(res, 421, { error: "Unknown host" });
  const url = new URL(req.url, "http://x");
  const path = url.pathname === "/" ? "/index.html" : url.pathname;

  if (req.method === "GET" && STATIC.has(path)) {
    const headers = {
      "Content-Type": MIME[extname(path)],
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (path === "/index.html") {
      headers["Content-Security-Policy"] =
        "default-src 'self'; img-src 'self' data: blob:; media-src blob:; frame-src blob:; object-src blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
    }
    res.writeHead(200, headers);
    return res.end(STATIC.get(path));
  }

  if (req.method === "GET" && path === "/events") {
    if (!tokenOk(url.searchParams.get("t"))) return send(res, 401, { error: "Bad token" });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify(sessionsRecord())}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  if (req.method === "GET" && (path === "/files" || path === "/file")) {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    if (path === "/files") {
      const listing = listFiles(url.searchParams.get("path") || opts.cwd, url.searchParams.get("hidden") === "1");
      return listing ? send(res, 200, listing) : send(res, 404, { error: "Folder not found or outside the allowed area" });
    }
    const file = fileInRoot(url.searchParams.get("path"), url.searchParams.get("base"));
    return file ? sendFile(res, file) : send(res, 404, { error: "File not found or outside the allowed area" });
  }

  if (req.method === "GET" && path.startsWith("/download/")) return sendDownload(res, path.split("/")[2]);

  if (req.method === "POST" && path === "/download") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    if (url.searchParams.has("path")) {
      const file = fileInRoot(url.searchParams.get("path"), url.searchParams.get("base"));
      if (!file) return send(res, 404, { error: "File not found or outside the allowed area" });
      return send(res, 200, { url: addDownload({ file, name: basename(file) }) });
    }
    // In-page data (e.g. an image a tool returned): the bytes come in the body.
    let data;
    try {
      data = await readRawBody(req);
    } catch (err) {
      return send(res, 413, { error: err.message });
    }
    let name = "file";
    try {
      name = basename(decodeURIComponent(req.headers["x-file-name"] || "")) || name;
    } catch {
      // badly encoded name: keep the default
    }
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(req.headers["content-type"] || "") ? req.headers["content-type"] : "application/octet-stream";
    return send(res, 200, { url: addDownload({ data, type, name }) });
  }

  if (req.method === "POST" && path === "/upload") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    const session = sessions.get(url.searchParams.get("session"));
    if (!session) return send(res, 404, { error: "No such session (it may have been closed)" });
    let data;
    try {
      data = await readRawBody(req);
    } catch (err) {
      return send(res, 413, { error: err.message });
    }
    try {
      return send(res, 200, { path: saveUpload(session.cwd, req.headers["x-file-name"], data) });
    } catch (err) {
      return send(res, 500, { error: `Could not save the file: ${err.message}` });
    }
  }

  if (req.method === "GET" && path === "/folders") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    const listing = listFolders(url.searchParams.get("path") || opts.cwd, url.searchParams.get("hidden") === "1");
    return listing ? send(res, 200, listing) : send(res, 404, { error: "Folder not found or outside the allowed area" });
  }

  if (req.method === "POST" && path === "/agent") {
    const from = sessionByAgentKey(req.headers["x-aiweb-agent"]);
    if (!from) return send(res, 401, { success: false, error: "Bad agent key" });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      return send(res, 400, { success: false, error: err.message });
    }
    return send(res, 200, await runAgentRequest(from, body));
  }

  if (req.method === "POST" && path === "/command") {
    if (!tokenOk(req.headers["x-aiweb-token"])) return send(res, 401, { error: "Bad token" });
    let command;
    try {
      command = JSON.parse(await readBody(req));
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
    return send(res, 200, await runCommand(command));
  }

  send(res, 404, { error: "Not found" });
});

// Keep SSE connections alive through proxies and sleeping phones.
setInterval(() => {
  for (const res of clients) res.write(": ping\n\n");
}, 25_000).unref();

async function shutdown() {
  if (!beginShutdown()) return;
  for (const res of clients) res.end();
  server.close();
  setTimeout(() => process.exit(0), 10_000).unref();
  await Promise.all([...sessions.values()].map((s) => rememberChat(s)));
  await Promise.all([...sessions.values()].map((s) => s.stop()));
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(opts.port, opts.host, () => {
  refreshAuthStatus();
  addSession(newSession(opts.cwd, opts.engine, opts.auth));
  const shownHost = opts.host === "0.0.0.0" ? "localhost" : opts.host;
  console.log(`AIWeb ready: http://${shownHost}:${opts.port}/#t=${token}`);
});
