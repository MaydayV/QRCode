#!/usr/bin/env bash
set -euo pipefail

# Build a macOS .app bundle first, then package a .dmg from that app.
# The output app lands in dist/Box Label Generator.app and the dmg in dist/Box Label Generator.dmg.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ICON_PATH="$ROOT/build/icons/tag-label.icns"
APP_NAME="Box Label Generator"

HTML_ARGS=()
for file in "$ROOT"/*.html; do
  [[ -f "$file" ]] || continue
  HTML_ARGS+=(--add-data "$file:.")
done
if [[ -f "$ROOT/app/templates/index.html" ]]; then
  HTML_ARGS+=(--add-data "$ROOT/app/templates/index.html:app/templates")
fi
if [[ -d "$ROOT/app/static" ]]; then
  HTML_ARGS+=(--add-data "$ROOT/app/static:app/static")
fi

python3 -m PyInstaller \
  --noconfirm \
  --clean \
  --windowed \
  --onedir \
  --icon "$ICON_PATH" \
  --name "$APP_NAME" \
  --distpath dist \
  --workpath build/pyinstaller \
  --specpath build \
  "${HTML_ARGS[@]}" \
  run.py

APP_PATH="dist/$APP_NAME.app"
DMG_PATH="dist/$APP_NAME.dmg"

if [[ -d "$APP_PATH" ]]; then
  STAGE_DIR="build/dmg-stage"
  rm -rf "$STAGE_DIR" "$DMG_PATH"
  mkdir -p "$STAGE_DIR"
  cp -R "$APP_PATH" "$STAGE_DIR/"
  ln -s /Applications "$STAGE_DIR/Applications"
  hdiutil create \
    -volname "$APP_NAME" \
    -srcfolder "$STAGE_DIR" \
    -ov \
    -format UDZO \
    "$DMG_PATH"
  echo "Build complete: $APP_PATH and $DMG_PATH"
else
  echo "Build complete: $APP_PATH"
fi
