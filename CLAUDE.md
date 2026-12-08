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

## office-tauri = Skein (편집기 + 에이전트 모니터, Tauri + React)

egui 앱과 따로 빌드한다. 편집기가 바탕이고, 왼쪽 패널에 herdr 에이전트 목록, 가운데 탭에 파일 · 에이전트(상태 그래프 + 대화창) · 깃 그래프.
에이전트는 herdr 소켓에서, 하는 일은 Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`, 도우미는 `<세션>/subagents/`)에서 읽는다.
앱 이름은 Skein이다 (2026-12-08 ggl office에서 바꿈: 번들 식별자 `com.neatkyu.skein`, 실행 파일 `skein`, 아이콘은 그대로).
처음 켤 때 예전 식별자(`com.neatkyu.ggl.office`)의 웹뷰 저장소와 퇴근 명부를 새 자리로 복사해 온다 (`main.rs`의 `carry_over_old_name`).
저장 키(localStorage `ggl.*`), 환경 변수(`GGL_*`), 폴더 이름(`office-tauri`)은 예전 이름 그대로 둔다.

| 바꾸려는 것 | 먼저 읽을 파일 |
|---|---|
| herdr에 묻고 보내는 것 (목록, 구독, 키, 화면, 시작), herdr에서 보기 (herdr를 띄운 터미널 앱을 앞으로) | `office-tauri/src-tauri/src/herdr.rs` |
| 에이전트 대화창: `herdr terminal attach <창의 터미널 id>`를 가짜 터미널(PTY)에서 돌려 화면으로 보낸다. 에이전트가 끝나도 끊기지 않고 그 창의 셸이 보인다. 탭을 닫으면 attach만 끝난다. 대화창이 열려 있으면 창 어디에 파일을 끌어 놓아도 경로를 괄호 붙여넣기로 보낸다 (Claude가 그림을 [Image #N]으로) | `office-tauri/src-tauri/src/term.rs`, `office-tauri/src/AgentTerminal.tsx` (xterm.js + WebGL, 처음 열 때만 불러옴) |
| 에이전트 목록 (도우미를 띄운 팀장, 혼자 일하는 에이전트, 퇴근 명부). Rust 이름은 아직 Office·Room·Desk | `office-tauri/src-tauri/src/office.rs` |
| 에이전트 메모리 | `office-tauri/src-tauri/src/payroll.rs` |
| 퇴근·깨우기·종료 (`~/Library/Application Support/com.neatkyu.skein/sleepers.json`) | `office-tauri/src-tauri/src/sleep.rs` |
| 에이전트가 하는 일 (시킨 일, 답, 도구 사용, 도우미). 대화 기록을 따라 읽는다: 처음엔 끝 4MB, 그 뒤로는 새 줄만 | `office-tauri/src-tauri/src/activity.rs` |
| 바뀐 파일, 깃 그래프, 커밋 내용 (레인 배치는 egui 앱 `src/graph.rs`를 그대로 복사) | `office-tauri/src-tauri/src/git.rs`, `graph.rs` |
| 화면 뼈대 (아이콘 줄, 옆 패널, 탭, 상태 줄, 단축키, 미리보기 주소 값) | `office-tauri/src/App.tsx` |
| 에이전트 목록 (프로젝트 폴더 아래 파일 트리처럼, 끌어서 순서 바꾸기 → localStorage `ggl.agentOrder`), 상태 점, 줄 끝 … 메뉴 | `office-tauri/src/agents.tsx` |
| 에이전트 동그라미 (안쪽 = 종류 공식 아이콘, 링 색 = 상태, 일하면 호가 돈다, 나 필요면 빛이 퍼진다) | `office-tauri/src/agentNode.tsx`, 아이콘은 `brandIcons.tsx` (lobe-icons, MIT) |
| 에이전트 탭 (머리, 그래프 켜고 끄기, 대화창). 그래프는 나 ─ 에이전트 ─ 오른쪽 줄(도우미, 코드·터미널·웹·도구), 주고받는 선은 점선이 흐른다. 에이전트가 끝나 목록에서 빠져도 탭은 그 창의 터미널을 계속 보여 준다 (머리에 "터미널") | `office-tauri/src/AgentGraph.tsx` |
| 사무실 (⌃⇧A, 2026-12-08 에이전트 지도를 바꿈): 글자 칸으로 그린 한 층 평면도 (텍스트 아트 시안 A). 위쪽 띠 = 자료실·휴게실·대표실(@ 나, 결재함, 알림판)·서버실, 복도 아래 부서 방 = 프로젝트. 방은 사람 수만큼만 높고(책상 둘씩 한 줄, 도우미가 와서 모자라면 늘린다) 다음 방은 가장 짧은 세로줄 아래에 쌓는다(벽돌 쌓기: 작은 방 아래 빈자리로 올라온다). 방 둘레는 모두 복도. 자료실·휴게실·서버실·대표실 앞 자리가 다 차면 그 방 문 앞 복도에 두 칸씩 띄워 줄 선다. 탭 하나에 한눈에 들어오게 줄여 그린다: 한 띠에 방을 몇 개 놓을지 여러 폭으로 깔아 보고 덜 줄여도 다 들어가는 폭을 고른다 (55%보다 더 줄여야 하면 스크롤). 도우미를 부른 에이전트 = 팀장, 도우미 = 팀원(입구로 들어와 빈 책상에 앉고 끝나면 팀장에게 보고하고 나간다). 직원은 실제 상태와 지금 쓰는 도구로 걷는다: 웹 = 자료실, 명령 = 서버실, 허락 기다림 = 대표실 앞 줄(!), 끝남 = 결재함에 보고서(≡) 넣고 휴게실, 쉼 = 휴게실. Claude = ✻ (일하면 Claude Code 로딩 글자처럼 돈다), Codex = ◆, 글자 색 = 상태. 누르면 그 에이전트 탭, 두 번 누르면 고정, 마우스를 올리면(직원이나 그 작업대 칸 안 어디든) 그 작업대를 칠하고 이름·상태·하는 일. 벽은 글꼴 대신 선으로 그리고 한글은 2칸 자리에 통째로 그린다. 걷거나 일하는 직원이 있을 때만 다시 그린다(일할 때 초당 6번, 걸을 때 14번, 모두 쉬면 타이머 없음). 움직임을 끄면 걷지 않고 바로 옮긴다. 부서가 생기거나 책상이 모자라면 바닥을 다시 깔고 있던 직원은 제자리로 옮긴다. 끝난 부서의 방은 직원이 다 걸어 나간 뒤에 치운다 | `office-tauri/src/OfficeFloor.tsx` (직원·걷기), `office-tauri/src/officeArt.ts` (바닥·그리기) |
| 설정 탭 (⌘,, 아이콘 줄 톱니): 테마, 움직임(켜기·초당 횟수), 그래프, herdr 봤음 알리기, 목록 순서 초기화, 프로젝트(더하기·빼기), 에이전트 켜기(Claude·Codex 권한 건너뛰기 스위치, 추가 옵션, 칠 명령 미리보기), 대화창 글자 크기·휠 줄 수, 편집기 | `office-tauri/src/SettingsView.tsx`, 값은 `settings.ts` (localStorage `ggl.settings`) |
| 탭 줄 + : 새 터미널 (ggl 안에서 그 폴더의 로그인 셸, `term.rs`의 `Target::Shell`), 새 Claude·Codex (herdr `tab.create` + `agent.start`, herdr 화면은 그대로, 설정의 실행 옵션을 붙인다, 못 띄우면 만든 탭을 지운다) | `office-tauri/src/App.tsx`의 `AddMenu`, `herdr.rs`의 `new_tab` |
| 그래프 공용 부품 (곡선, 곧은 선, 흐르는 점선) | `office-tauri/src/graphParts.tsx` |
| 움직이는 것 (흐르는 점선, 도는 호, 맥박)을 한꺼번에 옮기는 타이머 하나 | `office-tauri/src/ticker.ts` |
| 마우스를 올리면 뜨는 말풍선 (title이 있는 요소면 다 된다) | `office-tauri/src/tips.tsx` |
| 실제 앱 안에서 재는 자가 시험 (대화창 입력, 화면 끊김, 에이전트 바꾸기) | `office-tauri/src/selftest.ts` (`selftest` 값을 줄 때만 불러옴) |
| 파일 종류 아이콘: Material Icon Theme(MIT, devDependency)의 그림. 확장자·파일 이름 → 아이콘 표는 `node scripts/file-icons.mjs`가 그 테마의 연결표에서 쓰는 것만 골라 `src/fileIconMap.ts`로 만든다 (확장자를 더하려면 스크립트의 EXTS·NAMES에 넣고 다시 돌린다. 쓰는 그림만 앱에 들어간다, 122개). 폴더 아이콘은 직접 그린 노란 폴더 | `office-tauri/src/fileIcons.tsx`, `src/fileIconMap.ts`(만든 파일) |
| 깃 그래프 탭 (⌃⇧G), 커밋 내용. 저장소 고르기 = 에이전트가 일하는 곳 + 더한 프로젝트 (localStorage `ggl.projects`). 브랜치 작업 폴더(git worktree, `.claude/worktrees/<브랜치>`)는 프로젝트가 아니라 원래 저장소로 센다 (`files.rs`의 `roots`). 미리보기·자가 시험 주소(`root=`, `selftest=`)로 연 저장소는 `ggl.root`에 남기지 않고, 남은 저장소가 없어졌으면 버린다. 고르기 끝의 "＋ 프로젝트 추가…"나 폴더+ 단추 → macOS 폴더 고르기 창 | `office-tauri/src/GitGraph.tsx`, 창은 `src-tauri/src/pick.rs` (NSOpenPanel) |
| 깃 그래프 안의 비교 칸: 커밋 내용·커밋 안 한 변경의 파일을 누르면 아래에 뜬다. 나란히(전 | 후, @codemirror/merge MergeView)·한 칸, 안 바뀐 긴 부분 접기, ⌥↑↓·단추로 바뀐 곳 사이 이동, Esc 닫기, 편집기 탭으로 열기 단추. 커밋이면 첫 부모와, 커밋 안 한 변경이면 HEAD와 비교 (이름 바뀐 파일은 옛 경로에서 읽는다). 비교 칸 안만 스크롤한다 (CodeMirror scrollIntoView는 바깥 화면까지 밀어 올렸다). 바뀐 곳은 밑줄·옆줄 없이 바탕색만 (지운 쪽 빨강, 새 쪽 초록, 바뀐 글자는 진하게). 높이 `ggl.gitDiffHeight`. 깃 그래프 탭은 다른 탭을 보는 동안에도 그대로 두고(`.gg-wrap.off`, visibility만 숨김) 그동안은 다시 읽지 않는다: 돌아오면 고른 커밋·스크롤·비교 칸이 그대로이고, 그사이 바뀐 게 있으면 그때 조용히 읽는다 (고른 커밋은 줄 번호가 아니라 커밋 번호로 기억) | `office-tauri/src/editor/GitDiff.tsx` |
| 깃 그래프에서 저장소 바꾸기 (egui `src/ops.rs`와 같은 규칙): 머리의 리모트 새로고침·풀·푸시(받을·올릴 커밋 수), 커밋·브랜치 라벨 더블클릭 = 체크아웃, 오른쪽 클릭 = 체크아웃·머지·체리픽·풀·푸시·태그 만들기/푸시·이름 복사, 멈춘 머지·체리픽 띠와 취소. 기록을 바꾸는 작업은 확인 창(칠 git 명령)으로 묻고, 그 저장소에 에이전트가 있으면 체크아웃처럼 파일을 바꾸는 작업도 묻는다. 강제 푸시·리셋은 없다 | `office-tauri/src-tauri/src/ops.rs`, 화면 `office-tauri/src/gitOps.tsx` |
| 파일 목록, ⌘P. ⌘P 점수는 `fuzzy.ts`: 친 글자를 맞출 수 있는 자리 가운데 가장 좋은 것을 고른다 (fzf처럼 동적 계획법, 단어 첫 글자·이어서·파일 이름 안이 높다). 이름이 통째로 같음(확장자 빼고도) > 이름이 그 글자로 시작 > 이름 안에서 맞음 > 경로에서 맞음, 같으면 짧은 경로. `/`를 넣으면 경로로 찾는다. 맞은 글자는 목록에서 칠한다. 앞에서부터 처음 보이는 글자에 맞추던 때는 `login_event.dart`를 다 쳐도 l·o가 `lib/presentation`에 잡혀 5등이었다 | `office-tauri/src/files.tsx`, `office-tauri/src/fuzzy.ts` |
| 앱 아이콘과 왼쪽 위 로고 (꼬글꼬글 매듭: 밝게 = 파랑 바탕 흰 매듭 `logo.svg`, 어둡게 = 남색 바탕 빛나는 매듭 `logo-dark.svg`, 그림은 `python3 scripts/make-logo.py`가 수식으로 만든다). 왼쪽 위 로고는 ggl 테마를 따른다. 아이콘 파일은 `cd office-tauri && sh scripts/make-icon.sh`로 다시 만든다 (헤드리스 Chrome으로 macOS 여백·그림자를 더해 찍고 `tauri icon`, 다크 모드 Dock 그림 `icons/dock-dark.png`도). Dock 아이콘은 macOS가 다크 모드면 켜져 있는 동안 `dock-dark.png`로 바꿔 끼운다 (Finder·Launchpad·꺼져 있을 때의 Dock은 밝은 것) | `office-tauri/scripts/make-logo.py`, `office-tauri/src-tauri/src/dock.rs` |
| 칸 나누기 손잡이 (끌기·두 번 눌러 처음 크기·고른 뒤 ←→/↑↓): 옆 패널 너비 `ggl.sideWidth`, 깃 그래프 커밋 내용 칸 `ggl.gitDetailWidth`, 에이전트 탭 그래프 높이 `ggl.agentGraphHeight`(없으면 내용에 맞춤), 마크다운 나란히 보기의 미리보기 % `ggl.previewPercent`. 깃 그래프 목록이 좁아지면 작성자·시각 칸을 뺀다(container query) | `office-tauri/src/split.tsx` |
| 읽는 중 표시: `Loading`(0.2초 뒤에 보이는 고리 + 글), `IconButton busy`(아이콘 대신 도는 고리), `useShowBusy`(누른 새로 읽기가 금방 끝나도 0.5초는 돌게). 고리는 CSS transform으로 돌고 움직임을 끄면(`:root.still`) 멈춘다. 뒤에서 저절로 다시 읽을 때는 보이지 않는다 | `office-tauri/src/agents.tsx`, 고리 그림 `icons.tsx`의 `Spinner` |
| 아이콘 (글 대신 아이콘, 뜻은 title). 에이전트 = 로봇, 사무실 = 건물, 그래프 = 도표, 파일 = 겹친 종이(그대로), 파일 찾기 = 문서+돋보기, 퇴근 = Zzz, 깨우기 = 자명종, herdr에서 보기 = 밖으로 여는 화살표, 깃 태그 라벨 = 가격표 (지금 브랜치 라벨 = 가지) | `office-tauri/src/icons.tsx` |
| 색과 모양 (밝은·어두운 테마 토큰은 맨 위) | `office-tauri/src/app.css` |
| 브라우저 미리보기용 가짜 데이터 | `office-tauri/src/mock.ts` (개발 빌드에만 들어감) |
| 편집기 (CodeMirror, 저장, 디스크가 바뀌었을 때, 커밋 보기 탭, 그림 파일 탭, 미리보기 단추·⇧⌘V) | `office-tauri/src/editor/Workspace.tsx` |
| 마크다운·SVG 미리보기 (marked → DOMPurify로 스크립트·이벤트 속성 걷기, 블록마다 원본 줄을 달아 나란히 볼 때 편집기 스크롤 따라가기, 코드 블록은 편집기 문법 색, 저장소 안 그림, 링크: #제목·저장소 안 파일·웹은 기본 브라우저) | `office-tauri/src/editor/Preview.tsx`, 그림 바이트 `read_bytes`·바깥 링크 `open_url`은 `main.rs` |
| 편집기 키, 바뀐 줄 표시, 자동완성 | `office-tauri/src/editor/extensions.ts` |
| 찾기·바꾸기 창 (⌘F, ⌥⌘F): VS Code처럼 오른쪽 위, `3/12` 개수, Aa·ab·.* 토글, 모든 결과 강조 | `office-tauri/src/editor/find.ts` |
| 편집기 테마 (앱 테마와 같은 쪽만 고른다: 어둡게면 어두운 테마만, 밝게면 밝은 테마만. 둘을 따로 기억한다 `ggl.editorTheme.light`·`ggl.editorTheme.dark`, 예전 하나짜리 `ggl.editorTheme`은 맞는 쪽일 때만 이어서 쓴다. 깃 그래프 비교 칸도 같은 테마), 언어별 색칠 (확장자 → 파일 이름(Dockerfile, .gitignore, Cargo.lock …) → 첫 줄 #! 순서, .bak·.example 같은 꼬리는 떼고 본다) | `office-tauri/src/editor/themes.ts`, `office-tauri/src/editor/languages.ts` |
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
  주소 값: `pick=<에이전트 id>`(목록에서 누른 것처럼 에이전트 탭을 연다), `graph=<id>`, `git=1`, `map=1`(사무실), `view=agents|files`,
  `agentGraph=on|off`, `motion=off|always`(always는 창이 뒤에 있어도 움직인다: CPU를 잴 때), (실제 앱에서도 `view=agents|files`),
  `root=<저장소>&edit=<파일>&diff=1&quick=1&ed=<편집기 테마 id>`(앱 테마와 밝기가 다르면 Skein 테마. `quick=<검색어>`면 ⌘P 창에 그 글을 넣고 연다), `find=<글>`(찾기 창, `<글>|<바꿀 글>`이면 바꾸기 줄까지), `md=preview|split|code`(마크다운·SVG를 처음 열 때의 보기), `theme=light|dark`,
  `vanish=<에이전트 id>`(미리보기만: 2.5초 뒤 그 에이전트를 목록에서 빼서 끝난 뒤 터미널 보기를 본다),
  깃 그래프 가짜 작업 `stalled=1`(멈춘 머지 띠), `fail=1`(푸시가 거절된 것처럼), `slow=<ms>`(읽는 명령을 늦게 돌려줘서 읽는 중 고리·막대를 본다), `gdiff=<줄>:<파일 번호>`(그 커밋의 그 파일 비교 칸을 연다).
  화면 밖 창(snap.swift, 뒤에서 켠 앱)은 WebKit이 그림 차례를 늦춰서 CodeMirror가 줄 높이를 못 재고 줄 번호가 어긋나 보일 수 있다. 편집기 화면은 헤드리스 Chrome으로도 본다.
  앱과 같은 WebKit으로 보거나 단추를 눌러 보려면 `scripts/snap.swift` (맨 위에 쓰는 법).
  실제 앱은 `open --env "GGL_OFFICE_OPEN=pick=w1:p1" "…/Skein.app"`로 같은 값을 받고, 창은 `screencapture -l <창 번호>`로 찍는다.
  화면이 잠겨 있거나 창이 가려져 있으면 WebKit이 그리지 않아서 하얗게 찍힌다.
- 사용자 화면을 가리지 않는다: 시험용으로 앱을 켤 때는 `open -g`(뒤에서 켜기)로, 창을 앞으로 가져오는(`activate`) 시험이나 측정은 하지 않는다.
  창이 앞에 있어야만 되는 측정(창 앞에서 CPU 재기, 진짜 키 보내기)은 사용자에게 먼저 묻는다.
- 자가 시험 (사용자 화면을 누르지 않고 실제 앱 안에서 잰다): `open -g --env "GGL_OFFICE_OPEN=<값>&selftest=<종류>&log=<임시 폴더의 파일>" "…/Skein.app"`
  - `type`: 열린 대화창에 글자를 넣고 화면에 나오기까지 (`pick=<버려도 되는 에이전트 창>&agentGraph=off`와 함께)
  - `keys`: 밖에서 진짜 키를 보낼 때 입력기 이벤트 순서와 보낸 글자를 적는다. 키는 ggl 프로세스에만 보낸다
    (`CGEvent.postToPid`, 다른 앱으로 안 감). 이때 ggl이 앞에 있어야 해서 잠깐 앞으로 가져왔다가 iTerm을 돌려 놓는다
  - `jank`: 지금 화면 20초 동안 그림 간격과 목록 바뀜 알림 수, `switch`: 에이전트를 차례로 누르고 상태 알림을 보낼 때 가장 긴 멈춤
  - `drop`: Tauri가 파일을 떨어뜨렸을 때 보내는 알림을 창 왼쪽 위 구석으로 흉내 내서 (`file=<그림 경로>`, `pick=<버려도 되는 Claude 창>`) 입력창에 `[Image #N]`이 들어가는지
  - `order`: 목록 첫 줄을 끌어 둘째 줄 뒤에 놓고, 순서가 바뀌고 저장되는지 본 뒤 원래 순서로 되돌린다
  - `office`: 사무실 탭을 열고 직원 수, 10초 동안 그린 장면 수, 첫 직원을 눌렀을 때 열린 탭을 적는다
  - `shiftenter`: 대화창에 글자 · Shift+Enter · 숫자를 넣고 그려진 입력칸과 커서 줄을 적는다
  - `wheel`: 트랙패드처럼 작은 휠 이벤트 60번(240px)을 보내고 herdr로 나간 휠 신호 수를 센다
  - `newtab`: 탭 줄 + → 새 터미널을 눌러 셸 화면이 오는지 본다. `which=claude|codex`면 새 Claude·Codex (herdr에 진짜 탭이 생기니 시험 뒤 닫는다).
    `bypass=1`은 이번 실행에만 권한 건너뛰기를 켜고 (설정에 남기지 않는다), `exit=1`은 `/exit`로 에이전트를 끄고 머리가 "터미널"이 되는지, 셸에 친 글이 나오는지 본다
  - `gitops`: 깃 그래프(`root=<버려도 되는 저장소>&git=1`)에서 feature 라벨 줄 더블클릭 체크아웃, 오른쪽 클릭 메뉴로 main 체크아웃,
    태그 만들기 창으로 태그 달기를 진짜 git으로 해 본다 (main·feature 브랜치가 있는 임시 저장소를 만들어서)
  - `preview`: 연 마크다운(`root=&edit=`)을 미리보기로 바꿔 블록·코드 색 조각·그림(Blob으로 읽혔는지)·걸러진 스크립트를 세고,
    ⇧⌘V로 글↔미리보기를 오간 뒤 첫 그림 링크를 눌러 그림 탭이 뜨는지 본다
  - `count`: 켠 뒤 14초부터 30초 동안 흐르는 점선을 실제로 민 장면 수 (CPU를 잴 때 정말 움직였는지 확인).
    `fps=<N>`으로 움직임 횟수를 바꿔 잴 수 있다. 창이 가려지면 WebKit이 그리지 않으니 ggl을 맨 앞에 두고 잰다.
- 대화창 글자 입력은 xterm에 맡기지 않는다 (`AgentTerminal.tsx`의 `handleTextInput`). 이 WebKit에서 macOS 한글 입력기는
  조합 이벤트 없이 앞 글자를 바꿔 끼우는데 (`insertText "ㅁ"` → `insertReplacementText "뮤"`), xterm은 바꿔 끼우기를 버려서
  모음과 받침이 사라졌다. 숨은 입력칸의 글을 앞과 비교해서 지우개(DEL) + 새 글로 보낸다. 글자를 만드는 키는 xterm이 손대지 않는다.
- herdr는 터미널 하나에 attach를 하나만 받는다 ("already has an attached client"). 대화창 화면은 하나만 두고 에이전트를 바꾸면 attach만 갈아 끼운다.
- 에이전트 목록 순서는 상태와 상관없이 고정한다. 상태 순으로 줄을 세우면 상태가 바뀔 때마다 줄이 움직여서 버벅여 보였다.
  사용자가 끌어서 바꾼 순서만 따르고, 새 에이전트는 그 묶음 맨 아래에 붙는다 (일을 시켰다고 위로 올라오지 않는다). 지도도 같은 순서.
- herdr의 끝남(done)은 "안 읽음"이다. herdr는 그 창에 포커스가 갈 때만 지우고(`agent.focus` → `mark_active_tab_seen`),
  따로 "봤음" API는 없다 (herdr 0.9.1 소스). 그래서 ggl 창이 앞에 있고 끝난 에이전트 탭을 보고 있으면 `seen` 명령으로
  `agent.focus`를 보낸다. 대신 herdr 화면도 그 창으로 옮겨 간다. 일을 다시 시키면(상태가 idle이 아니게 되면) herdr가 알아서 봤음으로 친다.
- herdr 에이전트 이름(`agent.start`의 name)은 영문 소문자로 시작하고 소문자·숫자·`-`·`_`만, 32자까지다. 아니면 `invalid_agent_name`으로
  거절한다 (한글 탭 이름을 그대로 넘겨서 새 Claude·Codex가 안 열렸다). `herdr.rs`의 `agent_name`이 `claude-<폴더>-<창>`으로 만든다.
- `herdr agent attach`는 에이전트가 떠 있는 창에만 붙는다 (셸만 있으면 `agent_not_found`). 그래서 대화창은 `herdr terminal attach <터미널 id>`로
  붙는다 (`pane.get`의 `terminal_id`). 에이전트가 끝나도 같은 터미널이라 attach가 이어지고 셸이 그대로 보인다.
  새 터미널(탭 줄 +)은 지금도 herdr 창이 아니라 ggl의 셸이다.
- 막 띄운 에이전트는 터미널 제목이 비었거나 띄운 명령 그대로라 (`claude --dangerously-skip-permissions`) "폴더 · Claude"로 부른다 (`office.rs`).
- 대화창 스크롤: xterm은 휠 이벤트 하나에 (얼마나 굴렸든) 휠 신호를 하나만 보내고 herdr는 한 칸에 3줄을 넘겨서 튀었다.
  `AgentTerminal.tsx`의 `smoothWheel`이 쓸어 넘긴 거리를 모아 (설정의 휠 줄 수 × 줄 높이)마다 한 칸씩 보낸다. 화면은 16ms마다 모아 보낸다 (`term.rs` BATCH).
- 앱을 `open -g`로 뒤에서 켜면 WebKit이 타이머를 크게 늦춘다. 자가 시험의 `sleep`이 몇 배 길어지니 결과를 기다릴 때는 기록 파일을 조금씩 확인한다.
- herdr attach에 키를 보낼 때 PTY 크기가 0이면 attach가 바로 끝나 EIO가 난다. 시험 스크립트도 TIOCSWINSZ로 크기를 먼저 준다.
- git을 다시 읽는 것(바뀐 파일, 파일 목록, 깃 그래프)은 그 저장소에서 일하는 에이전트의 상태가 바뀔 때만, 1.5초에 한 번으로 모아서 한다.
  큰 저장소(Sun-Onboarding)는 한 번에 바뀐 파일 70ms, 깃 그래프 600개 130ms, 파일 목록 40ms가 든다.
  뒤에서 도는 일의 비용: `GGL_COST_REPO=<저장소> cargo test --release measures_background_costs -- --ignored --nocapture`
- 앱: `cd office-tauri && npx tauri build --bundles app` → `src-tauri/target/release/bundle/macos/Skein.app`
- 설치 ("다시 깔아줘"): `cd office-tauri && sh scripts/install-app.sh --open` → 빌드해서 `/Applications/Skein.app`에 깔고
  (Finder 응용 프로그램·Launchpad에 보이게), 떠 있던 Skein을 끄고 새 것을 뒤에서 켠다. 빌드 폴더의 앱은 앱 목록에 안 보인다.
- 클래스 이름을 상태나 색 이름으로 지을 때는 앞말을 붙인다 (`t-shell`). `.shell` 같은 이름이 다른 규칙과 겹쳐서
  그래프 이름표가 화면 높이만큼 커진 적이 있다 (가짜 데이터에는 안 나오고 실제 앱에서만 나왔다).
- 움직임은 CSS 애니메이션 말고 `ticker.ts`의 타이머 하나(requestAnimationFrame)로 한꺼번에 옮긴다
  (창이 앞이면 초당 30번, 뒤면 10번, 가리면 멈춤. 초당 8번은 끊겨 보인다고 해서 2026-12-02에 30번으로 올렸다).
  이 WebKit은 CSS 애니메이션도 초당 60번 스타일과 레이어를 다시 계산해서 점 몇 개에 CPU를 20% 넘게 썼다.
  한 번 옮길 때마다 창 전체(대화창까지)를 다시 합성하므로, 초당 12번에 대화창까지 열면 15% 가까이 썼다.
- 상태 색은 herdr와 같다 (herdr 소스 `src/client/shell.rs`의 `status_color`): 일함 노랑, 허락 빨강, 끝남 청록, 모름 회색.
  쉼만 herdr의 초록 대신 회색 빈 동그라미 (일하는 중·끝남과 갈리게, 2026-12-02). 일함과 끝남(안 읽음)은 맥박이 뛴다.
  밝은 테마는 catppuccin latte, 어두운 테마는 mocha 값 (`app.css`의 `--st-*`).
- 어두운 테마 바탕은 2026-12-03에 「너무 어둡다, 좀 라이트다크로」 해서 한 단계 밝혔다. 바탕 계열(`--bg`·`--surface`·`--line`·`--*-soft`)만
  OKLab 밝기 +0.07 (바탕 #111214 → #212224, 카드 #1b1c20 → #2c2d31), 글자·강조색은 그대로. `--muted`는 글자 대비 4.5를 지키게 조금 올렸다.
  대화창 바탕(`AgentTerminal.tsx`의 `DARK`)과 편집기 「Skein 어둡게」(`editor/themes.ts`)도 같이 맞춘다.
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
- 2026-12-02 그래프 점의 초당 횟수별 CPU (계속 바쁜 에이전트 탭, 그래프 끔 기준 9~12%에 더해지는 값, 점 2개):
  초당 8번 +0~1%, 15번 +2.5%, 30번 +7%, 60번(실제 50번) +9%. 대부분 WebContent와 앱(레이어 반영) 몫.
- 2026-12-02 프로젝트 추가·찾기 창·실행 옵션을 넣은 뒤: 앱 바이너리 5.14MB (+49KB). 폴더 고르기 창은 tauri-plugin-dialog 대신
  Tauri가 이미 쓰는 objc2-app-kit의 NSOpenPanel을 직접 불러서 (dialog 플러그인은 fs 플러그인까지 딸려 온다) 거의 늘지 않았다.
- 2026-12-03 마크다운 미리보기와 언어·그림 보기를 넣은 뒤: 앱 바이너리 5.24MB (+약 100KB). 대부분 marked와 DOMPurify(줄여서 약 60KB)이고,
  marked·DOMPurify는 편집기 묶음(처음 파일을 열 때 불러옴)에, 언어 꾸러미는 그 언어 파일을 처음 열 때 불러와서 앱 첫 화면은 그대로다.
- 2026-12-03 앱 아이콘을 매듭 그림으로 바꾼 뒤: 앱 바이너리 +약 190KB (그 사이 다른 작업까지 합쳐 약 5.58MB. 설치된 빌드 5.77MB에서
  Dock 그림 크기 차이만 바꿔 셈). 다크 모드 Dock 그림 `icons/dock-dark.png`(512px, 150KB)는 압축 없이 들어가고, 로고 SVG 두 개
  (372KB·480KB)는 Tauri가 brotli로 줄여 넣어 약 40KB. 1024px로 찍으면 336KB라 512px로 줄였다 (Dock은 가장 크게 키워도 256px).
  Dock 그림은 macOS가 다크 모드일 때만 읽는다.

## 규칙

- 화면 글자와 주석은 한국어. 커밋 메시지도 한국어: 제목 한 줄 (무엇을 바꿨나), 빈 줄, 본문에 자세히 (원인, 바꾼 것, 확인한 것).
  예전 커밋은 영어 한 줄이다.
- rustfmt와 clippy는 설치돼 있지 않다. 손으로 약 120칸에 맞춘다.
- 가만히 있을 때 CPU 0%를 지킨다. 계속 다시 그리지 말고, 바뀌었을 때만 `request_repaint`한다.
- 의존성을 더하거나 큰 기능을 넣기 전에 바이너리 크기와 메모리가 얼마나 느는지 재고 적는다. 기준값은 아래 표.
- 사용자에게 보이는 동작이 바뀌면 README의 사용법과 단축키 표도 고친다.

## 확인

- 테스트: `cargo test`
- 화면 확인: `cargo build --features screenshot` 다음 `GGL_SHOT=out.png ./target/debug/ggl <저장소>`. 옵션은 `src/devshot.rs` 맨 위.
- 실제 앱: `./bundle.sh --install` (release + LTO, 몇 분 걸림) → `/Applications/ggl.app` (쓸 수 없으면 `~/Applications`). 떠 있는 ggl은 다시 켜야 새 버전이 된다.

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
