"""Talks to the AIWeb server: commands, uploads and the event stream.

Network work runs on threads; every callback is handed back to the GTK main loop.
"""

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from gi.repository import GLib


class CommandError(Exception):
    pass


class Client:
    def __init__(self, settings):
        self.s = settings
        self.active = None  # session id that commands go to by default
        self._stop = threading.Event()

    # ---------- blocking calls (use from worker threads) ----------

    def _request(self, path, body, headers, timeout=120, method="POST"):
        req = urllib.request.Request(self.s.base + path, data=body, method=method)
        req.add_header("X-AIWeb-Token", self.s.token)
        for k, v in headers.items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.loads(res.read() or b"{}")
        except urllib.error.HTTPError as err:
            if err.code == 401:
                where = "the machine's token (menu → Edit this machine…)" if self.s.remote else "AIWEB_TOKEN in ~/.config/aiweb/env"
                raise CommandError(f"Bad token: check {where}") from None
            try:
                data = json.loads(err.read() or b"{}")
            except ValueError:
                data = {}
            raise CommandError(data.get("error") or f"HTTP {err.code}") from None
        except OSError as err:
            raise CommandError(f"AIWeb server not reachable ({err})") from None

    def command(self, cmd):
        if cmd["type"] != "aiweb_create_session" and "session" not in cmd:
            cmd = {**cmd, "session": self.active}
        data = self._request("/command", json.dumps(cmd).encode(), {"Content-Type": "application/json"})
        if not data.get("success"):
            raise CommandError(data.get("error") or "Command failed")
        return data.get("data")

    def files(self, path, hidden=False):
        """Folder listing like the web Files panel: {path, parent, dirs, files}."""
        query = urllib.parse.urlencode({"path": path, **({"hidden": 1} if hidden else {})})
        return self._request(f"/files?{query}", None, {}, 30, "GET")

    def upload(self, name, data):
        path = f"/upload?session={urllib.parse.quote(self.active or '')}"
        headers = {"X-File-Name": urllib.parse.quote(name), "Content-Type": "application/octet-stream"}
        result = self._request(path, data, headers)
        if not result.get("path"):
            raise CommandError(result.get("error") or f"Upload of {name} failed")
        return result["path"]

    # ---------- async helpers (call from the main loop) ----------

    def run(self, work, done=None, failed=None):
        """Run work() on a thread; done(result) or failed(message) on the main loop."""

        def worker():
            try:
                result = work()
            except Exception as err:  # noqa: BLE001 - every failure is shown to the user
                if failed:
                    GLib.idle_add(failed, str(err))
                return
            if done:
                GLib.idle_add(done, result)

        threading.Thread(target=worker, daemon=True).start()

    def send(self, cmd, done=None, failed=None):
        self.run(lambda: self.command(cmd), done, failed)

    # ---------- event stream ----------

    def listen(self, on_event, on_state):
        """Follow /events, reconnecting; on_state(True/False) reports the connection."""
        threading.Thread(target=self._listen, args=(on_event, on_state), daemon=True).start()

    def close(self):
        self._stop.set()

    def switch(self, settings):
        """Another machine: the old stream stops and its late events are dropped."""
        self._stop.set()
        self._stop = threading.Event()
        self.s, self.active = settings, None

    def _listen(self, on_event, on_state):
        url = f"{self.s.base}/events?t={urllib.parse.quote(self.s.token)}"
        stop = self._stop
        on_event = _unless(stop, on_event)
        on_state = _unless(stop, on_state)
        while not stop.is_set():
            try:
                # The server pings every 25 s, so a silent minute means the link is gone.
                with urllib.request.urlopen(url, timeout=60) as res:
                    GLib.idle_add(on_state, True)
                    data = []
                    for raw in res:
                        if stop.is_set():
                            return
                        line = raw.decode("utf-8").rstrip("\r\n")
                        if line.startswith("data:"):
                            data.append(line[5:].lstrip(" "))
                        elif not line and data:
                            GLib.idle_add(on_event, json.loads("\n".join(data)))
                            data = []
            except (OSError, ValueError):
                pass
            if not stop.is_set():
                GLib.idle_add(on_state, False)
                time.sleep(2)


def _unless(stop, callback):
    """callback, skipped once `stop` is set (a main-loop call queued before a machine switch)."""
    return lambda *args: None if stop.is_set() else callback(*args)
