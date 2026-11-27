# AIWeb index

`path | what it does | search words`

- `README.md` | usage, options, features, safety | docs, start, service, token
- `server.mjs` | HTTP routes (/command /events /files /download /upload /folders /agent), page files, start-up and shutdown | server, route, STATIC, command, shutdown, listen
- `config.mjs` | command-line options, limits, allowed pi commands, token, ok/fail replies | options, args, limit, ALLOWED_COMMANDS, token
- `http-util.mjs` | token and Host checks, JSON replies, request bodies | token, host, send, body
- `files.mjs` | folders/files inside --root, Files panel and picker listings, file sending, one-off download links | root, folder, files, download
- `sessions.mjs` | running sessions, SSE clients, billing status, create/close, messages between sessions | session, broadcast, billing, auth, agent, create, close
- `pi-session.mjs` | one `pi --mode rpc` process: start/restart, commands, history, billing switch | pi, rpc, Session, restart, checkAuth
- `history.mjs` | past pi chats in the session folder | history, past chats, jsonl
- `claude-session.mjs` | Claude Code session: stream-json to pi-style events, transcript reading | claude, transcript, resume, timestamp
- `uploads.mjs` | saves uploaded non-image files to `<session>/.aiweb-uploads/` | upload, drop, file name
- `spawn-util.mjs` | starts pi/claude on Linux and Windows (.cmd shims via quoted cmd.exe line) | spawn, windows, cmd, shim, quote
- `app/aiweb-app.mjs` | desktop app: reuse or start the server, open the app window, stop own server on close | app, desktop, native, window, launcher, env file, token
- `app/browsers.mjs` | finds Chromium/Chrome/Edge/Brave (PATH, Flatpak, Windows paths), --app flags, profile lock | browser, flatpak, edge, chrome, app window
- `app/install-linux.sh` | user desktop entry for the app menu (--remove) | install, desktop entry, menu, linux
- `app/install-windows.ps1` | Start menu / desktop shortcut (-Desktop, -Remove) | install, shortcut, windows, start menu
- `app/make-icon.sh` | builds app/icon.ico from public/icon.svg | icon, ico, rsvg
- `app/icon.ico` | Windows shortcut icon; generated, edit app/make-icon.sh or public/icon.svg instead | icon, ico
- `pi-bridge.ts` | pi extension: `aiweb_sessions`, `aiweb_send` tools | bridge, agent, message other session
- `public/index.html` | page markup, composer, script order | html, layout, attach button
- `public/util.js` | shared helpers, safe markdown, tappable file paths | helpers, markdown, copy, escape, path link
- `public/connection.js` | token, server commands, event stream, state, model list, history load | token, connect, command, events, model, cwd
- `public/render.js` | chat rendering, tool lines and images, streaming, event handling, UI requests | render, stream, tool, handleEvent, message
- `public/sessions.js` | folder picker, sessions drawer, rename/close, past chats, billing choice | picker, folder, session, drawer, history, billing, auth
- `public/viewer.js` | file viewer (download, share, text/HTML/PDF/media), Files panel | viewer, open file, download, share, files panel
- `public/app.js` | composer: send, steer, stop, new chat, model and thinking choice, images; start-up | send, composer, stop, images, start
- `public/timestamps.js` | message times and date lines | time, date, stamp, day line
- `public/drop.js` | drag and drop, attach and paste routing, uploads | drop, drag, upload, attach
- `public/style.css` | styles, light/dark | css, theme, overlay
- `public/icon.svg` | page icon | icon
