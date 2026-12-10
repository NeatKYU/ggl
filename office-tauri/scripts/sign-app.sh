#!/bin/bash
# Skein.app에 늘 같은 서명을 한다 (2026-12-10 「clear나 새 에이전트를 켤 때마다 권한을 달라고 반복」).
#   bash scripts/sign-app.sh <앱 경로>
#
# 빌드가 붙이는 서명은 링커의 임시 서명(adhoc)뿐이라, macOS 개인정보 보호(TCC)는 앱을 빌드마다 바뀌는 지문(cdhash)으로만
# 기억한다. 키퍼가 띄운 에이전트가 하는 일은 모두 Skein이 한 일로 치므로, 다시 깔 때마다 바탕화면·문서·다운로드·사진 같은
# 폴더 허락이 사라지고 에이전트가 그 폴더를 건드리면(홈 폴더에서 켜거나 /clear 하면 폴더를 훑는다) 다시 물었다.
# 이 맥에서만 쓰는 자체 서명 인증서로 서명하면 지정 요구사항이
#   identifier "com.neatkyu.skein" and certificate leaf = H"<인증서>"
# 로 빌드와 상관없이 같아서, 한 번 허락하면 다시 깔아도 남는다.
#
# 인증서와 열쇠는 처음 한 번 만들어 Skein 데이터 폴더의 signing/ 키체인에 둔다 (로그인 키체인은 건드리지 않는다).
# codesign은 키체인 검색 목록에서만 신원을 찾아서, 서명하는 동안만 그 키체인을 목록에 넣었다가 되돌린다
# (계속 넣어 두면 맥을 다시 켠 뒤 잠긴 키체인의 암호를 다른 앱이 물을 수 있다).
# 이 폴더를 지우면 새 인증서를 만들고, 그때 한 번만 폴더 허락을 다시 묻는다.
set -euo pipefail

APP=${1:?"앱 경로를 주세요: bash scripts/sign-app.sh <앱>"}
DIR="$HOME/Library/Application Support/com.neatkyu.skein/signing"
KC="$DIR/skein-signing.keychain-db"
NAME="Skein Local Signing"
OPENSSL=/usr/bin/openssl

tmp=$(mktemp -d)
saved=()
restore() {
  # 서명 전에 기억한 검색 목록으로 되돌린다
  if [[ ${#saved[@]} -gt 0 ]]; then security list-keychains -d user -s "${saved[@]}"; fi
  rm -rf "$tmp"
}
trap restore EXIT

if [[ ! -f $KC || ! -f $DIR/password || ! -f $DIR/cert.pem ]]; then
  echo "서명 인증서를 처음 만들어요: $DIR"
  rm -rf "$DIR"
  mkdir -p "$DIR"
  chmod 700 "$DIR"
  (umask 077 && $OPENSSL rand -hex 24 >"$DIR/password")
  pw=$(cat "$DIR/password")
  # 20년짜리, 코드 서명에만 쓰는 인증서
  $OPENSSL req -x509 -newkey rsa:2048 -sha256 -days 7300 -nodes -keyout "$tmp/key.pem" -out "$DIR/cert.pem" \
    -subj "/CN=$NAME" -addext "basicConstraints=critical,CA:FALSE" -addext "keyUsage=critical,digitalSignature" \
    -addext "extendedKeyUsage=critical,codeSigning" 2>/dev/null
  $OPENSSL pkcs12 -export -inkey "$tmp/key.pem" -in "$DIR/cert.pem" -name "$NAME" -out "$tmp/id.p12" -passout pass:"$pw"
  security create-keychain -p "$pw" "$KC"
  security set-keychain-settings "$KC" # 저절로 잠그지 않는다
  security unlock-keychain -p "$pw" "$KC"
  # codesign이 창으로 묻지 않고 열쇠를 쓰게 (-T, 파티션 목록)
  security import "$tmp/id.p12" -k "$KC" -P "$pw" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pw" "$KC" >/dev/null
fi

pw=$(cat "$DIR/password")
sha=$($OPENSSL x509 -in "$DIR/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')
security unlock-keychain -p "$pw" "$KC"

# 지금 검색 목록 (지난번에 되돌리지 못하고 남은 이 키체인은 뺀다)
while IFS= read -r line; do
  line=$(printf '%s' "$line" | sed -E 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
  if [[ -n $line && $line != "$KC" ]]; then saved+=("$line"); fi
done < <(security list-keychains -d user)
security list-keychains -d user -s ${saved[@]+"${saved[@]}"} "$KC"

# 앱 안의 다른 실행 파일(창마다 PTY를 쥐는 홀더 skein-hold)을 먼저 서명한다 (바깥 앱 서명이 안쪽 것을 봉인한다)
for bin in "$APP"/Contents/MacOS/*; do
  [[ $bin == "$APP/Contents/MacOS/skein" || ! -f $bin ]] && continue
  codesign --force --sign "$sha" --keychain "$KC" --timestamp=none -i "com.neatkyu.skein.$(basename "$bin")" "$bin"
done
codesign --force --sign "$sha" --keychain "$KC" --timestamp=none "$APP"
codesign --verify --strict "$APP"
echo "서명: $(codesign -d -r- "$APP" 2>&1 | grep -o 'identifier .*')"
