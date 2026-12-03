#!/bin/bash
# macOS 앱(ggl.app)으로 묶는다.
#   ./bundle.sh               → dist/ggl.app (이 맥의 칩용)
#   ./bundle.sh --universal   → Apple Silicon + Intel 겸용
#   ./bundle.sh --zip         → 배포용 dist/ggl-<버전>-macos-<칩>.zip 도 만들기
#   ./bundle.sh --dmg         → 배포용 dist/ggl-<버전>-macos-<칩>.dmg 도 만들기
#   ./bundle.sh --install     → ~/Applications 에 설치 + 터미널 명령(ggl-open) 설치
set -euo pipefail
cd "$(dirname "$0")"

UNIVERSAL=0 ZIP=0 DMG=0 INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --universal) UNIVERSAL=1 ;;
    --zip) ZIP=1 ;;
    --dmg) DMG=1 ;;
    --install) INSTALL=1 ;;
    *) echo "알 수 없는 옵션: $arg" >&2; exit 1 ;;
  esac
done

APP="ggl.app"
VERSION="$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)"
export MACOSX_DEPLOYMENT_TARGET=11.0

if [[ $UNIVERSAL == 1 ]]; then
  rustup target add aarch64-apple-darwin x86_64-apple-darwin
  cargo build --release --target aarch64-apple-darwin
  cargo build --release --target x86_64-apple-darwin
  mkdir -p target/universal
  lipo -create -output target/universal/ggl \
    target/aarch64-apple-darwin/release/ggl target/x86_64-apple-darwin/release/ggl
  BIN=target/universal/ggl
  ARCH=universal
else
  cargo build --release
  BIN=target/release/ggl
  ARCH="$(uname -m)"
fi

rm -rf "dist/$APP"
mkdir -p "dist/$APP/Contents/MacOS" "dist/$APP/Contents/Resources"
cp "$BIN" "dist/$APP/Contents/MacOS/ggl"
cp assets/AppIcon.icns "dist/$APP/Contents/Resources/"
cat > "dist/$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>ggl</string>
  <key>CFBundleDisplayName</key><string>ggl</string>
  <key>CFBundleIdentifier</key><string>io.github.neatkyu.ggl</string>
  <key>CFBundleExecutable</key><string>ggl</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
# Apple 개발자 서명이 없어도 macOS가 "손상된 앱"으로 보지 않게 로컬(ad-hoc) 서명
codesign --force --deep --sign - "dist/$APP"
echo "만듦: dist/$APP ($ARCH, $(du -sh "dist/$APP" | cut -f1))"

if [[ $ZIP == 1 ]]; then
  ZIPFILE="dist/ggl-$VERSION-macos-$ARCH.zip"
  rm -f "$ZIPFILE"
  # ditto는 .app 안의 서명·권한을 그대로 보존한다 (zip 명령은 깨뜨릴 수 있음)
  ditto -c -k --keepParent "dist/$APP" "$ZIPFILE"
  echo "만듦: $ZIPFILE"
fi

if [[ $DMG == 1 ]]; then
  DMGFILE="dist/ggl-$VERSION-macos-$ARCH.dmg"
  # 열면 ggl.app 과 '응용 프로그램' 바로가기가 나란히 보이는 디스크 이미지 (끌어다 놓아 설치)
  STAGE="$(mktemp -d)"
  ditto "dist/$APP" "$STAGE/$APP"
  ln -s /Applications "$STAGE/Applications"
  hdiutil create -volname "ggl $VERSION" -srcfolder "$STAGE" -format UDZO -ov -quiet "$DMGFILE"
  rm -rf "$STAGE"
  echo "만듦: $DMGFILE"
fi

if [[ $INSTALL == 1 ]]; then
  # Finder의 응용 프로그램·Launchpad에 보이는 /Applications에 둔다 (쓸 수 없으면 ~/Applications). install.sh와 같다.
  APP_DIR=/Applications
  [[ -w $APP_DIR ]] || APP_DIR="$HOME/Applications"
  mkdir -p "$APP_DIR" ~/.local/bin
  rm -rf "$APP_DIR/$APP"
  ditto "dist/$APP" "$APP_DIR/$APP"
  # 예전에 ~/Applications에 깐 것이 있으면 하나만 남긴다
  [[ $APP_DIR == /Applications && -d ~/Applications/"$APP" ]] && rm -rf ~/Applications/"$APP"
  install -m 755 scripts/ggl-open ~/.local/bin/ggl-open
  echo "설치: $APP_DIR/$APP"
  echo "설치: ~/.local/bin/ggl-open  (터미널에서 'ggl-open .')"
fi
