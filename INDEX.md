# AIWeb index

`path | what it does | search words`

- `README.md` | usage, options, features, safety | docs, start, service, token
- `server.mjs` | HTTP server, pi sessions, routes (/command /events /files /download /upload /folders /agent), static files | server, session, route, billing, history, STATIC
- `claude-session.mjs` | Claude Code session: stream-json to pi-style events, transcript reading | claude, transcript, resume, timestamp
- `uploads.mjs` | saves uploaded non-image files to `<session>/.aiweb-uploads/` | upload, drop, file name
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
