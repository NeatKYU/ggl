#!/bin/sh
# Skein 판 올리기 (2026-12-14 「마이너, 메이저 업데이트가 될 때마다 알아서 버전관리」).
#
#   sh scripts/release.sh <major|minor|patch> [--why "<까닭>"] [--dry-run]
#
# 판이 적힌 다섯 곳(package.json · package-lock.json · tauri.conf.json · Cargo.toml · Cargo.lock)을 같이 올리고
# 「Skein X.Y.Z」 커밋과 `skein-vX.Y.Z` 태그(메시지 = 지난 태그 뒤로 이 판에 든 커밋 제목)를 단다. 푸시는 하지 않는다.
# `v*` 태그는 egui 앱 ggl 것이라 (올리면 release.yml이 ggl을 빌드해 GitHub Releases에 올린다) Skein은 `skein-v`만 쓴다.
# RELEASE_CO_AUTHOR 가 있으면 커밋 끝에 Co-Authored-By 줄로 붙인다.
set -eu

level="${1:-}"
shift || true
why=""
dry=0
while [ $# -gt 0 ]; do
  case "$1" in
    --why) why="${2:-}"; shift 2 ;;
    --dry-run) dry=1; shift ;;
    *) echo "모르는 값: $1" >&2; exit 2 ;;
  esac
done
case "$level" in
  major|minor|patch) ;;
  *) echo "쓰는 법: sh scripts/release.sh <major|minor|patch> [--why \"<까닭>\"] [--dry-run]" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
repo="$(git rev-parse --show-toplevel)"

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "커밋 안 한 변경이 있어요. 먼저 커밋하고 다시 해 주세요" >&2
  exit 1
fi

last="$(git describe --tags --abbrev=0 --match 'skein-v*' 2>/dev/null || true)"
if [ -z "$last" ]; then
  echo "skein-v 태그가 없어요. 먼저 지금 판에 태그를 달아 주세요 (git tag -a skein-v<판> -m ...)" >&2
  exit 1
fi

# 이 판에 든 커밋 제목 (지난 태그 뒤, Skein 폴더를 건드린 것, 판 올림 커밋은 빼고)
notes="$(git log --reverse --format='- %s' --invert-grep --grep='^Skein [0-9][0-9.]*$' "$last"..HEAD -- . || true)"
if [ -z "$notes" ]; then
  echo "$last 뒤로 Skein에 바뀐 커밋이 없어요" >&2
  exit 1
fi

# 다섯 곳을 읽어 판이 모두 같은지 보고, 새 판으로 바꾼다 (--dry-run이면 읽기만)
new="$(python3 - "$level" "$dry" <<'EOF'
import json, re, sys
level, dry = sys.argv[1], sys.argv[2] == "1"
files = {
    "package.json": r'(\n  "version": ")([0-9.]+)(")',
    "package-lock.json": r'(\n  "version": ")([0-9.]+)(")',
    "src-tauri/tauri.conf.json": r'(\n  "version": ")([0-9.]+)(")',
    # [package] 묶음 안의 첫 version (그 앞에 다른 줄·주석이 있어도)
    "src-tauri/Cargo.toml": r'(\[package\]\n(?:[^\[\n].*\n|\n)*?version = ")([0-9.]+)(")',
    "src-tauri/Cargo.lock": r'(\nname = "skein"\nversion = ")([0-9.]+)(")',
}
texts, found = {}, {}
for f, pat in files.items():
    texts[f] = open(f).read()
    found[f] = [m.group(2) for m in re.finditer(pat, texts[f])]
# package-lock.json은 맨 위와 packages[""] 두 곳
lock = json.loads(texts["package-lock.json"])
found["package-lock.json"] = [lock["version"], lock["packages"][""]["version"]]
seen = {v for vs in found.values() for v in vs}
if len(seen) != 1 or any(not vs for vs in found.values()):
    sys.exit("판이 곳마다 달라요: " + ", ".join(f"{f} {vs}" for f, vs in found.items()))
old = seen.pop()
major, minor, patch = (int(x) for x in old.split("."))
new = {"major": f"{major + 1}.0.0", "minor": f"{major}.{minor + 1}.0", "patch": f"{major}.{minor}.{patch + 1}"}[level]
if not dry:
    for f, pat in files.items():
        s = texts[f]
        if f == "package-lock.json":
            # 맨 위 "version"과 packages[""]의 "version" (들여쓰기 4칸) 두 곳만
            s, n1 = re.subn(r'(\n  "version": ")' + re.escape(old) + '(")', r"\g<1>" + new + r"\g<2>", s, count=1)
            s, n2 = re.subn(r'(\n    "": \{\n(?:      .*\n)*?      "version": ")' + re.escape(old) + '(")', r"\g<1>" + new + r"\g<2>", s, count=1)
            n = n1 + n2
            want = 2
        else:
            s, n = re.subn(pat, lambda m: m.group(1) + new + m.group(3), s, count=1)
            want = 1
        if n != want:
            sys.exit(f"{f}에서 판을 못 바꿨어요")
        open(f, "w").write(s)
print(f"{old} {new}")
EOF
)"
old="${new% *}"
new="${new#* }"
tag="skein-v$new"
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "$tag 태그가 이미 있어요" >&2
  exit 1
fi

case "$level" in major) word="메이저" ;; minor) word="마이너" ;; *) word="패치" ;; esac
head="Skein $new"
body="$word: $old → $new${why:+ ($why)}

$last 뒤로 이 판에 든 것:
$notes"

if [ "$dry" = 1 ]; then
  printf '%s\n\n%s\n\n(--dry-run: 아무것도 바꾸지 않았어요)\n' "$head" "$body"
  exit 0
fi

git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
msg="$head

$body"
if [ -n "${RELEASE_CO_AUTHOR:-}" ]; then
  msg="$msg

Co-Authored-By: $RELEASE_CO_AUTHOR"
fi
git commit -q -m "$msg"
git tag -a "$tag" -m "$head

$body"
echo "$head ($word) 커밋과 $tag 태그를 달았어요. 올리려면: git -C $repo push origin <main> $tag"
