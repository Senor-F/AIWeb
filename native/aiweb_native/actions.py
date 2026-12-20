"""What the user can do: send, steer, stop, chats, sessions, billing, files. Mixed into MainWindow."""

import os
import re
import time

from gi.repository import Gio, GLib, Gtk

from . import dialogs
from .composer import is_image
from .sidebar import session_label
from .stats import StatsWindow

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # the server's request limit


class Actions:
    def install_actions(self):
        simple = {
            "new-chat": self.new_chat,
            "past-chats": self.past_chats,
            "open-folder": self.open_folder,
            "new-session": self.new_session,
            "rename": lambda: self.session() and self.rename(self.session()),
            "close-session": lambda: self.session() and self.close_session(self.session()),
            "restart-pi": lambda: self.session() and self.restart_pi(self.session()),
            "toggle-sidebar": lambda: self.sidebar_toggle.set_active(not self.sidebar_toggle.get_active()),
            "toggle-files": lambda: self.files_toggle.set_active(not self.files_toggle.get_active()),
            "text-bigger": lambda: self.text_size.step(1),
            "text-smaller": lambda: self.text_size.step(-1),
            "text-reset": lambda: self.text_size.step(0),
        }
        for name, fn in simple.items():
            action = Gio.SimpleAction.new(name, None)
            action.connect("activate", lambda *_a, f=fn: f())
            self.add_action(action)
        billing = Gio.SimpleAction.new("billing", GLib.VariantType.new("s"))
        billing.connect("activate", lambda _a, v: self.set_billing(v.get_string()))
        self.add_action(billing)
        app = self.get_application()
        for name, keys in (("win.new-chat", ["<Control>n"]), ("win.new-session", ["<Control><Shift>n"]), ("win.toggle-sidebar", ["F9"]), ("win.toggle-files", ["F8"]),
            ("win.text-bigger", ["<Control>plus", "<Control>equal", "<Control>KP_Add"]),
            ("win.text-smaller", ["<Control>minus", "<Control>KP_Subtract"]),
            ("win.text-reset", ["<Control>0", "<Control>KP_0"]),
        ):
            app.set_accels_for_action(name, keys)

    # ---------- composer ----------

    def parse_mention(self, text):
        """'@Bee text' / '@bee: text' / '@<id> text' -> (session, message) for another open session, else None."""
        keys = []
        for s in self.sessions:
            if s["id"] != self.active:
                keys += [(s, k) for k in (s.get("name"), s["id"]) if k]
        for s, key in sorted(keys, key=lambda sk: -len(sk[1])):
            m = re.match(r"@" + re.escape(key) + r"[\s:,]\s*[:,]?\s*(\S[\s\S]*)$", text, re.IGNORECASE)
            if m:
                return s, m.group(1).strip()
        for machine in self.machines:  # "@Bee@Deck text": a session on a machine that takes messages
            m = re.match(r"@([^\n]+?)@" + re.escape(machine) + r"(?=[\s:,])[\s:,]*(\S[\s\S]*)$", text, re.IGNORECASE)
            if m:
                to = f"{m.group(1).strip()}@{machine}"
                return {"id": to, "name": to}, m.group(2).strip()
        return None

    def send_mention(self, target, message):
        if self.composer.images:
            return self.error("Images can only go to this session")
        label = session_label(target)

        def done(result):
            self.composer.clear()
            self.chat.system(f"→ {label}: {message[:80]} ({(result or {}).get('disposition')})")
            self.chat.to_end()

        self.client.run(
            lambda: self.client.command({"type": "aiweb_mention", "to": target["id"], "message": message}),
            done,
            self.error,
        )

    def send_message(self, now):
        message = self.composer.text().strip()
        images = [{"type": "image", "data": i["data"], "mimeType": i["mimeType"]} for i in self.composer.images]
        if not (message or images) or not self.active:
            return
        mention = self.parse_mention(message)
        if mention:
            return self.send_mention(*mention)
        cmd = {"type": "prompt", "message": message}
        if images:
            cmd["images"] = images
        name_it = self.chat_empty and message and not (self.session() or {}).get("name")

        def work():
            if now and self.busy:
                # Earlier queued messages go first, so nothing typed is lost.
                queued = self.client.command({"type": "clear_queue"}) or {}
                earlier = [*queued.get("steering", []), *queued.get("followUp", [])]
                if earlier:
                    cmd["message"] = "\n\n".join([*earlier, message])
                self.client.command({"type": "abort"})
                end = time.time() + 15  # Claude Code's stop returns before it settles
                while self.busy and time.time() < end:
                    time.sleep(0.2)
            if self.busy:
                cmd["streamingBehavior"] = "steer"
            result = self.client.command(cmd)
            if name_it and not (result or {}).get("command"):  # a /command names nothing
                try:
                    self.client.command({"type": "set_session_name", "name": " ".join(message.split())[:48]})
                except Exception:  # noqa: BLE001 - a name is only a nicety
                    pass
            return result

        def done(result):
            self.composer.clear()
            self.chat_empty = False
            if (result or {}).get("disposition") == "started":
                self.set_busy(True)

        self.client.run(work, done, self._send_failed)

    def _send_failed(self, message):
        s = self.session() or {}
        if "No API key found" in message and s.get("engine") == "pi":
            message = (
                "Claude plan is not logged in. In a terminal run: PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic, or switch Billing to API credits."
                if s.get("auth") == "subscription"
                else "API credits are not set up. In a terminal run: pi auth login anthropic --api-key, or switch Billing to Claude plan."
            )
        self.error(message)

    def stop(self):
        def work():
            queued = self.client.command({"type": "clear_queue"}) or {}
            self.client.command({"type": "abort"})
            return "\n".join([*queued.get("steering", []), *queued.get("followUp", [])])

        def done(restored):
            if restored:
                old = self.composer.text()
                self.composer.set_text(restored + (f"\n{old}" if old else ""))

        self.client.run(work, done, self.error)

    def add_files(self, paths):
        for path in paths:
            mime = is_image(path)
            if mime:
                with open(path, "rb") as f:
                    self.composer.add_image(f.read(), mime)
                continue
            if not self.active:
                return self.error("Start a session before adding files")
            if os.path.getsize(path) > MAX_UPLOAD_BYTES:
                self.error(f"{os.path.basename(path)} is larger than 25 MB")
                continue
            self.composer.set_hint(f"Uploading {os.path.basename(path)}…")

            def work(p=path):
                with open(p, "rb") as f:
                    return self.client.upload(os.path.basename(p), f.read())

            self.client.run(work, lambda p: (self.composer.add_line(p), self.composer.set_hint()), lambda m: (self.error(m), self.composer.set_hint()))

    # ---------- chats ----------

    def new_chat(self):
        if not self.active:
            return

        def go():
            def work():
                if self.busy:
                    self.client.command({"type": "abort"})
                return self.client.command({"type": "new_session"})

            def done(r):
                if (r or {}).get("cancelled"):
                    return self.chat.system("New chat was cancelled by an extension.")
                self.activate(self.active)

            self.client.run(work, done, self.error)

        if self.busy:
            dialogs.confirm(self, f"{self.agent_name()} is still working. Stop and start a new chat?", "New chat", lambda ok: ok and go())
        else:
            go()

    def past_chats(self):
        if not self.active:
            return

        def resume(file):
            def work():
                if self.busy:
                    self.client.command({"type": "abort"})
                return self.client.command({"type": "aiweb_resume", "file": file})

            self.client.run(work, lambda _r: self.activate(self.active), self.error)

        self.client.send({"type": "aiweb_history"}, lambda r: dialogs.past_chats(self, (r or {}).get("chats", []), resume), self.error)

    # ---------- sessions ----------

    def show_stats(self):
        if self.stats_win is None:
            self.stats_win = StatsWindow(self, self.client)
            self.stats_win.connect("close-request", lambda *_: setattr(self, "stats_win", None) or False)
        self.stats_win.present()
        self.stats_win.load()

    def new_session(self):
        start = (self.session() or {}).get("cwd") or self.start_dir

        def create(path, engine, auth):
            cmd = {"type": "aiweb_create_session", "path": path, "auth": auth, "engine": engine}
            self.client.send(cmd, lambda info: self.activate((info or {}).get("id")), self.error)

        def show(status):
            self.auth_status = status or self.auth_status
            remote = self.client.s.name if self.client.s.remote else None
            # Default billing: the Claude plan; API credits only while the plan is not logged in.
            default = "subscription" if self.auth_status.get("subscription") else "api"
            dialogs.new_session(self, start, self.auth_status, default, create, remote)

        self.client.send({"type": "aiweb_check_auth"}, show, lambda _m: show(None))

    def rename(self, s):
        def done(name):
            clean = " ".join((name or "").split())[:80]
            if clean and clean != s.get("name"):
                self.client.send({"type": "set_session_name", "name": clean, "keep": True, "session": s["id"]}, None, self.error)

        dialogs.ask_text(self, "Session name", s.get("name") or "", done)

    def close_session(self, s):
        what = (
            f'"{session_label(s)}" is still working. Stop it and close the session?'
            if s.get("busy")
            else f'Close the session "{session_label(s)}"? Its chat stays saved and can be reopened from past chats.'
        )
        dialogs.confirm(self, what, "Close session", lambda ok: ok and self.client.send({"type": "aiweb_close_session", "session": s["id"]}, None, self.error))

    def restart_pi(self, s):
        """New pi process on the same chat (loads changed extensions); the server refuses while pi works."""
        if s.get("engine") != "pi":
            return self.error("Only Pi sessions can be restarted this way")
        if s.get("busy"):
            return self.error(f'"{session_label(s)}" is still working: wait for the reply or stop it, then restart.')

        def go():
            self.client.send({"type": "aiweb_restart_pi", "session": s["id"]}, lambda _r: self.activate(self.active), self.error)

        dialogs.confirm(self, f'Restart pi for "{session_label(s)}"? The chat is reopened; changed extensions load.', "Restart", lambda ok: ok and go())

    def move_folder(self):
        s = self.session()
        if not s:
            return

        def move(path):
            if path and path.strip():
                self.client.send({"type": "aiweb_set_cwd", "path": path.strip()}, lambda _r: self.activate(self.active), self.error)

        def picked(dialog, result):
            try:
                move(dialog.select_folder_finish(result).get_path())
            except GLib.Error:
                return  # cancelled

        if self.client.s.remote:  # its folders are not on this computer
            return dialogs.ask_text(self, f"Move session to folder on {self.client.s.name}", s["cwd"], move)
        Gtk.FileDialog(title="Move session to folder", initial_folder=Gio.File.new_for_path(s["cwd"])).select_folder(self, None, picked)

    def set_billing(self, auth):
        s = self.session()
        if not s:
            return
        if s.get("engine") != "pi":
            return self.error("Claude Code sessions always use Claude Code's own login")
        if auth != s.get("auth"):
            self.client.send({"type": "aiweb_set_auth", "auth": auth}, lambda _r: self.reload_later(), self.error)
