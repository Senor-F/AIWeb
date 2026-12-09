"""GTK application: connect to (or start) the AIWeb server, then show the window."""

import os
import signal
from pathlib import Path

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, Gio, GLib, Gtk  # noqa: E402

from . import machines, settings  # noqa: E402
from .client import Client  # noqa: E402
from .window import MainWindow  # noqa: E402

APP_ID = "io.github.aiweb.Native"
CSS = Path(__file__).with_name("style.css")


class App(Gtk.Application):
    def __init__(self, start_dir):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.DEFAULT_FLAGS)
        self.start_dir = start_dir
        self.server = None  # our own server process, stopped on quit
        self.client = None

    def do_startup(self):
        Gtk.Application.do_startup(self)
        css = Gtk.CssProvider()
        css.load_from_path(str(CSS))
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        Gtk.Window.set_default_icon_name("aiweb")
        open_session = Gio.SimpleAction.new("open-session", GLib.VariantType.new("s"))
        open_session.connect("activate", self.open_session)
        self.add_action(open_session)

    def open_session(self, _action, param):
        """Notification click: raise the window and show that session."""
        sid = param.get_string()
        win = next((w for w in self.get_windows() if hasattr(w, "notifier")), None)  # the main window, not Stats
        if win:
            win.present()
            if any(s.get("id") == sid for s in win.sessions):
                win.activate(sid)

    def do_activate(self):
        if self.get_active_window():
            return self.get_active_window().present()  # a second launch raises the window
        self.client = Client(self.machine_settings(machines.load()["current"]))
        win = MainWindow(self, self.client, self.start_dir)
        win.present()
        self.connect_machine(win)

    @staticmethod
    def machine_settings(name):
        """Settings for a saved machine by name; this computer for None or an unknown name."""
        m = machines.find(machines.load(), name) if name else None
        return machines.settings_for(m) if m else settings.load_settings()

    def connect_machine(self, win):
        """Reach the client's machine; on this computer start a private server if none runs."""
        s = self.client.s

        def work():
            state = settings.probe(s)
            if s.remote and state != "ok":
                raise RuntimeError({
                    "token": f"{s.name} did not accept the token: menu → Edit this machine…",
                    "other": f"{s.base} on {s.name} is not AIWeb: check the address",
                }.get(state, f"Can't reach {s.name} at {s.base}. Is Tailscale (or the network) on, and is AIWeb running there?"))
            if state == "token":
                raise RuntimeError(f"An AIWeb server on port {s.port} uses another token; set AIWEB_TOKEN in {settings.ENV_FILE}")
            if state == "other":
                raise RuntimeError(f"Port {s.port} is used by something else; set AIWEB_PORT in {settings.ENV_FILE}")
            if state == "down" and not self.server:
                self.server = settings.start_server(s, self.start_dir)

        def ready(_r):
            if self.client.s is s:
                self.client.listen(win.on_event, win.on_connection)

        def failed(message):
            if self.client.s is s:
                win.set_status("down", "Not connected")
                win.error(message)

        win.set_status("down", f"Connecting to {s.name}…" if s.remote else "Connecting…")
        self.client.run(work, ready, failed)

    def do_shutdown(self):
        if self.client:
            self.client.close()
        if self.server and self.server.poll() is None:
            self.server.terminate()  # pi sessions shut down with it
            try:
                self.server.wait(15)
            except Exception:  # noqa: BLE001
                self.server.kill()
        Gtk.Application.do_shutdown(self)


def main(argv):
    start_dir = os.path.expanduser("~")
    if len(argv) > 2 and argv[1] == "--cwd":
        start_dir = os.path.abspath(argv[2])
    elif len(argv) > 1:
        print("usage: aiweb-native [--cwd DIR]   (folder of the first session if a server is started)")
        return 2
    app = App(start_dir)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, app.quit)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, app.quit)
    return app.run([argv[0]])
