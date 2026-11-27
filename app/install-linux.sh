#!/bin/sh
# Adds AIWeb to the Linux app menu for this user (no root): a desktop entry that starts
# app/aiweb-app.mjs. `--remove` takes it out again.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
entry="$apps/aiweb.desktop"
if [ "${1:-}" = "--remove" ]; then
  rm -f "$entry"
  echo "removed $entry"
  exit 0
fi
node=$(command -v node) || { echo "node not found on PATH" >&2; exit 1; }
mkdir -p "$apps"
cat > "$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=AIWeb
Comment=Chat with pi and Claude Code sessions
Exec="$node" "$here/aiweb-app.mjs"
Icon=$here/../public/icon.svg
Terminal=false
Categories=Development;
StartupWMClass=AIWeb
DESKTOP
command -v update-desktop-database >/dev/null && update-desktop-database "$apps" 2>/dev/null || true
echo "wrote $entry"
