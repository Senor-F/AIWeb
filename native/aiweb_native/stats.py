"""Usage & stats window: Claude plan limits, API credit budget, open sessions' context, usage totals.
Same data as the web page's Stats sheet (server command aiweb_stats); Refresh reloads it."""

import datetime
import os
import time

from gi.repository import Gdk, Gtk

from .widgets import label

WINDOW_LABEL = {"5h": "5-hour window", "7d": "Weekly", "7d_opus": "Weekly (Opus)", "7d_sonnet": "Weekly (Sonnet)"}
STATUS_LABEL = {"allowed_warning": "close to the limit", "rejected": "limit reached"}
BILLING_LABEL = {"plan": "Claude plan", "api": "API credits", "unknown": "Unknown billing"}
PERIODS = {"today": "Today", "week": "Last 7 days", "month": "This month", "budget": "Since credits loaded"}


def usd(n):
    if n is None:
        return "–"
    return f"${n:.0f}" if n >= 100 else f"${n:.2f}" if n >= 0.01 or n == 0 else f"${n:.4f}"


def tok(n):
    if n is None:
        return "–"
    if n >= 1e6:
        return f"{n / 1e6:.{0 if n >= 1e7 else 1}f}M"
    if n >= 1e3:
        return f"{n / 1e3:.{0 if n >= 1e4 else 1}f}k"
    return str(round(n))


def span(ms):
    minutes = max(0, round(ms / 60000))
    if minutes < 60:
        return f"{minutes} min"
    h = minutes // 60
    return f"{h} h {minutes % 60} min" if h < 48 else f"{round(h / 24)} days"


def when(ms):
    return datetime.datetime.fromtimestamp(ms / 1000).strftime("%a %H:%M")


def tokens(t):
    return sum(t.get(k, 0) for k in ("in", "out", "cr", "cw")) if t else 0


def bar(fraction):
    b = Gtk.LevelBar(min_value=0, max_value=1, value=max(0.0, min(1.0, fraction)), css_classes=["stat-bar"])
    for name in ("low", "high", "full"):  # GTK's own colours read "low = bad"; here only past 80% is
        b.remove_offset_value(name)
    if fraction >= 0.8:
        b.add_css_class("warn")
    return b


