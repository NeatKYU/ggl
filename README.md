# ggl

macOS용 개발 도구 두 개가 들어 있는 저장소예요.

| 앱 | 폴더 | 한 줄 소개 |
|---|---|---|
| **Skein** | [`office-tauri/`](office-tauri) | AI 코딩 에이전트를 띄우고 지켜보는 편집기. 앱을 꺼도 에이전트는 계속 돌아요 |
| **ggl** | 저장소 맨 위 (`src/`) | 커밋 그래프를 가볍게 띄워 두고 보는 git 앱 |

---

## Skein

Claude Code, Codex 같은 코딩 에이전트 여럿을 한 창에서 띄우고, 지금 무엇을 하는지 보고, 대화창에서 바로 말을 거는 앱이에요.
바탕은 편집기라서 파일을 고치고 깃 그래프를 보는 일도 같은 창에서 해요. Tauri + React로 만들었어요.

- **여러 에이전트**: Claude Code, Codex와 Copilot, Gemini, Cursor, OpenCode, Amp, Droid, Grok, Qwen, Kimi, Kilo, Cline, Devin, Kiro,
  Antigravity, Hermes, Qoder, Letta, Pi, OMP, MastraCode, Maki, Muse. 목록에 없는 에이전트도 명령을 적어 직접 더할 수 있어요.
- **꺼도 계속 도는 에이전트**: 에이전트와 터미널은 따로 떠 있는 프로세스(키퍼)가 붙잡고 있어요. Skein을 끄거나 다시 켜도 그대로고,
  맥을 다시 켜면 떠 있던 에이전트를 다시 띄워요 (Claude·Codex는 같은 대화로).
- **상태를 한눈에**: 에이전트마다 일함(노랑)·허락 기다림(빨강)·끝남(청록)·쉼(회색). 일하거나 끝나면 맥박이 뛰고, 나를 기다리면 빨간 빛이 퍼져요.
- **사무실**: 탭을 다 닫으면 텍스트 아트 평면도가 떠요. 프로젝트는 팀 방(팀 색으로 칠해요), 에이전트는 직원이고 하는 일에 따라 걸어 다녀요
  (웹을 찾으면 자료실, 명령을 돌리면 서버실, 허락을 기다리면 대표실 앞). 뒤에 돌려 둔 명령은 「하청」으로 맡긴 에이전트 옆자리에 앉아 있어요 (같은 줄이면 점선으로 잇고, 마우스를 올리거나 그 에이전트 탭을 고르면 같이 칠해요).
- **에이전트 탭**: 위쪽은 도우미·도구 사용 그래프, 아래쪽은 대화창. 한글 입력, 파일 끌어 놓기, ⌘+클릭으로 링크 열기가 돼요.
- **퇴근·깨우기**: 쉬는 Claude를 내려 메모리를 비우고, 나중에 같은 대화로 다시 띄워요.
- **편집기와 git**: 파일 목록, `⌘P` 빠른 열기, VS Code 같은 편집기, 마크다운 미리보기, 깃 그래프(체크아웃·풀·푸시·머지·체리픽·태그)와 비교 칸.
- **Claude 계정 전환**: 계정 전환 도구 `ccsw`가 깔려 있으면 상태 줄에 지금 계정과 한도가 보이고 눌러서 바꿀 수 있어요.
- **폰 앱** (`office-tauri/mobile`, Flutter): 같은 Wi-Fi의 폰에서 에이전트 목록과 화면을 보고, 글을 보내고, 허락·거절해요.
  처음 한 번 맥 화면의 QR을 찍어 등록해요. 중계 서버나 Tailscale 없이 폰이 맥에 바로 붙고, 주고받는 것은 모두 암호화해요.

### 설치

