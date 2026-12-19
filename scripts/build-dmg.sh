#!/bin/sh
# Builds Shepherd.app with its core inside, and Shepherd-<version>.dmg to install it from.
#   scripts/build-dmg.sh [out-dir]          (default: dist/)
# Signed ad hoc: fine on this Mac. Another Mac's Gatekeeper wants right-click ▸ Open the first time.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$REPO/dist}"
VERSION="$("$REPO/scripts/version.sh" | cut -d' ' -f1)"
BUILD="$(git -C "$REPO" rev-list --count HEAD 2>/dev/null || echo 1)"
STAGE="$(mktemp -d /tmp/ade-dmg.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT

node "$REPO/scripts/make-icon.ts" >/dev/null
(cd "$REPO/app" && nsh package --target macos --app-version "$VERSION" --build "$BUILD" -o "$STAGE/pkg")
APP="$STAGE/pkg/Shepherd.app"
mkdir -p "$APP/Contents/Resources/core"
cp -R "$REPO/core/src" "$REPO/core/ext" "$REPO/core/bin" "$REPO/core/package.json" "$REPO/core/LICENSES" "$REPO/core/NOTICE" "$APP/Contents/Resources/core/"
"$REPO/scripts/version.sh" --json > "$APP/Contents/Resources/core/version.json"
# The core's production dependencies, from the lockfile, with no install scripts (pure JS).
mkdir -p "$STAGE/deps"
cp "$REPO/core/package.json" "$REPO/core/package-lock.json" "$STAGE/deps/"
(cd "$STAGE/deps" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null)
cp -R "$STAGE/deps/node_modules" "$APP/Contents/Resources/core/"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

mkdir -p "$STAGE/dmg" "$OUT"
cp -R "$APP" "$STAGE/dmg/"
ln -s /Applications "$STAGE/dmg/Applications"
DMG="$OUT/Shepherd-$VERSION.dmg"
# hdiutil now and then fails with "Resource busy" (a CI runner's disk images helper still at
# work): tried again a few times, a little later each time.
n=0
until rm -f "$DMG" && hdiutil create -volname "Shepherd $VERSION" -srcfolder "$STAGE/dmg" -fs HFS+ -format UDZO "$DMG" >/dev/null; do
  n=$((n + 1))
  [ "$n" -lt 4 ] || exit 1
  echo "hdiutil failed; trying again ($n of 3)" >&2
  sleep $((n * 10))
done
echo "$DMG"
