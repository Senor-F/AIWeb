// Typed "/command" messages in pi sessions: pi's terminal-only built-ins mapped to RPC commands.
// Extension commands, prompt templates and /skill:name (pi's get_commands) go on to pi as a prompt;
// an unknown /word is answered with a notice and never reaches the model. "//text" sends "/text" as text.
// The result reaches every client as an aiweb_command_result record (text, error, reload).
import { applySticky, rememberName } from "./names.mjs";
import { ok } from "./config.mjs";

const k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n ?? "?"));

// Terminal-only commands with no RPC twin, and what to use in AIWeb instead.
const TERMINAL_ONLY = {
  resume: "use Past chats", tree: "", fork: "", import: "", copy: "", share: "", settings: "", "scoped-models": "",
  login: "log in from a terminal", logout: "", trust: "", mcp: "", hotkeys: "", changelog: "", llama: "", bug: "",
  quit: "close the session instead",
};

// A fresh chat has no name yet; keep the session list in step (also after the New chat button).
export async function refreshChatName(session) {
  const state = await session.send({ type: "get_state" });
  session.name = state.data?.sessionName || "";
  await applySticky(session);
  session.hooks.publish();
}

const notBusy = (s) => (s.busy ? "Pi is still working: wait for the reply or press Stop first." : null);

const BUILTINS = {
  async new(s) {
    if (notBusy(s)) return { error: notBusy(s) };
    const r = await s.send({ type: "new_session" });
    if (!r.success) return { error: r.error };
    if (r.data?.cancelled) return { text: "New chat was cancelled by an extension." };
    await refreshChatName(s);
    return { text: "New chat started.", reload: true };
  },
  async compact(s, arg) {
    if (notBusy(s)) return { error: notBusy(s) };
    const r = await s.send({ type: "compact", ...(arg ? { customInstructions: arg } : {}) });
    if (!r.success) return { error: r.error };
    return { text: `Compacted: ${k(r.data?.tokensBefore)} -> ${k(r.data?.estimatedTokensAfter)} tokens.`, reload: true };
  },
  async reload(s) {
    const r = await s.restart();
    return r.success ? { text: "Pi restarted on this chat; extensions, skills and templates reloaded.", reload: true } : { error: r.error };
  },
  async model(s, arg) {
    if (!arg) {
      const m = (await s.send({ type: "get_state" })).data?.model;
      return { text: m ? `Model: ${m.provider}/${m.id}. Change it with /model <name>.` : "No model selected." };
    }
    const models = (await s.send({ type: "get_available_models" })).data?.models || [];
    const want = arg.toLowerCase();
    const full = (m) => `${m.provider}/${m.id}`.toLowerCase();
    const exact = models.filter((m) => full(m) === want || m.id.toLowerCase() === want);
    const hits = exact.length ? exact : models.filter((m) => full(m).includes(want) || (m.name || "").toLowerCase().includes(want));
    if (hits.length !== 1) {
      const list = hits.slice(0, 8).map((m) => `${m.provider}/${m.id}`).join(", ");
      return { error: hits.length ? `"${arg}" matches several models: ${list}${hits.length > 8 ? ", …" : ""}` : `No model matches "${arg}".` };
    }
    const r = await s.send({ type: "set_model", provider: hits[0].provider, modelId: hits[0].id });
    return r.success ? { text: `Model: ${hits[0].provider}/${hits[0].id}.`, reload: true } : { error: r.error };
  },
  async thinking(s, arg) {
    if (!arg) return { text: `Thinking: ${(await s.send({ type: "get_state" })).data?.thinkingLevel || "?"}.` };
    const r = await s.send({ type: "set_thinking_level", level: arg.toLowerCase() });
    return r.success ? { text: `Thinking: ${arg.toLowerCase()}.` } : { error: r.error };
  },
  async name(s, arg) {
    if (!arg) return { text: s.name ? `Name: ${s.name}.` : "This session has no name yet. Set one with /name <name>." };
    const name = arg.replace(/\s+/g, " ").slice(0, 80);
    rememberName(s, name); // sticky, like a rename in the session list
    const r = await s.send({ type: "set_session_name", name });
    return r.success ? { text: `Name: ${name}.` } : { error: r.error };
  },
  async export(s, arg) {
    const r = await s.send({ type: "export_html", ...(arg ? { outputPath: arg } : {}) });
    return r.success ? { text: `Exported: ${r.data?.path}` } : { error: r.error };
  },
  async session(s) {
    const d = (await s.send({ type: "get_session_stats" })).data || {};
    const ctx = d.contextUsage?.tokens != null ? `, context ${k(d.contextUsage.tokens)}/${k(d.contextUsage.contextWindow)} (${d.contextUsage.percent}%)` : "";
    return { text: `Chat: ${d.sessionFile || "not saved"}; ${d.userMessages ?? 0} messages, ${d.toolCalls ?? 0} tool calls, ${k(d.tokens?.total)} tokens, $${(d.cost ?? 0).toFixed(2)}${ctx}.` };
  },
  async clone(s) {
    if (notBusy(s)) return { error: notBusy(s) };
    const r = await s.send({ type: "clone" });
    if (!r.success) return { error: r.error };
    if (r.data?.cancelled) return { text: "Clone was cancelled by an extension." };
    await refreshChatName(s);
    return { text: "Chat cloned: this session now continues the copy.", reload: true };
  },
};

const help = (extra) => `Commands: ${Object.keys(BUILTINS).map((c) => `/${c}`).join(" ")}${extra.length ? ` · from pi: ${extra.map((c) => `/${c}`).join(" ")}` : ""}. Start with // to send a slash as text.`;

// "/word rest" (no further slash in the first word, so a path stays text) -> { name, arg }; otherwise null.
export function parseSlash(message) {
  const m = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(typeof message === "string" ? message.trim() : "");
  return m ? { name: m[1], arg: (m[2] || "").trim() } : null;
}

// A prompt/steer/follow_up command for a pi session -> a reply, or null to send it to pi unchanged.
export async function runSlash(session, command) {
  const text = typeof command.message === "string" ? command.message.trim() : "";
  if (text.startsWith("//")) return session.send({ ...command, message: text.slice(1) });
  const cmd = parseSlash(text);
  if (!cmd) return null;
  const builtin = Object.hasOwn(BUILTINS, cmd.name) ? BUILTINS[cmd.name] : null;
  if (!builtin && cmd.name !== "help") {
    const listed = await session.send({ type: "get_commands" });
    if (!listed.success) return null; // pi decides, as in its own terminal
    if (listed.data?.commands?.some((c) => c.name === cmd.name)) return null;
  }
  let result;
  try {
    if (builtin) result = await builtin(session, cmd.arg);
    else if (cmd.name === "help") result = { text: help(await piCommands(session)) };
    else if (Object.hasOwn(TERMINAL_ONLY, cmd.name)) result = { error: `/${cmd.name} works only in pi's terminal${TERMINAL_ONLY[cmd.name] ? `; ${TERMINAL_ONLY[cmd.name]}` : ""}.` };
    else result = { error: `Unknown command /${cmd.name}. ${help(await piCommands(session))}` };
  } catch (err) {
    result = { error: err.message };
  }
  session.hooks.broadcast({ type: "aiweb_command_result", sid: session.id, command: cmd.name, ...result });
  return ok({ command: cmd.name, ...result }); // shown through the broadcast, so the sender does not show it twice
}

async function piCommands(session) {
  const r = await session.send({ type: "get_commands" });
  return (r.data?.commands || []).map((c) => c.name).slice(0, 30);
}
