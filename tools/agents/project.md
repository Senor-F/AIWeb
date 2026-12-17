# AIWeb: project add-on to the shared workflow roles (~/.pi/agent/workflow/)

- Plain Node, no dependencies and no build step. Syntax check: `node --check <file>.mjs`. Guard: `tools/guard.sh`
  (sizes only; no test suite yet). Find files: `rg -i <word> INDEX.md`.
- The live AIWeb user service hosts every session on this machine, the agents of this task included: never
  restart, stop or reload it (`systemctl --user ... aiweb`), never kill a `server.mjs`, pi or claude process you
  did not start. A change runs only after the owner restarts the service.
- To try a change: a second server from the worktree on a free port (`node server.mjs --port <N> --root <scratch>
  --max-sessions 1`), driven with `curl` only (no browser on the host display), stopped by its PID at the end.
  It never touches `~/.config/aiweb/` (env, names.json, peers.json): point the config elsewhere or ask.
- Credentials: never read or print the token, the env file or any login folder (`~/.pi/agent*`, `~/.claude`).
- Public repository: no real names, hostnames, Tailscale addresses or real home paths in code, docs or commits;
  commit locally, never push (owner only).
- `android/build.sh` needs a JDK and the Android SDK, not on this host: `QUESTION:` before any install. Never
  rebuild `android/AIWeb.apk` or touch its signing keystore without the owner.
