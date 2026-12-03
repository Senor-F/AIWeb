"""Chat building blocks: Markdown text, tool lines, images, small helpers."""

import base64
import json
import os
from datetime import datetime

from gi.repository import Gdk, Gio, GLib, Gtk

from . import markdown

MAX_SHOWN = 20000  # characters of a tool's input/result shown before cutting


def label(text="", css=(), markup=False, selectable=True, wrap=True):
    w = Gtk.Label(xalign=0, wrap=wrap, selectable=selectable, css_classes=list(css))
    w.set_wrap_mode(2)  # Pango.WrapMode.WORD_CHAR: long paths still wrap
    (w.set_markup if markup else w.set_text)(text)
    return w


def set_markup_safe(w, markup):
    try:
        w.set_markup(markup)
    except GLib.Error:
        w.set_text(markup)


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(c.get("text", "") for c in content or [] if c.get("type") == "text")


def clock(ms, seconds=False):
    if not ms:
        return ""
    t = datetime.fromtimestamp(ms / 1000)
    time_part = "%H:%M:%S" if seconds else "%H:%M"
    return t.strftime(time_part if t.date() == datetime.now().date() else f"%d %b {time_part}")


def copy_button(get_text):
    b = Gtk.Button(icon_name="edit-copy-symbolic", tooltip_text="Copy", css_classes=["flat", "small"])
    b.connect("clicked", lambda btn: btn.get_clipboard().set(get_text()))
    return b


def fill_table(grid, rows):
    """Replace the grid's cells with wrapping labels; the first row is the header."""
    if getattr(grid, "rows", None) == rows:  # streaming: unchanged tables are not rebuilt
        return
    grid.rows = rows
    while (child := grid.get_first_child()) is not None:
        grid.remove(child)
    for r, row in enumerate(rows):
        for c, cell in enumerate(row):
            css = ["table-cell"] + (["table-head"] if r == 0 else [])
            w = label(css=css)
            w.set_valign(Gtk.Align.START)
            w.set_width_chars(10)  # a narrow window squeezes cells to this, not to one letter per line
            set_markup_safe(w, cell)
            grid.attach(w, c, r, 1, 1)


def _show_bar(bar, adj):
    bar.set_visible(adj.get_upper() > adj.get_page_size() + 1)
    return GLib.SOURCE_REMOVE


def code_box(code_label):
    """Code keeps its lines; wide code scrolls sideways. The scrollbar is its own row below the
    code (shown only when needed), so it never covers the last line."""
    view = Gtk.ScrolledWindow(child=code_label, hscrollbar_policy=Gtk.PolicyType.EXTERNAL,
                              vscrollbar_policy=Gtk.PolicyType.NEVER, propagate_natural_height=True)
    adj = view.get_hadjustment()
    bar = Gtk.Scrollbar(orientation=Gtk.Orientation.HORIZONTAL, adjustment=adj, visible=False)
    # "changed" comes during layout; showing the bar then would not be laid out, so wait a moment
    adj.connect("changed", lambda a: GLib.idle_add(_show_bar, bar, a))
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, css_classes=["codebox"])
    box.append(view)
    box.append(bar)
    return box


class MarkdownBox(Gtk.Box):
    """Markdown shown as labels and code boxes; set_text reuses widgets so streaming is cheap."""

    def __init__(self, text=""):
        super().__init__(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        self.parts = []  # (kind, label, outer widget)
        if text:
            self.set_text(text)

    def _drop_from(self, i):
        for _, _, outer in self.parts[i:]:
            self.remove(outer)
        del self.parts[i:]

    def set_text(self, text):
        new = markdown.blocks(text)
        for i, (kind, value) in enumerate(new):
            if i >= len(self.parts) or self.parts[i][0] != kind:
                self._drop_from(i)
                if kind == "table":
                    w = outer = Gtk.Grid(css_classes=["mdtable"], halign=Gtk.Align.START)
                else:
                    w = outer = label(css=["code"] if kind == "code" else [], wrap=kind != "code")
                if kind == "code":
                    outer = code_box(w)
                self.append(outer)
                self.parts.append((kind, w, outer))
            w = self.parts[i][1]
            if kind == "table":
                fill_table(w, value)
            elif kind == "code":
                w.set_text(value)
            else:
                set_markup_safe(w, value)
        self._drop_from(len(new))


def texture_from_base64(data):
    return Gdk.Texture.new_from_bytes(GLib.Bytes.new(base64.b64decode(data)))


def picture(texture, height=220):
    pic = Gtk.Picture(paintable=texture, can_shrink=True, content_fit=Gtk.ContentFit.CONTAIN, halign=Gtk.Align.START)
    pic.set_size_request(min(texture.get_width(), height * 2), min(texture.get_height(), height))
    pic.set_cursor(Gdk.Cursor.new_from_name("pointer"))
    click = Gtk.GestureClick()
    click.connect("released", lambda *_: show_image(pic.get_root(), texture))
    pic.add_controller(click)
    return pic


def show_image(parent, texture, title="Image"):
    win = Gtk.Window(title=title, transient_for=parent, default_width=min(texture.get_width(), 1400), default_height=min(texture.get_height(), 900))
    win.set_child(Gtk.Picture(paintable=texture, can_shrink=True))
    keys = Gtk.EventControllerKey()
    keys.connect("key-pressed", lambda _c, key, *_: key == Gdk.KEY_Escape and (win.close() or True))
    win.add_controller(keys)
    win.present()


def open_path(path, cwd):
    """Open a file the agent named with the desktop's default app (same machine only)."""
    full = os.path.expanduser(path)
    if not os.path.isabs(full) and cwd:
        full = os.path.join(cwd, full)
    if not os.path.exists(full):
        return False
    Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(full).get_uri(), None)
    return True


