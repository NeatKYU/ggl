#!/bin/bash
# herdr를 지운다 (Skein 4단계). herdr의 에이전트를 모두 Skein으로 옮긴 뒤에 쓴다 (에이전트 목록의 "Skein으로 옮기기").
#   sh scripts/remove-herdr.sh        → 할 일만 보여 준다. 아무것도 바꾸지 않는다
#   sh scripts/remove-herdr.sh --run  → 한다. 지우지 않고 백업 폴더로 옮겨서 되돌릴 수 있다 (끝에 폴더와 되돌리는 법을 알려 준다)
# 남기는 것: herdr 명령 자체(~/.local/bin/herdr, 사용자가 남기길 원함), ccsw(계정 전환)와 그 저장 정보 ~/.config/herdr/plugins/config/claude-account, ccsw 훅, Skein 키퍼
# herdr나 herdr-core(hc)에 에이전트나 셸 말고 다른 프로그램(개발 서버 …)이 돌고 있으면 멈춘다 (지우면 같이 꺼진다).
set -euo pipefail

RUN=0
[[ ${1:-} == --run ]] && RUN=1
BIN="$HOME/.local/bin"
H="$BIN/herdr"
HC="$BIN/herdr-core"
BACKUP="$HOME/.local/share/skein/herdr-backup-$(date +%Y%m%d-%H%M%S)"

step() { printf '\n• %s\n' "$*"; }
act() {
  if ((RUN)); then "$@"; else printf '    $ %s\n' "$*"; fi
}
stash() {  # <경로> → 백업 폴더의 같은 이름으로 옮긴다
  [[ -e $1 || -L $1 ]] || return 0
  act mkdir -p "$BACKUP$(dirname "${1#"$HOME"}")"
  act mv "$1" "$BACKUP${1#"$HOME"}"
}

# ── 0. 남은 에이전트 ──
blocked=0
if [[ -x $H ]] && list=$("$H" agent list 2>/dev/null); then
  left=$(printf '%s' "$list" | jq -r '.result.agents[]? | "\(.pane_id)  \(.agent)  \(.terminal_title_stripped // "")"')
  if [[ -n $left ]]; then
    echo "herdr에 에이전트가 아직 있어요. Skein에서 옮긴 뒤 다시 해 주세요:"
    printf '%s\n' "$left" | sed 's/^/  /'
    blocked=1
  fi
fi
# 셸 창에서 도는 프로그램 (개발 서버, flutter run …): herdr를 끄면 같이 꺼진다
if [[ -x $H ]] && panes=$("$H" pane list 2>/dev/null); then
  for pane in $(printf '%s' "$panes" | jq -r '.result.panes[]?.pane_id'); do
    info=$(printf '{"id":"rm","method":"pane.process_info","params":{"pane_id":"%s"}}\n' "$pane" \
      | nc -U "$HOME/.config/herdr/herdr.sock" 2>/dev/null || true)
    front=$(printf '%s' "$info" | jq -r '.result.process_info | select(.shell_pid != null and .foreground_process_group_id != .shell_pid) | .foreground_process_group_id' 2>/dev/null)
    if [[ -n $front ]]; then
      echo "herdr 창 $pane 에서 프로그램이 돌고 있어요: $(ps -o command= -p "$front" 2>/dev/null | cut -c1-80)"
      blocked=1
    fi
  done
fi
if [[ -x $HC ]] && list=$("$HC" ls 2>/dev/null); then
  busy=$(printf '%s' "$list" | jq -r '.terminals[]? | select(.state == "live" and (.agent | test("^(zsh|bash|sh|fish)$") | not)) | "\(.address)  \(.agent)  \(.cwd)"')
  if [[ -n $busy ]]; then
    echo "herdr-core(hc)에 셸이 아닌 프로그램이 돌고 있어요:"
    printf '%s\n' "$busy" | sed 's/^/  /'
    blocked=1
  fi
fi
if ((blocked && RUN)); then
  exit 1
fi
((RUN)) || echo "할 일만 보여 줘요 (--run 이면 해요). 옮기는 곳: $BACKUP"

# ── 1. 훅: herdr가 깐 Claude·Codex·Copilot 훅을 herdr 명령으로 뺀다 (설정 파일은 먼저 백업) ──
step "herdr 훅 빼기 (SessionStart에서 herdr에 대화 번호를 알리던 것)"
for f in "$HOME/.claude/settings.json" "$HOME/.codex/hooks.json"; do
  [[ -f $f ]] && act mkdir -p "$BACKUP$(dirname "${f#"$HOME"}")" && act cp -p "$f" "$BACKUP${f#"$HOME"}"
done
if [[ -x $H ]]; then
  # status는 표준 오류로 쓴다. 결과를 먼저 받아 둔다 (grep -q가 먼저 끝나면 pipefail에 걸린다)
  installed=$("$H" integration status 2>&1 || true)
  for name in claude codex copilot; do
    if grep -q "^$name: current" <<<"$installed"; then
      act "$H" integration uninstall "$name"
    fi
  done
fi

# ── 2. 떠 있는 것 끄기 ──
step "herdr 서버와 herdr-core 끄기"
server=$([[ -x $H ]] && "$H" status 2>/dev/null || true)
if grep -q "status: running" <<<"$server"; then
  act "$H" server stop
fi
for pid in $(pgrep -f "$HC (serve|hold)" || true); do
  act kill "$pid"
done

# ── 3. 실행 파일 ──
step "실행 파일 (herdr-core, hc, herdr-app). herdr 명령은 남긴다"
for f in "$HC" "$BIN/hc" "$BIN/herdr-app"; do
  stash "$f"
done

# ── 4. 설정과 기록. ccsw 계정 정보(plugins/config/claude-account)는 제자리에 남긴다 ──
step "설정과 기록 (~/.config/herdr, ~/.config/herdr-app, ~/.local/state/herdr, ~/.local/state/herdr-core, ~/.cache/herdr-file-viewer). ccsw 계정 정보는 남긴다"
if [[ -d $HOME/.config/herdr ]]; then
  stash "$HOME/.config/herdr"
  act mkdir -p "$HOME/.config/herdr/plugins/config"
  act mv "$BACKUP/.config/herdr/plugins/config/claude-account" "$HOME/.config/herdr/plugins/config/claude-account"
fi
stash "$HOME/.local/state/herdr"
stash "$HOME/.local/state/herdr-core"
stash "$HOME/.config/herdr-app"
stash "$HOME/.cache/herdr-file-viewer"

# ── 5. 셸 별칭 (hfv = herdr 파일 보기) ──
if grep -q "herdr plugin action" "$HOME/.zshrc" 2>/dev/null; then
  step "~/.zshrc의 herdr 별칭 줄 빼기"
  act cp -p "$HOME/.zshrc" "$BACKUP/.zshrc"
  act sed -i '' '/herdr plugin action/d' "$HOME/.zshrc"
fi

if ((RUN)); then
  printf '\nherdr를 지웠어요. 옮겨 둔 곳: %s\n' "$BACKUP"
  printf '되돌리려면 그 폴더의 것을 같은 자리로 옮기고 (예: mv %s/.local/bin/herdr ~/.local/bin/), herdr integration install claude codex\n' "$BACKUP"
fi
