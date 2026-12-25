#!/bin/sh
# Project guard: tools/guard.sh [quick|full] [BASE]. Checks: the shared kit (GUARD_SH.md); settings: tools/guard.toml.
cd "$(dirname "$0")/.." || exit 1
kit=${GUARD_HOME:-$HOME/.pi/agent/guard}
if [ ! -f "$kit/guard.py" ]; then
	echo "guard: TODO guard: shared guard.py not found (set GUARD_HOME)" >&2
	echo "guard: TODO ( guard:TODO )"
	exit 2
fi
exec python3 "$kit/guard.py" "$@"
