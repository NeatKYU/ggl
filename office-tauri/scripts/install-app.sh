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
# 홀더(skein-hold, 창마다 에이전트의 PTY를 쥔다): tauri가 src/bin의 실행 파일도 앱 안에 넣는다. 안 넣었으면 직접 넣는다
BUNDLE="src-tauri/target/release/bundle/macos/$APP"
if [[ ! -x $BUNDLE/Contents/MacOS/skein-hold ]]; then
  cp src-tauri/target/release/skein-hold "$BUNDLE/Contents/MacOS/skein-hold"
fi
# 늘 같은 자체 서명 (sign-app.sh): 빌드마다 바뀌는 임시 서명이면 macOS가 폴더 허락(바탕화면·문서·다운로드…)을
# 다시 깔 때마다 잊어서, 키퍼의 에이전트가 그 폴더를 건드릴 때마다 또 물었다
bash scripts/sign-app.sh "src-tauri/target/release/bundle/macos/$APP" ||
  echo "경고: 서명하지 못했어요. 이번 판은 폴더 허락을 다시 물을 수 있어요" >&2
mkdir -p "$APP_DIR"
rm -rf "$APP_DIR/$APP"
ditto "src-tauri/target/release/bundle/macos/$APP" "$APP_DIR/$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP_DIR/$APP"
echo "설치: $APP_DIR/$APP"

if [[ ${1:-} == --open ]]; then
  # 앱만 끈다. 키퍼(`skein keep`)는 같은 실행 파일이지만 끄면 그 안의 에이전트가 모두 꺼진다.
  # -a: 이 스크립트를 Skein의 창(에이전트) 안에서 돌리면 앱은 이 스크립트의 조상(앱 → 키퍼 → 홀더 → 셸)이라
  # pkill이 기본으로 빼고 고른다 (2026-12-10 다시 깔았는데 앱이 안 꺼져서 새 판이 안 켜졌다)
  pkill -a -f "MacOS/skein$" && sleep 1 || true
  open -g "$APP_DIR/$APP"
fi
