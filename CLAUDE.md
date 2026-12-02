# ggl

macOS용 가벼운 git 앱 (Rust, eframe/egui 0.36). 커밋 그래프, 파일 트리, VS Code처럼 고치는 편집기가 있다.
방향: 가벼운 egui 본체 + 터미널과 에이전트는 herdr에 맡김 + 언어 서버는 필요할 때만 켬.

## 고칠 곳 → 먼저 읽을 곳

| 바꾸려는 것 | 먼저 읽을 파일 | 같이 볼 파일 |
|---|---|---|
| 앱 상태, 백그라운드 작업 (`Job` → `Reply`) | `src/app.rs` | `src/main.rs` |
| git 명령과 결과 파싱 | `src/git.rs` | `src/app.rs`의 `spawn_worker` |
| 커밋 그래프 배치 | `src/graph.rs` | `src/view/table.rs` |
| 저장소를 바꾸는 작업 (체크아웃·풀·푸시·머지·체리픽·태그) | `src/ops.rs` | `src/view/ops.rs` |
| 편집 동작 (키, 들여쓰기, 되돌리기, 찾기) | `src/edit.rs`, `src/edit/cmd.rs` | `src/view/edit.rs` |
| 편집기 화면 (글 그리기, 줄 번호, 변경 표시) | `src/view/edit.rs` | `src/edit/marks.rs` |
| 파일 트리, 내용 검색, 빠른 열기 (⌘P) | `src/tree.rs`, `src/view/files.rs` | `src/view/search.rs`, `src/view/quick.rs` |
| 위쪽 도구 모음, 커밋 상세, diff | `src/view/toolbar.rs`, `src/view/details.rs`, `src/view/diff.rs` | |
| 자동 새로고침 | `src/watcher.rs` | |
| 같은 저장소 창 재사용, `ggl-open` | `src/remote.rs` | `scripts/ggl-open` |
| 색, 폰트, 테마 | `src/style.rs` | |
| 화면 확인용 스크린숏 | `src/devshot.rs` 맨 위 목록 | |
| herdr에서 열기 | `herdr/herdr-plugin.toml` | `herdr/scripts/open-files.sh` |
| 빌드, 설치, 배포 | `bundle.sh` | `install.sh` |

## office-tauri (편집기 + 에이전트 모니터, Tauri + React)

