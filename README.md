# AIWeb

Chat with [pi](https://pi.dev) and Claude Code from your browser or phone. Run several sessions side by side, each in its own folder. The agents work on your computer; AIWeb is the window to them.

## Install

You need [Node.js](https://nodejs.org) 22.19 or newer, git, and at least one agent, installed and logged in:

- **Claude Code**: run `claude` once and log in.
- **pi**: `npm install -g @earendil-works/pi-coding-agent`, then log in with one or both:
  - Claude plan: `PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic`
  - API credits: `pi auth login anthropic --api-key`

AIWeb itself has no dependencies and no build step:

```bash
git clone https://github.com/Senor-F/AIWeb.git
cd AIWeb
```

## Start

```bash
node server.mjs --cwd ~/SomeProject                   # first session runs pi
node server.mjs --cwd ~/SomeProject --engine claude   # first session runs Claude Code
```

Open the link it prints. It contains your access token, which the browser remembers. Ctrl+C stops AIWeb and its sessions.

To keep the same token after a restart, set `AIWEB_TOKEN` to a long random value (`openssl rand -hex 16`).

## Use it from your phone

1. Put both devices on a private network, such as [Tailscale](https://tailscale.com).
2. Start AIWeb on this computer's address there: `node server.mjs --host 100.x.y.z`
3. Open the printed link on the phone, or use the [Android app](docs/android.md).

## Desktop apps

Both use a running AIWeb, or start one and stop it when you close the window.

| App | Needs | Run | Add to the app menu |
|---|---|---|---|
| Browser window | Chromium, Chrome, Brave, Edge or Vivaldi | `node app/aiweb-app.mjs` | `app/install-linux.sh`, or on Windows `powershell -ExecutionPolicy Bypass -File app\install-windows.ps1` |
| Native (Linux) | Python 3, PyGObject, GTK 4 | `native/aiweb-native` | `native/install-linux.sh` |

## Options

| Option | Default | Meaning |
|---|---|---|
| `--cwd DIR` | current folder | Folder of the first session |
| `--root DIR` | home folder | Sessions and the file viewer stay inside this folder |
| `--engine pi\|claude` | `pi` | Agent of the first session |
| `--host ADDR` | `127.0.0.1` | Address to listen on |
| `--port N` | `8787` | Port |
| `--max-sessions N` | `10` | Sessions open at once |
| `--auth api\|subscription` | `subscription` | Default billing of pi sessions |
| `--claude-model MODEL` | Claude Code's own | Starting model for Claude Code |
| `--claude-permission-mode MODE` | `auto` | Claude Code permission mode |

`--help` lists the rest.

## Start at boot (Linux)

Create `~/.config/aiweb/env` and make it private with `chmod 600`. The desktop apps read it too.

```
AIWEB_TOKEN=<long random value>
AIWEB_HOST=127.0.0.1
AIWEB_PORT=8787
```

Create `~/.config/systemd/user/aiweb.service`. This assumes you cloned into your home folder. `PATH` must include the folders that hold `node`, `pi` and `claude`.

```ini
[Service]
EnvironmentFile=%h/.config/aiweb/env
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env node %h/AIWeb/server.mjs --cwd %h --host ${AIWEB_HOST} --port ${AIWEB_PORT}
KillMode=mixed
Restart=on-failure

[Install]
WantedBy=default.target
```

```bash
systemctl --user enable --now aiweb
loginctl enable-linger    # start without logging in
```

Then open `http://127.0.0.1:8787/` and enter the token.

## Safety

**Anyone with the token can run commands as you**, through the agents.

- Keep AIWeb on `127.0.0.1` or a private network. Never expose it to the internet: it uses plain HTTP.
- Avoid `--host 0.0.0.0`. It listens on every network and turns off the check on the `Host` header.
- The token appears in the start link and in the event stream's address (`/events?t=`), so a proxy may log it. AIWeb's own output leaves out a token you set yourself, except in a terminal.
- Agents get their own limited key, not your token. This is not a sandbox: an agent runs as your user and can read your files, including `~/.config/aiweb/env`.

## More

- [Features](docs/features.md): files, notifications, sessions that message each other, usage, several machines
- [Android app](docs/android.md)
- [INDEX.md](INDEX.md): what each source file does. Tests: `node tests/run.mjs`

[MIT licence](LICENSE)
