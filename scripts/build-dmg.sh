#!/bin/sh
# Builds Shepherd.app with its core inside, and Shepherd-<version>.dmg to install it from.
#   scripts/build-dmg.sh [out-dir]          (default: dist/)
# Signed ad hoc: fine on this Mac. Another Mac's Gatekeeper wants right-click ▸ Open the first time.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$REPO/dist}"
VERSION="$(git -C "$REPO" describe --tags --abbrev=0 2>/dev/null | sed 's/^v//')"
VERSION="${VERSION:-0.1.0}"
BUILD="$(git -C "$REPO" rev-list --count HEAD 2>/dev/null || echo 1)"
STAGE="$(mktemp -d /tmp/ade-dmg.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT

node "$REPO/scripts/make-icon.ts" >/dev/null
(cd "$REPO/app" && nsh package --target macos --app-version "$VERSION" --build "$BUILD" -o "$STAGE/pkg")
APP="$STAGE/pkg/Shepherd.app"
mkdir -p "$APP/Contents/Resources/core"
cp -R "$REPO/core/src" "$REPO/core/ext" "$REPO/core/bin" "$REPO/core/package.json" "$APP/Contents/Resources/core/"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

mkdir -p "$STAGE/dmg" "$OUT"
cp -R "$APP" "$STAGE/dmg/"
ln -s /Applications "$STAGE/dmg/Applications"
DMG="$OUT/Shepherd-$VERSION.dmg"
rm -f "$DMG"
hdiutil create -volname "Shepherd $VERSION" -srcfolder "$STAGE/dmg" -fs HFS+ -format UDZO "$DMG" >/dev/null
echo "$DMG"
