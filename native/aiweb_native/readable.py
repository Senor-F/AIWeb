"""Readability helpers: a centred reading column and a remembered text size (Ctrl +, Ctrl -, Ctrl 0)."""

import configparser

from gi.repository import Gdk, Graphene, Gsk, Gtk

from .settings import CONFIG_DIR

COLUMN = 860  # widest the chat column gets, in pixels; keeps lines near 80-90 characters
SIZES = (80, 90, 100, 110, 120, 135, 150, 175, 200)  # text size steps, percent
PREFS = CONFIG_DIR / "native.ini"


class Clamp(Gtk.Widget):
    """Gives its child at most `maximum` pixels of width, centred, so long lines stay readable."""

    def __init__(self, child, maximum=COLUMN):
        super().__init__(hexpand=True)
        self.maximum = maximum
        self.child = child
        child.set_parent(self)

    def do_get_request_mode(self):
        # Without this GTK measures the height for no width (unwrapped text), so the end of a
        # long chat was cut off and could not be scrolled to.
        return Gtk.SizeRequestMode.HEIGHT_FOR_WIDTH

    def do_measure(self, orientation, for_size):
        if orientation == Gtk.Orientation.VERTICAL and for_size >= 0:
            for_size = min(for_size, self.maximum)
        lo, nat, _b1, _b2 = self.child.measure(orientation, for_size)
        if orientation == Gtk.Orientation.HORIZONTAL:
            nat = max(lo, min(nat, self.maximum))
        return lo, nat, -1, -1

    def do_size_allocate(self, width, height, baseline):
        w = max(min(width, self.maximum), self.child.measure(Gtk.Orientation.HORIZONTAL, -1)[0])
        offset = Graphene.Point().init((width - w) // 2, 0)
        self.child.allocate(w, height, baseline, Gsk.Transform().translate(offset))

    def do_dispose(self):
        if self.child:
            self.child.unparent()
            self.child = None


class TextSize:
    """Scales chat and composer text with a CSS provider; the size is saved in native.ini."""

    def __init__(self):
        self.provider = Gtk.CssProvider()
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), self.provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1)
        self.percent = self._load()
        self._apply()

    def _load(self):
        prefs = configparser.ConfigParser()
        prefs.read(PREFS)
        value = prefs.getint("view", "text_size", fallback=100)
        return value if value in SIZES else 100

    def _save(self):
        prefs = configparser.ConfigParser()
        prefs.read(PREFS)
        if not prefs.has_section("view"):
            prefs.add_section("view")
        prefs.set("view", "text_size", str(self.percent))
        try:
            CONFIG_DIR.mkdir(parents=True, exist_ok=True)
            with open(PREFS, "w") as f:
                prefs.write(f)
        except OSError:
            pass  # the size still applies for this run

    def _apply(self):
        scale = self.percent / 100
        self.provider.load_from_string(f".chat, .composer {{ font-size: {scale:.2f}em; }}")

    def step(self, direction):
        """direction: +1 bigger, -1 smaller, 0 back to 100 %."""
        i = SIZES.index(self.percent)
        self.percent = 100 if direction == 0 else SIZES[max(0, min(len(SIZES) - 1, i + direction))]
        self._apply()
        self._save()
        return self.percent