def tool_summary(args):
    if not args:
        return ""
    for k in ("command", "path", "file_path", "pattern", "url", "query"):
        if isinstance(args.get(k), str):
            return args[k].split("\n")[0]
    return json.dumps(args)[:200]


class ToolRow(Gtk.Box):
    """One tool call: a one-line summary that expands to its input and result."""

    def __init__(self, name, args, view):
        super().__init__(orientation=Gtk.Orientation.VERTICAL, css_classes=["tool"])
        self.view, self.args, self.result = view, args, None
        head = Gtk.Box(spacing=8)
        self.name = label(name, ["tool-name"], selectable=False, wrap=False)
        self.arg = label("", ["tool-arg"], selectable=False, wrap=False)
        self.arg.set_ellipsize(3)  # END
        self.arg.set_hexpand(True)
        self.open_btn = Gtk.Button(label="open", css_classes=["flat", "small"], visible=False)
        self.open_btn.connect("clicked", self._open)
        self.state = label("…", ["tool-state"], selectable=False, wrap=False)
        for w in (self.name, self.arg, self.open_btn, self.state):
            head.append(w)
        self.expander = Gtk.Expander(label_widget=head)
        self.expander.connect("notify::expanded", lambda *_: self._fill())
        self.append(self.expander)
        self.images = Gtk.FlowBox(selection_mode=Gtk.SelectionMode.NONE, visible=False, max_children_per_line=4)
        self.append(self.images)
        self.set_args(args)

    def set_args(self, args):
        self.args = args
        self.arg.set_text(tool_summary(args))
        path = (args or {}).get("path") or (args or {}).get("file_path")
        self.open_btn.set_visible(isinstance(path, str))
        self._fill()

    def set_running(self):
        self.state.set_text("running")

    def set_result(self, content, is_error):
        self.result = text_of(content) or "(no output)"
        self.state.set_text("failed" if is_error else "done")
        self.set_css_classes(["tool", "error" if is_error else "done"])
        self._fill()
        while (child := self.images.get_first_child()) is not None:
            self.images.remove(child)
        pics = [c for c in content or [] if isinstance(c, dict) and c.get("type") == "image" and c.get("data")]
        for c in pics:
            self.images.append(picture(texture_from_base64(c["data"])))
        self.images.set_visible(bool(pics))

    def _fill(self):
        if not self.expander.get_expanded():
            return  # built only when opened: results can be huge
        body = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4, css_classes=["tool-body"])
        for title, text in (("Input", json.dumps(self.args, indent=2) if self.args else ""), ("Result", self.result)):
            if text:
                cut = text if len(text) <= MAX_SHOWN else text[:MAX_SHOWN] + f"\n… ({len(text) - MAX_SHOWN} more characters)"
                body.append(label(title, ["section"], selectable=False))
                body.append(label(cut, ["code"]))
        self.expander.set_child(body)

    def _open(self, _btn):
        path = self.args.get("path") or self.args.get("file_path")
        if not self.view.local:
            self.view.system(f"{path} is on the other machine, not on this computer", True)
        elif not open_path(path, self.view.cwd):
            self.view.system(f"Cannot open {path}: not found on this computer", True)