egui 앱과 따로 빌드한다. 편집기가 바탕이고, 왼쪽 패널에 herdr 에이전트 목록, 가운데 탭에 파일 · 에이전트(상태 그래프 + 대화창) · 깃 그래프.
에이전트는 herdr 소켓에서, 하는 일은 Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`, 도우미는 `<세션>/subagents/`)에서 읽는다.

| 바꾸려는 것 | 먼저 읽을 파일 |
|---|---|
| herdr에 묻고 보내는 것 (목록, 구독, 키, 화면, 시작), herdr에서 보기 (herdr를 띄운 터미널 앱을 앞으로) | `office-tauri/src-tauri/src/herdr.rs` |
| 에이전트 대화창: `herdr agent attach <창>`을 가짜 터미널(PTY)에서 돌려 화면으로 보낸다. 탭을 닫으면 attach만 끝난다 | `office-tauri/src-tauri/src/term.rs`, `office-tauri/src/AgentTerminal.tsx` (xterm.js + WebGL, 처음 열 때만 불러옴) |
| 에이전트 목록 (도우미를 띄운 팀장, 혼자 일하는 에이전트, 퇴근 명부). Rust 이름은 아직 Office·Room·Desk | `office-tauri/src-tauri/src/office.rs` |
| 에이전트 메모리 | `office-tauri/src-tauri/src/payroll.rs` |
| 퇴근·깨우기·종료 (`~/Library/Application Support/com.neatkyu.ggl.office/sleepers.json`) | `office-tauri/src-tauri/src/sleep.rs` |
| 에이전트가 하는 일 (시킨 일, 답, 도구 사용, 도우미). 대화 기록을 따라 읽는다: 처음엔 끝 4MB, 그 뒤로는 새 줄만 | `office-tauri/src-tauri/src/activity.rs` |
| 바뀐 파일, 깃 그래프, 커밋 내용 (레인 배치는 egui 앱 `src/graph.rs`를 그대로 복사) | `office-tauri/src-tauri/src/git.rs`, `graph.rs` |
| 화면 뼈대 (아이콘 줄, 옆 패널, 탭, 상태 줄, 단축키, 미리보기 주소 값) | `office-tauri/src/App.tsx` |
| 에이전트 목록, 상태 점 (herdr와 같은 색, 일하면 맥박), 줄 끝 … 메뉴 | `office-tauri/src/agents.tsx` |
| 에이전트 탭 (머리, 그래프 켜고 끄기, 대화창). 그래프는 나 ─ 에이전트 ─ 도우미, 코드·터미널·웹·도구, 오가는 점 | `office-tauri/src/AgentGraph.tsx` |
| 움직이는 것 (그래프 점, 맥박)을 한꺼번에 옮기는 타이머 하나 | `office-tauri/src/ticker.ts` |
| 마우스를 올리면 뜨는 말풍선 (title이 있는 요소면 다 된다) | `office-tauri/src/tips.tsx` |
| 실제 앱 안에서 재는 자가 시험 (대화창 입력, 화면 끊김, 에이전트 바꾸기) | `office-tauri/src/selftest.ts` (`selftest` 값을 줄 때만 불러옴) |
| 파일 종류 아이콘, 폴더 아이콘 | `office-tauri/src/fileIcons.tsx` |
| 깃 그래프 탭 (⌃⇧G), 커밋 내용 | `office-tauri/src/GitGraph.tsx` |
| 파일 목록, ⌘P | `office-tauri/src/files.tsx` |
| 아이콘 (글 대신 아이콘, 뜻은 title) | `office-tauri/src/icons.tsx` |
| 색과 모양 (밝은·어두운 테마 토큰은 맨 위) | `office-tauri/src/app.css` |
| 브라우저 미리보기용 가짜 데이터 | `office-tauri/src/mock.ts` (개발 빌드에만 들어감) |
| 편집기 (CodeMirror, 저장, 디스크가 바뀌었을 때, 커밋 보기 탭) | `office-tauri/src/editor/Workspace.tsx` |
| 편집기 키, 바뀐 줄 표시, 자동완성 | `office-tauri/src/editor/extensions.ts` |
| 편집기 테마, 언어별 색칠 | `office-tauri/src/editor/themes.ts`, `office-tauri/src/editor/languages.ts` |
| 파일 목록·읽기·저장 (저장 전에 디스크가 바뀌었는지 본다), 커밋 때 파일 | `office-tauri/src-tauri/src/files.rs` |
| 언어 서버 (Dart, 깔려 있으면 rust-analyzer). 파일을 열 때 켜고 10분 쉬면 끈다 | `office-tauri/src-tauri/src/lsp.rs` |

- 테스트: `cd office-tauri/src-tauri && cargo test`
- 진짜 퇴근·깨우기 시험 (버려도 되는 Claude 창에서만): `GGL_SLEEP_TEST_PANE=<창> cargo test sleeps_and_wakes_a_real_agent -- --ignored --nocapture`
- 진짜 종료 시험 (버려도 되는 셸 창에서만, 그 창에 Claude를 띄웠다가 끈다):
  `GGL_END_TEST_PANE=<창> GGL_END_TEST_SESSION=<세션> cargo test ends_a_real_agent -- --ignored --nocapture`
- 진짜 대화 기록 읽기: `GGL_SESSION=<세션> GGL_CWD=<폴더> cargo test --release reads_a_real_session -- --ignored --nocapture`
- 진짜 대화창 시험 (버려도 되는 에이전트 창: 화면을 받고, 크기를 바꾸고, 입력창에 ggl을 쳤다가 Ctrl+U로 지운다):
  `GGL_TERM_TEST_PANE=<창> cargo test attaches_to_a_real_agent -- --ignored --nocapture`
- herdr를 띄운 터미널 앱 찾기: `cargo test finds_the_terminal_app_running_herdr -- --ignored --nocapture`
- 떠 있는 에이전트를 종료만 하기: `GGL_END_TEST_PANE=<창> cargo test ends_only_this_agent -- --ignored --nocapture`
- 진짜 Dart 언어 서버 시험: `cargo test completes_dart_with_the_real_server -- --ignored --nocapture`,
  큰 프로젝트에서 재기 (파일은 안 바꾼다): `GGL_LSP_ROOT=<저장소> GGL_LSP_FILE=lib/x.dart cargo test measures_a_real_project -- --ignored --nocapture`
- 화면 확인 (herdr 없이, 사용자 화면을 건드리지 않고): `cd office-tauri && npx vite` 다음
  `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir=<임시 폴더>
  --window-size=1440,900 --force-device-scale-factor=2 --virtual-time-budget=5000 --screenshot=out.png
  "http://localhost:1420/?pick=w1:p1&theme=dark"`.
  주소 값: `pick=<에이전트 id>`(목록에서 누른 것처럼 에이전트 탭을 연다), `graph=<id>`, `git=1`, `view=agents|files`,
  `agentGraph=on|off`, `motion=off|always`(always는 창이 뒤에 있어도 움직인다: CPU를 잴 때), (실제 앱에서도 `view=agents|files`),
  `root=<저장소>&edit=<파일>&diff=1&quick=1&ed=<편집기 테마 id>`, `theme=light|dark`.
  앱과 같은 WebKit으로 보거나 단추를 눌러 보려면 `scripts/snap.swift` (맨 위에 쓰는 법).
  실제 앱은 `open --env "GGL_OFFICE_OPEN=pick=w1:p1" "…/ggl office.app"`로 같은 값을 받고, 창은 `screencapture -l <창 번호>`로 찍는다.
  화면이 잠겨 있거나 창이 가려져 있으면 WebKit이 그리지 않아서 하얗게 찍힌다.
- 자가 시험 (사용자 화면을 누르지 않고 실제 앱 안에서 잰다): `open --env "GGL_OFFICE_OPEN=<값>&selftest=<종류>&log=<임시 폴더의 파일>" "…/ggl office.app"`
  - `type`: 열린 대화창에 글자를 넣고 화면에 나오기까지 (`pick=<버려도 되는 에이전트 창>&agentGraph=off`와 함께)
  - `keys`: 밖에서 진짜 키를 보낼 때 입력기 이벤트 순서와 보낸 글자를 적는다. 키는 ggl 프로세스에만 보낸다
    (`CGEvent.postToPid`, 다른 앱으로 안 감). 이때 ggl이 앞에 있어야 해서 잠깐 앞으로 가져왔다가 iTerm을 돌려 놓는다
  - `jank`: 지금 화면 20초 동안 그림 간격과 목록 바뀜 알림 수, `switch`: 에이전트를 차례로 누르고 상태 알림을 보낼 때 가장 긴 멈춤
- 대화창 글자 입력은 xterm에 맡기지 않는다 (`AgentTerminal.tsx`의 `handleTextInput`). 이 WebKit에서 macOS 한글 입력기는
  조합 이벤트 없이 앞 글자를 바꿔 끼우는데 (`insertText "ㅁ"` → `insertReplacementText "뮤"`), xterm은 바꿔 끼우기를 버려서
  모음과 받침이 사라졌다. 숨은 입력칸의 글을 앞과 비교해서 지우개(DEL) + 새 글로 보낸다. 글자를 만드는 키는 xterm이 손대지 않는다.
- herdr는 터미널 하나에 attach를 하나만 받는다 ("already has an attached client"). 대화창 화면은 하나만 두고 에이전트를 바꾸면 attach만 갈아 끼운다.
- 에이전트 목록 순서는 상태와 상관없이 고정한다. 상태 순으로 줄을 세우면 상태가 바뀔 때마다 줄이 움직여서 버벅여 보였다.
- git을 다시 읽는 것(바뀐 파일, 파일 목록, 깃 그래프)은 그 저장소에서 일하는 에이전트의 상태가 바뀔 때만, 1.5초에 한 번으로 모아서 한다.
  큰 저장소(Sun-Onboarding)는 한 번에 바뀐 파일 70ms, 깃 그래프 600개 130ms, 파일 목록 40ms가 든다.
  뒤에서 도는 일의 비용: `GGL_COST_REPO=<저장소> cargo test --release measures_background_costs -- --ignored --nocapture`
- 앱: `cd office-tauri && npx tauri build --bundles app` → `src-tauri/target/release/bundle/macos/ggl office.app`
- 클래스 이름을 상태나 색 이름으로 지을 때는 앞말을 붙인다 (`t-shell`). `.shell` 같은 이름이 다른 규칙과 겹쳐서
  그래프 이름표가 화면 높이만큼 커진 적이 있다 (가짜 데이터에는 안 나오고 실제 앱에서만 나왔다).
- 움직임은 CSS 애니메이션 말고 `ticker.ts`의 타이머 하나로 한꺼번에 옮긴다 (창이 앞이면 초당 8번, 뒤면 그 1/3, 가리면 멈춤).
  이 WebKit은 CSS 애니메이션도 초당 60번 스타일과 레이어를 다시 계산해서 점 몇 개에 CPU를 20% 넘게 썼다.
  한 번 옮길 때마다 창 전체(대화창까지)를 다시 합성하므로, 초당 12번에 대화창까지 열면 15% 가까이 썼다.
- 상태 색은 herdr와 같다 (herdr 소스 `src/client/shell.rs`의 `status_color`): 일함 노랑, 허락 빨강, 끝남 청록,
  쉼 초록 빈 동그라미, 모름 회색. 밝은 테마는 catppuccin latte, 어두운 테마는 mocha 값 (`app.css`의 `--st-*`).
- 2026-12-01 기준 (밝은 테마, 한 화면): 앱 4.3MB, 메모리 약 105MB (앱 26 + 웹뷰 79), 60초 평균 CPU 0.3%
- 편집기를 넣은 뒤: 앱 4.7MB. 사무실만 볼 때 약 103MB (편집기 코드는 처음 열 때만 읽는다).
  Sun-Onboarding의 Dart 파일을 열면 웹뷰 +39MB, Dart 언어 서버 0.7~1.0GB (처음 분석 약 15초, 그 뒤 자동완성 0.1~0.9초).
  가만히 있을 때 앱 0.0%, Dart 서버 0.1%.
- 2026-12-02 편집기 바탕으로 바꾼 뒤: 앱 4.86MB. 대화 기록 읽기는 처음 6ms, 그 뒤 0.4ms (release).
- 2026-12-02 대화창을 넣은 뒤: 앱 4.99MB (xterm.js 290KB는 에이전트 탭을 처음 열 때만 읽는다), attach 프로세스 하나 약 10MB.
  CPU 합 (앱 + WebKit, 30초): 창이 뒤에 있을 때 0.5%. 앞에 있고 일하는 에이전트가 있으면 맥박 때문에 1~3%.
  쉬는 에이전트 탭 약 2%. 계속 바쁜 에이전트 탭 (그래프 + 대화창) 약 8% (대부분 대화창 그리기).
- 2026-12-02 입력 고친 뒤 (자가 시험): 친 글자가 화면에 나오기까지 중간 24ms · 최대 62ms (전에는 56 · 160ms).
  에이전트를 바꿀 때 가장 긴 멈춤 20~29ms, 대화창 글자 약 63ms (전에는 40~113ms, 100~450ms).
  가만히 있거나 상태 알림이 올 때 그림 간격 최대 20~30ms (끊김 없음).

## 규칙

- 화면 글자와 주석은 한국어. 커밋 메시지는 영어 명령문 한 줄 (예: `Add quick open (⌘P) to find files by fuzzy name`).
- rustfmt와 clippy는 설치돼 있지 않다. 손으로 약 120칸에 맞춘다.
- 가만히 있을 때 CPU 0%를 지킨다. 계속 다시 그리지 말고, 바뀌었을 때만 `request_repaint`한다.
- 의존성을 더하거나 큰 기능을 넣기 전에 바이너리 크기와 메모리가 얼마나 느는지 재고 적는다. 기준값은 아래 표.
- 사용자에게 보이는 동작이 바뀌면 README의 사용법과 단축키 표도 고친다.

## 확인

- 테스트: `cargo test`
- 화면 확인: `cargo build --features screenshot` 다음 `GGL_SHOT=out.png ./target/debug/ggl <저장소>`. 옵션은 `src/devshot.rs` 맨 위.
- 실제 앱: `./bundle.sh --install` (release + LTO, 몇 분 걸림) → `~/Applications/ggl.app`. 떠 있는 ggl은 다시 켜야 새 버전이 된다.

## 성능 기준값

2026-12-01, 나무 기능을 뺀 뒤. 큰 기능을 넣으면 같은 방법으로 다시 재서 비교한다.
메모리는 Activity Monitor와 같은 값인 `footprint <pid>`로, 켜고 10~20초 뒤에 잰다 (RSS는 macOS가 압축해서 흔들린다).
캡처 모드(`GGL_SHOT`)는 기다리는 동안 계속 다시 그려서 CPU를 8~20% 쓰니, CPU는 일반 실행으로 잰다.

| 측정 | 값 |
|---|---|
| 바이너리 크기 (release + LTO) | 8.7MB (8,672,320바이트) |
| 메모리, ggl 저장소 (커밋 16개), 파일 트리 켬 | 59MB (RSS 77MB) |
| 메모리, Sun-Onboarding (커밋 1,793개, 파일 3,444개), 파일 트리 켬 | 약 72MB. 캡처 모드에서 ggl 저장소보다 13MB 더 써서 (80MB 대 67MB) 그만큼 더한 추정값 |
| 메모리, 몇 시간 켜 둔 Sun-Onboarding 창 | 132MB |
| 가만히 있을 때 CPU | 0% (ggl 저장소, 일반 실행) |
