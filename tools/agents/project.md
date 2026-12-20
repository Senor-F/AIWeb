# AIWeb: project add-on to the shared workflow roles (~/.pi/agent/workflow/)

- Plain Node, no dependencies and no build step. Syntax check: `node --check <file>.mjs`. Guard: `tools/guard.sh`
  (quick: sizes; full: + quick and long tests). Find files: `rg -i <word> INDEX.md`.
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

## Tests (TESTS.md mapping, 2026-12-20)
- Runner `node tests/run.mjs [quick|long|full|probes] [name ...]`: one process per file, shuffled, `$TEST_SLOTS`
  at a time (default 1). Kind by file name: `tests/*.test.mjs` quick, `*.long.mjs` long, `*.probe.mjs` probe.
- Per-case CPU (`tests/cpu-exit.mjs`, /proc incl. reaped fake-pi children): quick over 1 CPU s fails, long over
  60 warns (TESTS.md defaults, unchanged). Fake pi = a small Node script written by the test into its own tmp dir.
- `guard.sh full` runs `testrun.py --name aiweb-quick|aiweb-long -- node tests/run.mjs <kind>` (host node; no
  distrobox). Probes never run in guard. Today: 4 quick cases (asks, notice, restart, slash), no long, no probe.
- Measured 2026-12-20: before (4 serial `node` runs) 0.15-0.19 CPU s, 0.21 s wall; after (runner, 6 slots)
  0.2 CPU s, 0.1 s wall (testrun.py log). Quick twin of a long test: none needed yet.
- Budgets (`budget_quick`, `budget_long` in tools/guard.sh, CPU s): **not set, owner decides**. Proposal:
  quick 5 (0.2 measured, room for ~20 more cases), long 10 (until a long test exists; e.g. a private server
  driven over HTTP with a fake pi, today done by hand).
