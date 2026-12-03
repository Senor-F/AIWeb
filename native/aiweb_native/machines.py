"""Other machines running AIWeb (e.g. a Steam Deck by its Tailscale IP): name, address, token.

Saved privately in ~/.config/aiweb/machines.json with the one last shown. "This computer"
is not in the file: it always comes from the env file (see settings.py).
"""

import json
import urllib.parse

from .settings import CONFIG_DIR, Settings

FILE = CONFIG_DIR / "machines.json"
LOCAL = "This computer"


def load():
    """{'current': name or None, 'machines': [{'name', 'url', 'token'}]}"""
    try:
        data = json.loads(FILE.read_text())
        machines = [m for m in data.get("machines", []) if m.get("name") and m.get("url")]
        return {"current": data.get("current"), "machines": machines}
    except (OSError, ValueError, AttributeError):
        return {"current": None, "machines": []}


def save(data):
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    FILE.touch(mode=0o600)
    FILE.chmod(0o600)  # tokens give full access to the agents
    FILE.write_text(json.dumps(data, indent=1) + "\n")


def find(data, name):
    return next((m for m in data["machines"] if m["name"] == name), None)


def parse(address, token):
    """Cleans an address ('host:port', a URL, or a full '#t=' link). Returns (url, token) or None."""
    s = address.strip()
    if not s:
        return None
    if "://" not in s:
        s = "http://" + s
    u = urllib.parse.urlsplit(s)
    try:
        u.port  # raises on a malformed port
    except ValueError:
        return None
    if not u.hostname or any(ch.isspace() for ch in u.netloc):
        return None
    pasted = urllib.parse.parse_qs(u.fragment).get("t", [""])[0]
    return f"{u.scheme}://{u.netloc}", (token.strip() or pasted)


def settings_for(m):
    u = urllib.parse.urlsplit(m["url"])
    return Settings(m.get("token", ""), u.hostname, u.port or 8787, name=m["name"], remote=True)
