"""The chat log: messages, streaming replies and tool lines for one session at a time."""

import re
import time

from gi.repository import GLib, Gtk

from .readable import Clamp
from .widgets import MarkdownBox, ToolRow, clock, copy_button, label, picture, text_of, texture_from_base64


class ChatView(Gtk.ScrolledWindow):
    def __init__(self):
        super().__init__(hscrollbar_policy=Gtk.PolicyType.NEVER, vexpand=True)
        self.box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, css_classes=["chat"])
        self.set_child(Gtk.Viewport(child=Clamp(self.box), scroll_to_focus=False))
        self.cwd = ""
        self.local = True  # files named in the chat are on this computer
        self.tools = {}  # toolCallId -> ToolRow
        self.stream = None  # {"node": Box, "blocks": {index: (kind, widget, text)}}
        self.last_error = None  # red line of the last failed attempt, folded by retry_note when pi retries
        self._stick = True
        self._follow_queued = False
        self._render_queued = False
        adj = self.get_vadjustment()
        adj.connect("value-changed", self._on_scroll)
        adj.connect("changed", self._follow)

    # ---------- scrolling: follow new output only when already at the bottom ----------

    def _on_scroll(self, adj):
        self._stick = adj.get_upper() - adj.get_value() - adj.get_page_size() < 120

    def _follow(self, _adj=None):
        # "changed" fires inside the viewport's layout pass, where a new scroll value would not
        # move the content (the re-layout request is lost). Scroll once layout is over instead.
        # (A tick callback added during layout was sometimes never run: the end stayed hidden.)
        if self._stick and not self._follow_queued:
            self._follow_queued = True
            GLib.idle_add(self._follow_now)

    def _follow_now(self):
        self._follow_queued = False
        if self._stick:
            adj = self.get_vadjustment()
            adj.set_value(adj.get_upper() - adj.get_page_size())
        return GLib.SOURCE_REMOVE

    def to_end(self):
        self._stick = True
        self._follow()

    # ---------- basic lines ----------

    def clear(self):
        while (child := self.box.get_first_child()) is not None:
            self.box.remove(child)
        self.tools.clear()
        self.stream = None
        self.last_error = None

    def system(self, text, error=False):
        self.box.append(label(text, ["system", "error"] if error else ["system"]))

    def retry_note(self, e):
        """pi retries some provider errors by itself: fold the failed attempt's red line into one grey note
        (errors that end the turn stay red; retried attempts are left out of get_messages)."""
        err = e.get("errorMessage") or ""
        red = self.last_error
        if red is not None and red.get_text() == err and (node := red.get_parent()) is not None:
            node.remove(red)
            if node.get_first_child() is None and node.get_parent() is self.box:
                self.box.remove(node)
        self.last_error = None
        self.system(retry_text(e))
        if err:
            self.box.get_last_child().set_tooltip_text(err)

    def placeholder(self, text, button_label, on_click):
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, valign=Gtk.Align.CENTER, vexpand=True)
        box.append(label(text, ["system"], selectable=False))
        b = Gtk.Button(label=button_label, halign=Gtk.Align.CENTER, css_classes=["suggested-action"])
        b.connect("clicked", lambda *_: on_click())
        box.append(b)
        self.box.append(box)

    def _bubble(self, role, timestamp):
        node = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, css_classes=["msg", role])
        if role == "user":
            node.set_halign(Gtk.Align.END)
        self.box.append(node)
        return node

    # ---------- whole messages ----------

    def add_user(self, message):
        node = self._bubble("user", message.get("timestamp"))
        node.append(label(text_of(message.get("content"))))
        for c in message.get("content") if isinstance(message.get("content"), list) else []:
            if c.get("type") == "image" and c.get("data"):
                node.append(picture(texture_from_base64(c["data"]), 160))
        stamp = clock(message.get("timestamp"))
        if stamp:
            node.append(label(stamp, ["meta"], selectable=False, wrap=False))

    def add_message(self, message):
        role = message.get("role")
        if role == "user":
            self.add_user(message)
        elif role == "assistant":
            self.fill_assistant(self._bubble("assistant", message.get("timestamp")), message)
        elif role == "toolResult":
            self.tool_result(message.get("toolCallId"), message.get("content"), message.get("isError"))

    def fill_assistant(self, node, message, times=None):
        """times: {content index: [start ms, end ms]} measured live; saved chats only have the message's start."""
        while (child := node.get_first_child()) is not None:
            node.remove(child)
        for i, c in enumerate(message.get("content") or []):
            kind = c.get("type")
            if kind == "text" and c.get("text", "").strip():
                node.append(self._reply(MarkdownBox(c["text"])))
            elif kind == "thinking" and (c.get("thinking") or "").strip():
                start, end = (times or {}).get(i) or [message.get("timestamp"), None]
                node.append(self._thinking(c["thinking"], thinking_title(start, end)))
            elif kind == "toolCall":
                row = self.tools.get(c.get("id"))
                if row:
                    row.get_parent() and row.get_parent().remove(row)
                    row.set_args(c.get("arguments"))
                else:
                    row = self._tool(c.get("id"), c.get("name"), c.get("arguments"))
                node.append(row)
        if message.get("stopReason") == "error" and message.get("errorMessage"):
            self.last_error = label(message["errorMessage"], ["system", "error"])
            node.append(self.last_error)
        if message.get("stopReason") == "aborted":
            node.append(label("Stopped.", ["system"]))
        self._meta(node, message)

    def _meta(self, node, message):
        text = text_of(message.get("content"))
        meta = Gtk.Box(spacing=8, css_classes=["meta"])
        if text.strip() and message.get("timestamp"):
            meta.append(label(clock(message["timestamp"]), selectable=False, wrap=False))
        cost = ((message.get("usage") or {}).get("cost") or {}).get("total")
        if cost:
            meta.append(label(f"${cost:.4f}", selectable=False, wrap=False))
        if text.strip():
            meta.append(copy_button(lambda: text))
        if meta.get_first_child():
            node.append(meta)

    def _thinking(self, text, title):
        body = label(text, ["thinking"])
        return Gtk.Expander(label=title, child=body, css_classes=["thinking-box"])

    def _reply(self, md):
        """The agent's actual message: headed and edged so it never looks like thinking."""
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4, css_classes=["reply"])
        box.append(label("💬 Reply", ["reply-head"], selectable=False, wrap=False))
        box.append(md)
        return box

    def _tool(self, tool_id, name, args):
        row = ToolRow(name or "tool", args, self)
        if tool_id:
            self.tools[tool_id] = row
        return row

    def tool_running(self, tool_id):
        if tool_id in self.tools:
            self.tools[tool_id].set_running()

    def tool_result(self, tool_id, content, is_error):
        if tool_id in self.tools:
            self.tools[tool_id].set_result(content, is_error)

    # ---------- streaming ----------

    def stream_start(self, message):
        self.stream = {"node": self._bubble("assistant", message.get("timestamp")), "blocks": {}, "times": {}}

    def stream_update(self, ev):
        if not self.stream:
            return
        i, kind, blocks = ev.get("contentIndex"), ev.get("type"), self.stream["blocks"]
        if kind == "text_start":
            blocks[i] = ["text", MarkdownBox(), ""]
            self.stream["node"].append(self._reply(blocks[i][1]))
        elif kind == "thinking_start":
            now = time.time() * 1000
            self.stream["times"][i] = [now, None]
            blocks[i] = ["thinking", self._thinking("", thinking_title(now, None, live=True)), ""]
            self.stream["node"].append(blocks[i][1])
        elif kind == "thinking_end" and i in self.stream["times"]:
            self.stream["times"][i][1] = time.time() * 1000
            if i in blocks:
                blocks[i][1].set_label(thinking_title(*self.stream["times"][i]))
        elif kind in ("text_delta", "thinking_delta") and i in blocks:
            blocks[i][2] += ev.get("delta", "")
            self._queue_render()
        elif kind == "toolcall_start":
            row = self._tool(ev.get("id"), ev.get("toolName"), None)
            blocks[i] = ["tool", row, ""]
            self.stream["node"].append(row)
        elif kind == "toolcall_end":
            call = ev.get("toolCall") or {}
            if call.get("id") in self.tools:
                self.tools[call["id"]].set_args(call.get("arguments"))

    def _queue_render(self):
        if not self._render_queued:
            self._render_queued = True
            GLib.timeout_add(60, self._render_stream)

    def _render_stream(self):
        self._render_queued = False
        for kind, widget, text in (self.stream or {}).get("blocks", {}).values():
            if kind == "text":
                widget.set_text(text)
            elif kind == "thinking":
                widget.get_child().set_text(text)
        return False

    def stream_end(self, message):
        if not self.stream:
            self.stream_start(message)
        self.fill_assistant(self.stream["node"], message, self.stream["times"])
        self.stream = None


def retry_text(e):
    err = e.get("errorMessage") or ""
    if re.search(r"ECONNRESET|connection error|socket hang up|ETIMEDOUT|terminated", err, re.I):
        what = "Connection reset"
    elif re.search(r"overloaded|\b529\b", err, re.I):
        what = "Provider overloaded"
    elif re.search(r"\b429\b|rate.?limit", err, re.I):
        what = "Rate limited"
    else:
        what = "Provider error"
    attempt = ""
    if e.get("attempt"):
        attempt = f" (attempt {e['attempt']}" + (f" of {e['maxAttempts']}" if e.get("maxAttempts") else "") + ")"
    return f"{what}, retrying{attempt}…"


def thinking_title(start_ms, end_ms, live=False):
    """💭 Thinking · 21:36 · 12 s (duration only when both ends were seen live)."""
    parts = ["💭 Thinking…" if live else "💭 Thinking"]
    if start_ms:
        parts.append(clock(start_ms, seconds=True))
    if start_ms and end_ms:
        secs = round((end_ms - start_ms) / 1000)
        parts.append(f"{secs // 60} min {secs % 60} s" if secs >= 60 else f"{secs} s" if secs else "<1 s")
    return " · ".join(parts)
