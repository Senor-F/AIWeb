#!/data/data/com.termux/files/usr/bin/bash
# AIWeb on the phone itself: installs Node, pi and AIWeb in Termux and sets up the two pi logins' folders.
# Run from the folder that holds this script, aiweb.bundle (git bundle of AIWeb) and optionally peers.json:
#   termux-setup-storage            (once, allows reading Downloads)
#   bash ~/storage/downloads/aiweb-termux/setup.sh
# Safe to run again: it updates AIWeb from a newer bundle and leaves existing logins and settings alone.

set -euo pipefail
trap 'echo "setup.sh failed at line $LINENO; run it again after fixing the cause"' ERR
SRC=$(cd "$(dirname "$0")" && pwd)
CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/aiweb"

say() { printf '\n== %s\n' "$*"; }

say "Termux packages (Node.js, git, OpenSSL)"
pkg upgrade -y -o Dpkg::Options::=--force-confnew >/dev/null
pkg install -y nodejs git openssl-tool >/dev/null
node --version

say "pi coding agent"
npm install -g --ignore-scripts @earendil-works/pi-coding-agent >/dev/null
pi --version

say "AIWeb code"
if [ -d "$HOME/AIWeb/.git" ]; then
  git -C "$HOME/AIWeb" fetch -q "$SRC/aiweb.bundle" HEAD && git -C "$HOME/AIWeb" merge -q --ff-only FETCH_HEAD
else
  git clone -q "$SRC/aiweb.bundle" "$HOME/AIWeb"
fi
git -C "$HOME/AIWeb" log --oneline -1

say "pi config folders: ~/.pi/agent (API credits) and ~/.pi/agent-subscription (Claude plan)"
mkdir -p "$HOME/.pi/agent/extensions" "$HOME/.pi/agent/sessions" "$HOME/.pi/agent-subscription/extensions"
if [ ! -f "$HOME/.pi/agent/settings.json" ] && [ -f "$SRC/settings.json" ]; then cp "$SRC/settings.json" "$HOME/.pi/agent/settings.json"; fi
for f in settings.json sessions; do
  [ -e "$HOME/.pi/agent-subscription/$f" ] || ln -s "../agent/$f" "$HOME/.pi/agent-subscription/$f"
done
# The pi config holds the real extension; the repo's pi-usage.ts becomes a symlink to it (git shows it as a type change).
base="$HOME/.pi/agent/extensions/aiweb-usage.ts"
if [ ! -L "$HOME/AIWeb/pi-usage.ts" ]; then rm -f "$base"; mv "$HOME/AIWeb/pi-usage.ts" "$base"; ln -s "$base" "$HOME/AIWeb/pi-usage.ts"; fi
ln -sfn "$base" "$HOME/.pi/agent-subscription/extensions/aiweb-usage.ts"

say "Commands: pi uses the Claude plan by default, pi-api uses API credits, aiweb runs the server"
# Real commands in $PREFIX, not ~/.bashrc aliases: they work in every tab, new or old, and in scripts.
echo 'export PI_CODING_AGENT_DIR="$HOME/.pi/agent-subscription"' > "$PREFIX/etc/profile.d/aiweb.sh"
printf '#!%s/bin/sh\nPI_CODING_AGENT_DIR="$HOME/.pi/agent" exec pi "$@"\n' "$PREFIX" > "$PREFIX/bin/pi-api"
printf '#!%s/bin/sh\nexec bash "$HOME/AIWeb/android/termux/aiweb.sh" "$@"\n' "$PREFIX" > "$PREFIX/bin/aiweb"
chmod 755 "$PREFIX/bin/pi-api" "$PREFIX/bin/aiweb"
sed -i '/^# aiweb-termux:/,/^alias aiweb=/d' "$HOME/.bashrc" 2>/dev/null || true # older set-up's aliases

say "AIWeb settings in $CONFIG"
mkdir -p "$CONFIG"
chmod 700 "$CONFIG"
if [ ! -f "$CONFIG/env" ]; then
  (umask 077; printf 'AIWEB_TOKEN=%s\n' "$(openssl rand -hex 16)" > "$CONFIG/env")
fi
if [ -f "$SRC/peers.json" ]; then
  (umask 077; cp "$SRC/peers.json" "$CONFIG/peers.json")
  rm -f "$SRC/peers.json" # it holds the other machines' tokens: keep it out of shared storage
fi

bash "$HOME/AIWeb/android/termux/aiweb.sh" restart # a running server keeps the old code until restarted
cat <<'EOF'

== Next (by hand, once):
  1. Claude plan login:  PI_CODING_AGENT_DIR=~/.pi/agent-subscription pi auth login anthropic
  2. API credits login:  PI_CODING_AGENT_DIR=~/.pi/agent pi auth login anthropic --api-key
  3. In the AIWeb app: Machine… > Add, name "This phone", address = the line printed by:  aiweb address
     (long-press in Termux to copy it). Then restart the server:  aiweb restart
  New Termux tabs default pi to the Claude plan; in this tab run:  export PI_CODING_AGENT_DIR=~/.pi/agent-subscription
EOF
