"""Main window: header (model, thinking, menu), sessions sidebar, chat and composer."""

import os

from gi.repository import Gio, GLib, Gtk

from . import dialogs
from .actions import Actions
from .chat import ChatView
from .readable import Clamp, TextSize
from .composer import Composer
from .events import Events
from .files_panel import FilesPanel, remembered_open
from .machine_actions import MachineActions
from .notify import Notifier
from .unread import Unread
from .sidebar import Sidebar, session_label, short_path
from .widgets import label

AUTH_LABEL = dialogs.AUTH_LABEL


class MainWindow(Gtk.ApplicationWindow, Actions, Events, MachineActions):
    def __init__(self, app, client, start_dir):
        super().__init__(application=app, title="AIWeb", default_width=1100, default_height=820)
        self.client, self.start_dir = client, start_dir
        self.machines = []  # other machines that take messages ("Bee@Deck")
        self.sessions, self.max, self.auth_status = [], 6, {"api": True, "subscription": False}
        self.active = self.loaded = None
        self.busy, self.chat_empty, self.model = False, False, None
        self.model_keys, self.syncing = [], False
        self.stats_win = None
        self.asks = {}  # open agent dialog id -> dismiss()
        self.text_size = TextSize()
        self.notifier = Notifier(self)
        self.unread = Unread(self)
        self._build_header()
        self.chat = ChatView()
        self.composer = Composer(self.send_message, self.stop, self.add_files)
        main = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        self.folder_btn = Gtk.Button(css_classes=["flat", "folder"], halign=Gtk.Align.START, tooltip_text="Move this session to another folder")
        self.folder_btn.connect("clicked", lambda *_: self.move_folder())
        main.append(self.folder_btn)
        main.append(self.chat)
        main.append(Clamp(self.composer))
        self.sidebar = Sidebar(self.activate, self.rename, self.close_session, self.new_session, self.show_stats)
        self.files_panel = FilesPanel(self.client, self.composer.add_line, lambda t: self.set_status("ready", t), self.set_files_shown)
        self.files_panel.set_visible(False)
        self.files_toggle.set_active(remembered_open())
        self.files_split = Gtk.Paned(start_child=main, end_child=self.files_panel, resize_start_child=True, shrink_start_child=False, resize_end_child=False, shrink_end_child=False)
        self.split = Gtk.Paned(start_child=self.sidebar, end_child=self.files_split, position=260, shrink_start_child=False, resize_start_child=False)
        self.sidebar.counts = self.unread.counts
        self.set_child(self.split)
        self.set_focus(self.composer.view)  # start typing at once; no message gets selected
        self.install_actions()
        self.install_machine_actions()
        self.chat.local = not client.s.remote
        self.set_status("down", "Connecting…")

    # ---------- header ----------

    def _build_header(self):
        bar = Gtk.HeaderBar()
        toggle = Gtk.ToggleButton(icon_name="sidebar-show-symbolic", active=True, tooltip_text="Sessions (F9)")
        toggle.connect("toggled", lambda b: self.sidebar.set_visible(b.get_active()))
        self.sidebar_toggle = toggle
        bar.pack_start(toggle)
        files = Gtk.ToggleButton(icon_name="folder-symbolic", tooltip_text="Files (F8)")
        files.connect("toggled", lambda b: self.files_panel.show_panel(b.get_active()))
        self.files_toggle = files
        bar.pack_start(files)
        new_chat = Gtk.Button(icon_name="document-new-symbolic", tooltip_text="New chat (Ctrl+N)", action_name="win.new-chat")
        bar.pack_start(new_chat)
        titles = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, valign=Gtk.Align.CENTER)
        self.title_lbl = label("AIWeb", ["title"], selectable=False, wrap=False)
        self.subtitle = label("", ["subtitle"], selectable=False, wrap=False)
        for w in (self.title_lbl, self.subtitle):
            w.set_ellipsize(3)
            w.set_halign(Gtk.Align.CENTER)
            titles.append(w)
        bar.set_title_widget(titles)
        menu = Gio.Menu()
        self.machine_menu = Gio.Menu()
        menu.append_section("Machine", self.machine_menu)
        chat = Gio.Menu()
        chat.append("New chat", "win.new-chat")
        chat.append("Past chats…", "win.past-chats")
        chat.append("Open session folder", "win.open-folder")
        menu.append_section(None, chat)
        session = Gio.Menu()
        session.append("New session…", "win.new-session")
        session.append("Rename session…", "win.rename")
        session.append("Restart pi (reopen this chat)", "win.restart-pi")
        session.append("Close session", "win.close-session")
        menu.append_section(None, session)
        billing = Gio.Menu()
        for auth, text in AUTH_LABEL.items():
            billing.append(f"Billing: {text}", f"win.billing::{auth}")
        menu.append_section(None, billing)
        view = Gio.Menu()
        view.append("Larger text (Ctrl +)", "win.text-bigger")
        view.append("Smaller text (Ctrl −)", "win.text-smaller")
        view.append("Normal text size (Ctrl 0)", "win.text-reset")
        menu.append_section(None, view)
        menu.append_section("Notifications", self.notifier.install_actions())
        bar.pack_end(Gtk.MenuButton(icon_name="open-menu-symbolic", menu_model=menu, tooltip_text="Menu"))
        self.thinking = Gtk.DropDown.new_from_strings([])
        self.thinking.set_tooltip_text("Thinking level")
        self.thinking.connect("notify::selected", self._thinking_changed)
        self.model_dd = Gtk.DropDown.new_from_strings([])
        self.model_dd.set_tooltip_text("Model")
        self.model_dd.connect("notify::selected", self._model_changed)
        self.spinner = Gtk.Spinner()
        for w in (self.thinking, self.model_dd, self.spinner):
            bar.pack_end(w)
        self.set_titlebar(bar)

    def set_files_shown(self, shown):
        if self.files_toggle.get_active() != shown:
            self.files_toggle.set_active(shown)

    def set_status(self, state, text=None):
        self.spinner.set_spinning(state == "busy")
        self.spinner.set_visible(state == "busy")
        if text is not None:
            self.subtitle.set_text(text)

    def describe_model(self):
        s = self.session()
        parts = [(self.model or {}).get("name") or (self.model or {}).get("id") or "Ready"]
        if s and s.get("engine") == "pi":
            parts.append(AUTH_LABEL.get(s.get("auth"), ""))
            if not self.auth_status.get(s.get("auth")):
                parts.append("not logged in")
        self.subtitle.set_text(" · ".join(p for p in parts if p))

    def session(self):
        return next((s for s in self.sessions if s["id"] == self.active), None)

    def agent_name(self):
        s = self.session()
        return "Claude Code" if s and s.get("engine") == "claude" else "Pi"

    def set_busy(self, busy):
        self.busy = busy
        self.composer.set_busy(busy, self.agent_name())
        self.set_status("busy" if busy else "idle")

    def error(self, message):
        self.chat.system(message, True)
        self.chat.to_end()

    # ---------- dropdowns ----------

    def fill_dropdowns(self, state, levels, models):
        self.syncing = True
        self.model = state.get("model")
        key = lambda m: f"{m.get('provider')}/{m.get('id')}"  # noqa: E731
        if self.model and not any(key(m) == key(self.model) for m in models):
            models = [self.model, *models]
        many = len({m.get("provider") for m in models}) > 1
        self.model_keys = [key(m) for m in models]
        names = [f"{m.get('provider')} · {m.get('name') or m.get('id')}" if many else m.get("name") or m.get("id") for m in models]
        self.model_dd.set_model(Gtk.StringList.new(names))
        if self.model and key(self.model) in self.model_keys:
            self.model_dd.set_selected(self.model_keys.index(key(self.model)))
        self.model_dd.set_visible(len(models) > 1)
        self.levels = levels
        self.thinking.set_model(Gtk.StringList.new(["no thinking" if lv == "off" else lv for lv in levels]))
        if state.get("thinkingLevel") in levels:
            self.thinking.set_selected(levels.index(state["thinkingLevel"]))
        self.thinking.set_visible(len(levels) > 1)
        self.syncing = False
        self.describe_model()

    def _model_changed(self, dd, _p):
        i = dd.get_selected()
        if self.syncing or i >= len(self.model_keys):
            return
        provider, _, model_id = self.model_keys[i].partition("/")
        self.client.run(lambda: (self.client.command({"type": "set_model", "provider": provider, "modelId": model_id}), self.load_state()), lambda r: self.fill_dropdowns(*r[1]), self.error)

    def _thinking_changed(self, dd, _p):
        i = dd.get_selected()
        if not self.syncing and i < len(getattr(self, "levels", [])):
            self.client.send({"type": "set_thinking_level", "level": self.levels[i]}, None, self.error)

    # ---------- sessions ----------

    def load_state(self):
        """Blocking: state, thinking levels and models of the active session."""
        state = self.client.command({"type": "get_state"}) or {}
        try:
            levels = (self.client.command({"type": "get_available_thinking_levels"}) or {}).get("levels", [])
        except Exception:  # noqa: BLE001 - not every agent offers levels
            levels = []
        try:
            models = (self.client.command({"type": "get_available_models"}) or {}).get("models", [])
        except Exception:  # noqa: BLE001
            models = []
        return state, levels, models

    def on_sessions(self, e):
        self.sessions = e.get("sessions", [])
        self.machines = e.get("machines", [])
        self.max = e.get("max") or self.max
        self.auth_status = e.get("auth") or self.auth_status
        self.unread.keep(self.sessions)
        if not self.session():
            self.active = self.sessions[0]["id"] if self.sessions else None
        self.sidebar.show(self.sessions, self.active, self.max)
        if self.active != self.loaded:
            self.activate(self.active)
        else:
            self.update_header()

    def update_header(self):
        s = self.session()
        for w in (self.folder_btn, self.composer, self.model_dd, self.thinking):
            w.set_visible(bool(s) and (w not in (self.model_dd, self.thinking) or w.get_model().get_n_items() > 1))
        where = f" · {self.client.s.name}" if self.client.s.remote else ""
        if not s:
            self.title_lbl.set_text(f"AIWeb{where}")
            self.set_title(self.unread.title(f"AIWeb{where}"))
            self.set_status("down", "No session running")
            return
        self.chat.cwd = s.get("cwd", "")
        self.files_panel.set_root(s.get("cwd", ""), self.active)
        self.folder_btn.set_label(f"📁 {short_path(s.get('cwd', ''), 60)}")
        self.title_lbl.set_text(f"{session_label(s)}{where}")
        self.set_title(self.unread.title(f"{session_label(s)}{where} · AIWeb"))
        self.describe_model()
        if s.get("busy") != self.busy:
            self.set_busy(bool(s.get("busy")))

    def activate(self, sid):
        self.active = self.loaded = sid
        self.client.active = sid
        self.notifier.withdraw(sid)
        if self.is_active():
            self.unread.clear(sid)
        self.chat.clear()
        self.sidebar.show(self.sessions, sid, self.max)
        self.update_header()
        if not sid:
            self.chat.placeholder("No sessions are running.", "Start a session", self.new_session)
            return

        def work():
            state = self.load_state()
            messages = (self.client.command({"type": "get_messages"}) or {}).get("messages", [])
            return state, messages, self.fetch_open_asks()

        def done(result):
            if sid != self.active:
                return
            (state, levels, models), messages, asks = result
            self.fill_dropdowns(state, levels, models)
            self.set_busy(bool(state.get("isStreaming")))
            self.update_header()
            self.chat.clear()
            for m in messages:
                self.chat.add_message(m)
            self.chat_empty = not any(m.get("role") == "user" for m in messages)
            if self.chat_empty:
                self.chat.system(f"New chat. Ask {self.agent_name()} anything about this folder.")
            self.replay_result(sid)
            self.chat.to_end()
            self.replay_asks(asks)

        self.client.run(work, done, lambda msg: sid == self.active and self.set_status("down", msg))

    def open_folder(self):
        s = self.session()
        if self.client.s.remote:
            return self.error(f"This session's folder is on {self.client.s.name}, not on this computer")
        if s and os.path.isdir(s["cwd"]):
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(s["cwd"]).get_uri(), None)

    def reload_later(self):
        self.loaded = None
        GLib.timeout_add(1000, lambda: self.activate(self.active) and False)
