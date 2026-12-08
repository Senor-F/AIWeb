#!/data/data/com.termux/files/usr/bin/bash
# AIWeb server inside Termux: aiweb start | stop | restart | status | log | address
# Listens on AIWEB_HOST from the env file (e.g. the phone's Tailscale address, so other machines can reach it),
# else 127.0.0.1 (this phone only). Holds a wake lock while running.

set -u
CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/aiweb"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/aiweb"
PORT=8787
mkdir -p "$STATE"

running() { [ -f "$STATE/server.pid" ] && kill -0 "$(cat "$STATE/server.pid")" 2>/dev/null; }

start() {
    if running; then echo "AIWeb already running (pid $(cat "$STATE/server.pid"))"; return 0; fi
    set -a; . "$CONFIG/env"; set +a
    HOST="${AIWEB_HOST:-127.0.0.1}"
    command -v termux-wake-lock >/dev/null && termux-wake-lock
    nohup node "$HOME/AIWeb/server.mjs" --cwd "$HOME" --root "$HOME" --host "$HOST" --port "$PORT" >> "$STATE/server.log" 2>&1 &
    echo $! > "$STATE/server.pid"
    sleep 2
    if running; then echo "AIWeb running on http://$HOST:$PORT (pid $!)"; else echo "AIWeb failed to start:"; tail -n 15 "$STATE/server.log"; exit 1; fi
}

stop() {
    if running; then pid=$(cat "$STATE/server.pid"); kill "$pid"
      for _ in $(seq 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
      echo "AIWeb stopped"; else echo "AIWeb was not running"; fi
    rm -f "$STATE/server.pid"
    command -v termux-wake-unlock >/dev/null && termux-wake-unlock
}

case "${1:-status}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;; # after an update: the running server keeps the old code
  status) if running; then echo "AIWeb running (pid $(cat "$STATE/server.pid"))"; else echo "AIWeb stopped"; fi ;;
  log) tail -n 40 "$STATE/server.log" ;;
  address) . "$CONFIG/env"; echo "http://${AIWEB_HOST:-127.0.0.1}:$PORT/#t=$AIWEB_TOKEN" ;;
  *) echo "usage: aiweb start | stop | restart | status | log | address"; exit 2 ;;
esac
