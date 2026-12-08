// AIWeb bridge: lets a pi session started by AIWeb list, inspect, message and spawn other AIWeb sessions.
// AIWeb passes its address and a per-session key in the environment; without them this extension does nothing.
// It also adds an <aiweb> system prompt section (GUIDE) so the agent knows where it runs and what these tools are for.
// Tool definitions are shared with the Claude Code MCP server (agent-tools.mjs).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
// @ts-ignore plain JS module
import { tools, callAgent, GUIDE } from "./agent-tools.mjs";

const url = process.env.AIWEB_AGENT_URL;
const key = process.env.AIWEB_AGENT_KEY;

export default function (pi: ExtensionAPI) {
  if (!url || !key) return;
  pi.on("before_agent_start", async (event: any) => {
    (event.systemPromptOptions.sections ??= {}).aiweb = GUIDE;
  });
  for (const t of tools) {
    pi.registerTool({
      name: t.name,
      label: t.label,
      description: t.description,
      promptSnippet: t.snippet,
      parameters: Type.Unsafe(t.inputSchema),
      async execute(_id: string, params: any, signal?: AbortSignal) {
        const data = await callAgent(url, key, t.toBody(params), signal);
        return { content: [{ type: "text" as const, text: t.format(data) }], details: data };
      },
    });
  }
}
