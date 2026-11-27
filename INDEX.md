# AIWeb index

`path | what it does | search words`

- `README.md` | usage, options, features, safety | docs, start, service, token
- `server.mjs` | HTTP server, pi sessions, routes (/command /events /files /download /upload /folders /agent), static files | server, session, route, billing, history, STATIC
- `claude-session.mjs` | Claude Code session: stream-json to pi-style events, transcript reading | claude, transcript, resume, timestamp
- `uploads.mjs` | saves uploaded non-image files to `<session>/.aiweb-uploads/` | upload, drop, file name
- `pi-bridge.ts` | pi extension: `aiweb_sessions`, `aiweb_send` tools | bridge, agent, message other session
- `public/index.html` | page markup, composer, script order | html, layout, attach button
- `public/app.js` | page logic: chat render, streaming, sessions, picker, viewer, composer (over 500 lines; split when next touched) | render, stream, viewer, send, images
- `public/timestamps.js` | message times and date lines | time, date, stamp, day line
- `public/drop.js` | drag and drop, attach and paste routing, uploads | drop, drag, upload, attach
- `public/style.css` | styles, light/dark | css, theme, overlay
- `public/icon.svg` | page icon | icon
