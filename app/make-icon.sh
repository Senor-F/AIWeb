#!/bin/sh
# Builds app/icon.ico (Windows shortcut icon) from public/icon.svg. Needs rsvg-convert and python3.
# Run again after changing public/icon.svg; icon.ico is generated, do not edit it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for size in 16 32 48 256; do rsvg-convert -w "$size" -h "$size" "$here/../public/icon.svg" -o "$tmp/$size.png"; done
python3 - "$tmp" "$here/icon.ico" <<'PY'
import struct, sys
src, out = sys.argv[1], sys.argv[2]
sizes = [16, 32, 48, 256]
pngs = [open(f"{src}/{s}.png", "rb").read() for s in sizes]
offset = 6 + 16 * len(sizes)
head = struct.pack("<HHH", 0, 1, len(sizes))
for s, data in zip(sizes, pngs):  # PNG-in-ICO entries (Windows Vista and later)
    head += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
open(out, "wb").write(head + b"".join(pngs))
PY
echo "wrote $here/icon.ico"
