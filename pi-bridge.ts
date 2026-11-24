// AIWeb bridge: lets a pi session started by AIWeb list the other AIWeb sessions and message them.
// AIWeb passes its address and a per-session key in the environment; without them this extension does nothing.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const url = process.env.AIWEB_AGENT_URL;
const key = process.env.AIWEB_AGENT_KEY;

async function call(body: object, signal?: AbortSignal) {
  const res = await fetch(`${url}/agent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AIWeb-Agent": key! },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => ({ success: false, error: `AIWeb answered ${res.status}` }));
  if (!data.success) throw new Error(data.error || "AIWeb refused the request");
  return data.data;
}

const text = (t: string, details: object = {}) => ({ content: [{ type: "text" as const, text: t }], details });

export default function (pi: ExtensionAPI) {
  if (!url || !key) return;

  pi.registerTool({
    name: "aiweb_sessions",
    label: "AIWeb sessions",
    description:
      "List the other agent sessions running in AIWeb (id, name, folder, agent, whether busy). Use it to find a session to message with aiweb_send.",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const { self, sessions } = await call({ action: "list" }, signal);
      const lines = sessions.map(
        (s: any) => `- ${s.id}${s.id === self ? " (you)" : ""}: "${s.name || "(unnamed)"}" · ${s.engine} · ${s.cwd} · ${s.busy ? "busy" : s.running ? "idle" : "not running"}`,
      );
      return text(lines.join("\n") || "No sessions.", { self, sessions });
    },
  });

  pi.registerTool({
    name: "aiweb_send",
    label: "AIWeb send",
    description:
      "Send a message to another AIWeb session, addressed by its id or exact name (see aiweb_sessions). It arrives there as a prompt naming you as the sender; " +
      "a busy session reads it when it finishes, or before its next step with urgent=true. This does not wait for an answer: " +
      "any reply arrives later as a new message in this chat.",
    parameters: Type.Object({
      to: Type.String({ description: "Target session id or exact name" }),
      message: Type.String({ description: "The message text" }),
      urgent: Type.Optional(Type.Boolean({ description: "Interrupt a busy target before its next step instead of waiting until it finishes" })),
    }),
    async execute(_id, params, signal) {
      const r = await call({ action: "send", to: params.to, message: params.message, urgent: Boolean(params.urgent) }, signal);
      return text(`Delivered to "${r.name || r.id}" (${r.id}); ${r.disposition}.`, r);
    },
  });
}
