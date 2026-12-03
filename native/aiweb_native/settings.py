"""Settings, server probe and an optional private server, shared with app/aiweb-app.mjs.

Reads AIWEB_TOKEN, AIWEB_HOST and AIWEB_PORT from the service's env file (~/.config/aiweb/env),
overridden by the environment. A missing token is created once and saved privately.
"""

import os
import secrets
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

CONFIG_DIR = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "aiweb"
ENV_FILE = CONFIG_DIR / "env"
SERVER = Path(__file__).resolve().parent.parent.parent / "server.mjs"


@dataclass
class Settings:
    token: str
    host: str
    port: int
    name: str = "This computer"
    remote: bool = False  # another machine: never start a server, files are not on this computer

    @property
    def base(self):
        h = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(self.host, self.host)
        return f"http://{f'[{h}]' if ':' in h else h}:{self.port}"


def load_settings():
    found = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            key, sep, value = line.partition("=")
            if sep and key.strip().isupper():
                found[key.strip()] = value.strip().strip('"')

    def get(key, default):
        return os.environ.get(key) or found.get(key) or default

    s = Settings(get("AIWEB_TOKEN", ""), get("AIWEB_HOST", "127.0.0.1"), int(get("AIWEB_PORT", "8787")))
    if not s.token:
        s.token = secrets.token_urlsafe(18)
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        old = ENV_FILE.read_text() if ENV_FILE.exists() else ""
        if old and not old.endswith("\n"):
            old += "\n"
        ENV_FILE.write_text(f"{old}AIWEB_TOKEN={s.token}\n")
        ENV_FILE.chmod(0o600)  # the token gives full access to the agents
    return s


def probe(s):
    """'ok' (AIWeb with this token), 'token' (AIWeb, other token), 'other' or 'down'."""
    url = f"{s.base}/events?t={urllib.parse.quote(s.token)}"
    try:
        with urllib.request.urlopen(url, timeout=2) as res:
            return "ok" if res.headers.get("Content-Type", "").startswith("text/event-stream") else "other"
    except urllib.error.HTTPError as err:
        return "token" if err.code == 401 else "other"
    except OSError:
        return "down"


def start_server(s, cwd):
    """Start a private AIWeb server; the caller stops it when the window closes."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node not found on PATH, so no AIWeb server can be started")
    env = {**os.environ, "AIWEB_TOKEN": s.token}
    args = [node, str(SERVER), "--cwd", cwd, "--host", s.host, "--port", str(s.port)]
    child = subprocess.Popen(args, env=env, stdin=subprocess.DEVNULL)
    for _ in range(50):
        if child.poll() is not None:
            raise RuntimeError(f"AIWeb server exited (code {child.returncode})")
        if probe(s) == "ok":
            return child
        time.sleep(0.2)
    child.terminate()
    raise RuntimeError("AIWeb server did not answer within 10 s")
