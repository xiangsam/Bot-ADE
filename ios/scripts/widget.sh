#!/bin/sh
# Builds the lock screen extension (ext/flock/build/<platform>/Flock.appex) for an app id:
#   scripts/widget.sh <app id> [iphoneos|iphonesimulator]      (default: both)
# Its own id is the app's with .Flock after it. Run it before `nsh run` or `nsh package` for iOS, and again
# when ext/flock/swift changes. The id is only in what it builds, which git ignores.
set -eu
ID="${1:?the app id, as in: scripts/widget.sh com.example.app}"
HERE="$(cd "$(dirname "$0")/.." && pwd)/ext/flock"
[ -n "${DEVELOPER_DIR:-}" ] || case "$(xcode-select -p 2>/dev/null)" in *.app/*) ;; *) export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer ;; esac
for SDK in ${2:-iphoneos iphonesimulator}; do
  case "$SDK" in
    iphoneos) TARGET=arm64-apple-ios16.2 PLATFORM=iPhoneOS ;;
    iphonesimulator) TARGET=arm64-apple-ios16.2-simulator PLATFORM=iPhoneSimulator ;;
    *) echo "unknown platform $SDK" >&2; exit 2 ;;
  esac
  OUT="$HERE/build/$SDK/Flock.appex"
  rm -rf "$OUT"
  mkdir -p "$OUT"
  xcrun --sdk "$SDK" swiftc -target "$TARGET" -sdk "$(xcrun --sdk "$SDK" --show-sdk-path)" -swift-version 5 -parse-as-library -O \
    -module-name FlockWidget -application-extension -Xlinker -e -Xlinker _NSExtensionMain \
    "$HERE/swift/FlockState.swift" "$HERE/swift/FlockCard.swift" "$HERE/swift/FlockAttributes.swift" "$HERE/swift/FlockWidget.swift" -o "$OUT/Flock"
  cp "$HERE"/art/*.png "$OUT/"
  cat > "$OUT/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID.Flock</string>
<key>CFBundleExecutable</key><string>Flock</string>
<key>CFBundleName</key><string>Flock</string>
<key>CFBundleDisplayName</key><string>Shepherd</string>
<key>CFBundlePackageType</key><string>XPC!</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleSupportedPlatforms</key><array><string>$PLATFORM</string></array>
<key>MinimumOSVersion</key><string>16.2</string>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string></dict>
</dict></plist>
PLIST
  plutil -convert binary1 "$OUT/Info.plist"
  echo "$OUT"
done
