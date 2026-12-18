#!/bin/sh
# Packs the core for another machine (`ade-core serve` on Linux): ade-core-<version>.tar.gz with
# bin, src, ext, package.json, package-lock.json, LICENSES, NOTICE and the production node_modules.
# With --relay it also packs the relay as ade-relay-<version>.tar.gz.
#   scripts/pack-core.sh [--out DIR] [--relay]        (default DIR: dist/)
# The dependencies are pure JS (ws's native helpers are never installed), so a tarball made on a
# Mac runs on Linux. No macOS metadata goes in: no ._ files, no extended attributes.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$REPO/dist"
RELAY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --out) [ $# -ge 2 ] || { echo "--out needs a folder" >&2; exit 2; }; OUT="$2"; shift 2 ;;
    --relay) RELAY=1; shift ;;
    *) echo "usage: scripts/pack-core.sh [--out DIR] [--relay]" >&2; exit 2 ;;
  esac
done
# The version and commit (scripts/version.sh), stamped into each package as version.json.
VERSION="$("$REPO/scripts/version.sh" | cut -d' ' -f1)"
VERSION_JSON="$("$REPO/scripts/version.sh" --json)"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/ade-pack.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

# bsdtar (macOS) would add AppleDouble files and xattrs; GNU tar takes other owner flags.
export COPYFILE_DISABLE=1
if tar --version 2>/dev/null | grep -q bsdtar; then
  TARFLAGS="--no-mac-metadata --no-xattrs --uid 0 --gid 0 --uname root --gname root"
else
  TARFLAGS="--owner=0 --group=0 --numeric-owner"
fi

# One package: copy what it ships, install its production deps from the lockfile, check, pack.
pack() { # name, source dir, files…
  name="$1"; src="$2"; shift 2
  dir="$STAGE/$name"
  mkdir -p "$dir"
  for f in "$@"; do cp -R "$src/$f" "$dir/"; done
  printf '%s\n' "$VERSION_JSON" > "$dir/version.json"
  (cd "$dir" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline >/dev/null)
  find "$dir" \( -name .DS_Store -o -name '._*' \) -exec rm -f {} +
  # Nothing built for this Mac may go in: no native addons, no Mach-O binaries.
  if [ -n "$(find "$dir" -name '*.node' | head -1)" ]; then echo "$name: native addon in node_modules" >&2; exit 1; fi
  if find "$dir" -type f -perm -u+x -exec file {} + 2>/dev/null | grep -q Mach-O; then echo "$name: a macOS binary is in the package" >&2; exit 1; fi
  [ -d "$dir/node_modules/ws" ] || { echo "$name: ws is missing" >&2; exit 1; }
  tgz="$OUT/$name-$VERSION.tar.gz"
  # shellcheck disable=SC2086
  tar $TARFLAGS -czf "$tgz" -C "$STAGE" "$name"
  echo "$tgz"
}

pack ade-core "$REPO/core" bin src ext package.json package-lock.json LICENSES NOTICE
if [ "$RELAY" = 1 ]; then
  pack ade-relay "$REPO/relay" src package.json package-lock.json LICENSE NOTICE README.md config.example.json ade-relay.service ade-relay.system.service
fi
