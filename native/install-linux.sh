#!/bin/sh
# Adds the native AIWeb app (GTK 4) to the Linux app menu for this user (no root):
# a desktop entry and an icon under ~/.local/share. `--remove` takes them out again.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
data="${XDG_DATA_HOME:-$HOME/.local/share}"
id=io.github.aiweb.Native # matches APP_ID in aiweb_native/app.py, so the taskbar finds the icon
entry="$data/applications/$id.desktop"
icon="$data/icons/hicolor/scalable/apps/aiweb.svg"
if [ "${1:-}" = "--remove" ]; then
  rm -f "$entry" "$icon"
  echo "removed $entry and $icon"
  exit 0
fi
python3 -c 'import gi; gi.require_version("Gtk", "4.0"); from gi.repository import Gtk' 2>/dev/null ||
  { echo "needs Python 3 with PyGObject and GTK 4" >&2; exit 1; }
mkdir -p "$(dirname "$entry")" "$(dirname "$icon")"
cp "$here/../public/icon.svg" "$icon"
cat > "$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=AIWeb
Comment=Chat with pi and Claude Code sessions (native app)
Exec="$here/aiweb-native"
Icon=aiweb
Terminal=false
Categories=Development;
StartupWMClass=$id
DESKTOP
command -v update-desktop-database >/dev/null && update-desktop-database "$data/applications" 2>/dev/null || true
echo "wrote $entry"
