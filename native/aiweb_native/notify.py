"""Desktop notifications for sessions the user is not looking at: finished reply, message, question."""

import configparser
from collections import namedtuple

from gi.repository import Gio, GLib

from .settings import CONFIG_DIR
from .sidebar import session_label

PREFS = CONFIG_DIR / "native.ini"
SECTION = "notifications"
KEYS = ("enabled", "replies", "messages", "questions")
DEFAULTS = {"enabled": False, "replies": True, "messages": True, "questions": True}
MENU = (("enabled", "Notifications"), ("replies", "Finished replies"), ("messages", "Messages from sessions"), ("questions", "Questions"))
AGENT_PREFIX = '[Message from AIWeb session '
ASKS = ("confirm", "select", "input", "editor")
MAX_TEXT = 600
Alert = namedtuple("Alert", "sid kind suffix title body")


def message_text(m):
    """Text parts of a message, joined."""
    content = m.get("content")
    if isinstance(content, str):
        return content.strip()
    parts = [p.get("text", "") for p in content or [] if isinstance(p, dict) and p.get("type") == "text"]
    return "\n".join(parts).strip()


class Notifier:
    def __init__(self, window):
        self.window = window
        self.last_reply = {}  # session id -> last assistant text
        self.prefs = self._load()

    # ---------- settings and menu ----------

    @staticmethod
    def _load():
        ini = configparser.ConfigParser()
        ini.read(PREFS)
        return {k: ini.getboolean(SECTION, k, fallback=DEFAULTS[k]) for k in KEYS}

    def _save(self):
        ini = configparser.ConfigParser()
        ini.read(PREFS)
        if not ini.has_section(SECTION):
            ini.add_section(SECTION)
        for k in KEYS:
            ini.set(SECTION, k, "true" if self.prefs[k] else "false")
        try:
            CONFIG_DIR.mkdir(parents=True, exist_ok=True)
            with open(PREFS, "w") as f:
                ini.write(f)
        except OSError:
            pass  # the choice still applies for this run

    def install_actions(self):
        """Add the four check actions (win.notify-*) and return the menu section that shows them."""
        menu = Gio.Menu()
        for key, text in MENU:
            action = Gio.SimpleAction.new_stateful(f"notify-{key}", None, GLib.Variant("b", self.prefs[key]))
            action.connect("change-state", self._changed, key)
            self.window.add_action(action)
            menu.append(text, f"win.notify-{key}")
        return menu

    def _changed(self, action, value, key):
        action.set_state(value)
        self.prefs[key] = value.get_boolean()
        self._save()

    # ---------- events ----------

    def on_event(self, e):
        a = self.detect(e)
        if a:
            if a.sid:
                self.window.unread.add(a)
            self.post(a)

    def detect(self, e):
        """The Alert this event raises, or None. Independent of the notification settings."""
        kind, sid = e.get("type"), e.get("sid")
        if kind == "aiweb_notice":  # machine-wide (nightly report): no session, a click just raises the window
            return Alert("", "messages", "notice", e.get("title") or "AIWeb", e.get("text") or "")
        if not sid or kind == "message_update":
            return None
        m = e.get("message") or {}
        if kind == "message_end" and m.get("role") == "assistant":
            text = message_text(m)
            if text:
                self.last_reply[sid] = text
        elif kind == "message_start" and m.get("role") == "user":
            return self._user_message(sid, message_text(m))
        elif kind == "agent_settled":
            reply = self.last_reply.pop(sid, None)
            if not e.get("aborted"):
                return Alert(sid, "replies", "", f"{self.label(sid)} replied", reply or "Finished.")
        elif kind == "extension_ui_request" and e.get("method") in ASKS:
            body = f"{e.get('title') or ''}\n{e.get('message') or ''}".strip()
            return Alert(sid, "questions", "-q", f"{self.label(sid)} is asking", body)
        return None

    def _user_message(self, sid, text):
        if not text.startswith(AGENT_PREFIX):
            return None
        q1 = text.find('"')
        q2 = text.find('"', q1 + 1)
        end = text.find("]\n\n")
        sender = text[q1 + 1:q2] if 0 < q1 < q2 < end else "another session"
        return Alert(sid, "messages", "", f"{self.label(sid)}: message from {sender}", text[end + 3:] if end > 0 else text)

    def label(self, sid):
        for s in self.window.sessions:
            if s.get("id") == sid:
                return session_label(s) or sid
        return sid

    def post(self, a):
        sid, body = a.sid, a.body
        app = self.window.get_application()
        if not (self.prefs["enabled"] and self.prefs[a.kind]) or self.window.is_active() or not app:
            return
        if len(body) > MAX_TEXT:
            body = body[:MAX_TEXT] + "…"
        n = Gio.Notification.new(a.title)
        n.set_body(body)
        # detailed name ("app.open-session::<sid>"): the *_and_target variants differ between PyGObject versions
        n.set_default_action(Gio.Action.print_detailed_name("app.open-session", GLib.Variant("s", sid)))
        app.send_notification(f"aiweb-{sid}{a.suffix}", n)

    def withdraw(self, sid):
        """The user is now looking at this session: drop its notifications."""
        app = self.window.get_application()
        if app and sid:
            app.withdraw_notification(f"aiweb-{sid}")
            app.withdraw_notification(f"aiweb-{sid}-q")

    def withdraw_question(self, sid):
        """The question was answered elsewhere or expired."""
        app = self.window.get_application()
        if app and sid:
            app.withdraw_notification(f"aiweb-{sid}-q")
