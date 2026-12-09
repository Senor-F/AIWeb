"""Unread counts per session: set by the notification detector, shown in the sidebar and the window title."""


class Unread:
    def __init__(self, window):
        self.window = window
        self.counts = {}  # session id -> unread count (shared with the sidebar)
        self.base = "AIWeb"  # window title without the count prefix
        window.connect("notify::is-active", self._focus)

    def add(self, alert):
        """Count an alert unless the user is looking at that session right now."""
        w = self.window
        if alert.sid == w.active and w.is_active():
            return
        self.counts[alert.sid] = self.counts.get(alert.sid, 0) + 1
        self._changed()

    def clear(self, sid):
        if self.counts.pop(sid, None):
            self._changed()

    def keep(self, sessions):
        """Drop counts of sessions that no longer exist."""
        ids = {s.get("id") for s in sessions}
        gone = [sid for sid in self.counts if sid not in ids]
        for sid in gone:
            del self.counts[sid]
        if gone:
            self._changed()

    def reset(self):
        self.counts.clear()
        self._changed()

    def title(self, base):
        """Window title for base text, prefixed with the total, e.g. "(3) Beta · AIWeb"."""
        self.base = base
        total = sum(self.counts.values())
        return f"({total}) {base}" if total else base

    def _focus(self, *_):
        if self.window.is_active():
            self.clear(self.window.active)

    def _changed(self):
        w = self.window
        w.sidebar.show(w.sessions, w.active, w.max)
        w.set_title(self.title(self.base))
