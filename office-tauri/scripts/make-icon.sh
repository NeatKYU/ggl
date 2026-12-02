#!/bin/sh
# 앱 아이콘 만들기: src/assets/logo.svg (둥근 네모를 꽉 채운 그림)에 macOS 아이콘의 여백(1024 중 824)과 그림자를 더해
# 1024px PNG로 찍고 (헤드리스 Chrome, 화면에 창을 띄우지 않는다), `tauri icon`으로 src-tauri/icons/의 크기별 파일을 만든다.
# 쓰는 법: cd office-tauri && sh scripts/make-icon.sh
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
cat > "$tmp/icon.html" <<HTML
<!doctype html><html><head><style>
html, body { margin: 0; background: transparent; }
img { position: absolute; left: 100px; top: 100px; width: 824px; height: 824px; filter: drop-shadow(0 10px 14px rgba(0, 0, 0, 0.28)); }
</style></head><body><img src="file://$PWD/src/assets/logo.svg"></body></html>
HTML
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir="$tmp/chrome" \
  --allow-file-access-from-files --default-background-color=00000000 --window-size=1024,1024 \
  --force-device-scale-factor=1 --hide-scrollbars --virtual-time-budget=2000 \
  --screenshot="$tmp/icon.png" "file://$tmp/icon.html" >/dev/null 2>&1
npx tauri icon "$tmp/icon.png" -o "$tmp/out" >/dev/null 2>&1
for f in 32x32.png 128x128.png 128x128@2x.png icon.icns icon.png; do
  cp "$tmp/out/$f" src-tauri/icons/
done
rm -rf "$tmp"
echo "src-tauri/icons/ 를 새로 만들었어요"
