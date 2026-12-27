#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export PATH="$HOME/.pion/bin:$PATH"
APP_NAME="物料箱标生成器"
EXE_NAME="BoxLabelGenerator"
OUT_DIR="$ROOT/dist.noindex"
APP_PATH="$OUT_DIR/$APP_NAME.app"
DMG_PATH="$OUT_DIR/BoxLabelGenerator-macos-arm64.dmg"

mkdir -p "$OUT_DIR"
pionc build --release -o "$OUT_DIR/$EXE_NAME" .

rm -rf "$APP_PATH" "$DMG_PATH"
mkdir -p "$APP_PATH/Contents/MacOS" "$APP_PATH/Contents/Resources/fonts"
cp "$OUT_DIR/$EXE_NAME" "$APP_PATH/Contents/MacOS/$EXE_NAME"
cp "$ROOT/packaging/mac/Info.plist" "$APP_PATH/Contents/Info.plist"
cp "$ROOT/assets/icons/tag-label.icns" "$APP_PATH/Contents/Resources/tag-label.icns"
cp "$ROOT/assets/fonts/NotoSansSC-Regular.ttf" "$APP_PATH/Contents/Resources/fonts/NotoSansSC-Regular.ttf"

if [[ -n "${MACOS_SIGN_IDENTITY:-}" ]]; then
  codesign --force --deep --options runtime --sign "$MACOS_SIGN_IDENTITY" "$APP_PATH"
else
  codesign --force --deep --sign - "$APP_PATH"
fi

STAGE_DIR="$OUT_DIR/dmg-stage"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -R "$APP_PATH" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_PATH"
rm -rf "$STAGE_DIR"

echo "Built: $APP_PATH"
echo "Built: $DMG_PATH"
