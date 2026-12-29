#!/bin/sh
# Pictures of the lock screen's card and the island in every state, without a phone: scripts/cards.sh <folder>
set -eu
OUT="${1:?a folder for the pictures}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$(mktemp -d)"
trap 'rm -rf "$BIN"' EXIT
mkdir -p "$OUT"
xcrun --sdk macosx swiftc -swift-version 5 -parse-as-library "$HERE/ext/flock/swift/FlockState.swift" "$HERE/ext/flock/swift/FlockCard.swift" "$HERE/scripts/cards.swift" -o "$BIN/cards"
"$BIN/cards" "$OUT" "$HERE/ext/flock/art"
