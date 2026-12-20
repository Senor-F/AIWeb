"""Server events (the /events stream) and agent UI requests. Mixed into MainWindow."""

import time

from . import dialogs
from .client import CommandError


class Events:
    def on_connection(self, up):
        if up:
            self.loaded = None  # the first aiweb_sessions record reloads the view
        else:
            self.set_status("down", "Reconnecting…")

    def on_event(self, e):
        self.notifier.on_event(e)  # every session's events, before the active-session filter
        kind = e.get("type")
        if kind == "aiweb_ui_closed":
            return self.ui_closed(e)
        if kind == "aiweb_sessions":
            return self.on_sessions(e)
        if e.get("sid") != self.active:
            return  # other sessions only update the list (via aiweb_sessions)
        chat = self.chat
        if kind == "aiweb_status":
            if e.get("status") == "pi_exited":
                self.set_status("down", "Agent stopped; restarting…")
            elif e.get("status") == "pi_started" and self.loaded == self.active:
                self.reload_later()
        elif kind == "agent_start":
            self.set_busy(True)
        elif kind == "agent_settled":
            self.set_busy(False)
            self.describe_model()
        elif kind == "message_start":
            role = e["message"].get("role")
            if role == "user":
                chat.add_user(e["message"])
                chat.to_end()
            elif role == "assistant":
                chat.stream_start(e["message"])
        elif kind == "message_update" and e.get("assistantMessageEvent"):
            chat.stream_update(e["assistantMessageEvent"])
        elif kind == "message_end":
            m = e["message"]
            if m.get("role") == "assistant":
                chat.stream_end(m)
            elif m.get("role") == "toolResult":
                chat.tool_result(m.get("toolCallId"), m.get("content"), m.get("isError"))
        elif kind == "tool_execution_start":
            chat.tool_running(e.get("toolCallId"))
        elif kind == "tool_execution_end":
            chat.tool_result(e.get("toolCallId"), (e.get("result") or {}).get("content"), e.get("isError"))
        elif kind == "queue_update":
            n = len(e.get("steering") or []) + len(e.get("followUp") or [])
            self.composer.set_hint(f"{n} message{'s' if n > 1 else ''} queued for {self.agent_name()}" if n else None)
        elif kind in ("compaction_start", "compaction_end", "auto_retry_start", "aiweb_notice", "extension_error"):
            self.notice(e)
        elif kind == "aiweb_command_result":
            self.command_result(e)
        elif kind == "thinking_level_changed" and e.get("level") in getattr(self, "levels", []):
            self.syncing = True
            self.thinking.set_selected(self.levels.index(e["level"]))
            self.syncing = False
        elif kind == "extension_ui_request":
            self.ui_request(e)

    def notice(self, e):
        kind = e["type"]
        if kind == "compaction_start":
            self.chat.system("Compacting the conversation to save context…")
        elif kind == "compaction_end":
            self.chat.system("Compaction stopped." if e.get("aborted") else "Conversation compacted.")
        elif kind == "auto_retry_start":
            self.chat.retry_note(e)
        elif kind == "aiweb_notice":
            self.chat.system(e.get("text", ""), bool(e.get("error")))
        elif kind == "extension_error":
            self.chat.system(f"Extension error: {e.get('error')}", True)
        self.chat.to_end()

    def command_result(self, e):
        """A typed /command's result (slash-commands.mjs); one that changed the chat reloads it first."""
        line = e.get("error") or e.get("text") or f"/{e.get('command')} done."
        if not e.get("reload"):
            self.chat.system(line, bool(e.get("error")))
            return self.chat.to_end()
        self.recent_result = (e.get("sid"), line, bool(e.get("error")), time.monotonic())
        self.activate(self.active)

    def replay_result(self, sid):
        """Shows a recent chat-changing /command result again after a reload (pi's restart also reloads)."""
        r = getattr(self, "recent_result", None)
        if r and r[0] == sid and time.monotonic() - r[3] < 20:
            self.chat.system(r[1], r[2])

    def ui_request(self, r):
        def reply(**fields):
            self.asks.pop(r["id"], None)
            pin = {"session": r["sid"]} if r.get("sid") else {}  # the user may switch sessions before answering
            self.client.send({"type": "extension_ui_response", "id": r["id"], **pin, **fields})

        method = r.get("method")
        title = r.get("title") or "Agent question"
        if method == "notify":
            self.chat.system(r.get("message", ""), r.get("notifyType") == "error")
        elif method == "confirm":
            text = "\n\n".join(x for x in (r.get("title"), r.get("message")) if x)
            self.asks[r["id"]] = dialogs.confirm(self, text, "Yes", lambda ok: reply(confirmed=bool(ok)))
        elif method == "select":
            self.asks[r["id"]] = dialogs.choose(self, title, r.get("options") or [], lambda v: reply(cancelled=True) if v is None else reply(value=v))
        elif method in ("input", "editor"):
            initial = r.get("prefill") or r.get("placeholder") or ""
            self.asks[r["id"]] = dialogs.ask_text(self, title, initial, lambda v: reply(cancelled=True) if v is None else reply(value=v), method == "editor")
        elif method == "set_editor_text":
            self.composer.set_text(r.get("text") or "")

    def fetch_open_asks(self):
        """Worker thread: the active session's open questions (sent while another session was shown)."""
        try:
            return (self.client.command({"type": "aiweb_open_asks"}) or {}).get("asks", [])
        except CommandError:
            return []  # an older server

    def replay_asks(self, asks):
        for r in asks:
            if r.get("id") not in self.asks:
                self.ui_request(r)

    def ui_closed(self, e):
        """Another client answered, or pi stopped waiting: close our copy of the dialog unanswered."""
        dismiss = self.asks.pop(e.get("id"), None)
        if dismiss:
            dismiss()
        self.notifier.withdraw_question(e.get("sid"))
