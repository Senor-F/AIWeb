"""Small modal dialogs: confirm, text, choice, new session and past chats."""

import os
import time

from gi.repository import Gdk, Gio, Gtk

from . import machines
from .widgets import label

AUTH_LABEL = {"api": "API credits", "subscription": "Claude plan"}


def _window(parent, title, width=420):
    win = Gtk.Window(title=title, transient_for=parent, modal=True, default_width=width, resizable=True)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, css_classes=["dialog-body"])
    win.set_child(box)
    keys = Gtk.EventControllerKey()
    keys.connect("key-pressed", lambda _c, key, *_: key == Gdk.KEY_Escape and (win.close() or True))
    win.add_controller(keys)
    return win, box


def _buttons(box, *specs):
    """specs: (label, callback, suggested). Returns the row."""
    row = Gtk.Box(spacing=8, halign=Gtk.Align.END)
    for text, callback, suggested in specs:
        b = Gtk.Button(label=text, css_classes=["suggested-action"] if suggested else [])
        b.connect("clicked", lambda _b, cb=callback: cb())
        row.append(b)
    box.append(row)
    return row


def _on_close(win, answered, done, default):
    """Closing the window without an answer counts as `default`."""

    def closing(*_):
        if not answered:
            answered.append(default)
            done(default)
        return False

    win.connect("close-request", closing)


def _dismisser(win, answered):
    """Closes the window without answering (the question was answered elsewhere)."""

    def dismiss():
        if not answered:
            answered.append(None)
            win.close()

    return dismiss


def confirm(parent, message, ok_label, done):
    win, box = _window(parent, "AIWeb")
    box.append(label(message))
    answered = []

    def answer(value):
        answered.append(value)
        win.close()
        done(value)

    _on_close(win, answered, done, False)
    _buttons(box, ("Cancel", lambda: answer(False), False), (ok_label, lambda: answer(True), True))
    win.present()
    return _dismisser(win, answered)


def ask_text(parent, title, initial, done, multiline=False):
    win, box = _window(parent, title, 520 if multiline else 420)
    if multiline:
        view = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR, css_classes=["entry-like"])
        view.get_buffer().set_text(initial or "")
        box.append(Gtk.ScrolledWindow(child=view, min_content_height=200))
        read = lambda: view.get_buffer().get_property("text")  # noqa: E731
    else:
        entry = Gtk.Entry(text=initial or "", activates_default=True)
        box.append(entry)
        read = entry.get_text
    answered = []

    def answer(value):
        answered.append(value)
        win.close()
        done(value)

    _on_close(win, answered, done, None)
    row = _buttons(box, ("Cancel", lambda: answer(None), False), ("OK", lambda: answer(read()), True))
    win.set_default_widget(row.get_last_child())
    win.present()
    return _dismisser(win, answered)


def choose(parent, title, options, done):
    win, box = _window(parent, title)
    answered = []

    def answer(value):
        answered.append(value)
        win.close()
        done(value)

    for option in options:
        b = Gtk.Button(label=option)
        b.connect("clicked", lambda _b, o=option: answer(o))
        box.append(b)
    _on_close(win, answered, done, None)
    _buttons(box, ("Cancel", lambda: answer(None), False))
    win.present()
    return _dismisser(win, answered)


