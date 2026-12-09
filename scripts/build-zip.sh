#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
OUT="$ROOT/dist"
PACKAGE="$OUT/faceit-lobby-plus"
ZIP="$OUT/faceit-lobby-plus-$VERSION.zip"

rm -rf "$OUT"
mkdir -p "$PACKAGE"

cp "$ROOT/manifest.json" "$ROOT/background.js" "$ROOT/content.js" "$ROOT/styles.css" "$PACKAGE/"
cp "$ROOT/options.html" "$ROOT/options.css" "$ROOT/options.js" "$PACKAGE/"
cp "$ROOT/popup.html" "$ROOT/popup.css" "$ROOT/popup.js" "$PACKAGE/"
cp -R "$ROOT/icons" "$ROOT/lib" "$PACKAGE/"

(
  cd "$PACKAGE"
  zip -qr "$ZIP" .
)

echo "Built $ZIP"
