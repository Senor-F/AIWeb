# AIWeb

A small browser chat for AI coding agents: [pi](https://pi.dev) and Claude Code. It runs one agent process per session, each in its own folder: pi (`pi --mode rpc`) or Claude Code (`claude -p` with stream-json), and shows them as a chat page that also works on a phone. It has no dependencies beyond Node.

## Start

```bash
aiweb --cwd ~/SomeProject
```

It prints a link like `http://127.0.0.1:8787/#t=<token>`. Open it in a browser. The page remembers the token, so later visits only need `http://127.0.0.1:8787/`. Stop the server with Ctrl+C; pi shuts down with it.

Options:

| Option | Default | Meaning |
|---|---|---|
| `--cwd DIR` | current folder | Folder of the first session |
| `--root DIR` | your home folder | Sessions can be opened in any folder under this one |
| `--max-sessions N` | `10` | How many sessions may run at once |
| `--port N` | `8787` | Port |
| `--host ADDR` | `127.0.0.1` | Address to listen on. Leave it on this machine unless you know who can reach the network |
| `--pi PATH` | `pi` | pi executable |
| `--engine pi\|claude` | `pi` | Agent of the first session |
| `--auth api\|subscription` | `subscription` | Billing of pi sessions started without a choice |
| `--subscription-dir DIR` | `~/.pi/agent-subscription` | pi config folder holding the Claude-plan login |
| `--claude PATH` | `claude` | Claude Code executable |
| `--claude-permission-mode MODE` | `auto` | Claude Code permission mode; anything that would need approval is denied |
| `--claude-model MODEL` | Claude Code's default | Model for Claude Code sessions |
| `-- ARGS` | none | Extra arguments passed to pi, e.g. `-- --no-session` |

Set `AIWEB_TOKEN` to keep the same token across restarts.

## Desktop app (Linux and Windows)

`app/aiweb-app.mjs` opens AIWeb in its own window (no tabs or address bar, own taskbar entry) through a Chromium-family browser with a separate profile: Chromium, Chrome, Brave, Edge or Vivaldi, also as a Flatpak on Linux; Edge ships with Windows. Without one it opens the default browser.

- It reads `AIWEB_TOKEN`, `AIWEB_HOST` and `AIWEB_PORT` from the service's env file (`~/.config/aiweb/env`; on Windows `%APPDATA%\aiweb\env`) or the environment. With no token it creates one there, readable only by you.
- If AIWeb already runs there (the user service), the window uses it. Otherwise the app starts a server (first session in your home folder, or `--cwd DIR`) and stops it when the window closes.
- Desktop notifications work in the app window also over a plain-http LAN or Tailscale address: the window declares its own server origin secure (`--unsafely-treat-insecure-origin-as-secure`, this profile only).
- `--print` shows the server state and the browser command (token hidden) without opening anything; `--browser PATH` (or `AIWEB_BROWSER`) picks the browser.
- Linux menu entry: `app/install-linux.sh` (remove with `--remove`).
- Windows Start menu entry: `powershell -ExecutionPolicy Bypass -File app\install-windows.ps1` (`-Desktop` adds a desktop shortcut, `-Remove` takes them out). Needs Node.js 20 or newer, and pi and/or Claude Code on `PATH`. The console window starts minimized and holds the server log.
- `app/icon.ico` is built from `public/icon.svg` by `app/make-icon.sh`.

## Native app (Linux, no browser)

`native/aiweb-native` is a GTK 4 desktop client (Python + PyGObject, which SteamOS, KDE and GNOME ship; nothing to install). It talks to the same server API, with the same env file and the same reuse-or-start-a-server rule as the desktop app above (`--cwd DIR` for a started server's first session).

- Sessions sidebar (F9) with state, rename and close; new session (Ctrl+Shift+N) with folder, agent and billing; folder bar moves a session.
- Files panel (F8 or the folder button): lazy tree of the session folder, hidden-files toggle, refresh; click a file to open it (this machine only), **+** adds its path to the message. Open/closed is remembered in `native.ini`.
- Streaming replies with Markdown, thinking (start time, and how long it took when seen live), expandable tool lines (with **open** for files, in the desktop's default app), tool images (click for full size), time, cost and copy.
- Reading column capped near 80-90 characters and centred; text size Ctrl+plus / Ctrl+minus / Ctrl+0 (also in the menu), remembered in `~/.config/aiweb/native.ini`.
- Other machines (e.g. a Steam Deck by its Tailscale IP): menu → **Machine**. Pick one to switch, **Add machine…** asks for a name, the address (`100.x.y.z:8787`) and that machine's token (or paste its full `#t=` link); **Edit this machine…** changes or removes it. Saved privately in `~/.config/aiweb/machines.json`, the last one shown opens next time. On another machine, folders are typed instead of picked and files the agent names open there only.
- Enter sends, Shift+Enter new line; Steer, Send now and Stop while busy; new chat (Ctrl+N), past chats, model, thinking and billing.
- Images attach to the message; other files upload to the session folder and their path is added. Attach button, drag and drop, or Ctrl+V.
- Agent questions (confirm, choice, text) open as dialogs; in Claude Code sessions (run with `--permission-prompts none`) the guard hook asks through `/agent` confirm.
- Notifications: menu → **Notifications** (off by default) and its three kinds, saved in `native.ini`. Same rules as the Android app (finished reply, message from another session, question; one per session, replaced), only while the window is not active; clicking one raises the window on that session.
- Menu entry: `native/install-linux.sh` (remove with `--remove`).

## Android app

`android/` is a small Android app (Android 8 or newer): the AIWeb page in a full-screen WebView. The agents still run on the server; the phone reaches it over the network, e.g. Tailscale or the LAN.

- First start asks for a machine name and its address (pre-filled at build time from `AIWEB_HOST`/`AIWEB_PORT`); the page then asks for that machine's token once and remembers it. Pasting the full `#t=` link does both.
- Several machines (e.g. a desktop and a Steam Deck, each by Tailscale IP): Sessions drawer → **Machine: …**. Tap one to switch, **Add machine** for another, hold one to edit or remove it. Each keeps its own token; notifications follow the machine shown.
- Attach opens the phone's file picker; **Download** in the viewer saves to Downloads with a notification. Back closes the open panel, otherwise sends the app to the background.
- Server unreachable: a screen with **Retry** and **Other machine…**.
- Notifications: Sessions drawer → **Notifications…**. While on, a background service keeps its own event stream (with a small "Watching" notification and a Stop button) and notifies when a session finishes a reply, gets a message from another session, or asks a question; each kind can be turned off. Silent while the app is on screen; tapping a notification opens that session. If they stop after a while, allow AIWeb to run without battery limits. Machine-wide notices (POST `/command` with the token: `{"type":"aiweb_notice","title":…,"text":…}`, e.g. the nightly guard report) come under the "message" kind in every client; tapping one opens the app.
- Build: `android/build.sh` (JDK 17+, Android SDK platform 34 and build-tools 34 in `ANDROID_HOME` or `~/Android/sdk`; no Gradle). Output `android/build/AIWeb.apk`, signed with `~/.config/aiweb/android.keystore`, made on first build. Keep that key: updates install only over an app signed with it.
- In a distrobox with its own home (e.g. `vkaudit`), run it with `HOME` and `XDG_CONFIG_HOME` set to your real ones, or it signs with a new key that the installed app rejects.
- **Agents on the phone itself** (Termux): copy `android/termux/` with a git bundle of this repo (`aiweb.bundle`) to the phone's Downloads, then in Termux run `termux-setup-storage` and `bash ~/storage/downloads/aiweb-termux/setup.sh`. It installs Node, pi and AIWeb, sets up the Claude plan and API credit folders as on a desktop, and starts the server on `127.0.0.1:8787` (add `AIWEB_HOST=<the phone's Tailscale address>` to `~/.config/aiweb/env` so other machines can reach it); add it in the app as a machine with the address from `aiweb address`. To update, copy a newer `aiweb.bundle` there and run `setup.sh` again: it restarts the server so the new code runs (`aiweb restart` does that alone). Claude Code is not supported on Android.
- **Voice**: a mic button in the composer dictates with Android's own speech recognizer (asks for the microphone permission on first use).
- Ready-made: `android/AIWeb.apk` (no default address; you type it on first start).
- Plain `http` is allowed because the address is the user's choice; use it only inside a private network.

## Run at boot

A user service keeps it running (see `systemctl --user cat aiweb`): settings and the token live in `~/.config/aiweb/env` (`AIWEB_TOKEN`, `AIWEB_HOST`, `AIWEB_PORT`, private to the user). With lingering enabled (`loginctl enable-linger <user>`), it starts at boot without a login. Restart with `systemctl --user restart aiweb`; logs with `journalctl --user -u aiweb`.

## What it does

- **Parallel sessions**: several pi sessions run at once, each in its own folder, and keep working while you look at another. The session list is a sidebar on wide screens and behind the ☰ button on phones; a dot shows which are working. **+ New session** picks a folder; × closes a session (its chat stays saved).
- **Agents**: each new session runs Pi or Claude Code. Claude Code uses its own login, settings, CLAUDE.md, skills and hooks, exactly as in a terminal, and its chats are the same ones `claude --resume` shows.
- **Billing (pi sessions)**: Claude plan or API credits per session, switchable without losing the chat. New sessions start on the Claude plan (API credits only while the plan is not logged in). The plan login lives in a second pi config folder (`~/.pi/agent-subscription`) that links to the normal one for settings, rules and history; log it in once with `PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic`.
- **Restart pi** (pi sessions): **↻** in the session list (native app: menu, "Restart pi (reopen this chat)") stops that session's pi process and starts a new one on the same chat, so changed extensions load (pi reads them once per process; `/reload` and a new chat do not). Refused while pi is working (wait or Stop first) or already restarting; not offered for Claude Code sessions.
- **/commands** (pi sessions, every client): a message starting with `/word` runs pi's built-in command through RPC and shows the result as a notice: `/new`, `/compact [instructions]`, `/reload` (= Restart pi), `/model [name]`, `/thinking [level]`, `/name [name]`, `/export [path]`, `/session`, `/clone`, `/help`. Extension commands, prompt templates and `/skill:name` go to pi as usual. An unknown `/word` is never sent to the model; a path like `/home/x is broken` (a further `/` in the first word) stays text, and `//text` sends `/text`. Terminal-only commands (`/resume`, `/tree`, `/login`, …) say so.
- **Past chats**: reopen any saved chat from the session's folder. A chat already open in another session cannot be opened twice.
- **Folder picker**: tap the folder bar under the header to move the current session to another folder (pi restarts there with a fresh chat). Recently used folders show as shortcuts; hidden folders are behind a toggle.
- The first message of a chat becomes its name; **✎** in the session list renames a session. A renamed session keeps its name across new chats, past chats, billing switches and AIWeb restarts (kept per folder in `<config dir>/aiweb/names.json`, with its agent, billing and last chat; two sessions in one folder are told apart by their order).
- **Sessions talk to each other**: every session, pi or Claude Code, gets four tools (one definition in `agent-tools.mjs`; pi loads it through `pi-bridge.ts`, Claude Code through the small MCP server `aiweb-mcp.mjs`, where they show as `mcp__aiweb__…`): `aiweb_sessions` lists the running sessions (id, name, folder, busy) and the stopped named ones; `aiweb_send` sends one a message by id or name (a message to a stopped session, whether its process exited or it was closed but is named, wakes it: AIWeb starts it again in its folder with its agent and billing, reopens its last chat if it still exists, and delivers, within `--root` and `--max-sessions`); `aiweb_inspect` reads a session's latest messages (read-only, at most 30, cut to 2000 characters each by default; it never starts or wakes a session); `aiweb_spawn` starts a new session in a folder under `--root` with a first message (optional name, pi or Claude Code, default the caller's), within `--max-sessions`, billed like the caller (a pi session's plan or API mode; Claude Code counts as plan, so an API session can spawn only pi); it shows in the sessions list like any other. A message arrives in the other chat as a prompt naming the sender and how to answer; a busy session reads it when it finishes (or before its next step with `urgent`). Sending does not wait for a reply, unless `waitForReply` is set on send or spawn: then, when the target's turn ends, AIWeb posts its latest reply into the sender's chat as a new message (queued if the sender is busy), or says that the target was stopped, closed or exited, or did not answer within 30 minutes; at most 5 such replies can be pending per session. Each session may send (or spawn) 20 messages per 10 minutes, so two agents cannot loop forever. Across machines (peers with `"messages": true` in `peers.json` on both sides) address a session as `name@machine` or `id@machine` in `aiweb_send` or in an @-mention (`@Bee@Deck text`); `aiweb_sessions` then also lists those machines' sessions, the receiver keeps its own 20-per-10-minutes limit per remote sender, and `waitForReply` is not available there. You can also message another open session yourself: start the message box with `@<name>` (or `@<id>`) followed by a space, `:` or `,` (the web app offers a pick list after `@`); it goes to that session as a prompt from you (the pick list also shows stopped named sessions), and your chat shows a `→` line (tap it to switch there). The tool descriptions ask agents to message only sessions tied to their task, send no status pings unless asked, and check a quoted reply with `aiweb_inspect` before acting on it.
- **What agents are told**: every session also gets a short guide to AIWeb (`GUIDE` in `agent-tools.mjs`): that it runs in a browser and phone chat, that file paths in its replies are tappable, where attached files arrive, what the four `aiweb_*` tools do (in Claude Code `mcp__aiweb__…`), how to tell another agent's message, a user @-mention and a `waitForReply` reply apart, and the limits. pi gets it as an `<aiweb>` system prompt section plus one line per tool in its tool list; Claude Code gets it as the MCP server's instructions. Edit the guide there; sessions started after the change (and after an AIWeb restart) get it.
- Streams replies, thinking (collapsed) and tool calls with their input and output.
- Send while pi is working to steer it; **Stop** aborts and puts queued messages back in the box.
- **Files and images**: images that a tool returns (an agent looking at a screenshot) show under the tool line; file paths in replies and the **open** button on file tools open a viewer for images, SVG, PDF, audio/video, text and HTML (rendered with scripts off, or as source). **Files** in the billing row browses the session folder, newest first. On wide screens (1000 px and up) **Files** or **F8** toggles a side panel instead: a lazy folder tree that follows the session folder, with **↻** refresh, a hidden-files toggle, and **+** on each row to add its path to the message; phones keep the sheet, with the same **+** on its rows. Files are fetched with the token in a header, never in a URL, and only from inside `--root`. Tap outside the picture (or the empty area around any preview) to close the viewer; **Close** and Esc still work.
- **Saving to a phone**: **Download** in the viewer asks the server for a one-off link (random id, not the token, valid 5 minutes) that answers as an attachment, so phone browsers save it to Downloads/Files where blob links often fail. **Share** opens the phone's share sheet (Save Image to Photos, send to another app or device); browsers offer it only over HTTPS or localhost, so the button stays hidden on a plain `http://` LAN address.
- **Usage & stats** (sidebar): Claude plan 5-hour and weekly limits (from the last plan reply, with its time), an API credit budget (enter what you loaded and when; shows spent, left, per day and how long it lasts), each open session's context use, and totals per day, week, month and model; **Refresh** reloads. Every reply is logged by `pi-usage.ts` to `<data dir>/aiweb/usage/`; costs are list-price estimates. To count pi run in a terminal too, move `pi-usage.ts` to `~/.pi/agent/extensions/aiweb-usage.ts`, symlink it back to `pi-usage.ts` and into each other pi config folder's `extensions/` (the pi config holds the real file; the Termux setup does this). **Combined stats across machines:** list the others in `<config dir>/aiweb/peers.json` (`{"name": "Desktop", "peers": [{"name": "Deck", "url": "http://<address>:8787", "token": "…"}]}`, chmod 600); each Stats page then adds their replies, sessions and plan readings (newest wins), and a budget set on one machine is copied to the others. Add `"messages": true` to a peer to let sessions message each other across machines (both machines must list each other with it; see "Sessions talk to each other").
- **Model picker** in the billing row: pi sessions list pi's configured models (grouped by provider); Claude Code sessions list the models Claude Code itself offers (Default, Opus, Sonnet, Haiku, …) and switch mid-chat. A Claude Code choice is kept for that session's restarts; `--claude-model` sets the starting model. A pi choice also becomes pi's default model, as in the terminal.
- **Desktop notifications** (web page): Sessions drawer → **Notifications**, then pick the kinds (finished replies, messages from sessions, questions; saved in the browser). The browser asks for permission once. They show only while the page is hidden or unfocused, one per session (a newer one replaces it), and clicking one switches to that session. Browsers allow them only on HTTPS or localhost: on a plain `http://<LAN or Tailscale IP>` address the setting says so; the desktop app window (above) works there too. Inside the Android app the app's own notifications are used instead.
- **Unread counts**: a session that finishes a reply, gets a message from another session or asks a question while you are not looking at it gets a count in the sessions list ("2 unread"), and the page title shows the total ("(3) Beta · AIWeb"); opening the session (with the page in view) clears it. Same rules as the notifications, counted whether notifications are on or not; kept per page or app window, not shared between devices. The native app shows the same counts in its sidebar and window title.
- **Read aloud**: a button on each reply speaks it (code blocks skipped): the phone's text-to-speech in the Android app, the browser's elsewhere.
- **New chat**, a thinking-level picker, and copy buttons for replies and code blocks.
- **Message times**: each message you send and each reply with text shows its time (hover for the full date); a date line (Today, Yesterday, or the date) marks where the day changes. Chats saved before this feature show no times.
- **Adding files**: drag files onto the page, paste them, or use the paperclip (the only way on a phone). Images attach to the message so the agent sees them. Other files are saved in the session folder under `.aiweb-uploads/` (never overwriting; at most 25 MB each) and their path is added to the message box. Add `.aiweb-uploads/` to a project's `.gitignore` if it should not be committed.
- Chats are saved as normal pi sessions, so `pi --resume` in a terminal can pick them up.

## Safety

- Listens on `127.0.0.1` only, by default.
- Every API call needs the token. The token sits in the link's `#` part, so it is not sent in requests or logged.
- Requests whose `Host` is not this server are refused (DNS-rebinding guard), and the page has a strict Content-Security-Policy.
- Folder browsing and switching stay inside `--root`, including through symbolic links.
- Download links (`/download/<id>/<name>`) work without the token, so they are random, short-lived (5 minutes) and kept only in memory.
- Each session gets its own key for the `/agent` endpoint (in its environment, not the page token or a command line); it can only list, inspect, message and spawn sessions, within the limits above.
- The page can only send a fixed list of pi commands; pi's direct `bash` command is not among them. Pi itself can still run shell commands as part of its work, exactly as in the terminal.

## Files

- `server.mjs`: HTTP server and routes; start-up and shutdown.
- `config.mjs`, `http-util.mjs`, `files.mjs`, `sessions.mjs`, `pi-session.mjs`, `history.mjs`: options, HTTP helpers, files and downloads, the session list, pi sessions, chat history.
- `agent-api.mjs`, `receipts.mjs`: the `/agent` endpoint (list, send, inspect, spawn; confirm: a Claude Code guard hook asks the owner, `claude-asks.mjs`) and reply receipts.
- `agent-tools.mjs`, `pi-bridge.ts`, `aiweb-mcp.mjs`: the `aiweb_*` tools and the agent guide, as a pi extension and as an MCP server for Claude Code.
- `claude-session.mjs`: Claude Code sessions, translating its stream into the events the page uses.
- `spawn-util.mjs`: starts pi and Claude Code alike on Linux and Windows (npm's `.cmd` shims).
- `app/`: the desktop app launcher, browser finder, menu installers and icon.
- `android/`: the Android app (WebView wrapper) and its build script.
- `uploads.mjs`: saves uploaded files in a session's `.aiweb-uploads/` folder.
- `public/`: the page (`index.html`, `util.js`, `connection.js`, `render.js`, `sessions.js`, `viewer.js`, `filetree.js`, `app.js`, `timestamps.js`, `drop.js`, `stats.js`, `style.css`, `filetree.css`, `icon.svg`).

The server reads the page files at start: restart the service after changing them.
