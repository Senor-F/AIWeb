"""Machine selector: this computer or a saved machine (e.g. a Steam Deck by Tailscale IP). Mixed into MainWindow."""

from gi.repository import Gio, GLib

from . import dialogs, machines


class MachineActions:
    def install_machine_actions(self):
        current = self.client.s.name if self.client.s.remote else ""
        pick = Gio.SimpleAction.new_stateful("machine", GLib.VariantType.new("s"), GLib.Variant.new_string(current))
        pick.connect("activate", lambda _a, v: self.switch_machine(v.get_string() or None))
        self.add_action(pick)
        for name, fn in (("add-machine", lambda: self.edit_machine(None)), ("edit-machine", lambda: self.edit_machine(self.client.s.name))):
            action = Gio.SimpleAction.new(name, None)
            action.connect("activate", lambda *_a, f=fn: f())
            self.add_action(action)
        self.refresh_machines()

    def refresh_machines(self):
        """Rebuilds the Machine section of the menu (self.machine_menu)."""
        menu = self.machine_menu
        menu.remove_all()
        for label, target in ((machines.LOCAL, ""), *((m["name"], m["name"]) for m in machines.load()["machines"])):
            item = Gio.MenuItem.new(label, None)
            item.set_action_and_target_value("win.machine", GLib.Variant.new_string(target))
            menu.append_item(item)
        menu.append("Add machine…", "win.add-machine")
        menu.append("Edit this machine…", "win.edit-machine")
        self.lookup_action("edit-machine").set_enabled(self.client.s.remote)

    def switch_machine(self, name):
        """Shows another machine: drop this one's sessions, then connect and follow its events."""
        data = machines.load()
        data["current"] = name
        machines.save(data)
        self.lookup_action("machine").set_state(GLib.Variant.new_string(name or ""))
        self.client.switch(self.get_application().machine_settings(name))
        self.chat.local = not self.client.s.remote
        self.sessions, self.active, self.loaded = [], None, None
        self.unread.reset()
        self.chat.clear()
        self.sidebar.show([], None, self.max)
        self.update_header()
        self.refresh_machines()
        self.get_application().connect_machine(self)

    def edit_machine(self, name):
        """Add (name None) or edit a saved machine; saving connects to it."""
        data = machines.load()
        old = machines.find(data, name) if name else None

        def done(answer):
            if answer is None:
                return
            if answer == "remove":
                data["machines"].remove(old)
                machines.save(data)
                return self.switch_machine(None)
            taken = answer["name"] == machines.LOCAL or (answer["name"] != (old or {}).get("name") and machines.find(data, answer["name"]))
            if taken:
                return self.error(f"There is already a machine called {answer['name']}")
            if old:
                data["machines"][data["machines"].index(old)] = answer
            else:
                data["machines"].append(answer)
            machines.save(data)
            self.switch_machine(answer["name"])

        dialogs.machine(self, old, done)