아직 내려받는 판은 없어서 직접 빌드해요. [Rust](https://rustup.rs)와 [Node.js](https://nodejs.org)가 필요해요.

```sh
git clone https://github.com/NeatKYU/ggl.git
cd ggl/office-tauri
npm install
sh scripts/install-app.sh          # 빌드해서 /Applications/Skein.app에 깔기
sh scripts/install-app.sh --open   # 깔고 바로 켜기 (떠 있던 Skein은 끄고)
```

다시 깔아도 키퍼 안의 에이전트는 꺼지지 않아요.

### 사용법

- 처음 켜면 쓸 에이전트를 고르는 창이 떠요. 이 맥에 설치된 것은 미리 켜져 있어요. 나중에 `설정 → 에이전트`에서 바꾸거나 직접 더해요 (설치 안 된 에이전트는 맨 아래에 접혀 있어요).
- 탭 줄의 `+`를 누르면 새 터미널이나 새 에이전트를 띄워요. 지금 보는 에이전트의 폴더(없으면 지금 프로젝트)에서 켜져요.
- 왼쪽 목록은 프로젝트 폴더별로 에이전트를 보여 줘요. 누르면 에이전트 탭이 열리고, 끌어서 순서를 바꿀 수 있어요.
  목록 아래 「터미널」 묶음은 `+`로 띄운 터미널이에요 (탭을 닫아도 셸과 그 안의 서버는 계속 돌아요).
- 탭을 고르면 왼쪽 패널이 따라와요: 파일 탭이면 파일 목록에서 그 파일을, 에이전트·터미널 탭이면 에이전트 목록에서 그 줄을 보여 줘요 (`⌘B`로 접어 두면 그대로 접혀 있어요).
- 줄 끝 `…` 메뉴에서 퇴근·종료를 해요. 퇴근한 에이전트는 목록 아래 퇴근 명부에서 깨워요.
- 탭이 없으면 사무실이 보여요. 탭을 연 채로 사무실을 보려면 에이전트 패널 머리의 사무실 단추나 `⌃⇧A`를 눌러요 (다시 누르면 보던 탭으로).
- 사무실 책상 아래에는 번호만 보여요 (도우미·하청은 `3-1`처럼 팀장 번호를 붙여요). 직원이나 책상에 마우스를 올리면 제목·상태·하는 일이 떠요.
- 사무실 방 이름표를 두 번 누르면 팀 이름을 바꿀 수 있어요.
- 폰으로 보려면 `설정 → 폰 연결`에서 켜고 「QR 띄우기」를 누른 뒤 폰의 Skein 앱으로 찍어요. 맥과 폰이 같은 Wi-Fi에 있어야 하고,
  Skein이 켜져 있을 때만 붙어요. 폰은 한 대만 등록돼요 (새 폰을 등록하면 전 폰은 지워져요). 등록한 폰은 같은 화면에서 지워요. 폰이 에이전트 화면을 보는 동안은 그 창 크기가 폰에 맞춰지고,
  폰이 나가면 맥 화면 크기로 돌아와요.

### 단축키

| 키 | 동작 |
|---|---|
| `⌘P` | 파일 찾기 |
| `⌃⇧A` | 사무실 보기 ↔ 보던 탭 |
| `⌃⇧G` | 깃 그래프 |
| `⌘⇧A` | 에이전트 목록 |
| `⌘⇧E` | 파일 목록 |
| `⌘B` | 옆 패널 접기 |
| `⌘W` | 탭 닫기 |
| `⌃Tab` `⌃⇧Tab` | 다음 탭 · 이전 탭 |
| `⌘S` | 저장 |
| `⌘F` `⌥⌘F` | 찾기 · 바꾸기 |
| `⇧⌘V` | 마크다운 미리보기 |
| `⌥↑` `⌥↓` | 비교 칸에서 바뀐 곳 사이로 |
| `⌘` + 클릭 | 대화창·터미널의 링크를 기본 브라우저로 열기 |
| `⌘,` | 설정 |

### 개발

```sh
cd office-tauri
npx vite                        # 가짜 데이터로 브라우저 미리보기 (http://localhost:1420)
npx tauri dev                   # 실제 앱
cd src-tauri && cargo test      # Rust 시험
```

폰 앱 (`office-tauri/mobile`, [Flutter](https://flutter.dev) 3.41 이상):

```sh
cd office-tauri/mobile
flutter run                                   # 연결된 폰에 띄우기 (아이폰은 Xcode에서 서명 팀을 골라야 해요)
flutter build apk --release                   # 안드로이드 설치 파일
# 맥의 연결 다리와 진짜로 붙어 보는 시험 (먼저 src-tauri에서 cargo build)
SKEIN_BIN=$PWD/../src-tauri/target/debug/skein flutter test
```

고칠 곳과 시험 방법은 [CLAUDE.md](CLAUDE.md)에 정리돼 있어요.

### 빌려 온 것

- 에이전트 상태 규칙: [herdr](https://github.com/herdrdev/herdr)의 감지 규칙 (Apache-2.0, `office-tauri/src-tauri/agent-rules/`)
- 에이전트 아이콘: [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT)와 각 회사 사이트 (출처는 `office-tauri/scripts/agent-icons/README.md`)
- 파일 아이콘: [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT)
- 터미널 화면 해석: [vt100](https://crates.io/crates/vt100) 0.18.1 (MIT), 고친 사본은 `office-tauri/src-tauri/vendor/vt100/`
- 폰 앱 터미널 글꼴: [D2Coding](https://github.com/naver/d2-coding-font) 1.4.0 (NAVER, SIL OFL 1.1), `office-tauri/mobile/assets/fonts/`

---

## ggl

커밋 그래프를 가볍게 띄워두고 보는 macOS 앱입니다. VS Code 확장 [Git Graph](https://github.com/mhutchie/vscode-git-graph)처럼 보여줘요.
*A lightweight commit graph viewer for macOS, inspired by the Git Graph extension for VS Code.*

![ggl 화면](assets/screenshot.png)

- 커밋 그래프, 커밋 상세, diff
- 파일 트리(저장소 전체 줄 수 표시), 파일 편집, 내용 검색
- 체크아웃·풀·푸시·머지·체리픽·태그
- 저장소가 바뀌면 자동으로 새로고침해요. 가만히 있을 때 CPU는 0%예요.

> 비공식 앱이에요. 원본 Git Graph(mhutchie)와는 관계없고, 원본 코드 없이 Rust로 새로 만들었어요.

### 설치

```sh
curl -fsSL https://raw.githubusercontent.com/NeatKYU/ggl/main/install.sh | sh
```

- 다시 실행하면 최신 버전으로 바뀌어요.
- 디스크 이미지로 받으려면 [Releases](../../releases/latest)에서 `.dmg`를 받으세요. 처음 열 때 막히면 `시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기`를 눌러요.
- 직접 빌드하려면 [Rust](https://rustup.rs)를 설치하고 `./bundle.sh --install`을 실행해요.

### 사용법

```sh
ggl-open .           # 현재 폴더의 저장소 열기
ggl-open --files .   # 파일 트리를 펼친 채로 열기
```

- 같은 저장소를 연 창이 있으면 그 창을 앞으로 가져와요.
- 커밋을 클릭하면 상세가 열리고, 파일을 클릭하면 diff가 열려요.
- 커밋을 더블클릭하면 체크아웃, 오른쪽 클릭하면 풀·푸시·머지·체리픽·태그·복사 메뉴가 나와요.
- 태그는 오른쪽 클릭 → `태그 만들기…`로 달고, `태그 푸시`로 리모트에 올려요. 메시지를 쓰면 주석 태그가 돼요.
- 풀·푸시·머지·체리픽·태그 푸시는 확인을 받은 뒤에 실행해요. 강제 푸시는 하지 않아요.
- 파일 트리·검색·`⌘P`로 연 파일은 VS Code처럼 바로 고칠 수 있어요. 줄 번호 옆에 HEAD와 달라진 줄이 표시돼요 (초록 추가, 파랑 수정, 빨간 삼각형 삭제).
- `.gitignore`에 걸린 파일(`.env` 등)도 파일 트리와 `⌘P`에 흐리게 나와요. `node_modules`처럼 통째로 무시된 폴더는 빠져요.
- 버튼에 마우스를 올리면 이름과 단축키가 나와요.

### 단축키

| 키 | 동작 |
|---|---|
| `⌘R` | 새로고침 |
| `⌘⇧R` | 리모트 새로고침 (`git fetch --all --prune`) |
| `⌘P` | 파일 빠른 열기 (이름 일부만 쳐도 찾아요) |
| `⌘F` | 커밋 검색 |
| `⌘⇧F` | 파일 내용 검색 |
| `⌘B` | 파일 트리 보기/숨기기 |
| `⌘H` | HEAD로 이동 |
| `⌘O` | 폴더 열기 |
| `⌘S` | 편집 중인 파일 저장 |
| `↑` `↓` | 커밋 이동 |
| `Esc` | 열린 패널 닫기 |

편집기에서는 VS Code와 같은 키를 써요.

| 키 | 동작 |
|---|---|
| `⌘Z` `⌘⇧Z` | 되돌리기 · 다시 하기 (이어서 친 글자는 한 번에) |
| `⌘F` `⌥⌘F` | 파일 안에서 찾기 · 바꾸기 (`Enter` 다음, `⇧Enter` 이전, `⌘G` `⌘⇧G`도 같아요) |
| `⌃G` | 줄 번호로 이동 |
| `⌘/` | 주석 켜고 끄기 |
| `Tab` `⇧Tab` `⌘]` `⌘[` | 들여쓰기 · 내어쓰기 (여러 줄을 골랐으면 줄마다) |
| `⌥↑` `⌥↓` | 줄 옮기기 |
| `⇧⌥↑` `⇧⌥↓` | 줄 복사 |
| `⌘⇧K` | 줄 지우기 |
| `⌘L` | 줄 고르기 |
| `⌘Enter` `⌘⇧Enter` | 아래 · 위에 새 줄 |
| `⌘C` `⌘X` | 고른 게 없으면 줄 전체 |

- `Enter`는 윗줄 들여쓰기를 이어 가고, 여는 괄호 뒤에서는 한 단계 더 들여써요.
- 괄호와 따옴표는 짝을 자동으로 닫아요. 닫는 괄호를 치면 넘어가고, 고른 글자에 치면 감싸요.
- `Esc`를 한 번 누르면 찾기 막대가 닫히거나 편집기에서 커서가 빠지고, 한 번 더 누르면 파일이 닫혀요.

### herdr에서 열기

```sh
herdr plugin link /path/to/ggl/herdr
```

`~/.config/herdr/config.toml`에 아래를 추가하고 `herdr server reload-config`를 실행해요.

```toml
[[keys.command]]
key = "prefix+f"
type = "plugin_action"
command = "ggl.open-files"
description = "ggl 파일트리 열기"
```
