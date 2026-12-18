#!/bin/sh
# Which Shepherd this checkout is: the newest commit subject "vX.Y.Z: …" gives the version, and
# HEAD the commit ("-dirty" when the core, relay or app have uncommitted changes).
#   scripts/version.sh          0.18.15 1a2b3c4
#   scripts/version.sh --json   {"version":"0.18.15","commit":"1a2b3c4"}
# The pack scripts write the JSON into each package as version.json; the core and the relay
# read it there, or ask git the same way when they run from a checkout.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
v="$(git -C "$REPO" log -1 --format=%s -E --grep='^v[0-9]+\.[0-9]+\.[0-9]+:' 2>/dev/null | sed -E 's/^v([0-9]+\.[0-9]+\.[0-9]+):.*/\1/')"
v="${v:-0.0.0}"
c="$(git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null || echo unknown)"
if [ -n "$(git -C "$REPO" status --porcelain -- core relay app 2>/dev/null)" ]; then c="$c-dirty"; fi
if [ "${1:-}" = --json ]; then printf '{"version":"%s","commit":"%s"}\n' "$v" "$c"; else echo "$v $c"; fi