class StatsWindow(Gtk.Window):
    def __init__(self, parent, client):
        super().__init__(title="Usage & stats", transient_for=parent, default_width=560, default_height=720)
        self.client = client
        head = Gtk.HeaderBar()
        self.refresh_btn = Gtk.Button(label="Refresh", tooltip_text="Reload the figures (F5)")
        self.refresh_btn.connect("clicked", lambda *_: self.load())
        head.pack_start(self.refresh_btn)
        self.set_titlebar(head)
        self.body = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, css_classes=["dialog-body"])
        self.set_child(Gtk.ScrolledWindow(child=self.body, vexpand=True, hscrollbar_policy=Gtk.PolicyType.NEVER))
        keys = Gtk.EventControllerKey()
        keys.connect("key-pressed", self._key)
        self.add_controller(keys)

    def _key(self, _c, key, *_):
        if key == Gdk.KEY_Escape:
            self.close()
        elif key == Gdk.KEY_F5:
            self.load()
        else:
            return False
        return True

    def load(self):
        self.refresh_btn.set_sensitive(False)
        if self.body.get_first_child() is None:  # first open: peers may take up to their timeout
            self.body.append(label("Loading… (machines that don't answer can add a few seconds)", ["meta"]))
        self.client.send({"type": "aiweb_stats"}, self._show, self._failed)

    def _failed(self, message):
        self.refresh_btn.set_sensitive(True)
        self._clear()
        self.body.append(label(f"Could not load: {message}", ["meta"]))

    def _clear(self):
        while (child := self.body.get_first_child()) is not None:
            self.body.remove(child)

    def _show(self, data):
        self.refresh_btn.set_sensitive(True)
        self._clear()
        u = data.get("usage") or {}
        self.body.append(label(f"Refreshed {time.strftime('%H:%M:%S')}", ["meta"]))
        machines = data.get("machines") or []
        if len(machines) > 1:
            parts = [f"{m['name']} (not reached: {m['error']})" if m.get("error") else m["name"] for m in machines]
            self._section("Machines", f"Combined from {' · '.join(parts)}. Each figure counts once, whichever machine logged it.")
        self._limits(u.get("limits"), u.get("now", time.time() * 1000))
        self._budget(u)
        self._sessions(data.get("sessions") or [], len(machines) > 1)
        self._totals(u)

    def _section(self, title, note=None):
        self.body.append(Gtk.Separator())
        self.body.append(label(title, ["heading"], selectable=False))
        if note:
            self.body.append(label(note, ["meta"]))

    def _table(self, head, rows):
        grid = Gtk.Grid(column_spacing=14, row_spacing=4)
        for c, text in enumerate(head):
            grid.attach(label(text, ["meta"], wrap=False), c, 0, 1, 1)
        for r, row in enumerate(rows, start=1):
            for c, cell in enumerate(row):
                grid.attach(cell if isinstance(cell, Gtk.Widget) else label(str(cell)), c, r, 1, 1)
        self.body.append(grid)

    def _limits(self, limits, now):
        windows = (limits or {}).get("windows") or {}
        self._section("Claude plan limits", "Updated by each plan reply, not live: see the time on each line." if windows
                      else "No plan reply logged yet. The figures appear after the next Claude plan reply.")
        for name, w in windows.items():
            used = w.get("used")
            pct = f"{round(used * 100)}% used" if used is not None else w.get("status", "?")
            self.body.append(label(f"{WINDOW_LABEL.get(name, name)}: {pct}"))
            if used is not None:
                self.body.append(bar(used))
            resets = w.get("resets")
            notes = [f"resets in {span(resets - now)} ({when(resets)})" if resets and resets > now else "has reset since" if resets else "",
                     f"as of {span(now - w.get('at', now))} ago",
                     STATUS_LABEL.get(w.get("status"), w.get("status")) if w.get("status") not in (None, "allowed") else ""]
            self.body.append(label(" · ".join(n for n in notes if n), ["meta"]))

    def _budget(self, u):
        self._section("API credits budget", "Costs are list-price estimates; the Anthropic Console balance is the final word.")
        b, totals = u.get("budget"), u.get("totals") or {}
        if b:
            api = (totals.get("budget") or {}).get("api") or {}
            spent = api.get("cost", 0)
            left = b["amount"] - spent
            days = max(1, min(7, (u["now"] - b["since"]) / 86_400_000))
            per_day = ((totals.get("week") or {}).get("api") or {}).get("cost", 0) / days
            loaded = datetime.date.fromtimestamp(b["since"] / 1000).isoformat()
            self.body.append(label(f"{usd(left)} left of {usd(b['amount'])} (loaded {loaded})"))
            self.body.append(bar(spent / b["amount"] if b["amount"] else 1))
            lasts = f" · lasts about {int(left // per_day)} more days at that rate" if per_day > 0 else ""
            self.body.append(label(f"Spent {usd(spent)} in {api.get('replies', 0)} replies · {usd(per_day)} per day lately{lasts}", ["meta"]))
        row = Gtk.Box(spacing=8)
        amount = Gtk.Entry(placeholder_text="Credits loaded, $", text=str(b["amount"]) if b else "", hexpand=True)
        since_ms = b["since"] if b else time.time() * 1000
        since = Gtk.Entry(text=datetime.date.fromtimestamp(since_ms / 1000).isoformat(), tooltip_text="Date loaded (YYYY-MM-DD)", width_chars=11)
        save = Gtk.Button(label="Update" if b else "Set budget", css_classes=["suggested-action"])
        save.connect("clicked", lambda *_: self._save_budget(amount.get_text(), since.get_text()))
        for w in (amount, since, save):
            row.append(w)
        self.body.append(row)

    def _save_budget(self, amount, since):
        try:
            day = datetime.datetime.strptime(since.strip(), "%Y-%m-%d")
        except ValueError:
            return self._failed("the date must look like 2026-12-04")
        cmd = {"type": "aiweb_set_budget", "amount": amount.strip(), "since": int(day.timestamp() * 1000)}
        self.client.send(cmd, lambda _u: self.load(), self._failed)

    def _sessions(self, sessions, multi):
        self._section("Open sessions", "Context = how full the model's memory of this chat is." if sessions else "No running sessions.")
        rows = []
        for s in sessions:
            who = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
            who.append(label(s.get("name") or os.path.basename(s.get("cwd", "").rstrip("/")) or s.get("cwd", "")))
            billing = "Claude Code" if s.get("engine") == "claude" else "plan" if s.get("auth") == "subscription" else "API"
            who.append(label(" · ".join(x for x in (s.get("machine") if multi else "", billing, s.get("model")) if x), ["meta"]))
            ctx = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
            c = s.get("context") or {}
            if c.get("percent") is not None:
                ctx.append(label(f"{round(c['percent'])}% of {tok(c.get('contextWindow'))}"))
                ctx.append(bar(c["percent"] / 100))
            else:
                ctx.append(label(tok(c.get("tokens")) if c.get("tokens") else "–"))
            rows.append([who, ctx, tok((s.get("tokens") or {}).get("total")), usd(s.get("cost"))])
        self._table(["Session", "Context", "Tokens", "Cost"], rows)

    def _totals(self, u):
        totals = u.get("totals") or {}
        kinds = [k for k in BILLING_LABEL if any(k in p for p in totals.values())]
        self._section("Totals", "Plan cost is what the same use would cost on API credits." if kinds
                      else "Nothing logged yet. Logging started with this version of AIWeb.")
        if not kinds:
            return
        heads = [BILLING_LABEL[k] for k in kinds]
        cell = lambda t: f"{usd(t['cost'])} · {tok(tokens(t))}" if t else "–"
        self._table([""] + heads, [[PERIODS[p]] + [cell(totals[p].get(k)) for k in kinds] for p in PERIODS if p in totals])
        day_cell = lambda t: f"{usd(t['cost'])} · {t['replies']}×" if t else "–"
        days = sorted((u.get("days") or {}).items(), reverse=True)
        if days:
            self._section("Last 14 days")
            self._table(["Day"] + heads, [[d[5:]] + [day_cell(v.get(k)) for k in kinds] for d, v in days])
        machines = (u.get("byMachine") or {}).items()
        if len(machines) > 1:
            self._section("By machine, this month")
            self._table(["Machine"] + heads, [[name] + [day_cell(m.get(k)) for k in kinds] for name, m in machines])
        models = sorted((u.get("models") or {}).items(), key=lambda kv: -kv[1]["cost"])
        if models:
            self._section("By model, this month")
            rows = []
            for key, t in models:
                kind, model = key.split("|", 1)
                rows.append([f"{model} ({BILLING_LABEL.get(kind, kind)})", t["replies"], tok(tokens(t)), usd(t["cost"])])
            self._table(["Model", "Replies", "Tokens", "Cost"], rows)
