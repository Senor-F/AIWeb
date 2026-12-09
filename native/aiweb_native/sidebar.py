"""Sessions sidebar: running sessions with state, rename and close, New session and Usage & stats buttons."""

import os

from gi.repository import Gtk

from .widgets import label


def session_label(s):
    return s.get("name") or os.path.basename(s.get("cwd", "").rstrip("/")) or s.get("cwd", "")


def short_path(p, keep=34):
    home = os.path.expanduser("~")
    short = "~" + p[len(home):] if p == home or p.startswith(home + "/") else p
    return short if len(short) <= keep else "…/" + "/".join(short.split("/")[-2:])


class Sidebar(Gtk.Box):
    """on_pick(id), on_rename(session), on_close(session), on_new(), on_stats() are set by the window."""

    def __init__(self, on_pick, on_rename, on_close, on_new, on_stats):
        super().__init__(orientation=Gtk.Orientation.VERTICAL, css_classes=["sidebar"], width_request=250)
        self.on_pick, self.on_rename, self.on_close = on_pick, on_rename, on_close
        head = Gtk.Box(spacing=6, css_classes=["sidebar-head"])
        head.append(label("Sessions", ["heading"], selectable=False, wrap=False))
        self.count = label("", ["meta"], selectable=False, wrap=False)
        self.count.set_hexpand(True)
        head.append(self.count)
        self.new_btn = Gtk.Button(icon_name="list-add-symbolic", tooltip_text="New session (Ctrl+Shift+N)", css_classes=["flat"])
        self.new_btn.connect("clicked", lambda *_: on_new())
        head.append(self.new_btn)
        self.append(head)
        self.list = Gtk.ListBox(selection_mode=Gtk.SelectionMode.SINGLE, css_classes=["navigation-sidebar"])
        self.list.connect("row-activated", self._activated)
        self.append(Gtk.ScrolledWindow(child=self.list, vexpand=True, hscrollbar_policy=Gtk.PolicyType.NEVER))
        stats = Gtk.Button(label="Usage & stats", css_classes=["flat"], tooltip_text="Plan limits, API credit budget, context and totals")
        stats.connect("clicked", lambda *_: on_stats())
        self.append(stats)
        self._filling = False
        self.counts = {}  # session id -> unread count (the window's Unread dict)

    def _activated(self, _list, row):
        if not self._filling and row is not None:
            self.on_pick(row.sid)

    def show(self, sessions, active, maximum):
        self._filling = True
        while (row := self.list.get_row_at_index(0)) is not None:
            self.list.remove(row)
        for s in sessions:
            row = Gtk.ListBoxRow()
            row.sid = s["id"]
            row.set_child(self._row(s))
            self.list.append(row)
            if s["id"] == active:
                self.list.select_row(row)
        self.count.set_text(f"{len(sessions)}/{maximum}")
        self.new_btn.set_sensitive(len(sessions) < maximum)
        self._filling = False

    def _row(self, s):
        state = "busy" if s.get("busy") else "idle" if s.get("running") else "down"
        box = Gtk.Box(spacing=6)
        box.append(label("●", [f"dot-{state}"], selectable=False, wrap=False))
        text = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, hexpand=True)
        title = label(session_label(s), selectable=False, wrap=False)
        title.set_ellipsize(3)
        text.append(title)
        tag = "Claude Code" if s.get("engine") == "claude" else "plan" if s.get("auth") == "subscription" else "API"
        where = label(f"{tag} · {short_path(s.get('cwd', ''))}", ["meta"], selectable=False, wrap=False)
        where.set_ellipsize(1)  # START: the end of the path matters most
        text.append(where)
        box.append(text)
        n = self.counts.get(s["id"], 0)
        pill = label(str(n), ["unread"], selectable=False, wrap=False)
        pill.set_valign(Gtk.Align.CENTER)
        pill.set_tooltip_text(f"{n} unread")
        pill.set_visible(n > 0)
        box.append(pill)
        for icon, tip, cb in (("document-edit-symbolic", "Rename", self.on_rename), ("window-close-symbolic", "Close session", self.on_close)):
            b = Gtk.Button(icon_name=icon, tooltip_text=tip, css_classes=["flat", "small"], valign=Gtk.Align.CENTER)
            b.connect("clicked", lambda _b, sess=s, f=cb: f(sess))
            box.append(b)
        return box
