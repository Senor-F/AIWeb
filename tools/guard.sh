#!/bin/sh
# Project guard (contract: ~/.pi/agent/guard/GUARD_SH.md; stub from guard-init.py, edit freely).
# tools/guard.sh [quick|full] [BASE]   quick: static checks, < 60 s (git pre-commit); full: + build and tests
# (advisor merge, BASE=main). Exit 0 pass, 1 fail, 2 TODO steps left. Last line: guard: PASS|FAIL|TODO (...).
cd "$(dirname "$0")/.." || exit 1
mode=${1:-quick}; base=${2:-HEAD}
git rev-parse -q --verify "$base^{commit}" >/dev/null || { [ "$base" = main ] && base=master; }
shared=${GUARD_HOME:-$HOME/.pi/agent/guard}
fail=0; todo=0; steps=""
step() { name=$1; shift; echo "guard: $name: $*" >&2
	if "$@"; then steps="$steps $name"; else steps="$steps $name:FAIL"; fail=1; fi; }
todo() { steps="$steps $1:TODO"; todo=1; echo "guard: TODO $1: $2" >&2; }

if [ -f "$shared/codesize.py" ]; then step sizes python3 "$shared/codesize.py" "$base"
else todo sizes "shared codesize.py not found (set GUARD_HOME)"; fi

# Tests (TESTS.md; mapping and budgets in tools/agents/project.md). Budgets in CPU s are the owner's decision:
# empty = not set yet (testrun.py only logs and checks growth).
budget_quick=5; budget_long=10   # owner 2026-12-20
suite() { kind=$1; b=$2
	if [ -f "$shared/testrun.py" ]; then
		python3 "$shared/testrun.py" --name "aiweb-$kind" ${b:+--budget "$b" --fail-over-budget} -- node tests/run.mjs "$kind"
	else node tests/run.mjs "$kind"; fi; }
if [ "$mode" = full ]; then
	step tests suite quick "$budget_quick"
	step long suite long "$budget_long"
fi

if [ $fail = 1 ]; then echo "guard: FAIL ($steps )"; exit 1; fi
if [ $todo = 1 ]; then echo "guard: TODO ($steps )"; exit 2; fi
echo "guard: PASS ($steps )"