def new_session(parent, start_dir, auth_status, default_auth, done, remote=None):
    """Pick folder, agent and billing; done(path, engine, auth). remote: machine name, the folder is typed."""
    win, box = _window(parent, "New session", 460)
    folder = [start_dir]
    folder_btn = Gtk.Button(label=start_dir)
    box.append(label("Folder", ["section"], selectable=False))
    box.append(folder_btn)

    def picked(dialog, result):
        try:
            f = dialog.select_folder_finish(result)
        except Exception:  # noqa: BLE001 - cancelled
            return
        folder[0] = f.get_path()
        folder_btn.set_label(folder[0])

    def typed(path):
        if path and path.strip():
            folder[0] = path.strip()
            folder_btn.set_label(folder[0])

    def pick(_b):
        if remote:
            return ask_text(win, f"Folder on {remote}", folder[0], typed)
        dialog = Gtk.FileDialog(title="Session folder", initial_folder=Gio.File.new_for_path(folder[0]))
        dialog.select_folder(win, None, picked)

    folder_btn.connect("clicked", pick)
    engines = Gtk.DropDown.new_from_strings(["Pi", "Claude Code"])
    box.append(label("Agent", ["section"], selectable=False))
    box.append(engines)
    auths = list(AUTH_LABEL)
    names = [f"{AUTH_LABEL[a]}{'' if auth_status.get(a) else ' (not logged in)'}" for a in auths]
    billing = Gtk.DropDown.new_from_strings(names)
    billing.set_selected(auths.index(default_auth) if default_auth in auths else 0)
    billing_title = label("Billing (Pi only)", ["section"], selectable=False)
    box.append(billing_title)
    box.append(billing)
    engines.connect("notify::selected", lambda *_: [w.set_sensitive(engines.get_selected() == 0) for w in (billing, billing_title)])

    def start():
        win.close()
        done(folder[0], "pi" if engines.get_selected() == 0 else "claude", auths[billing.get_selected()])

    _buttons(box, ("Cancel", win.close, False), ("Start", start, True))
    win.present()


def machine(parent, old, done):
    """Name, address and token of another machine; done(dict), done("remove") or done(None)."""
    win, box = _window(parent, "Edit machine" if old else "Add machine", 460)
    box.append(label("A name, and the address AIWeb listens on there, e.g. that machine's Tailscale IP and port "
                     "(100.x.y.z:8787). Pasting its full #t= link fills in the token too.", selectable=False))
    fields = {}
    for key, title, value in (("name", "Name", (old or {}).get("name", "")), ("url", "Address", (old or {}).get("url", "")),
                              ("token", "Token (AIWEB_TOKEN in that machine's ~/.config/aiweb/env)", (old or {}).get("token", ""))):
        box.append(label(title, ["section"], selectable=False))
        fields[key] = Gtk.Entry(text=value, activates_default=True, visibility=key != "token")
        box.append(fields[key])
    note = label("", ["system", "error"], selectable=False)
    box.append(note)
    answered = []

    def answer(value):
        answered.append(value)
        win.close()
        done(value)

    def save():
        parsed = machines.parse(fields["url"].get_text(), fields["token"].get_text())
        if not parsed or not parsed[1]:
            return note.set_text("Needs an address and a token.")
        url, token = parsed
        answer({"name": fields["name"].get_text().strip() or url.split("://", 1)[1], "url": url, "token": token})

    _on_close(win, answered, done, None)
    specs = [("Remove", lambda: answer("remove"), False)] if old else []
    row = _buttons(box, *specs, ("Cancel", lambda: answer(None), False), ("Connect", save, True))
    win.set_default_widget(row.get_last_child())
    win.present()


def _ago(ms):
    s = max(0, time.time() - (ms or 0) / 1000)
    for unit, size in (("d", 86400), ("h", 3600), ("min", 60)):
        if s >= size:
            return f"{int(s // size)} {unit} ago"
    return "just now"


def past_chats(parent, chats, done):
    """List saved chats of the session folder; done(file) to reopen one."""
    win, box = _window(parent, "Past chats", 520)
    win.set_default_size(520, 560)
    listing = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
    box.append(Gtk.ScrolledWindow(child=listing, vexpand=True, min_content_height=420))
    if not chats:
        listing.append(label("No saved chats in this folder yet.", ["system"]))
    for c in chats:
        where = " · open here" if c.get("current") else " · open in another session" if c.get("openElsewhere") else ""
        b = Gtk.Button(css_classes=["flat", "chat-row"], sensitive=not c.get("current"))
        inner = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        inner.append(label(c.get("title") or os.path.basename(c.get("file", "")), selectable=False))
        inner.append(label(f"{_ago(c.get('modified'))} · {c.get('messages', 0)} messages{where}", ["meta"], selectable=False))
        b.set_child(inner)
        b.connect("clicked", lambda _b, f=c.get("file"): (win.close(), done(f)))
        listing.append(b)
    _buttons(box, ("Close", win.close, False))
    win.present()
