"""Message box with attachments, Send/Steer, Send now and Stop.

Enter sends, Shift+Enter makes a new line. Files arrive by the attach button, drag and drop
or pasting; the window decides what to do with them through on_files(paths).
"""

import base64

from gi.repository import Gdk, Gio, GLib, Gtk

from .widgets import label

HINT = "Enter to send · Shift+Enter for a new line"


class Composer(Gtk.Box):
    def __init__(self, on_send, on_stop, on_files):
        super().__init__(orientation=Gtk.Orientation.VERTICAL, spacing=6, css_classes=["composer"])
        self.on_files = on_files
        self.images = []  # {"data", "mimeType", "widget"}
        self.attachments = Gtk.Box(spacing=6, visible=False)
        self.append(self.attachments)

        self.view = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR, accepts_tab=False, css_classes=["input"])
        self.buffer = self.view.get_buffer()
        scroll = Gtk.ScrolledWindow(child=self.view, hscrollbar_policy=Gtk.PolicyType.NEVER, propagate_natural_height=True, max_content_height=220, min_content_height=44)
        keys = Gtk.EventControllerKey(propagation_phase=Gtk.PropagationPhase.CAPTURE)
        keys.connect("key-pressed", self._key)
        self.view.add_controller(keys)

        row = Gtk.Box(spacing=6)
        attach = Gtk.Button(icon_name="mail-attachment-symbolic", tooltip_text="Attach files or images", valign=Gtk.Align.END)
        attach.connect("clicked", self._pick_files)
        scroll.set_hexpand(True)
        self.send_btn = Gtk.Button(label="Send", css_classes=["suggested-action"], valign=Gtk.Align.END)
        self.send_btn.connect("clicked", lambda *_: on_send(False))
        self.now_btn = Gtk.Button(label="Send now", tooltip_text="Stop the current work, then send", visible=False, valign=Gtk.Align.END)
        self.now_btn.connect("clicked", lambda *_: on_send(True))
        self.stop_btn = Gtk.Button(label="Stop", css_classes=["destructive-action"], visible=False, valign=Gtk.Align.END)
        self.stop_btn.connect("clicked", lambda *_: on_stop())
        for w in (attach, scroll, self.now_btn, self.stop_btn, self.send_btn):
            row.append(w)
        self.append(row)
        self.hint = label(HINT, ["meta"], selectable=False)
        self.append(self.hint)
        self.on_enter = on_send

        drop = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY)
        drop.connect("drop", lambda _t, files, *_: self.on_files([f.get_path() for f in files.get_files() if f.get_path()]) or True)
        self.add_controller(drop)

    # ---------- text ----------

    def text(self):
        return self.buffer.get_property("text")

    def set_text(self, text):
        self.buffer.set_text(text)

    def add_line(self, text):
        old = self.text()
        self.set_text(old + ("\n" if old and not old[-1].isspace() else "") + text)

    def clear(self):
        self.set_text("")
        for img in self.images:
            self.attachments.remove(img["widget"])
        self.images.clear()
        self.attachments.set_visible(False)

    def set_busy(self, busy, agent="Pi"):
        self.send_btn.set_label("Steer" if busy else "Send")
        self.send_btn.set_tooltip_text(f"Queue it; {agent} reads it before its next step" if busy else None)
        self.now_btn.set_visible(busy)
        self.stop_btn.set_visible(busy)

    def set_hint(self, text=None):
        self.hint.set_text(text or HINT)

    def _key(self, _c, key, _code, state):
        if key in (Gdk.KEY_Return, Gdk.KEY_KP_Enter) and not state & Gdk.ModifierType.SHIFT_MASK:
            self.on_enter(False)
            return True
        if key in (Gdk.KEY_v, Gdk.KEY_V) and state & Gdk.ModifierType.CONTROL_MASK:
            return self._paste()
        return False

    # ---------- attachments ----------

    def add_image(self, raw, mime):
        texture = Gdk.Texture.new_from_bytes(GLib.Bytes.new(raw))
        thumb = Gtk.Overlay(css_classes=["thumb"])
        thumb.set_child(Gtk.Picture(paintable=texture, can_shrink=True, content_fit=Gtk.ContentFit.COVER, width_request=64, height_request=64))
        remove = Gtk.Button(icon_name="window-close-symbolic", css_classes=["circular", "small"], halign=Gtk.Align.END, valign=Gtk.Align.START)
        item = {"data": base64.b64encode(raw).decode(), "mimeType": mime, "widget": thumb}
        remove.connect("clicked", lambda *_: self._remove_image(item))
        thumb.add_overlay(remove)
        self.images.append(item)
        self.attachments.append(thumb)
        self.attachments.set_visible(True)

    def _remove_image(self, item):
        self.images.remove(item)
        self.attachments.remove(item["widget"])
        self.attachments.set_visible(bool(self.images))

    def _paste(self):
        clip = self.get_clipboard()
        formats = clip.get_formats()
        if formats.contain_gtype(Gdk.FileList):
            clip.read_value_async(Gdk.FileList, 0, None, lambda c, r: self.on_files([f.get_path() for f in c.read_value_finish(r).get_files() if f.get_path()]))
            return True
        if formats.contain_gtype(Gdk.Texture) and not formats.contain_mime_type("text/plain"):
            clip.read_texture_async(None, lambda c, r: self.add_image(c.read_texture_finish(r).save_to_png_bytes().get_data(), "image/png"))
            return True
        return False  # plain text: the text view pastes it

    def _pick_files(self, _b):
        dialog = Gtk.FileDialog(title="Attach files")

        def picked(d, result):
            try:
                files = d.open_multiple_finish(result)
            except GLib.Error:
                return  # cancelled
            self.on_files([f.get_path() for f in files if f.get_path()])

        dialog.open_multiple(self.get_root(), None, picked)


def is_image(path):
    kind, _ = Gio.content_type_guess(path, None)
    mime = Gio.content_type_get_mime_type(kind) or ""
    return mime if mime in ("image/png", "image/jpeg", "image/gif", "image/webp") else None
