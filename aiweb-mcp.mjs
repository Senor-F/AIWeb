#!/usr/bin/env node
// Dependency-free MCP server (stdio, newline-delimited JSON-RPC) exposing the AIWeb agent tools to Claude Code.
import { createInterface } from "node:readline";
import { tools, callAgent, GUIDE } from "./agent-tools.mjs";

const url = process.env.AIWEB_AGENT_URL;
const key = process.env.AIWEB_AGENT_KEY;
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const log = (...a) => console.error("[aiweb-mcp]", ...a);

const active = url && key ? tools : [];

async function callTool(params) {
  const tool = active.find((t) => t.name === params?.name);
  if (!tool) return { content: [{ type: "text", text: `Unknown tool: ${params?.name}` }], isError: true };
  try {
    const data = await callAgent(url, key, tool.toBody(params.arguments || {}));
    return { content: [{ type: "text", text: tool.format(data) }], isError: false };
  } catch (e) {
    return { content: [{ type: "text", text: String(e?.message || e) }], isError: true };
  }
}

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ id, result });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0],
        capabilities: { tools: {} },
        serverInfo: { name: "aiweb", version: "1.0.0" },
        ...(active.length ? { instructions: GUIDE } : {}),
      });
    case "ping": return reply({});
    case "tools/list":
      return reply({ tools: active.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    case "tools/call": return reply(await callTool(params));
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: "Parse error" } }); }
  handle(msg).catch((e) => {
    log("handler error:", e);
    if (msg.id !== undefined) send({ id: msg.id, error: { code: -32603, message: "Internal error" } });
  });
});
