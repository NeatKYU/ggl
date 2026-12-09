#!/bin/bash
# Skein(예전 이름 ggl office)을 빌드해서 /Applications에 깐다 (Finder의 응용 프로그램·Launchpad·Spotlight에 보이게).
#   sh scripts/install-app.sh          → 빌드 + 설치
#   sh scripts/install-app.sh --open   → 설치한 앱을 뒤에서 켠다 (떠 있던 Skein은 끄고)
set -euo pipefail
cd "$(dirname "$0")/.."

APP="Skein.app"
APP_DIR=/Applications
[[ -w $APP_DIR ]] || APP_DIR="$HOME/Applications"

npx tauri build --bundles app
mkdir -p "$APP_DIR"
rm -rf "$APP_DIR/$APP"
ditto "src-tauri/target/release/bundle/macos/$APP" "$APP_DIR/$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP_DIR/$APP"
echo "설치: $APP_DIR/$APP"

if [[ ${1:-} == --open ]]; then
  # 앱만 끈다. 키퍼(`skein keep`)는 같은 실행 파일이지만 끄면 그 안의 에이전트가 모두 꺼진다
  pkill -f "MacOS/skein$" && sleep 1 || true
  open -g "$APP_DIR/$APP"
fi
