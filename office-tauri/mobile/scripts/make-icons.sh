#!/bin/sh
# 폰 앱 아이콘·스플래시 그림 만들기. 그림은 맥 Skein 아이콘과 같은 매듭이다 (../scripts/make-logo.py가 정본).
#   아이폰 아이콘   AppIcon: 9-1 꽉 찬 네모 (모서리는 iOS가 깎는다), 다크 모드 9-2 (iOS 18부터)
#   안드로이드 아이콘 적응형 = 바탕 한 장 (9-1 꽉 찬 네모, 매듭 2/3: 108dp 중 72dp만 보인다) · 앞 그림 없음, 7 이하는 둥근 네모 9-1
#   스플래시        앱 바탕색(#212224) 가운데에 112pt 둥근 네모 아이콘 (아이폰 다크 모드는 9-2).
#                  바탕색과 타일 크기는 LaunchScreen.storyboard, res/values*/styles.xml·colors.xml, splash_icon.xml에 적혀 있다
# SVG는 헤드리스 Chrome으로 1024px로 찍고 (화면에 창을 띄우지 않는다) sips로 줄인다.
# 쓰는 법: cd office-tauri/mobile && sh scripts/make-icons.sh
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 ../scripts/make-logo.py --phone "$tmp" >/dev/null

# shot <SVG> <PNG> <여백 px (1024 기준)> <바탕 RRGGBBAA>
shot() {
  python3 - "$1" "$tmp/shot.html" "$3" <<'PY'
import base64, sys
b = base64.b64encode(open(sys.argv[1], "rb").read()).decode()
m = int(sys.argv[3])
open(sys.argv[2], "w").write(
    "<!doctype html><html><head><style>html,body{margin:0;background:transparent}"
    f"img{{position:absolute;left:{m}px;top:{m}px;width:{1024 - 2 * m}px;height:{1024 - 2 * m}px}}</style></head>"
    f'<body><img src="data:image/svg+xml;base64,{b}"></body></html>'
)
PY
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir="$tmp/chrome" \
    --default-background-color="$4" --window-size=1024,1024 \
    --force-device-scale-factor=1 --hide-scrollbars --virtual-time-budget=2000 \
    --screenshot="$2" "file://$tmp/shot.html" >/dev/null 2>&1
}

# size <큰 PNG> <크기> <PNG>
size() {
  sips -z "$2" "$2" "$1" --out "$3" >/dev/null
}

shot "$tmp/icon.svg" "$tmp/icon.png" 0 FFFFFFFF
shot "$tmp/icon-dark.svg" "$tmp/icon-dark.png" 0 FFFFFFFF
shot "$tmp/icon-android.svg" "$tmp/icon-android.png" 0 FFFFFFFF
shot ../src/assets/logo.svg "$tmp/tile.png" 0 00000000
shot ../src/assets/logo-dark.svg "$tmp/tile-dark.png" 0 00000000
# 안드로이드 7 이하 아이콘: 48dp 중 44dp
shot ../src/assets/logo.svg "$tmp/legacy.png" 43 00000000

# 아이폰: 1024 한 장 (Xcode가 크기별로 만든다). 앱 아이콘에는 투명 칸이 없어야 해서 JPEG를 한 번 거쳐 알파를 뺀다
ios=ios/Runner/Assets.xcassets
rm -f $ios/AppIcon.appiconset/*.png
for n in icon icon-dark; do
  sips -s format jpeg -s formatOptions 100 "$tmp/$n.png" --out "$tmp/$n.jpg" >/dev/null
  sips -s format png "$tmp/$n.jpg" --out "$ios/AppIcon.appiconset/$n.png" >/dev/null
done
rm -f $ios/LaunchImage.imageset/*.png
size "$tmp/tile.png" 112 $ios/LaunchImage.imageset/LaunchImage.png
size "$tmp/tile.png" 224 $ios/LaunchImage.imageset/LaunchImage@2x.png
size "$tmp/tile.png" 336 $ios/LaunchImage.imageset/LaunchImage@3x.png
size "$tmp/tile-dark.png" 112 $ios/LaunchImage.imageset/LaunchImageDark.png
size "$tmp/tile-dark.png" 224 $ios/LaunchImage.imageset/LaunchImageDark@2x.png
size "$tmp/tile-dark.png" 336 $ios/LaunchImage.imageset/LaunchImageDark@3x.png

# 안드로이드: 밀도마다 (mdpi = 1배)
res=android/app/src/main/res
for d in mdpi:1 hdpi:1.5 xhdpi:2 xxhdpi:3 xxxhdpi:4; do
  dpi=${d%%:*}
  x=${d#*:}
  px() { python3 -c "print(round($1 * $x))"; }
  mkdir -p $res/mipmap-$dpi $res/drawable-$dpi
  size "$tmp/legacy.png" "$(px 48)" $res/mipmap-$dpi/ic_launcher.png
  size "$tmp/icon-android.png" "$(px 108)" $res/mipmap-$dpi/ic_launcher_background.png
  size "$tmp/tile.png" "$(px 112)" $res/drawable-$dpi/splash_tile.png
done
echo "아이콘·스플래시 그림을 새로 만들었어요"
