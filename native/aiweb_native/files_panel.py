"""Right-side Files panel (F8): lazy folder tree of the session folder; open a file or add its path to the message."""

import configparser
import os

from gi.repository import Gtk

from .readable import PREFS
from .widgets import label, open_path


def remembered_open():
    prefs = configparser.ConfigParser()
    prefs.read(PREFS)
    return prefs.getboolean("view", "files_open", fallback=False)


def remember_open(shown):
    prefs = configparser.ConfigParser()
    prefs.read(PREFS)
    if not prefs.has_section("view"):
        prefs.add_section("view")
    prefs.set("view", "files_open", str(shown).lower())
    try:
        PREFS.parent.mkdir(parents=True, exist_ok=True)
        with open(PREFS, "w") as f:
            prefs.write(f)
    except OSError:
        pass  # the panel still works for this run


class FilesPanel(Gtk.Box):
    def __init__(self, client, add_path, say, on_shown):
        super().__init__(orientation=Gtk.Orientation.VERTICAL, width_request=280)
        self.client, self.add_path, self.say, self.on_shown = client, add_path, say, on_shown
        self.root, self.sid, self.loaded, self.generation = "", None, False, 0
        head = Gtk.Box(spacing=2, css_classes=["files-head"])
        self.title = label("Files", ["heading"], selectable=False, wrap=False)
        self.title.set_hexpand(True)
        self.title.set_halign(Gtk.Align.START)
        self.title.set_ellipsize(3)
        self.hidden = Gtk.ToggleButton(icon_name="view-reveal-symbolic", css_classes=["flat"], tooltip_text="Show hidden files")
        self.hidden.connect("toggled", lambda *_: self.reload())
        refresh = Gtk.Button(icon_name="view-refresh-symbolic", css_classes=["flat"], tooltip_text="Refresh")
        refresh.connect("clicked", lambda *_: self.reload())
        close = Gtk.Button(icon_name="window-close-symbolic", css_classes=["flat"], tooltip_text="Close (F8)")
        close.connect("clicked", lambda *_: self.on_shown(False))
        for w in (self.title, self.hidden, refresh, close):
            head.append(w)
        self.tree = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        scroll = Gtk.ScrolledWindow(child=self.tree, vexpand=True, hscrollbar_policy=Gtk.PolicyType.NEVER)
        self.append(head)
        self.append(scroll)

    # ---------- showing and rooting ----------

    def show_panel(self, shown):
        self.set_visible(shown)
        remember_open(shown)
        if shown and not self.loaded:
            self.reload()

    def set_root(self, cwd, sid):
        """Follow the active session: a new folder or session drops the old tree."""
        if (cwd, sid) == (self.root, self.sid):
            return
        self.root, self.sid = cwd, sid
        self.title.set_text(os.path.basename(cwd.rstrip("/")) or cwd or "Files")
        self.loaded = False
        self.clear(self.tree)
        self.generation += 1
        if self.get_visible():
            self.reload()

    def reload(self):
        self.generation += 1
        self.loaded = bool(self.root)
        self.clear(self.tree)
        if self.root:
            self.fill(self.tree, self.root, 0)

    @staticmethod
    def clear(box):
        while child := box.get_first_child():
            box.remove(child)

    # ---------- listing ----------

    def fill(self, box, path, depth):
        gen, hidden = self.generation, self.hidden.get_active()
        box.append(self.note("Loading…", depth))

        def done(data):
            if gen != self.generation:
                return  # the folder or session changed meanwhile
            self.clear(box)
            for d in data.get("dirs", []):
                box.append(self.folder_node(f"{path}/{d['name']}", d["name"], depth))
            for f in data.get("files", []):
                box.append(self.row(f"{path}/{f['name']}", "📄", f["name"], depth, self.open_file))
            if not data.get("dirs") and not data.get("files"):
                box.append(self.note("Empty", depth))

        def failed(msg):
            if gen == self.generation:
                self.clear(box)
                box.append(self.note(msg, depth))

        self.client.run(lambda: self.client.files(path, hidden), done, failed)

    # ---------- rows ----------

    @staticmethod
    def note(text, depth):
        return Gtk.Label(label=text, xalign=0, css_classes=["subtitle"], margin_start=24 + depth * 14)

    def row(self, path, icon, name, depth, on_click):
        row = Gtk.Box(spacing=2, margin_start=6 + depth * 14)
        main = Gtk.Button(css_classes=["flat", "tree-main"], hexpand=True, tooltip_text=path)
        inner = Gtk.Box(spacing=6)
        inner.append(Gtk.Label(label=icon))
        name_lbl = Gtk.Label(label=name, xalign=0, ellipsize=3)
        inner.append(name_lbl)
        main.set_child(inner)
        main.connect("clicked", lambda *_: on_click(path))
        add = Gtk.Button(label="+", css_classes=["flat", "tree-add"], tooltip_text="Add path to message")
        add.connect("clicked", lambda *_: self.add_path(path))
        row.append(main)
        row.append(add)
        return row

    def folder_node(self, path, name, depth):
        node = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        kids = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, visible=False)
        state = {"loaded": False}

        def toggle(_path):
            kids.set_visible(not kids.get_visible())
            if kids.get_visible() and not state["loaded"]:
                state["loaded"] = True
                self.fill(kids, path, depth + 1)

        node.append(self.row(path, "📁", name, depth, toggle))
        node.append(kids)
        return node

    def open_file(self, path):
        if self.client.s.remote:
            self.say("Files can only be opened on the machine they are on")
        elif not open_path(path, self.root):
            self.say(f"Cannot open {os.path.basename(path)}")

