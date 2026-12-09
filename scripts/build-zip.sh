#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
OUT="$ROOT/dist"
PACKAGE="$OUT/faceit-lobby-plus"
ZIP="$OUT/faceit-lobby-plus-$VERSION.zip"
USER_ZIP="$OUT/FACEIT-Lobby-Plus-v$VERSION.zip"

# Keep older release archives in dist so previously published download links
# continue to work. Only replace the current unpacked build and its ZIPs.
rm -rf "$PACKAGE"
rm -f "$ZIP" "$USER_ZIP"
mkdir -p "$PACKAGE"

cp "$ROOT/manifest.json" "$ROOT/background.js" "$ROOT/content.js" "$ROOT/styles.css" "$PACKAGE/"
cp "$ROOT/options.html" "$ROOT/options.css" "$ROOT/options.js" "$PACKAGE/"
cp "$ROOT/popup.html" "$ROOT/popup.css" "$ROOT/popup.js" "$PACKAGE/"
cp -R "$ROOT/icons" "$ROOT/lib" "$PACKAGE/"

(
  cd "$PACKAGE"
  zip -qr "$ZIP" .
)

cp "$ZIP" "$USER_ZIP"
echo "Built $ZIP"
echo "Built $USER_ZIP"
