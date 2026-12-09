#!/bin/sh
# 앱 아이콘 만들기: src/assets/logo.svg (둥근 네모를 꽉 채운 그림)에 macOS 아이콘의 여백(1024 중 824)과 그림자를 더해
# 1024px PNG로 찍고 (헤드리스 Chrome, 화면에 창을 띄우지 않는다), `tauri icon`으로 src-tauri/icons/의 크기별 파일을 만든다.
# 다크 모드 Dock 그림(src-tauri/icons/dock-dark.png)은 src/assets/logo-dark.svg를 같은 방법으로 찍어 512px로 줄인다 (src-tauri/src/dock.rs가 쓴다).
# 로고 그림 자체는 scripts/make-logo.py가 만든다.
# 쓰는 법: cd office-tauri && sh scripts/make-icon.sh
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)

# shot <그림> <찍은 PNG>
shot() {
  cat > "$tmp/icon.html" <<HTML
<!doctype html><html><head><style>
html, body { margin: 0; background: transparent; }
img { position: absolute; left: 100px; top: 100px; width: 824px; height: 824px; filter: drop-shadow(0 10px 14px rgba(0, 0, 0, 0.28)); }
</style></head><body><img src="file://$PWD/$1"></body></html>
HTML
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir="$tmp/chrome" \
    --allow-file-access-from-files --default-background-color=00000000 --window-size=1024,1024 \
    --force-device-scale-factor=1 --hide-scrollbars --virtual-time-budget=2000 \
    --screenshot="$2" "file://$tmp/icon.html" >/dev/null 2>&1
}

# small <그림> <PNG>: 화면 왼쪽 위(34px)와 설정(56px)에 쓰는 128px 로고. SVG(선 750개, 372KB)를 그대로 쓰면 켤 때마다 읽고 그린다
small() {
  # 그림을 HTML 안에 넣는다 (file:// 그림은 막힐 때가 있다)
  python3 - "$1" "$tmp/small.html" <<'PY'
import base64, sys
b = base64.b64encode(open(sys.argv[1], "rb").read()).decode()
open(sys.argv[2], "w").write(f'<!doctype html><html><head><style>html,body{{margin:0;background:transparent}}img{{display:block;width:128px;height:128px}}</style></head><body><img src="data:image/svg+xml;base64,{b}"></body></html>')
PY
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir="$tmp/chrome" \
    --default-background-color=00000000 --window-size=128,128 \
    --force-device-scale-factor=1 --hide-scrollbars --virtual-time-budget=2000 \
    --screenshot="$PWD/$2" "file://$tmp/small.html" >/dev/null 2>&1
}

shot src/assets/logo.svg "$tmp/icon.png"
npx tauri icon "$tmp/icon.png" -o "$tmp/out" >/dev/null 2>&1
for f in 32x32.png 128x128.png 128x128@2x.png icon.icns icon.png; do
  cp "$tmp/out/$f" src-tauri/icons/
done
shot src/assets/logo-dark.svg "$tmp/dark.png"
# 앱 바이너리에 그대로 들어가는 그림이라 줄인다 (1024px는 336KB). Dock은 가장 크게 키워도 128pt(Retina에서 256px)라 512px면 넉넉하다
sips -z 512 512 "$tmp/dark.png" --out src-tauri/icons/dock-dark.png >/dev/null
small src/assets/logo.svg src/assets/logo-128.png
small src/assets/logo-dark.svg src/assets/logo-dark-128.png
rm -rf "$tmp"
echo "src-tauri/icons/ 를 새로 만들었어요 (다크 모드 Dock 그림 dock-dark.png 포함), 화면용 작은 로고 src/assets/logo-128.png·logo-dark-128.png도"
