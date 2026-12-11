# ggl

macOS용 가벼운 git 앱 (Rust, eframe/egui 0.36). 커밋 그래프, 파일 트리, VS Code처럼 고치는 편집기가 있다.
방향: 가벼운 egui 본체 + 언어 서버는 필요할 때만 켬. 터미널과 에이전트는 이제 Skein(아래 office-tauri)의 키퍼가 맡는다 (herdr는 2026-12-09에 뗐다).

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
| 빌드, 설치, 배포 | `bundle.sh` | `install.sh` |

## office-tauri = Skein (편집기 + 에이전트 모니터, Tauri + React)

egui 앱과 따로 빌드한다. 편집기가 바탕이고, 왼쪽 패널에 에이전트 목록, 가운데 탭에 파일 · 에이전트(대화창) · 깃 그래프.
에이전트는 키퍼(`keep.rs`)가 띄운 것만 보인다 (herdr는 2026-12-09에 완전히 뗐다). 에이전트는 키퍼 소켓에서, 하는 일은 Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`, 도우미는 `<세션>/subagents/`)에서 읽는다.
앱 이름은 Skein이다 (2026-12-08 ggl office에서 바꿈: 번들 식별자 `com.neatkyu.skein`, 실행 파일 `skein`, 아이콘은 그대로).
예전 식별자(`com.neatkyu.ggl.office`)의 웹뷰 저장소와 퇴근 명부는 2026-12-08에 새 자리로 옮겼다 (옮기던 코드는 2026-12-10에 뺐다).
저장 키(localStorage `ggl.*`), 환경 변수(`GGL_*`), 폴더 이름(`office-tauri`)은 예전 이름 그대로 둔다.
저장소 폴더는 2026-12-10에 `~/gitgraph-lite`에서 `~/skein`으로 바꿨다 (GitHub 저장소 이름 `ggl`은 그대로). 예전 경로는 그 전 대화 기록·Codex 기록·키퍼 기록에 남아 있다.

### 용어 (2026-12-10 정함)

주석·화면 문구·문서·답에서 이 말을 쓴다. 큰 틀은 회사 비유이고, 구조는 개발 용어다. 예전 이름은 커밋·대화 기록과 아래 "아직 남은 곳"에 남아 있다.

| 말 | 뜻 | 코드 | 예전 이름 |
|---|---|---|---|
| 키퍼 | Skein을 꺼도 에이전트를 붙잡는 상주 프로세스 (`skein keep`). 출력을 읽어 상태를 정하고 클라이언트에 흘려 준다. 그리지는 않는다 | `keep.rs` | |
| 홀더 | 자리마다 하나씩 떠서 그 자리의 PTY(가짜 터미널)를 쥐는 작은 프로세스. 화면 해석 없이 최근 출력만 쥔다. 키퍼가 바뀌거나 죽어도 에이전트가 산다 | `skein-hold`, `hold_proto.rs` | |
| 자리 | 키퍼가 들고 있는 자리 기록 하나: 번호(`k1`), 종류·폴더·대화 번호, 화면 기억, 상태, 홀더로 가는 줄. 진짜 터미널이 아니다. 퇴근·복구해도 번호는 그대로 | `Slot` (`keep.rs`) | 창 (`Pane`) |
| 창 | Skein 앱 창만. 에이전트 탭의 대화창, 확인 창, Claude의 고르는 창은 그대로 창 | | |
| 클라이언트 | 키퍼에 붙어 화면을 그리는 쪽: Skein 앱, 폰 앱, (나중) `skein attach`. 여럿이 동시에 붙을 수 있다 | | |
| 브리지 | Skein 앱 안에서 폰을 키퍼에 이어 주는 부분. 기본 꺼짐, QR로 등록한 폰만, 종단 간 암호화 | `mobile.rs` | 연결 다리 |
| 키퍼 프로토콜 | 클라이언트가 `keep.sock`으로 키퍼와 말하는 명령 모음 (`hello`·`list`·`watch`·`attach`·`screen`·`seen`·`spawn`·`kill`·`write`, 판 `VERSION`) | `keep.rs` | |
| 지켜보기 · 붙기 | 모든 자리의 목록·상태 알림 받기(`watch`) / 자리 하나의 화면 받고 입력 보내기(`attach`) | | |
| 상태 규칙 | 에이전트 종류마다 화면·제목으로 일함·허락·쉼을 정하는 규칙 | `agent-rules/`, `detect.rs` | 규칙 파일 |
| 팀장 · 팀원 | 팀원을 부른 에이전트 / Claude가 Task로 띄운 하위 에이전트. 팀원이 없으면 그냥 에이전트 | `helper`, `Room` | 에이전트 · 도우미 |
| 하청 | 에이전트가 뒤에 돌려 둔 명령·Monitor. Monitor 하청 이름표는 "모니터" | `sub` | |
| 프로젝트 | 같은 폴더의 에이전트 묶음. 사무실 그림에서만 부서 방 | | |
| 터미널 | 에이전트 없이 셸만 도는 자리 | `kind = "shell"` | |
| 띄우기 · 퇴근 · 깨우기 · 종료 | 새로 띄움 / 쉬는 Claude를 Ctrl+C로 내림 / 같은 대화로 같은 자리에 다시 / 아주 끝냄 | `sleep.rs` | |
| 복구 | 맥을 다시 켰거나 키퍼가 죽은 뒤, 기록(`slots.json`)을 보고 자리들을 같은 번호·같은 대화로 다시 띄움 | `keep.rs` | 되살리기 |
| 일하는 중 · 허락 기다림 · 안 읽음 · 쉬는 중 | 상태 `working` · `blocked` · `done`(끝냈는데 아직 안 봄, 보면 쉬는 중) · `idle` | `STATUS_TEXT` | 안 읽음은 "끝남 · 보고 있음" |
| 보고함 | 사무실 대표실에서 안 읽음 보고서를 넣는 곳 | `officeArt.ts` | 결재함 |

2026-12-10 홀더 커밋 뒤에 바꿨다: `keep.rs`·`main.rs`·홀더의 주석, 아래 표, 코드 `Pane` → `Slot`, 복구 기록 `panes.json` → `slots.json` (새 파일이 없으면 옛 파일을 읽고, 새로 쓰면 옛 파일은 지운다), 키퍼 프로토콜 `list` 답의 `panes` → `slots` (판 4까지의 Skein이 읽게 옛 이름 `panes`도 같이 보내고, 클라이언트는 `slots`가 없으면 `panes`를 읽는다). 그대로 둔 것: 에이전트에 주는 환경 변수 `SKEIN_PANE` (떠 있는 에이전트의 훅이 읽는 바깥 이름, `GGL_*`처럼), 앱 화면 쪽의 `pane` (Tauri 명령 인자, 화면 타입, 퇴근 명부 `sleepers.json`), 폰 연결의 `panes` 메시지 (깔린 폰 앱이 읽는다). 아래 표의 사무실 말(도우미·결재함·끝남)은 아직 예전 이름이다.

| 바꾸려는 것 | 먼저 읽을 파일 |
|---|---|
| 키퍼 (keep, 2026-12-08 herdr 대체 1단계): Skein을 꺼도 에이전트가 계속 돌게 에이전트 터미널(PTY)을 붙잡는 따로 떠 있는 프로세스. 판 4(2026-12-10)부터 PTY는 자리마다 뜨는 홀더가 쥐고 키퍼는 홀더에 붙는다 (아래 홀더 줄). 같은 실행 파일을 `skein keep`으로 띄운다 (처음 필요할 때 `ensure`, setsid라 앱을 꺼도 남는다, 잠금 파일로 하나만, 자리도 지켜보는 Skein도 없으면 10분 뒤 스스로 끝). 소켓 `<앱 데이터 폴더>/keep.sock`에 연결 하나당 JSON 한 줄 요청·답, 붙기(attach)만 그 뒤로 틀 [종류 1바이트][길이 4바이트][내용]. 자리 id는 `k1`처럼 (`is_keep`). 에이전트는 로그인 셸 안에서 띄우고(`zsh -l -i -c '<에이전트>; exec zsh -l'`) 끝나면 셸이 남는다. Claude는 `--session-id`를 정해 줘서 띄우자마자 대화 기록을 찾는다. 화면은 자리마다 vt100 해석기가 기억해서 다시 붙으면 지금 화면(셸이면 위로 넘어간 500줄도)과 입력 방식을 보낸다 (Claude·Codex는 대체 화면 + 마우스를 쓰고 크기가 바뀌면 다 다시 그린다). 터미널에 묻는 말(DA1·DA2, 커서 위치 6n·?6n, OSC 10·11 색)은 키퍼가 답하고 대화창 xterm은 답하지 않는다 (`AgentTerminal.tsx`의 `muteQueries`, 둘 다 답하면 입력칸에 `^[[12;1R`이 들어간다). 아무도 붙지 않아도 Claude 1.4초·Codex 1초에 첫 화면까지 뜬다. 상태(2단계): 화면이 바뀐 자리를 0.25초마다 터미널 제목과 화면 아래쪽으로 매긴다 (`detect.rs`, herdr 감지 규칙 Apache-2.0을 줄여 옮김: Claude 제목 앞 점자·반원 = 일함, ✳ = 쉼, "esc to interrupt"·돌아가는 줄 = 일함, "Do you want to proceed?"·고르는 창 = 허락. Codex 제목 점자 = 일함, "Action Required"·"allow command?"·시작 창 = 허락, 시간이 가는 줄 = 일함). 사람이 Enter로 시킨 일을 하다 쉬면 끝남 (Codex는 켤 때도 잠깐 일하는 표시를 띄워서 Enter 없이는 끝남으로 치지 않는다), Skein에서 보면 `seen`으로 쉼. Claude는 키퍼 폴더의 `claude-settings.json`을 `--settings`로 붙여 SessionStart 훅(`claude-hook.sh`, nc로 소켓에 두 줄)이 `/clear`·이어 하기로 바뀐 대화 번호를 알린다. 사용자 설정의 훅은 그대로 돈다. Codex 제목 `⠋ 할 일 | 폴더`는 할 일만 목록 제목으로. 3단계: 퇴근 = Ctrl+C로 내리고 자리까지 닫는다 (목록에 안 보이는 셸이 쌓이지 않게), 깨우기 = 같은 자리 번호(`spawn`의 `id`)로 같은 대화(`session`: Claude `--resume`, Codex `resume <번호>`)와 처음 실행 옵션(`args`, 키퍼가 붙인 대화 번호·`--settings`는 뺀 것)으로 다시 띄워서 열려 있던 탭이 이어진다 (대화창은 `alive`가 다시 참이 되면 다시 붙는다). 퇴근 명부에서 폴더(`Sleeper.cwd`)를 모르는 것(예전 herdr 창에서 퇴근한 것)은 깨울 수 없어서 보이지 않는다. 복구: 자리가 생기거나 끝나거나 에이전트가 뜨거나 나가거나 대화 번호가 바뀌면 `<앱 데이터 폴더>/slots.json`에 적는다 (2026-12-10 전에는 `panes.json`) (끝나거나 나간 것은 3초 뒤에: 로그아웃처럼 에이전트가 키퍼보다 먼저 꺼져도 "떠 있었다"가 남게). 키퍼가 새로 뜰 때 남은 기록에서 에이전트가 떠 있던 자리를 같은 번호·대화·옵션으로 다시 띄운다(`revive`). Skein은 켤 때, 그리고 켜져 있는 동안 키퍼가 죽으면 (지켜보기가 끊기면) 키퍼가 없는데 기록이 있을 때 키퍼를 띄운다(`revive_if_needed`, 맥을 다시 켰을 때·키퍼가 죽었을 때. 키퍼를 새 판으로 바꿀 때도 끄기만 하면 된다). 판 3까지는 키퍼가 죽으면 그 안의 에이전트도 같이 꺼졌다(PTY가 닫혀 SIGHUP). 판 4부터는 홀더 안에서 살고 새 키퍼가 이어 받는다(`adopt`). Codex 대화 번호는 훅이 없어서 한 차례가 끝날 때마다 `~/.codex/sessions/년/월/일/rollout-*.jsonl` 첫 줄(session_meta의 id·cwd)에서 이 자리 폴더, 이 자리를 띄운 뒤, 다른 자리가 안 쓰는 것 가운데 가장 최근 것으로 맞춘다. herdr에서 옮기기(줄 메뉴 "Skein으로 옮기기")는 herdr 에이전트를 다 옮긴 뒤 2026-12-08에 뺐다 (「필요없어졌으니까」). 판(`VERSION`, 지금 4): 말하는 법이 바뀌면 올린다. 판 3까지의 키퍼가 떠 있으면 안에 도는 에이전트가 없을 때만 끄고 새 판을 띄운다(`ensure`), 도는 에이전트가 있으면 그대로 두고 같은 대화로 이어서 열기(깨우기)만 막는다(`ensure_resumable`). 판 4부터는 판이 오르거나 Skein 실행 파일이 떠 있는 키퍼보다 새 빌드면(고친 시각, `hello`의 `build`) 바로 바꾼다 (`needs_swap`, 새로 깐 Skein이 켜질 때 `revive_if_needed`도): 물러나라(`retire`) → 새 키퍼가 홀더를 이어 받는다. 새것일 때만 바꿔서 예전 빌드의 Skein(시험용 빌드)이 되돌리지 않는다. 목록에는 에이전트가 앞에 떠 있는 자리만 | `office-tauri/src-tauri/src/keep.rs`, 상태 규칙 `office-tauri/src-tauri/src/detect.rs`, 퇴근·깨우기 `office-tauri/src-tauri/src/sleep.rs` |
| Claude 계정 전환 (4단계, herdr의 claude-account 플러그인 대신): 상태 줄에 지금 계정과 전체 주간 사용량(90% 넘으면 빨강, 2026-12-10까지는 가장 많이 쓴 한도라 「Fable 주간」 같은 모델별 주간이 보였다. 오른쪽 ↻ = 창을 열지 않고 사용량만 새로 보기), 누르면 계정 창(계정마다 5시간·주간·모델별 주간 막대와 리셋까지 남은 시간, 바꾸기, 만료·끊긴 로그인 안내). 본체는 그대로 `ccsw`(`~/dev/herdr-claude-account`): 목록·사용량은 ccsw가 남긴 파일(`~/.config/herdr/plugins/config/claude-account/profiles|usage`, 지금 계정은 `~/.claude.json`의 oauthAccount)을 읽고, 바꾸기는 `ccsw use <번호>`, 창을 열 때 `ccsw usage --quiet`. Finder에서 켠 앱은 PATH에 jq·`~/.local/bin`이 없어서 로그인 셸에 한 번 물은 PATH로 부른다. ccsw가 없으면 단추를 안 띄운다. ccsw는 herdr를 알림과 예비 기능(세션 다시 띄우기)에만 쓰고 없으면 건너뛴다 | `office-tauri/src-tauri/src/account.rs`, `office-tauri/src/accounts.tsx` |
| herdr 떼어 냄 (2026-12-09, 「이제 없어도 되잖아」): Skein은 herdr를 전혀 보지 않는다. 목록 = 키퍼 자리뿐, 사무실은 키퍼 신호·도우미 기록이 바뀔 때와 1분에 한 번 다시 만든다. 이 맥에는 `herdr` 명령만 남아 있다 (사용자가 남기길 원함, 설정·훅·서버 없음. Skein과 상관없다). 2026-12-08 18:34에 herdr를 지웠고 (백업 `~/.local/share/skein/herdr-backup-20261208-183449`), 2026-12-09 공식 설치 스크립트로 `herdr`만 다시 넣었다(0.9.5). 다 끝난 뒤 2026-12-10에 남은 것도 치웠다: 지우기 스크립트 `scripts/remove-herdr.sh`, egui 앱의 herdr 플러그인(`herdr/`), 예전 이름(ggl office)의 저장소를 새 식별자로 옮기던 `carry_over_old_name`, 폴더를 모르는 (예전 herdr 창에서 퇴근한) 직원을 명부에서 빼던 걸러내기. ccsw 계정 정보는 `~/.config/herdr/plugins/config/claude-account`에 그대로 있다 | `office-tauri/src-tauri/src/office.rs` |
| 에이전트 대화창: 키퍼 자리(`k3`)에 PTY 없이 키퍼 소켓으로 바로 붙는다 (`Target::Keep`, 화면 테마를 넘겨서 에이전트가 바탕 색을 물으면 그 색으로). 키퍼를 못 쓸 때의 새 터미널만 Skein 안의 PTY 셸(`Target::Shell`). 에이전트가 끝나도 끊기지 않고 그 자리의 셸이 보인다. 탭을 닫으면 붙은 것만 끊는다. 끌어 놓기 (`drops.ts`, 2026-12-11 「사진을 끌어오면 새로운 탭에서 사진이 열리게」): 대화창 화면(`.agt-screen`) 위에 놓은 파일만 경로를 괄호 붙여넣기로 보낸다 (Claude가 그림을 [Image #N]으로), 그 밖(탭 줄·편집기·옆 패널·사무실)에 놓으면 App이 `shown_files`로 저장소·폴더를 찾아 새 탭으로 연다 (폴더는 빼고 알린다). 끄는 동안 대화창 위면 「놓으면 대화에 붙여요」, 밖이면 탭 줄의 새 탭이 생길 자리(지금 탭 바로 뒤, 고른 탭이 없으면 맨 끝: `addTab`과 같은 자리)에 점선 유령 탭 「<파일 이름> 놓으면 새 탭에서 열어요」 (`DropGhost`, 2026-12-11 「제일 상단 탭에」: 처음엔 화면 위쪽 가운데에 떠 있는 안내였다). 그 전에는 대화창이 열려 있으면 창 어디에 놓아도 붙였다 (2026-12-08, 자리 비교가 「가운데쯤만 됐다」). 놓은 자리: macOS wry가 점(= CSS px) 단위로 웹뷰 왼쪽 위에서 잰 값(`drag_drop.rs`의 `frame.height - dl.y`)을 Tauri가 이름만 PhysicalPosition으로 그대로 넘겨서 devicePixelRatio로 나누지 않는다. 미리보기에서는 `__gglDrop("drop", [경로], x, y)`. 링크 (2026-12-08, 터미널 탭도 같다): ⌘를 누른 채 주소에 올리면 밑줄·손가락, ⌘+클릭 = 기본 브라우저(`open_url`). 그 클릭은 에이전트에 보내지 않고(창 쪽에서 먼저 잡는다), ⌘ 없는 클릭은 전처럼 에이전트로 간다. 키퍼 에이전트는 터미널을 몰라 OSC 8 링크를 안 달아서 화면 글에서 http(s) 주소를 찾는다 (영문 주소 글자까지라 붙은 한글 조사는 빠진다). Claude·Codex가 오른쪽 끝에서 끊어 다음 줄에 이어 쓴 긴 주소도 붙여 읽는다: 줄 끝까지 차 있고, 다음 줄이 더 깊이 들여 쓰지 않았고, 이은 길이가 한 줄보다 길 때만 (앱은 한 줄보다 긴 낱말만 끊는다). 파일 경로 (2026-12-10 「이런 대화내용 나와서 cmd+클릭하면 skein에 파일 열리도록」): Claude Code는 경로를 파랑(마크다운 링크면 밑줄까지)으로 칠하기만 하고 OSC 8을 안 달아서, 화면 글에서 `/`가 있거나 영문 확장자로 끝나는 낱말(`:줄[:칸]`까지)을 찾고(`findPaths`, `v1.2`·`app_icon_catalog_files_test`·주소 안은 빼고), 바로 붙은 한글 조사(`README.md에`)는 한글 이름 파일이 없을 때 떼어 본다. 이름에 빈칸이 든 파일(macOS 스크린숏 `~/Desktop/스크린샷 2026-12-10 오후 5.29.43.png`, 2026-12-11 「png파일이나 사진파일은 안열리는거 같은데」: 빈칸에서 끊어 `~/Desktop/스크린샷`만 물었다)은 `/`가 있고 확장자 없이 끝난 경로 뒤로 빈칸(보통·U+00A0·U+202F) 하나씩 낱말을 6개까지 이어 확장자로 끝나는 것을 긴 것부터 묻는다 (앱이 빈칸에서 바꾼 줄도 다음 줄을 빈칸 하나로 이어서). 긴 이름이 링크가 되면 그 안의 낱말(`5.29.43.png`)에는 따로 달지 않는다. Claude 입력칸에 붙인 그림 `[Image #N]`은 기록에 base64로만 남고 경로가 없어서 열 수 없다. 있는 파일인지는 대화창이 `shown_files`(`main.rs`)로 묻는다. 찾는 곳은 앞에서부터: Claude 자리면 대화 기록 끝 256KB에 남은 최근 작업 폴더 4개(기록 줄마다의 `cwd`, Bash에서 `cd`하면 따라간다, 새것부터, `activity.rs`의 `recent_cwds`), 키퍼 자리의 폴더(에이전트 = 띄운 폴더, 셸 = `cd`한 지금 폴더), 폴더마다 저장소 맨 위까지 한 칸씩 올라가며 (`search_dirs`: 하위 프로젝트 기준 경로 `src/App.tsx`), 그래도 없으면 Skein 프로젝트들 가운데 그 경로가 있는 곳이 하나뿐일 때 (둘 이상이면 링크 없음). 처음에는 띄운 폴더만 봐서 홈 폴더에서 띄우고 `~/skein`에서 일하는 Claude가 말한 `office-tauri/src/App.tsx`에 반응이 없었다 (「여기에는 왜 cmd+클릭해도 반응이 없어?」, 프로젝트 목록도 비어 있었다). `~/`·`/`는 그대로, 폴더는 링크가 아니다 (`files.rs`의 `find_shown`). 있는 파일에만 밑줄이 뜨고 ⌘+클릭 = 편집기 탭 (`openFile`, `FileRef.line`이면 그 줄 처음에 커서를 두고 가운데로, `Workspace.tsx`의 `goLine`). 물은 답은 10초 기억한다. 앱이 OSC 8로 단 `file://` 링크도 같은 길로 편집기에 연다. 시험 `node --experimental-strip-types scripts/term-links-test.ts`, Rust `cargo test finds_files_shown`·`reads_recent_working_folders` | `office-tauri/src-tauri/src/term.rs`, `office-tauri/src/AgentTerminal.tsx` (xterm.js + WebGL, 처음 열 때만 불러옴), 링크 `office-tauri/src/termLinks.ts` |
| 에이전트 목록 (도우미를 띄운 팀장, 혼자 일하는 에이전트, 퇴근 명부). Rust 이름은 아직 Office·Room·Desk | `office-tauri/src-tauri/src/office.rs` |
| 에이전트 메모리 | `office-tauri/src-tauri/src/payroll.rs` |
| 퇴근·깨우기·종료 (`~/Library/Application Support/com.neatkyu.skein/sleepers.json`) | `office-tauri/src-tauri/src/sleep.rs` |
| 에이전트가 하는 일 (시킨 일, 답, 도구 사용, 도우미, 뒤에서 도는 일). 대화 기록을 따라 읽는다: 처음엔 끝 4MB, 그 뒤로는 새 줄만. 뒤에서 도는 일(사무실의 하청, 2026-12-08): 뒤로 돌린 명령(`run_in_background`, 시간이 넘어 뒤로 옮겨진 명령)과 Monitor. 결과 글(`Command running in background with ID:`, `… moved to the background (ID:`, `Monitor started (task`)로 시작을, `<task-notification>`의 `<status>`·TaskStop으로 끝을 안다. Claude 화면에서 끄거나 Claude가 꺼지면 기록에 아무것도 안 남아서, 명령은 표준 출력이 `…/tasks/<작업 번호>.output`인 프로세스가 있어야 도는 것으로 친다 (모든 프로세스를 훑어 1ms, 1.5초마다). Monitor의 셸은 출력 파일을 쓰지 않아 기록 + 저절로 끝나는 시각(`timeout_ms`)으로만 본다. 도우미(뒤로 돌린 Agent 포함)는 하청이 아니라 팀원. 사무실 지표 띠용 (2026-12-11): `context` = 마지막 답(본 대화) usage의 입력 + 캐시 읽음 + 캐시 씀 토큰과 그 기록에서 본 마지막 자동 압축 직전 토큰(`compact_boundary`의 preTokens, 처음 읽은 끝부분에 없으면 그 앞 64MB까지 거꾸로 찾는다 `last_compact_before`. 압축 뒤 다음 답까지는 컨텍스트 없음), `ran` = 지난 1시간 Bash (시작·걸린 시간·실패·설명, 400개까지 기억). 시험 `cargo test reads_context_and_commands` | `office-tauri/src-tauri/src/activity.rs` |
| 바뀐 파일, 깃 그래프, 커밋 내용 (레인 배치는 egui 앱 `src/graph.rs`를 그대로 복사) | `office-tauri/src-tauri/src/git.rs`, `graph.rs` |
| 화면 뼈대 (아이콘 줄, 옆 패널, 탭, 상태 줄, 단축키, 미리보기 주소 값). 탭을 고르면(지금 탭이 바뀔 때, 고른 탭을 다시 누를 때) 옆 패널이 따라간다 (2026-12-09 「탭에서 파일을 고르면 사이드에서 파일이 골라지도록」, `followTab`): 파일 탭 = 파일 패널, 그 파일의 저장소로 바꾸고 폴더를 펼쳐 그 줄을 칠하고 보이게 굴린다 (커밋 보기 탭, 프로젝트 밖 파일(끌어 놓은 바탕화면 사진, ⌘+클릭한 ~/Desktop 스크린숏, 2026-12-11 「파일에 없으면 바뀌지않게」)은 그대로). 에이전트 탭 = 에이전트 패널, 그 묶음을 펼치고 그 줄을 칠하고 보이게 (도우미 줄을 골라 뒀으면 그대로). 터미널 탭 = 에이전트 패널의 터미널 줄. 옆 패널을 ⌘B로 접어 뒀으면 펴지 않고, 미리보기 주소에 `view=`를 주면 그 패널을 지킨다. 굴리기는 목록 칸만 (`agents.tsx`의 `revealIn`, scrollIntoView는 바깥 화면까지 민다). 패널이 자주 바뀌니 접어 둔 에이전트 묶음·펼친 폴더는 패널을 바꿨다 돌아와도 그대로 (`folded`·`opened`, 앱을 끄면 잊는다) 나를 기다리는 것(허락·보고 수)은 아이콘 줄의 에이전트 단추 배지 한 곳에만 (허락이 먼저, 말풍선에 둘 다). 상태 줄에는 맥 사정만: 에이전트 메모리(맥 메모리의 4분의 1을 넘으면 주황 `heavy`, 맥 메모리는 `payroll.rs`의 `ram_mb`), 퇴근 수(있을 때만), 브랜치, 계정. 테마는 설정에서만 바꾼다 (2026-12-10 hide처럼 덜어냄: 상태 줄의 일하는 수·허락 수·보고 수, 아이콘 줄의 테마 단추를 뺐다). 사람이 에이전트·터미널 탭을 열면 (옆 패널의 에이전트·도우미·터미널 줄, 탭 줄의 그 탭, 사무실 직원을 누르거나 + 로 새로 띄우면) 대화창 입력칸에 포커스 (2026-12-10 「탭 클릭하고 터미널 또 클릭해야함」: `focusTerm`이 `termFocus`를 늘리고 `AgentTerminal`의 `focusKey`가 바뀌거나 0이 아닌 채로 새로 뜨면 다음 그림에서 `focus()`. 켤 때·`pick=`은 0이라 그대로). 그래서 ⌃Tab은 대화창이 잡지 않는다 (xterm이 Tab으로 바꿔 에이전트에 보내고 이벤트를 막아 탭이 안 넘어갔다. 2026-12-11부터는 앱 단축키를 창에서 먼저 잡아서(`shortcuts.ts`) 바꾼 키도 대화창에 가지 않는다) | `office-tauri/src/App.tsx` |
| 에이전트 목록 (프로젝트 폴더 아래 파일 트리처럼, 끌어서 순서 바꾸기 → localStorage `ggl.agentOrder`), 상태 점, 줄 끝 … 메뉴. 프로젝트 폴더 아이콘은 사무실 팀 색, 말풍선에 팀 이름. 프로젝트 추가 (2026-12-10 「파일 쪽에서만 프로젝트 추가가 가능한데 에이전트 위에 + 버튼」, 「로고와 에이전트 사이에 + 로」): 아이콘 줄 맨 위 로고 아래의 + (`App.tsx`, 파일 패널을 보고 있으면 더한 첫 저장소를 연다. 처음엔 에이전트 패널 머리에 폴더+ 단추로 넣었다가 뺐다. 파일 패널·깃 그래프의 프로젝트 추가(고르기 끝 「＋ 프로젝트 추가…」, 폴더+ 단추)도 「한곳으로 모아줘」로 뺐다. 설정 → 프로젝트의 추가는 2026-12-10에 다시 넣었다) → 폴더 고르기 창(⌘·⇧로 여러 개, `pick_projects`가 저장소 맨 위 폴더로 바꾸고 git 저장소가 아닌 것은 `skipped`로 돌려준다). 프로젝트는 한 목록(`ggl.projects`)이라 파일·깃 그래프·설정 어디서 더해도 같다. 더한 프로젝트는 에이전트가 없어도 폴더로 보이고(「에이전트가 없어요 · 새로 띄우기 · 목록에서 빼기」), 묶음 이름은 `office.rs`의 `project_name`처럼 폴더 이름 (링크는 따라간 실제 폴더: 2026-12-10 `~/gitgraph-lite` → `skein` 링크에서 띄운 에이전트가 gitgraph-lite 묶음으로 따로 보였다). 프로젝트 줄에 마우스를 올리면 끝에 + (`group-add`) = 그 폴더에서 탭 줄 + 메뉴를 연다 (`App.tsx`의 `addFolder`, 아래쪽이면 메뉴를 위로 편다). 그 옆 … (오른쪽 클릭도, `GroupMenu`) = 새 에이전트·터미널, 프로젝트 빼기 (2026-12-10 「프로젝트 제거하는 방법도 있으면 좋겠어」): 목록(`ggl.projects`)에서만 빼고, 에이전트가 일하는 묶음은 에이전트를 끝내야 빠지니 한 번 더 묻는다 (모두 퇴근할 수 있으면 퇴근하고 빼기, 아니면 종료하고 빼기) | `office-tauri/src/agents.tsx` |
| 에이전트 종류 아이콘 `KindMark` (각 회사의 공식 아이콘, 직접 추가한 것은 이름 첫 글자 + 색): 목록, + 메뉴, 처음 켤 때 고르기 | `office-tauri/src/agentNode.tsx`, 아이콘은 `brandIcons.tsx` (lobe-icons, MIT) |
| 에이전트 탭 (머리 한 줄 + 대화창). 머리 = 상태 점(제목 왼쪽, 옆 목록과 같은 `StatusIcon`이라 일함·끝남이면 같은 박자로 맥박, 글은 말풍선. 2026-12-10 「쉬는중 일하는중 제목 왼쪽에, pulse 애니메이션 사이드처럼, 배지로 말고」 전에는 제목 오른쪽의 글자 배지 `.state`)·이름·프로젝트·종류·메모리, 파일 목록·깃 그래프·퇴근 단추. 에이전트가 끝나 터미널만 남은 머리는 그대로 「터미널」 배지. 에이전트가 끝나 목록에서 빠져도 탭은 그 자리의 터미널을 계속 보여 준다 (머리에 "터미널"). 머리 아래에 있던 상태 그래프(나 ─ 에이전트 ─ 도우미·코드·터미널·웹·도구, 흐르는 점선)는 2026-12-10에 뺐다 (「그래프 보기 버튼 쪽은 사용하지 않는다」, 설정도 꺼져 있었다. hide처럼 에이전트 속사정은 사람에게 안 보이게): `AgentGraph.tsx`→`AgentTab.tsx`, `graphParts.tsx`, 그래프에만 쓰던 hide식 동그라미 `AgentNode`, 주소 값 `graph=`·`agentGraph=`, 칸 크기 `ggl.agentGraphHeight`. 에이전트 탭은 이제 활동(대화 기록)을 읽지 않는다 (사무실이 보일 때만 읽는다) | `office-tauri/src/AgentTab.tsx` |
| 사무실 (2026-12-08 에이전트 지도를 바꿈). 고른 탭이 없을 때 오른쪽(가운데) 바탕에 뜬다(사무실 탭은 따로 없다). 에이전트 패널 머리의 사무실 단추(퇴근 단추 왼쪽의 건물 아이콘만, 보는 중이면 칠한다. 2026-12-10 「사무실 버튼 퇴근 아이콘 왼편에 아이콘만」 전에는 제목 옆의 「사무실」 글자 단추)나 ⌃⇧A = 열린 탭은 그대로 두고 고른 탭만 비워서 사무실을 보고, 다시 누르면 보던 탭으로 (옆 패널에 작게 넣은 것은 「사이드바처럼 말고 오른쪽에 크게」라고 해서 뺐다). 빌딩 단면 (2026-12-11 「b빌딩단면으로 사무실을 좀 변경하자」 → 캔버스 「ggl 텍스트 아트 사무실 시안」의 J, 그 전에는 시안 A의 한 층 평면도: 위쪽 띠에 방 넷, 복도 아래 부서 방을 벽돌 쌓기): 맨 위층 = 자료실·휴게실·대표실(@ 나, 보고함, 끝내고 보고한 직원이 기다리는 자리, 그 앞 허락 줄), 그 아래 프로젝트마다 팀 층, 맨 아래 = 서버실. 층 번호(4F…) 대신 팀 이름 (「프로젝트가 사라질 수 있으니까 층 대신에 팀으로」). 층마다 맨 아래 줄(책상 줄이 늘면 줄마다)로만 걷고 왼쪽 승강기(가운데 칸, 탄 직원은 `[✻]`)로 층을 오간다. 입구는 맨 아래 팀 층 오른쪽 벽. 오른쪽 팀별 안내판(`drawBoard`) = 대표실(보고함 · 허락 기다림, 허락을 기다리는 일) · 팀마다 「n/m 일함 · 하청 k」(+ 메모리를 아는 직원이 둘 이상이면 줄 끝에 팀 메모리 합)와 직원 줄(상태 글자 · 번호 · 이름(14칸까지, 좁으면 줄인다) · 하는 일, 서버실에 갔으면 `$ 명령` · 컨텍스트 % · 메모리) · 서버실, 줄을 누르면 그 직원. 컨텍스트·메모리 (2026-12-11 「팀별안내에 메모리랑 컨텍스트 넣어주고 아래쪽에 그래프 다 없애자 필요없다」): 대표실과 첫 팀 사이 빈 줄에 칸 이름, 컨텍스트 %는 70%부터 노랑 · 85%부터 빨강, 메모리(키퍼가 잰 `mem_mb`)는 1GB부터 노랑. 컨텍스트는 `activity.rs`가 대화 기록에서 (`context` = 마지막 답 usage의 입력+캐시 토큰), %는 자동 압축 자리에 견준다 (그 기록의 `compact_boundary` preTokens, 못 봤으면 마지막으로 본 값 `ggl.compactAt`, 그것도 없으면 20만. 이 맥의 Opus는 37만쯤에서 압축했다, `officeStats.ts`). Codex·팀원·하청은 `·`. 아래 지표 띠는 같은 날 뺐다 (`officeStrip.ts`, 한 시간 흐름 막대 · Claude 주간 사용량 게이지 · 직원별 숫자 표 · 그 기록(상태가 바뀐 시각, localStorage `ggl.usageLog`는 켤 때 지운다) · 설정 「지표 띠 보이기」 `officeLog`. 처음엔 최근 일 네 줄이었다). 팀 = 프로젝트 (2026-12-08 「하나의 팀 부서니까 그런 느낌 나도록」, `teams.ts`): 팀 이름표 = 팀 이름(팀 색, 굵게) + 폴더 이름(작게, 흐리게. 남는 자리만큼, 팀 이름에 들어 있으면 뺀다). 이름표 칸은 그린 폭으로 센다(한글은 2칸보다 좁게 그려져서 칸으로 세면 뒤가 휑했다). 팀 이름은 폴더 이름에서 짓는다: 끝의 `-service` 같은 꼬리를 떼고, 모르는 첫 낱말 뒤에 아는 낱말이 있으면 첫 낱말을 회사·사람 앞말로 보고 떼고(`freezz-`, `Sun-`, `mobility-`), 아는 낱말(`WORDS`)은 한국어로 바꿔 「팀」을 붙인다 (`freezz-payment-service` → 결제팀, `freezz-web-client` → 웹클라이언트팀, 아는 낱말이 없으면 `skein팀`). 홈 폴더 `홈 (~)` = 비서실 (대표의 잡일). 지은 이름이 둘 이상 같으면 그 팀들은 앞말을 떼지 않는다. 이름표에 마우스를 올리면 칠하고 말풍선(팀 · 폴더 · 바꾸는 법), 두 번 누르면 그 자리에 입력칸: Enter·다른 곳 누르기 = 저장, Esc = 버림, 비우거나 지은 이름으로 돌리면 지은 이름으로 (바꾼 이름만 localStorage `ggl.teams`에 남는다). 팀 색 6개(`app.css`의 `--team-0`~`5`, 상태 색 노랑·빨강·청록·회색을 피하고 앞 번호끼리 더 잘 갈린다)는 처음 본 팀에 지금 보이는 팀들이 덜 쓰는 색(같으면 지금까지 덜 쓴 색)으로 골라 `ggl.teams`에 남긴다. 팀 층 책상은 한 줄에 여섯(한 자리 12칸, 번호표는 책상 위, 앉는 자리는 책상 아래 걷는 줄), 사람이 모자라면 그 층에 책상 줄을 하나 더 놓는다(층이 4줄 높아진다). 자료실·휴게실·서버실·대표실 앞 자리가 다 차면 그 기준 칸 옆 걷는 줄에 두 칸씩 띄워 줄 선다. 화면을 꽉 채운다 (2026-12-11 「화면 꽉차게」): 가장 좁은 폭(140칸 = 건물 96 + 안내판 43)으로 높이·너비에 맞는 배율을 고르고 (55%~200%, 키우기도 한다. 55%보다 더 줄여야 하면 스크롤), 남는 너비만큼 칸을 늘린다. 늘어난 칸의 35%는 안내판(70칸까지), 나머지는 건물: 맨 위층 방 너비(28%·28%·나머지)·책상 사이·서버실 콘솔 너비·팀 이름표 칸이 넓어진다. 그 전에는 배율 1까지만, 폭은 176칸까지라 넓은 화면에서 가운데만 찼다. 도우미를 부른 에이전트 = 팀장, 도우미 = 팀원(입구로 들어와 빈 책상에 앉고 끝나면 팀장에게 보고하고 나간다). 하청(⚙, 파란색) = 에이전트가 뒤에 돌려 둔 명령·Monitor (2026-12-08 「백그라운드로 켜져 있는 걸 모르겠다」): 「하청 <설명>」으로 앉아 있다가 그 일이 끝나면 맡긴 에이전트에게 보고하고 나간다. 자리(2026-12-09 「누구의 하청인지 구분이 안 간다」, `seatRows`): 에이전트와 데려온 도우미·하청은 한 무리로 붙여 앉는다 (에이전트 바로 오른쪽부터). 무리가 채우던 줄의 남은 자리에 다 들어가면 거기에, 아니면 새 줄 왼쪽부터 (넷보다 크면 다음 줄로 이어서). 같은 줄의 같은 무리는 책상 사이를 점선으로 잇는다. 팀 층은 바닥에 팀 색을 옅게(어둡게 9%·밝게 6%) 깔아 팀끼리 갈린다 (「위쪽처럼 다른색으로」, `officeArt.ts`의 `fillTile`). 걸어 다니는 길만 밝게 칠하기는 2026-12-09에 해 보고 「별로다」라서 되돌렸다. 혼자 일하는 에이전트는 한 줄에 여섯씩. 하청이 오거나 가서 무리가 생기거나 흩어지면 같은 줄에 앉던 에이전트가 한 자리 옮겨 간다. 마우스를 올리거나 탭을 고르면 그 무리(에이전트 + 도우미·하청)의 작업대·점선을 같이 칠한다. 앉아 있는 동안은 화면도 글자도 멈춰 있어 다시 그리지 않는다. 그래서 사무실은 쉬는 에이전트까지 모든 에이전트의 활동을 읽는다 (`App.tsx`의 `useActivities`: 보는 에이전트가 바뀌면 모두, 상태가 바뀌면 그 에이전트만, 일하면 2초마다, 하청만 있으면 10초마다). 직원은 실제 상태와 지금 쓰는 도구로 걷는다: 웹 = 자료실, 명령 = 서버실 (2026-12-11 「서버실에 가있으면 잘 모르겠는데」 → 캔버스 「ggl 텍스트 아트 사무실 시안」의 F + D의 `>_`: 서버실은 맨 아래층에 콘솔을 세로로 세 대씩 쌓은 줄 (2026-12-11 「서버실 가로로 말고 세로로, 개수가 많아지면 그리드처럼 옆에 늘어나고」, `SRV_ROWS`: 그 전에는 팀 층 책상 자리에 맞춘 콘솔 여섯을 가로 한 줄로(13칸), 그 전에는 콘솔 셋을 건물 너비에 맞춰 늘여 넓은 화면에서 40칸짜리 빈 막대 셋, 빌딩 단면 전에는 위쪽 띠에 넷). 처음엔 한 줄(세 대), 서버실에 온 직원이 콘솔보다 많으면 오른쪽에 줄을 하나 더 놓고 바닥을 다시 깐다 (`OfficeFloor.tsx`의 `srvCap` = 동시에 가장 많이 온 수, 줄어들지 않는다. 줄 선 직원은 새 바닥의 콘솔로 옮긴다). 줄을 더 놓을 자리가 없으면 (140칸이면 두 줄, 오른쪽 벽 앞 랙 네 줄은 비워 둔다) 걷는 줄에 줄 선다(콘솔 글 없음). 위에서부터 채우고 한 줄이 다 차면 다음 줄 (다른 방은 직원마다 흩는다). 줄들이 랙 앞까지 너비를 나눠 쓴다 (한 줄이면 꽉 차게, 늘면 그만큼 나눠서. 2026-12-11 「처음에 화면 꽉 채우게, 늘어나면 그때 분할해서」: 처음엔 24~36칸으로 정해 두어 한 줄일 때 왼쪽에 치우쳤다. 콘솔이 24칸보다 좁아지면 줄을 더 놓지 않는다). 서버실 층 높이는 바닥 + 이름 + 콘솔마다 두 줄(콘솔 · 띄움, 마지막은 걷는 줄). 직원은 콘솔 왼쪽 통로(걷는 줄에서 올라간다)에 서고 한 줄 화면에 번호(팀 색) · `$ 명령`(Claude가 붙인 설명, 없으면 명령 첫 줄, 남는 만큼) · 도는 점자 · 돈 시간(그 도구를 쓴 시각부터). 명령이 끝나면 그 콘솔에 ✓(실패면 ✗)와 걸린 시간을 5초 남긴다(`AFTER_MS`, `Spot.after`). 서버실에 간 직원의 책상 화면은 `>_`. 콘솔 줄을 누르거나 마우스를 올리면 그 직원.), 허락 기다림 = 대표실 앞 줄(!), 끝남 = 보고함에 보고서(≡) 넣고 대표실 안 보고함 옆에서 기다림 (2026-12-08 「휴게실 가지 말고 대표실에」. 보고 나면 쉼이라 휴게실로), 쉼 = 휴게실. Claude = ✻ (일하면 Claude Code 로딩 글자처럼 돈다), Codex = ◆, 글자 색 = 상태. 누르면 그 에이전트 탭, 두 번 누르면 고정, 마우스를 올리면(직원이나 그 작업대 칸 안 어디든) 그 작업대를 칠하고 번호·이름·상태·하는 일. 책상 위 번호표는 제목 대신 번호만 (이름·하는 일은 팀별 안내판에) (2026-12-09 「제목 다 보이지도 않는거 마우스 올려서 볼게」): 팀장·혼자 일하는 에이전트 = 1, 2, 3… (탭을 열 때 바닥 차례 = 목록 순서), 도우미·하청 = 팀장 번호-1, -2…. 있는 동안 번호는 그대로고 새 직원은 빈 가장 작은 번호 (`OfficeFloor.tsx`의 `numbers`). 벽은 글꼴 대신 선으로 그리고 한글은 2칸 자리에 통째로 그린다. 걷거나 일하는 직원이 있을 때만 다시 그린다(일할 때 초당 6번, 걸을 때 장면마다, 모두 쉬면 그리지 않는다). 걷기는 빠르게 (2026-12-09 「이동할때는 빠르게」): 보통 초당 30걸음, 길이 24걸음보다 길면 한 걸음에 여러 칸이라 먼 길도 0.8초 안에 닿는다 (`WALK`·`MAX_STEPS`, 장면이 늦게 와도 지난 시간만큼 걷는다). 빠르기는 설정의 밀대로 초당 5~60걸음 (「세부적으로 조정가능하게 슬라이드로」, 허락받은 ✓는 빠르기와 상관없이 0.8초). 걷는 도중에 갈 곳이 바뀌면 돌아서지 않고 가던 곳에 닿은 뒤에 간다 (「이동하다가 다시 돌아가고 이러는데 별로다」: 명령 → 읽기 → 명령처럼 도구가 금방 바뀌면 서버실로 가다 돌아오기를 되풀이했다. `upsert`의 `onTheWay`, 나가는 길은 바로 바꾼다). 움직임을 끄면 걷지 않고 바로 옮긴다. 팀이 생기거나 책상이 모자라면 바닥을 다시 깔고 있던 직원은 제자리로 옮긴다. 끝난 팀의 층은 직원이 다 걸어 나간 뒤에 치운다 | `office-tauri/src/OfficeFloor.tsx` (직원·걷기·안내판), `office-tauri/src/officeArt.ts` (바닥·그리기), `office-tauri/src/officeStats.ts` (상태 색 이름 · 자동 압축 자리), `office-tauri/src/teams.ts` (팀 이름·색) |
| 설정 탭 (⌘,, 아이콘 줄 톱니, 2026-12-08 캔버스 "ggl 설정 화면 시안"의 A): 왼쪽 목차(묶음마다 아이콘: 앱에서 같은 것에 쓰는 아이콘 그대로. 에이전트 = 아이콘 줄의 로봇 `Bot`, 사무실 = 패널 머리의 건물 `Building`, 편집기 = 아이콘 줄의 파일 `Files`, 모양 = 편집기 테마의 팔레트 `Palette`, 프로젝트 = 저장소 고르기의 폴더 `Folder`, 단축키 `Keyboard`, 폰 연결 `Phone`·초기화 `Reset`은 설정에만. 2026-12-10 「설정에 있는 아이콘들 앱에서 사용되는 아이콘이랑 다 조금씩 다른데」 전에는 설정에서 따로 그려 조금씩 달랐다. 쓸 에이전트 목록의 접기 화살표도 앱처럼 `ChevronRight`↔`ChevronDown`) + 오른쪽에 고른 묶음, 위쪽 찾기 칸은 모든 묶음에서 맞는 줄만 모은다. 모양(테마, 움직임 끔·가볍게 15번·부드럽게 30번, 글자 크기 = 대화창과 편집기 같이), 사무실(켤 때 열기 `startTab` = 사무실(탭 없이 바탕) 또는 깃 그래프, 걷는 속도 `walk` = 초당 걸음 수 밀대(5~60, 보통 30. 전에는 느리게·보통·빠르게 세 단계였고 예전에 남긴 값은 17·30·45로 읽는다)), 에이전트(Claude·Codex 옵션은 「쓸 에이전트」 목록의 그 줄을 눌러 펴는 칸 안에 (2026-12-10 「그 에이전트에 숨겨줘, 다 나와 있으니 복잡하다」, `AgentPicker`의 `detail`, 설정 찾기가 모델·권한·옵션 낱말(`OPTION_WORDS`)에 맞으면 펴 둔다): 추론 강도 = `claudeEffort`·`codexEffort` (Claude `--effort` low~max, Codex는 옵션이 따로 없어 `-c model_reasoning_effort=`, Codex는 고른 모델이 받는 값 `supported_reasoning_levels`만 보인다. 「설정 그대로」 옆 값은 Claude `effortLevel`(`modelSettings`에 모델별 값이 있으면 「모델마다 다름」), Codex `model_reasoning_effort`. 추가 옵션에 `--effort`·`model_reasoning_effort`가 있으면 그쪽), 모델 = `claudeModel`·`codexModel`, 빈 글이면 붙이지 않아 각자 설정 파일을 따른다, 고르면 `--model`로 붙이고 추가 옵션에 `--model`(Codex는 `-m`도)이 있으면 그쪽을 따른다. 고르기 창의 지금 기본값과 Codex 모델 목록은 `models.rs`가 `~/.claude/settings.json`의 model, `~/.codex/config.toml`의 맨 위 model, `models_cache.json`의 `visibility: list`에서 읽는다. `models_cache.json`은 서버가 이 계정에 준 목록이라 이 계정이 쓸 수 있는 모델·추론 강도가 그대로 맞다. 2026-12-10 「max ultra 단계가 있는데 max로만」: Codex 실행 파일에 묶여 온 목록(`codex debug models --bundled`)에는 ultra를 받는 모델(gpt-6-astra·sol·terra 계열)이 있어서 그 목록을 섞어 ultra를 보이게 했다가 같은 날 되돌렸다 (「나 gpt없는데?」: 이 맥의 Codex는 무료 요금제라 서버가 luna 두 개(max까지)만 준다. `config.toml`의 기본 모델 gpt-6-astra는 구독하던 때 값이다). Claude 별명 fable·opus·sonnet·haiku는 화면에 적어 둠, 목록에 없는 이름은 「직접 입력…」. 깨우기는 처음 실행 옵션을 그대로 써서 모델도 이어진다. 권한 건너뛰기, 추가 옵션, 실제로 칠 명령도 같은 칸에), 편집기(테마, 긴 줄 접기), 프로젝트(더하기·빼기. 더하기는 아이콘 줄 + 와 같은 `addProject`, 2026-12-10 「설정에서 프로젝트 연결이 없는데 거기만 프로젝트 추가 버튼」으로 다시 넣었다), 폰 연결(켜기, QR 띄우기, 등록한 폰 지우기), 단축키(2026-12-11 「설정에서 단축키 변경할 수 있도록 해줘」 전에는 보기만. 줄마다 키 단추 `KeyInput`: 누르면 다음 키를 받는다, Esc 그만두기, ⌫ 없애기, 바꾼 줄은 「처음으로」, 맨 아래 모두 처음으로. 다른 단축키가 쓰던 키면 그쪽을 비우고 그 줄에 알린다. ⌘C·⌘V·⌘Q 같은 macOS·글 편집 키와 ⌘·⌃·⌥ 없는 키(F키 빼고)는 거절. 받는 동안은 앱 단축키가 키를 가져가지 않는다(`setRecording`)), (herdr 묶음은 뺐다. 휠 줄 수는 에이전트 묶음으로 옮겼다), 초기화(목록 순서, 칸 크기 = `split.tsx`의 `resetSizes`). | `office-tauri/src/SettingsView.tsx`, 값은 `settings.ts` (localStorage `ggl.settings`) |
| 탭 줄 + : 새 터미널 (2026-12-08부터 키퍼의 셸 자리 `keep::spawn("shell")`: Skein을 꺼도 셸과 그 안의 서버·빌드가 계속 돈다. 키퍼를 못 쓰면 예전처럼 Skein 안의 셸 `Target::Shell`), 새 Claude·Codex (키퍼에 띄운다, 설정의 실행 옵션을 붙인다. 종료는 자리째 닫는다). 에이전트 목록 아래 "터미널" 묶음 = 키퍼의 셸 자리 (`Office.shells`: 셸 자리와 에이전트가 끝나고 셸만 남은 자리). 이름 = 지금 셸이 있는 폴더(`cd`를 따라간다, `proc_pidinfo`), 그 아래 앞에서 도는 프로그램(`npm 도는 중`, 그룹 우두머리의 실행 인자 첫 낱말, `node …/codex`면 codex). 누르면 탭(`term:<자리>`)으로 다시 열고, 탭을 닫아도 셸은 남는다. 끄기(⏻, 줄에 마우스를 올리면)는 프로그램이 돌고 있으면 한 번 더 묻는다. 끄기·에이전트 종료가 끝나면 그 자리에 붙은 탭(`term:<자리>`, `agent:<자리>`)도 닫는다 (2026-12-10 「사이드에서 종료시켰는데 탭에 여전히 남아 있어」, `App.tsx`의 `end`. 퇴근은 깨우면 같은 자리로 이어지니 탭을 두고, 셸 안에서 `exit`로 끝난 탭은 「셸이 끝났어요」로 남는다: 키퍼가 죽었다 복구될 때도 같은 알림이 와서 가릴 수 없다). 키퍼가 새로 뜨면 셸 자리는 같은 번호로 마지막 폴더에 새 셸을 띄운다 (안에서 돌던 프로그램은 못 살린다, 폴더는 2초마다 보고 바뀌면 `slots.json`에 적는다) | `office-tauri/src/App.tsx`의 `AddMenu`·`openShell`, `main.rs`의 `new_tab`, 목록 `agents.tsx`의 `ShellRow` |
| 여러 에이전트 (2026-12-09, herdr처럼): Claude·Codex 말고도 herdr가 아는 24가지(Copilot, Gemini, Cursor, OpenCode, Amp, Droid, Grok, Qwen, Kimi, Kilo, Cline, Devin, Kiro, Antigravity, Hermes, Qoder, Letta, Pi, OMP, MastraCode, Maki, Muse)를 + 로 띄운다. 처음 켤 때(설정 `agents`가 null) "어떤 에이전트를 쓰세요?" 창이 한 번 뜨고 이 맥에 설치된 것(로그인 셸 `command -v`)을 켜 둔다. 설정 → 에이전트의 "쓸 에이전트"(설치된 것만 켤 수 있다, 다시 찾기. 설치 안 됐고 꺼 둔 것은 맨 아래 「설치 안 된 에이전트 N개」 한 줄로 접는다(「너무 길어」, `AgentPicker`), 설정 찾기 칸에 글이 있으면 펼친다)와 "직접 추가"(이름 + 셸이 그대로 읽는 명령 + 상태를 읽을 규칙: 목록 에이전트 하나 또는 화면 움직임). 상태는 Claude·Codex = `detect.rs`, 나머지 = herdr 규칙 파일(`src-tauri/agent-rules/*.toml`, Apache-2.0, 엔진은 `agents.rs`: 맞은 규칙 중 priority가 가장 높은 것, 아무것도 안 맞으면 쉼, 진행 표시 OSC 9;4도 읽는다), 규칙이 없으면(OMP·MastraCode·직접 추가) Enter 뒤 글자가 계속 나오면 일함·2초 조용하면 쉼. 키퍼 판 3부터 된다 (예전 판 키퍼는 Claude·Codex만: `spawn_agent`가 알려 준다). Claude·Codex가 아닌 에이전트는 대화 번호를 몰라서 복구할 때 같은 폴더에 새로 띄우고, 퇴근은 Claude만. 아이콘은 각 회사의 공식 아이콘 (2026-12-09: lobe-icons MIT 17개 + pi.dev·oh-my-pi·factory.ai·letta.com·maki 사이트에서, 출처는 `scripts/agent-icons/README.md`, `python3 scripts/make-agent-icons.py`가 `src/agentIcons.ts`로 묶는다. 직접 추가한 것만 이름 첫 글자 + 색, `KindMark`). 설치됐는지 찾은 결과(로그인 셸 0.8초)는 `<앱 데이터 폴더>/agent-paths.json`에 적어 두고 거기 없는 이름만 찾는다, 설정의 다시 찾기 = 모두 다시 | `office-tauri/src-tauri/src/agents.rs`, `agent-rules/`, `keep.rs`의 `spawn_pane`·`activity`, `office-tauri/src/AgentSetup.tsx`·`agentKinds.ts`, 설정 `SettingsView.tsx` |
| 홀더 (판 4, 2026-12-10, 「창마다 넣도록 아키텍처 해달라니까?」, herdr-core·hide와 같은 나눔): 자리 하나에 `skein-hold` 하나가 그 자리의 PTY master를 쥐고 셸을 자식으로 띄운다 (setsid, 키퍼 세션 밖). 홀더는 해석·정책이 없다: 나온 글자를 늘 읽어 최근 1MB를 꼬리로(처음부터 센 바이트 위치와 함께), 붙은 키퍼에 흘리고, 넣기·크기·닫기(HUP → 2초 TERM → 2초 KILL, 그 세션 전부)를 하고, 앞 프로세스 그룹(`tcgetpgrp`)이 바뀌면 알린다 (글자가 나올 때와, 넣은 뒤 0.05·0.3·1.5초. 홀더 타이머는 없어서 가만히 있으면 CPU 0%). 셸이 끝나면 종료 코드를 키퍼가 받아 갈 때까지(최대 10분) 쥐고 있다. 키퍼는 하나만 붙는다 (새로 붙으면 앞 키퍼를 끊는다). 소켓 `<앱 데이터 폴더>/holders/<자리 번호>.sock`, 틀 [종류 1][길이 4][내용] (`hold_proto.rs`, 규약 1: 홀더 → HELLO(셸 번호·크기·꼬리 위치·앞 그룹·종료·맡긴 자리 정보)·OUTPUT(위치 8 + 글자)·FRONT·EXIT, 키퍼 → SUB(이 위치부터 달라)·INPUT·RESIZE·KILL·META). 자리 정보(종류·폴더·옵션·대화 번호, `Meta`)는 홀더에 맡겨 둔다. 키퍼 바꾸기: 옛 키퍼는 자리마다 화면 사진(`restore` 글자 + 반영한 위치 + 제목·상태, `holders/<자리>.snap`)을 남기고 끝나고, 새 키퍼는 켜질 때 살아 있는 홀더마다 붙어(`adopt`) 사진을 불러오고 그 뒤 꼬리만 받는다 (2026-12-10 시험: 물러나기 0.03초, 새 키퍼가 답하기까지 0.06초). 키퍼가 죽었으면(사진 없음) 꼬리 1MB를 다시 읽고(그 사이 물음에는 다시 답하지 않는다) 에이전트 자리는 크기를 한 번 흔들어 다시 그리게 한다. 홀더와 끊기면 다시 붙고(넣은 위치부터), 홀더가 끝났다는 알림 없이 사라지면(죽었다) 맥을 다시 켰을 때처럼 그 자리만 같은 번호로 복구한다: 에이전트는 같은 대화, 셸 자리는 지켜보다 적어 둔 마지막 폴더에 새 셸 (2026-12-10 「홀더 하나가 죽을 때」 확인: 0.7초, 옆 자리는 그대로. 전에는 셸 자리는 그냥 사라졌다). 복구는 홀더가 살아 있던 자리는 이어 받지 못했어도 띄우지 않는다 (같은 대화가 둘이 되지 않게). 2026-12-10 15:08에 판 2 키퍼(자리 12개)를 SIGKILL로 끄고 판 4로 옮겼다: Claude 9개는 같은 대화로 돌아왔는데, 판 2 기록에는 `shell`이 없어서 셸 자리 3개가 안 돌아와 손으로 띄웠다 (그 뒤 `wanted`가 종류로도 본다). 붙어 있던 화면(앱 대화창·폰)은 키퍼가 바뀌거나 죽어도 20초 동안 다시 붙어 본다 (`attach`, 지켜보기도 바로 다시). 홀더 실행 파일은 앱 안 `Contents/MacOS/skein-hold`(tauri가 `src/bin`도 넣는다, `Cargo.toml`의 `default-run`), 키퍼가 켜질 때 `holders/bin/<규약>-<해시>/`로 복사해 돌린다 (앱을 덮어써도 도는 홀더가 안 흔들리고, 옛 키퍼가 새 규약 홀더를 띄우지 않게). 서명은 `sign-app.sh`가 안쪽부터. 키퍼는 전처럼 Skein이 setsid로 띄운다 (launchd로 띄우면 macOS 개인정보 보호가 Skein 소속으로 보지 않을 수 있어서 안 했다, 홀더는 키퍼의 자식이라 소속이 이어진다) | `office-tauri/src-tauri/src/bin/skein-hold.rs`, 규약 `src/hold_proto.rs`, 키퍼 쪽 `keep.rs`의 `start_holder`·`pump`·`retire_now`·`adopt` |
| 키퍼 튼튼하게 (2026-12-09, 망나니 사용자 시험 뒤): 화면 해석기 vt100 0.18.1이 맨 아랫줄 맨 끝 칸의 ❤️(U+FE0F로 넓어지는 글자)를 덮어쓰면 panic해서 키퍼와 모든 에이전트가 같이 꺼졌다 → `src-tauri/vendor/vt100`에 고친 사본(`[patch.crates-io]`, 고친 곳은 `SKEIN-PATCH.md`), 릴리스도 `panic = "unwind"`, 해석기 panic은 `pump`가 잡아 그 자리의 해석기만 새로 만들고, 잠금은 `lock_ok()`(panic한 스레드가 쥐던 잠금도 계속 쓴다). 자리에 쓰는 것(사람이 친 것, 터미널 물음의 답)은 자리마다 쓰는 스레드 하나가 크기 있는 줄(`INPUT_QUEUE`)에서 꺼내 쓴다: 입력을 안 읽는 프로그램 + 큰 붙여넣기 + 물음(6n)이 겹치면 예전엔 글자 읽는 쪽까지 막혀 자리가 영원히 멈추고 끌 수도 없었다. 붙은 화면도 크기 있는 줄(`CLIENT_QUEUE`), 안 읽으면 그 화면을 끊는다(다시 붙으면 지금 화면부터). 자리 번호는 `reserve`로 확인과 잡기를 한 번에 (동시 요청 20개가 같은 k77을 만들었다), 번호는 `k` + 0으로 시작하지 않는 10억 아래 숫자(`slot_number`). 끄기 = HUP → 2초 → TERM → 2초 → KILL, 그 세션의 모든 프로세스(셸이 먼저 끝나도 남은 것까지, 판 4부터는 홀더가). 크기는 500줄×1000칸까지(`clamp_size`), 폴더가 없으면 거절(복구만 집 폴더로), 대화 번호는 영문·숫자·`-`이고 `-`로 시작하지 않게(`valid_session`, 훅 `report`도). 기록 파일은 하나씩 읽어 망가진 것만 버리고 통째로 못 읽으면 `slots.json.bad`로 남긴다. 기록은 에이전트가 뜨거나 나갈 때만(예전엔 셸 명령마다). 연결은 첫 줄을 10초 안에, 파일 한도는 10240까지 올리고, 지켜보는 연결이 끊기면 바로 빼고(예전엔 안 끝났다), 소켓·잠금 파일이 지워지면 2초 안에 다시 만든다. 제목은 돌아가는 글자(점자 ⠋·반원 ◐·✳·⏳·/|\-)만 바뀐 것은 Skein에 알리지 않는다 (`title_key`: Codex·Amp·Grok·Letta·Kiro는 일하는 동안 제목이 초당 10번쯤 바뀌어 사무실을 초당 3번 다시 만들었다. Claude는 ◐가 그대로라 해당 없음). 남은 것: 다시 붙을 때 스크롤 영역·원점 모드·저장한 커서는 안 옮긴다 (앱이 다시 그리면 맞는다) | `office-tauri/src-tauri/src/keep.rs`, `office-tauri/src-tauri/vendor/vt100/` |
| 폰 연결 (2026-12-09, 「앱으로」·「tailscale 없이」·「보기·입력·허락까지만」): 폰 앱(`office-tauri/mobile`, Flutter)이 같은 Wi-Fi에서 맥에 바로 붙는다. 중계 서버 없음. 맥 쪽 연결 다리는 Skein 앱 안에서만 돈다 (켰을 때만, 설정 › 폰 연결, 값은 `<앱 데이터 폴더>/mobile/phones.json`, 맥 열쇠는 `mobile/key` 0600). TCP(기본 포트 47821, 쓰고 있으면 아무 포트 → 저장) 위에 Noise_IK_25519_ChaChaPoly_SHA256 (prologue `skein-mobile/1`, 맥 = snow 0.10, 폰 = `noise.dart`가 cryptography 꾸러미로 직접), 틀은 [u16 BE 길이][Noise 메시지], 푼 글 첫 바이트 `{` = JSON, 1 = 화면 바이트. 등록: 설정의 QR `skein://pair?v=1&n=<맥 이름>&a=<IPv4들>&p=<포트>&k=<맥 공개 열쇠>&c=<코드>`(코드 = 5분·한 번), 폰은 첫 인사에 `{name, code}`, 맥은 모르는 열쇠면 코드가 맞을 때만 등록한다. 폰은 한 대만 (2026-12-09 「orca도 하나밖에 연결 안 되는데 우리도 하나만」): 새 폰을 등록하면 전 폰은 지우고 그 연결을 끊는다, 연결도 하나만 (같은 폰이 새로 붙으면 남은 연결을 닫는다). 맥 주소가 바뀌면 폰이 Bonjour `_skein._tcp`(TXT `k` = 열쇠 앞 16자)로 다시 찾는다. 폰 → 맥: attach{id, rows, cols, dark}·detach·input{data}·send{text}(글, 150ms 뒤 `\r`)·resize·answer{yes}(Enter = 허락, Esc = 거절)·ping, 맥 → 폰: panes·attached·ended{slow?}·error·pong. 폰이 붙으면 키퍼 자리 크기가 폰 크기가 되고, 떨어지면 `mobile-left`로 맥 대화창이 제 크기를 다시 보낸다. 폰이 못 따라오면(보낼 줄 512 넘침) 떼고 `ended{slow}` → 폰이 다시 붙는다. 폰 앱: 터미널은 보기만(xterm 4, 휠만 보냄, 글꼴 D2Coding 1.4.0 보통 굵기: 안드로이드 기본 글꼴은 한글이 두 칸보다 좁아 글자 사이가 벌어졌다, APK +2.0MB → 68.3MB. D2Coding에 없어 안드로이드가 이모지·빈 네모로 그리던 Claude 기호 ⏺ ⏵ ⏸ ⎿ ⧉는 `swapSymbols`가 ● ▸ ‖ └ □로 바꿔 그린다. 붙기·크기 바꾸기는 터미널이 크기를 잰 뒤에(`onResize`는 레이아웃 도중이라 거기서 터미널에 쓰면 Flutter 오류로 붙기 요청이 안 갔다)), 글은 아래 입력칸으로, 허락을 기다리면 허락·거절 단추, 키 줄 Esc·↑·↓·Enter. 폰 열쇠는 secure storage, 맥은 shared_preferences. 시험: Rust `cargo test mobile`, 진짜 연결 `cargo build` 뒤 `cd mobile && SKEIN_BIN=$PWD/../src-tauri/target/debug/skein flutter test` (`skein bridge-test <폴더>`가 따로 둔 키퍼에 셸 자리를 띄우고 QR을 찍어 준다: 등록·거절·붙기·글(한글)·다시 붙기) | `office-tauri/src-tauri/src/mobile.rs`, 설정 `office-tauri/src/MobileSettings.tsx`, 폰 앱 `office-tauri/mobile/lib/` (`link.dart` 연결, `noise.dart` 암호, `store.dart` 저장·찾기, 화면 `pair_page`·`agents_page`·`agent_page`) |
| 단축키 (2026-12-11 「설정에서 단축키 변경할 수 있도록 해줘」): 표 하나(`SHORTCUTS`: id·이름·처음 키, 앱 전체 키는 `app`)에 모으고 바꾼 것만 `ggl.settings`의 `keys`(id → 키, 빈 글 = 없음). 키는 누른 자리 `e.code`로 "Ctrl+Alt+Shift+Meta+KeyP" 차례 (한글 입력 중에도 ⌘ㅔ가 아니라 ⌘P). 앱 전체 키(파일 찾기·사무실·깃 그래프·에이전트·파일 목록·옆 패널·탭 닫기·다음/이전 탭·설정)는 App.tsx가 창에서 가장 먼저(capture) 잡고 `stopPropagation`해서 편집기·대화창(xterm)보다 앞선다 (전에는 편집기가 처리한 키는 건너뛰었고 대화창은 ⌃Tab만 손으로 넘겼다. 편집기 키맵의 ⌘P·⌘W 중복도 뺐다). 편집기 키(저장·찾기·바꾸기)는 `extensions.ts`의 `editorShortcuts`(`any`, 찾기 상자 안에서도, searchKeymap의 Mod-f는 뺐다), 미리보기·그림 탭 배율은 `Workspace.tsx`, 비교 칸 ⌥↑↓는 `GitDiff.tsx`, 깃 그래프 그림 비교 배율은 `ImageDiff.tsx`가 같은 표로 본다 (편집기 글자 크기 ⌘= ⌘-는 표 밖, 글 탭에서만). 단추 말풍선의 키도 `hint(id)`로 지금 키 | `office-tauri/src/shortcuts.ts`, 설정 `SettingsView.tsx`의 `KeyInput` |
| 움직이는 것 (사무실 직원 걷기, 목록의 맥박)을 한꺼번에 옮기는 타이머 하나 | `office-tauri/src/ticker.ts` |
| 마우스를 올리면 뜨는 말풍선 (title이 있는 요소면 다 된다) | `office-tauri/src/tips.tsx` |
| 실제 앱 안에서 재는 자가 시험 (대화창 입력, 화면 끊김, 에이전트 바꾸기) | `office-tauri/src/selftest.ts` (`selftest` 값을 줄 때만 불러옴) |
| 파일 종류 아이콘: Material Icon Theme(MIT, devDependency)의 그림. 확장자·파일 이름 → 아이콘 표는 `node scripts/file-icons.mjs`가 그 테마의 연결표에서 쓰는 것만 골라 `src/fileIconMap.ts`로 만든다 (확장자를 더하려면 스크립트의 EXTS·NAMES에 넣고 다시 돌린다. 쓰는 그림만 앱에 들어간다, 122개). 폴더 아이콘은 직접 그린 노란 폴더 (`color`를 주면 그 색: 에이전트 목록의 프로젝트 폴더 = 팀 색) | `office-tauri/src/fileIcons.tsx`, `src/fileIconMap.ts`(만든 파일) |
| 깃 그래프 탭 (⌃⇧G), 커밋 내용. 저장소 고르기 = 에이전트가 일하는 곳 + 더한 프로젝트 (localStorage `ggl.projects`). 브랜치 작업 폴더(git worktree, `.claude/worktrees/<브랜치>`)는 프로젝트가 아니라 원래 저장소로 센다 (`files.rs`의 `roots`). 미리보기·자가 시험 주소(`root=`, `selftest=`)로 연 저장소는 `ggl.root`에 남기지 않고, 남은 저장소가 없어졌으면 버린다. 프로젝트 추가는 아이콘 줄의 + 와 설정 → 프로젝트 (저장소가 하나도 없을 때 깃 그래프를 열면 바로 폴더 고르기 창) → macOS 폴더 고르기 창 (여러 개를 한 번에 고를 수 있다) | `office-tauri/src/GitGraph.tsx`, 창은 `src-tauri/src/pick.rs` (NSOpenPanel) |
| 깃 그래프 안의 비교 칸: 커밋 내용·커밋 안 한 변경의 파일을 누르면 아래에 뜬다 (그림은 `ImageDiff`로 나란히. SVG도 처음엔 그림으로, 머리의 `</>`·그림 단추로 글 비교와 오간다 `ggl.svgDiffPicture`, 2026-12-11 「svg가 gitgraph에서 안보인다」: 글 비교만 있었다). 나란히(전 | 후, @codemirror/merge MergeView)·한 칸, 안 바뀐 긴 부분 접기, ⌥↑↓·단추로 바뀐 곳 사이 이동, Esc 닫기, 편집기 탭으로 열기 단추. 커밋이면 첫 부모와, 커밋 안 한 변경이면 HEAD와 비교 (이름 바뀐 파일은 옛 경로에서 읽는다). 비교 칸 안만 스크롤한다 (CodeMirror scrollIntoView는 바깥 화면까지 밀어 올렸다). 바뀐 곳은 밑줄·옆줄 없이 바탕색만 (지운 쪽 빨강, 새 쪽 초록, 바뀐 글자는 진하게). 높이 `ggl.gitDiffHeight`. 깃 그래프 탭은 다른 탭을 보는 동안에도 그대로 두고(`.gg-wrap.off`, visibility만 숨김) 그동안은 다시 읽지 않는다: 돌아오면 고른 커밋·스크롤·비교 칸이 그대로이고, 그사이 바뀐 게 있으면 그때 조용히 읽는다 (고른 커밋은 줄 번호가 아니라 커밋 번호로 기억) | `office-tauri/src/editor/GitDiff.tsx` |
| 깃 그래프에서 저장소 바꾸기 (egui `src/ops.rs`와 같은 규칙): 머리의 리모트 새로고침·풀·푸시(받을·올릴 커밋 수), 커밋·브랜치 라벨 더블클릭 = 체크아웃, 오른쪽 클릭 = 체크아웃·머지·체리픽·풀·푸시·태그 만들기/푸시·이름 복사, 멈춘 머지·체리픽 띠와 취소. 기록을 바꾸는 작업은 확인 창(칠 git 명령)으로 묻고, 그 저장소에 에이전트가 있으면 체크아웃처럼 파일을 바꾸는 작업도 묻는다. 강제 푸시·리셋은 없다 | `office-tauri/src-tauri/src/ops.rs`, 화면 `office-tauri/src/gitOps.tsx` |
| 파일 목록, ⌘P. ⌘P 점수는 `fuzzy.ts`: 친 글자를 맞출 수 있는 자리 가운데 가장 좋은 것을 고른다 (fzf처럼 동적 계획법, 단어 첫 글자·이어서·파일 이름 안이 높다). 이름이 통째로 같음(확장자 빼고도) > 이름이 그 글자로 시작 > 이름 안에서 맞음 > 경로에서 맞음, 같으면 짧은 경로. `/`를 넣으면 경로로 찾는다. 맞은 글자는 목록에서 칠한다. 앞에서부터 처음 보이는 글자에 맞추던 때는 `login_event.dart`를 다 쳐도 l·o가 `lib/presentation`에 잡혀 5등이었다 | `office-tauri/src/files.tsx`, `office-tauri/src/fuzzy.ts` |
| 앱 아이콘과 왼쪽 위 로고 (꼬글꼬글 매듭: 밝게 = 파랑 바탕 흰 매듭 `logo.svg`, 어둡게 = 남색 바탕 빛나는 매듭 `logo-dark.svg`, 그림은 `python3 scripts/make-logo.py`가 수식으로 만든다). 왼쪽 위 로고는 ggl 테마를 따른다. 화면(왼쪽 위 34px, 설정 56px)에는 SVG(선 750개, 372·480KB) 대신 `make-icon.sh`가 찍은 128px PNG(`logo-128.png`·`logo-dark-128.png`, 6·18KB)를 쓴다 (2026-12-09). 아이콘 파일은 `cd office-tauri && sh scripts/make-icon.sh`로 다시 만든다 (헤드리스 Chrome으로 macOS 여백·그림자를 더해 찍고 `tauri icon`, 다크 모드 Dock 그림 `icons/dock-dark.png`도). Dock 아이콘은 macOS가 다크 모드면 켜져 있는 동안 `dock-dark.png`로 바꿔 끼운다 (Finder·Launchpad·꺼져 있을 때의 Dock은 밝은 것) | `office-tauri/scripts/make-logo.py`, `office-tauri/src-tauri/src/dock.rs` |
| 글자 로고 (2026-12-08, 캔버스 「ggl 꼬글꼬글 아이콘 시안」의 6-3): SKEIN (Outfit 400, 자간 0.3em) + 여러 올을 두 가닥으로 접어 조금 꼰 실 밑줄 (아이콘 색). 설정 화면 맨 위에 아이콘과 나란히. 글꼴 없이 똑같이 보이게 글자를 외곽선으로 넣었다 (외곽선과 커닝은 Outfit 400에서 뽑아 스크립트에 적었다). 밝게 `wordmark.svg`, 어둡게 `wordmark-dark.svg`, `python3 scripts/make-wordmark.py`가 만든다. 두 파일 65KB씩, brotli로 10KB씩 | `office-tauri/scripts/make-wordmark.py`, 자리는 `SettingsView.tsx`의 `set-brand` |
| 칸 나누기 손잡이 (끌기·두 번 눌러 처음 크기·고른 뒤 ←→/↑↓): 옆 패널 너비 `ggl.sideWidth`, 깃 그래프 커밋 내용 칸 `ggl.gitDetailWidth`, 마크다운 나란히 보기의 미리보기 % `ggl.previewPercent`. 깃 그래프 목록이 좁아지면 작성자·시각 칸을 뺀다(container query) | `office-tauri/src/split.tsx` |
| 읽는 중 표시: `Loading`(0.2초 뒤에 보이는 고리 + 글), `IconButton busy`(아이콘 대신 도는 고리), `useShowBusy`(누른 새로 읽기가 금방 끝나도 0.5초는 돌게). 고리는 CSS transform으로 돌고 움직임을 끄면(`:root.still`) 멈춘다. 뒤에서 저절로 다시 읽을 때는 보이지 않는다 | `office-tauri/src/agents.tsx`, 고리 그림 `icons.tsx`의 `Spinner` |
| 아이콘 (글 대신 아이콘, 뜻은 title). 아이콘 줄 마우스 올림은 탭 줄과 같다(`--tab-hover` + 테두리, `--hover`는 카드용이라 밝은 테마 바탕과 거의 같았다 2026-12-10). 아이콘 줄 맨 위(로고 아래) + = 프로젝트 추가, 에이전트 = 로봇 (사무실은 아이콘 줄에서 빼고 에이전트 패널 머리의 사무실 단추로), 파일 = 겹친 종이(그대로), 파일 찾기는 아이콘 줄에서 뺌(⌘P로), 퇴근 = 수면 모자를 쓰고 자는 에이전트 로봇 + zz `Leave` (2026-12-10 「에이전트 아이콘 잠든 모습으로 시안 3개」 → 캔버스 「Skein 퇴근 아이콘 시안 (잠든 로봇)」의 Zzz·달 안테나·수면 모자 가운데 수면 모자에 「z 두개만 붙이자」. 머리·귀는 `Bot`과 같다. 그 전 비상구 표지: 「비상탈출구 아이콘으로, 달리는 모습」 → 사용자가 준 초록 비상구 표지 사진을 「반대 방향으로, 사진대로」: 사진을 좌우로 뒤집어 그 위에 겹쳐 따라 그렸다(채운 네모 벽 + 열린 문 + 문 안에서 오른쪽으로 달리는 사람). 문 위아래 벽 띠만 작은 크기에서 보이게 조금 두껍게. 선으로 문 옆에 달리는 사람을 그린 것은 「완전 다르잖아」였다. 그 전에는 「더 직관적인 걸로」 해서 나가기 화살표, 처음에는 Zzz), 깨우기 = 자명종, 깃 태그 라벨 = 가격표 (지금 브랜치 라벨 = 가지) | `office-tauri/src/icons.tsx` |
| 색과 모양 (밝은·어두운 테마 토큰은 맨 위) | `office-tauri/src/app.css` |
| 브라우저 미리보기용 가짜 데이터 | `office-tauri/src/mock.ts` (개발 빌드에만 들어감) |
| 편집기 (CodeMirror, 저장, 디스크가 바뀌었을 때, 커밋 보기 탭, 그림 파일 탭, 미리보기 단추·⇧⌘V) | `office-tauri/src/editor/Workspace.tsx` |
| 그림 비교 (2026-12-11 「편집기에서 diff비교가 안된다」: 글 비교만 있어서 그림은 「글자 파일이 아니에요」로 멈췄다): 전 | 후를 나란히 (지운 쪽 빨강·새 쪽 초록 테두리, 체크무늬 바탕, 쪽마다 크기·용량, 아래에 `480×360 → 640×360 · 183KB → 236KB`, 바이트가 같으면 「두 그림이 같아요」, 없는 쪽은 「없음」). 깃 그래프 비교 칸(커밋 = `<커밋>^` ↔ 커밋, 커밋 안 한 변경 = HEAD ↔ 지금 파일, 이름 바뀐 그림은 옛 경로에서, 바뀐 곳 이동·접기·나란히 단추는 숨김), 편집기의 커밋 보기 그림 탭(처음부터 비교, 그 커밋에서 지운 그림이면 지우기 전 것), 작업 폴더 그림 탭은 HEAD와 바이트가 다를 때만 비교 단추(`diff=1`로 열면 처음부터, 디스크에서 바뀌면 다시 견준다). 커밋에 있던 그림은 `bytes_at`(`files.rs`, `git show <커밋>:<경로>`, 30MB까지, 그 커밋에 없으면 `none`). 확대·축소 (2026-12-11 「사진을 확대하거나 축소하는 기능」, `ZoomImage`): 배율 = 맞춤(null, 칸보다 크면 줄이고 작으면 그대로) 또는 원래 크기의 배수(5%~3200%, 단추·키는 `STEPS` 한 칸씩). `− 배율 +`(배율을 누르면 맞춤 ↔ 실제 크기), 키 ⌘= ⌘- ⌘0(단축키 표 `imgIn`·`imgOut`·`imgFit`, ⇧⌘=도 확대), 휠(마우스 휠·트랙패드 두 손가락 위아래 쓸기, 한 번에 1.2배까지)·트랙패드 벌리기(Chrome은 ⌃+휠, 앱 WebKit은 `gesturechange`(`GestureEvent`, wry가 `allowsMagnification`을 안 켜서 쪽 확대 대신 페이지로 온다), 둘 다 오면 gesture만)는 마우스 자리를, 단추·키는 칸 가운데를 붙잡는다 (그림이 칸보다 작은 동안은 가운데라 조금 밀린다). 처음엔 ⌘+휠만 배율이었는데 「마우스도 마우스패드도, 트랙패드는 두손가락으로」라서 그냥 휠도 배율로 바꿨다. 옮기기는 끌기·⇧+휠·옆으로 쓸기. 원래 크기는 주소와 같이 둔다 (`natOf`): 주소가 바뀔 때 effect로 비우던 때는 앱 WebKit에서 이미 읽은 Blob 그림의 load가 그 effect보다 먼저 와서 크기가 지워져 − +가 글자만 바뀌었다 (「- + 눌렀는데 안됨」, 헤드리스 Chrome에서는 안 나왔다. 앱 WebKit 확인은 화면 밖 WKWebView로). 두 번 누르기 = 맞춤 ↔ 100%(맞춤이 이미 100%면 200%). 400%부터 `image-rendering: pixelated` (SVG는 빼고). 맞춤 크기는 칸 안쪽 크기로 계산해 width·height를 정한다 (칸 크기는 그릴 때마다 재고 ResizeObserver로도: 알림만 기다리면 나란히 보기로 바꾼 뒤 앞 칸 크기로 그려 그림이 비뚤어졌다). 체크무늬는 그림에 깔아 같이 움직인다. 편집기 그림 탭은 배율을 탭마다(`TabData.zoom`) 기억하고 그림 하나·나란히 비교가 같이 쓴다 (단추는 탭 머리, 키는 Workspace가 창에서). 깃 그래프 비교 칸은 ImageDiff가 배율을 쥐고 단추는 아래 줄, 키는 그림을 누른 뒤 (포커스가 `.img-diff`). 비교 두 쪽은 같은 배율에 스크롤을 같은 비율로 (`ScrollGroup`, 마우스로 바꾼 쪽이 앞장서고 우리가 옮긴 자리의 스크롤 알림은 되받지 않는다) | `office-tauri/src/editor/ImageDiff.tsx`, 확대·축소 `editor/ZoomImage.tsx` |
| 마크다운·SVG 미리보기 (SVG는 그림 탭과 같은 `ZoomImage`로 확대·축소·옮기기, 맞춤이면 칸에 꽉 차게 키운다(`grow`, 벡터라). 원래 크기는 글의 width·height·viewBox에서(`svgSize`, 크기 없는 SVG는 브라우저마다 300×150이나 0이라). 배율 단추는 미리보기가 보일 때 탭 머리에, ⌘= ⌘- ⌘0은 미리보기만 볼 때만 (나란히 볼 때는 편집기 글자 크기). 2026-12-11 「svg 미리보기도 좀 지원해줘」: 그림 확대를 넣으며 같이 쓰던 `.ed-image`를 바꿔서 SVG가 왼쪽 위에 작게 붙어 있었다. marked → DOMPurify로 스크립트·이벤트 속성 걷기, 블록마다 원본 줄을 달아 나란히 볼 때 편집기 스크롤 따라가기, 코드 블록은 편집기 문법 색, 저장소 안 그림, 링크: #제목·저장소 안 파일·웹은 기본 브라우저) | `office-tauri/src/editor/Preview.tsx`, 그림 바이트 `read_bytes`·바깥 링크 `open_url`은 `main.rs` |
| 편집기 키, 바뀐 줄 표시, 자동완성 | `office-tauri/src/editor/extensions.ts` |
| 찾기·바꾸기 창 (⌘F, ⌥⌘F): VS Code처럼 오른쪽 위, `3/12` 개수, Aa·ab·.* 토글, 모든 결과 강조 | `office-tauri/src/editor/find.ts` |
| 편집기 테마 (앱 테마와 같은 쪽만 고른다: 어둡게면 어두운 테마만, 밝게면 밝은 테마만. 둘을 따로 기억한다 `ggl.editorTheme.light`·`ggl.editorTheme.dark`, 예전 하나짜리 `ggl.editorTheme`은 맞는 쪽일 때만 이어서 쓴다. 깃 그래프 비교 칸도 같은 테마), 언어별 색칠 (확장자 → 파일 이름(Dockerfile, .gitignore, Cargo.lock …) → 첫 줄 #! 순서, .bak·.example 같은 꼬리는 떼고 본다) | `office-tauri/src/editor/themes.ts`, `office-tauri/src/editor/languages.ts` |
| 파일 목록·읽기·저장 (저장 전에 디스크가 바뀌었는지 본다), 커밋 때 파일 | `office-tauri/src-tauri/src/files.rs` |
| 언어 서버 (Dart, 깔려 있으면 rust-analyzer). 파일을 열 때 켜고 10분 쉬면 끈다 | `office-tauri/src-tauri/src/lsp.rs` |

- 테스트: `cd office-tauri/src-tauri && cargo test`
- 진짜 대화 기록 읽기: `GGL_SESSION=<세션> GGL_CWD=<폴더> cargo test --release reads_a_real_session -- --ignored --nocapture`
- 진짜 키퍼 시험 (시험용 폴더에 따로 띄우고 끝나면 끈다): `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test keeps_a_shell_between_attaches -- --ignored --nocapture`
  (셸 자리에 붙어 친 것과 떨어진 동안 친 것이 다시 붙었을 때 보이는지), 진짜 에이전트 (입력은 안 보낸다, 믿는 폴더에서):
  `GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<폴더> GGL_KEEP_AGENT=claude|codex cargo test runs_a_real_agent_unattached -- --ignored --nocapture`
  상태 (짧은 일을 시키고 파일을 만드는 명령의 허락을 Esc로 거절한다, 키퍼 실행 파일은 `cargo build`로 새로 만든 뒤에): `tracks_a_real_agent_status` (쓰는 법은 테스트 위 주석. Claude는 `--model haiku --permission-mode default`,
  Codex는 `-m gpt-5.6-luna -a on-request -s read-only -c check_for_update_on_startup=false -c features.hooks=false`). Codex에 글자를 보낼 때는 입력칸(›)이 보일 때만: 쉴 때 Esc를 누르면 작업 목록이 열리고 거기서는 글자가 단축키다 (a 보관, h 숨기기 …).
  시험 폴더는 Codex가 이미 믿는 곳이어야 한다 (git 저장소로 만들면 새 폴더로 보고 믿을지 묻는다, 믿으면 사용자 Codex 설정에 적힌다)
  셸 자리: `keeps_shells_in_their_folder` (`cd`한 폴더·앞 프로그램 이름, 키퍼를 끈 뒤 같은 번호로 그 폴더에 새 셸)
  여러 에이전트: `cargo test agents` (규칙 파일이 다 읽히는지, 영역 자르기, OpenCode·Gemini·Grok 화면), 키퍼에서는 `runs_custom_agents`.
  규칙 한 번 읽는 시간: `cargo test --release agents_measure -- --ignored --nocapture` (2026-12-09: 대부분 10~100µs, Copilot 400µs)
  망나니 요청: `survives_a_wide_emoji_in_the_last_cell`, `refuses_odd_requests` (그냥 `cargo test`에 들어 있다)
  사무실 한 번 만드는 시간 (떠 있는 키퍼에 목록만 묻는다): `cargo test office_measure -- --ignored --nocapture` (2026-12-09 디버그: 에이전트 9개 4.9ms)
  (화면을 흉내 내는 python 스크립트 둘: OpenCode 규칙으로 쉼→일함→기다림→끝남, 규칙 없이 쉼→일함→끝남, SIGKILL 뒤 같은 번호·명령으로 복구)
  3단계: `sleeps_and_wakes_a_kept_claude` (퇴근하면 자리가 닫히고 깨우면 같은 번호·대화), `revives_after_the_keeper_dies` (키퍼를 SIGKILL로 꺼도 같은 에이전트 프로세스가 살고 같은 번호·대화로 이어 받기, `GGL_KEEP_AGENT=codex`면 Codex). 모두 `GGL_KEEP_BIN`·`GGL_KEEP_CWD`를 준다.
  홀더(판 4): `swaps_keepers_without_losing_shells` (키퍼를 바꿔도 같은 셸, 바뀌는 동안 나온 글자, 붙은 화면이 다시 붙기, 자리를 닫으면 홀더도 끝),
  `adopts_holders_after_a_keeper_crash` (키퍼 SIGKILL 뒤 꼬리로 화면·제목), 둘 다 `GGL_KEEP_BIN`만. 진짜 에이전트: `swaps_keepers_under_a_real_agent` (`GGL_KEEP_CWD`, 바꾼 앞뒤 화면이 같고 바꾼 뒤에도 일을 시킨다).
  홀더가 죽을 때: `revives_a_shell_whose_holder_died` (`GGL_KEEP_BIN`), 진짜 에이전트 `revives_an_agent_whose_holder_died` (`GGL_KEEP_CWD`).
  앱이 꺼질 때: `outlives_the_app_that_started_it` (키퍼를 띄운 앱 대신 프로세스를 SIGKILL해도 키퍼·셸이 살고 launchd 밑으로).
  이름 바꾸기(2026-12-10) 전 키퍼에서 넘어가기: `revives_from_the_old_records_file` (`panes.json`), `GGL_KEEP_OLD_BIN=<깔린 판 4 skein> cargo test swaps_from_a_keeper_with_old_names`
  판 3에서 넘어가기: `GGL_KEEP_OLD_BIN=<예전 skein> cargo test replaces_an_empty_old_keeper`
  시험 Claude·Codex 대화는 사용자 기록(`~/.claude/projects`, Codex 작업 목록)에 그 폴더 이름으로 남는다
- 진짜 Dart 언어 서버 시험: `cargo test completes_dart_with_the_real_server -- --ignored --nocapture`,
  큰 프로젝트에서 재기 (파일은 안 바꾼다): `GGL_LSP_ROOT=<저장소> GGL_LSP_FILE=lib/x.dart cargo test measures_a_real_project -- --ignored --nocapture`
- 화면 확인 (키퍼 없이 가짜 데이터로, 사용자 화면을 건드리지 않고): `cd office-tauri && npx vite` 다음
  `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir=<임시 폴더>
  --window-size=1440,900 --force-device-scale-factor=2 --virtual-time-budget=5000 --screenshot=out.png
  "http://localhost:1420/?pick=w1:p1&theme=dark"`.
  주소 값: `pick=<에이전트 id>`(목록에서 누른 것처럼 에이전트 탭을 연다), `git=1`, `map=1`(고른 탭을 비워 사무실 보기), `view=agents|files`,
  `motion=off|always`(always는 창이 뒤에 있어도 움직인다: CPU를 잴 때), (실제 앱에서도 `view=agents|files`),
  `root=<저장소>&edit=<파일>&diff=1&quick=1&ed=<편집기 테마 id>`(앱 테마와 밝기가 다르면 Skein 테마. `quick=<검색어>`면 ⌘P 창에 그 글을 넣고 연다), `find=<글>`(찾기 창, `<글>|<바꿀 글>`이면 바꾸기 줄까지), `md=preview|split|code`(마크다운·SVG를 처음 열 때의 보기), `theme=light|dark`,
  `vanish=<에이전트 id>`(미리보기만: 2.5초 뒤 그 에이전트를 목록에서 빼서 끝난 뒤 터미널 보기를 본다),
  깃 그래프 가짜 작업 `stalled=1`(멈춘 머지 띠), `fail=1`(푸시가 거절된 것처럼), `slow=<ms>`(읽는 명령을 늦게 돌려줘서 읽는 중 고리·막대를 본다), `gdiff=<줄>:<파일 번호>`(그 커밋의 그 파일 비교 칸을 연다).
  화면 밖 창(snap.swift, 뒤에서 켠 앱)은 WebKit이 그림 차례를 늦춰서 CodeMirror가 줄 높이를 못 재고 줄 번호가 어긋나 보일 수 있다. 편집기 화면은 헤드리스 Chrome으로도 본다.
  앱과 같은 WebKit으로 보거나 단추를 눌러 보려면 `scripts/snap.swift` (맨 위에 쓰는 법).
  README 화면(`assets/skein/*.webp`, 밝게·어둡게 한 쌍씩 `<picture>`로): 이 가짜 데이터 미리보기를 헤드리스 Chrome(CDP `Page.captureScreenshot`,
  1440×900 @2x, WebP 90)으로 찍었다. 사무실 `?theme=light|dark`, 깃 그래프 그림 비교 `?root=/r&git=1&gdiff=1:5`, 편집기 `?root=/r&edit=README.md&md=split`.
  가짜 이름(freezz-*, Sun-Onboarding)은 `mock.ts`에 이미 공개된 것만 나온다.
  실제 앱은 `open --env "GGL_OFFICE_OPEN=pick=w1:p1" "…/Skein.app"`로 같은 값을 받고, 창은 `screencapture -l <창 번호>`로 찍는다.
  화면이 잠겨 있거나 창이 가려져 있으면 WebKit이 그리지 않아서 하얗게 찍힌다.
- 사용자 화면을 가리지 않는다: 시험용으로 앱을 켤 때는 `open -g`(뒤에서 켜기)로, 창을 앞으로 가져오는(`activate`) 시험이나 측정은 하지 않는다.
  창이 앞에 있어야만 되는 측정(창 앞에서 CPU 재기, 진짜 키 보내기)은 사용자에게 먼저 묻는다.
- 자가 시험 (사용자 화면을 누르지 않고 실제 앱 안에서 잰다): `open -g --env "GGL_OFFICE_OPEN=<값>&selftest=<종류>&log=<임시 폴더의 파일>" "…/Skein.app"`
  - `type`: 열린 대화창에 글자를 넣고 화면에 나오기까지 (`pick=<버려도 되는 에이전트 자리>`와 함께)
  - `keys`: 밖에서 진짜 키를 보낼 때 입력기 이벤트 순서와 보낸 글자를 적는다. 키는 ggl 프로세스에만 보낸다
    (`CGEvent.postToPid`, 다른 앱으로 안 감). 이때 ggl이 앞에 있어야 해서 잠깐 앞으로 가져왔다가 iTerm을 돌려 놓는다
  - `jank`: 지금 화면 20초 동안 그림 간격과 목록 바뀜 알림 수, `switch`: 에이전트를 차례로 누르고 상태 알림을 보낼 때 가장 긴 멈춤
  - `drop`: Tauri가 파일을 떨어뜨렸을 때 보내는 알림을 대화창 가운데로 흉내 내서 (`file=<그림 경로>`, `pick=<버려도 되는 Claude 자리>`) 입력창에 `[Image #N]`이 들어가는지
  - `order`: 목록 첫 줄을 끌어 둘째 줄 뒤에 놓고, 순서가 바뀌고 저장되는지 본 뒤 원래 순서로 되돌린다
  - `office`: 탭이 없을 때 바탕의 사무실에서 직원 수, 10초 동안 그린 장면 수, 첫 직원을 눌렀을 때 열린 탭을 적는다
  - `screen`: 열린 대화창(`pick=<키퍼 자리>`)의 크기와 화면 줄들. 앱을 껐다 켠 뒤 키퍼에 다시 붙은 화면이 그대로인지 본다
  - `shiftenter`: 대화창에 글자 · Shift+Enter · 숫자를 넣고 그려진 입력칸과 커서 줄을 적는다
  - `wheel`: 트랙패드처럼 작은 휠 이벤트 60번(240px)을 보내고 에이전트로 나간 휠 신호 수를 센다
  - `newtab`: 탭 줄 + → 새 터미널을 눌러 셸 화면이 오는지 본다. `which=claude|codex`면 새 Claude·Codex (키퍼에 진짜 자리가 생기니 시험 뒤 닫는다).
    `bypass=1`은 이번 실행에만 권한 건너뛰기를 켜고 (설정에 남기지 않는다), `exit=1`은 `/exit`로 에이전트를 끄고 머리가 "터미널"이 되는지, 셸에 친 글이 나오는지 본다
  - `gitops`: 깃 그래프(`root=<버려도 되는 저장소>&git=1`)에서 feature 라벨 줄 더블클릭 체크아웃, 오른쪽 클릭 메뉴로 main 체크아웃,
    태그 만들기 창으로 태그 달기를 진짜 git으로 해 본다 (main·feature 브랜치가 있는 임시 저장소를 만들어서)
  - `preview`: 연 마크다운(`root=&edit=`)을 미리보기로 바꿔 블록·코드 색 조각·그림(Blob으로 읽혔는지)·걸러진 스크립트를 세고,
    ⇧⌘V로 글↔미리보기를 오간 뒤 첫 그림 링크를 눌러 그림 탭이 뜨는지 본다
  - `count`: 켠 뒤 14초부터 30초 동안 움직임 타이머(`ticker.ts`)가 장면을 보낸 수 (CPU를 잴 때 정말 움직였는지 확인).
    `fps=<N>`으로 움직임 횟수를 바꿔 잴 수 있다. 창이 가려지면 WebKit이 그리지 않으니 ggl을 맨 앞에 두고 잰다.
- 대화창 글자 입력은 xterm에 맡기지 않는다 (`AgentTerminal.tsx`의 `handleTextInput`). 이 WebKit에서 macOS 한글 입력기는
  조합 이벤트 없이 앞 글자를 바꿔 끼우는데 (`insertText "ㅁ"` → `insertReplacementText "뮤"`), xterm은 바꿔 끼우기를 버려서
  모음과 받침이 사라졌다. 숨은 입력칸의 글을 앞과 비교해서 지우개(DEL) + 새 글로 보낸다. 글자를 만드는 키는 xterm이 손대지 않는다.
  xterm은 그 숨은 입력칸을 이벤트 없이 비우거나 바꾼다 (포커스가 빠질 때, Enter·Ctrl+C·붙여넣기 뒤, 오른쪽 클릭 때 고른 글).
  그걸 모르고 예전 글과 비교해서, 글을 쓰다 다른 곳을 눌렀다 돌아와 한글을 치면 써 둔 글이 지워졌다 (2026-12-08).
  그래서 입력칸의 `value`를 가로채 바뀔 때마다 비교 기준을 맞추고, 포커스가 빠질 때 비우는 것만은 막아 글을 남긴다
  (입력기는 앞 글자를 바꿔 끼우는데, 빈 입력칸이면 바꿀 글자가 없어 그 글자가 한 번 더 들어갈 수 있다). 에이전트를 바꿀 때는 비운다.
  붙여넣기는 xterm이 보내므로 브라우저가 입력칸에도 넣는 기본 동작은 막는다 (안 막으면 위 비교가 같은 글을 한 번 더 보낸다).
- 대화창 화면은 하나만 두고 에이전트를 바꾸면 붙는 자리만 갈아 끼운다.
- 에이전트 목록 순서는 상태와 상관없이 고정한다. 상태 순으로 줄을 세우면 상태가 바뀔 때마다 줄이 움직여서 버벅여 보였다.
  사용자가 끌어서 바꾼 순서만 따르고, 새 에이전트는 그 묶음 맨 아래에 붙는다 (일을 시켰다고 위로 올라오지 않는다). 지도도 같은 순서.
- 막 띄운 에이전트는 터미널 제목이 비었거나 띄운 명령 그대로라 (`claude --dangerously-skip-permissions`) "폴더 · Claude"로 부른다 (`office.rs`).
- 대화창 스크롤: xterm은 휠 이벤트 하나에 (얼마나 굴렸든) 휠 신호를 하나만 보내고 에이전트는 한 칸에 3줄쯤 넘겨서 튀었다.
  `AgentTerminal.tsx`의 `smoothWheel`이 쓸어 넘긴 거리를 모아 (설정의 휠 줄 수 × 줄 높이)마다 한 칸씩 보낸다. 화면은 16ms마다 모아 보낸다 (`term.rs` BATCH).
- 앱을 `open -g`로 뒤에서 켜면 WebKit이 타이머를 크게 늦춘다. 자가 시험의 `sleep`이 몇 배 길어지니 결과를 기다릴 때는 기록 파일을 조금씩 확인한다.
- git을 다시 읽는 것(바뀐 파일, 파일 목록, 깃 그래프)은 그 저장소에서 일하는 에이전트의 상태가 바뀔 때만, 1.5초에 한 번으로 모아서 한다.
  큰 저장소(Sun-Onboarding)는 한 번에 바뀐 파일 70ms, 깃 그래프 600개 130ms, 파일 목록 40ms가 든다.
  뒤에서 도는 일의 비용: `GGL_COST_REPO=<저장소> cargo test --release measures_background_costs -- --ignored --nocapture`
- 앱: `cd office-tauri && npx tauri build --bundles app` → `src-tauri/target/release/bundle/macos/Skein.app`
- 키퍼는 앱과 같은 실행 파일(`…/MacOS/skein keep`)이다. 자리마다의 홀더는 `…/holders/bin/<규약>-<해시>/skein-hold`로 보인다 (끄면 그 자리가 꺼진다). 앱만 끌 때 `pkill -f "MacOS/skein"`처럼 넓게 잡으면 키퍼까지 꺼져서
  그 안의 에이전트가 모두 꺼진다 (`MacOS/skein$`로). 다시 깔 때는 지우고 새로 복사해야(`rm -rf` + `ditto`) 떠 있는 키퍼의 실행 파일이 다치지 않는다.
- 설치 ("다시 깔아줘"): `cd office-tauri && sh scripts/install-app.sh --open` → 빌드해서 `/Applications/Skein.app`에 깔고
  (Finder 응용 프로그램·Launchpad에 보이게), 떠 있던 Skein을 끄고 새 것을 뒤에서 켠다. 빌드 폴더의 앱은 앱 목록에 안 보인다.
  깔기 전에 `scripts/sign-app.sh`가 늘 같은 자체 서명 인증서로 서명한다 (2026-12-10 「clear나 새 에이전트를 켤 때마다 권한을 달라고 반복」).
  빌드가 붙이는 링커 임시 서명(adhoc)이면 macOS 개인정보 보호(TCC)가 앱을 빌드마다 바뀌는 cdhash로만 기억해서, 다시 깔 때마다
  폴더 허락(바탕화면·문서·다운로드·사진·음악)이 사라졌다. 키퍼가 띄운 에이전트가 하는 일은 모두 `/Applications/Skein.app`이 한 일로 치고
  (tccd 기록의 `responsible_path`), 맞춰 보는 것은 떠 있는 키퍼가 아니라 디스크의 번들이다 (`Failed to match existing code requirement … cdhash`).
  홈 폴더에서 켜거나 `/clear` 한 Claude는 폴더를 훑으며 그 폴더들을 건드린다. 자체 서명이면 지정 요구사항이
  `identifier "com.neatkyu.skein" and certificate leaf = H"…"`로 늘 같아서 한 번 허락하면 남는다. 인증서·열쇠는
  `~/Library/Application Support/com.neatkyu.skein/signing/`의 따로 둔 키체인 (로그인 키체인은 안 건드린다, 그 폴더를 지우면 새로 만들고 허락을 한 번 더 묻는다).
  codesign은 검색 목록의 키체인에서만 신원을 찾아서 서명하는 동안만 목록에 넣었다가 되돌린다. 서명을 못 하면 경고만 내고 임시 서명으로 깐다.
  TCC 기록은 `log show --predicate 'subsystem == "com.apple.TCC"'`의 `AUTHREQ_PROMPTING`(물은 것)·`Failed to match`(못 알아본 것)로 본다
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
- 2026-12-09 폰 연결 다리(snow)와 설정 화면을 넣은 뒤: 실행 파일 9,058,240 → 9,257,392바이트 (+195KB). QR 그리기(uqr)는 QR을 띄울 때만
  불러오는 10KB. 다리는 꺼져 있으면 스레드도 없고, 켜면 기다리는 스레드 + 폰마다 둘 (화면을 보면 하나 더). 다리만 따로 띄워 재면(`skein bridge-test`) 메모리 2.6MB,
  가만히 있을 때 CPU 0% (폰이 15초마다 ping).
- 2026-12-11 다른 제품과 비교 (README 「왜 Skein인가」, 「기존 타사 제품대비 얼마나 성능이 좋아졌다」): Orca 1.4.304(Electron, GitHub Releases arm64 zip)와
  herdr 0.9.5를 잠깐 깔아 같은 조건(이 저장소 하나, 뒤에서 켜고 1~2분 뒤, 창은 뒤에)으로 쟀다. 재기 `office-tauri/scripts/measure-app.py`
  (그 앱 몫 프로세스 = 앱 pid + macOS가 그 앱 책임으로 치는 것 + 경로 조각. phys_footprint 합, 60초 CPU, 셸·그 안의 명령은 뺀다).
  Skein 9.7MB · 146MB · 0.13%, 터미널 4개 176MB · 0.03% / Orca 649MB · 880MB · 3.2%, 975MB · 1.8% / herdr 22MB · 16MB · 0.6%, 17MB · 0.6% (터미널 앱 빼고).
  앱 `kill -9` 뒤 터미널은 셋 다 살고, 뒤에서 쥔 프로세스(키퍼 / `orca-terminal-host` / herdr 서버)까지 죽이면 Skein만 산다.
  다시 잴 때 주의: Skein은 사용자 키퍼 · 웹뷰 저장소 · 브리지(포트 47821)와 섞이지 않게 번들 식별자만 바꾼 사본(`com.neatkyu.skein.bench`,
  임시 서명)을 짧은 HOME(`~/.skein-bench`)으로 켠다 (스크래치 폴더 HOME은 `keep.sock` 경로가 104바이트를 넘어 키퍼가 못 뜬다).
  키퍼 폴더 전체를 경로 조각으로 주면 `--settings`로 띄운 Claude까지 잡히니 `holders/bin/`만 준다.
  Orca는 켜자마자 `~/.claude/settings.json`(훅 16곳 · 상태 줄), `~/.codex/config.toml`·`hooks.json`, `~/.cursor/hooks.json`,
  `~/.gemini/config/hooks.json`, `~/.config/opencode`, `~/.orca`, `~/.agents/skills`를 고친다: 먼저 백업하고 끝나면 되돌린다.
  이 맥에는 예전 Orca 기록(`~/Library/Application Support/orca`, 저장소 11개)이 남아 있어서 그대로 켜면 CPU 28%로 부풀었다 →
  기록을 잠깐 옆으로 치우고 새 상태로 쟀다. Orca 창은 `open -g`로 켜도 다시 열리면 맨 앞에 떠서 `NSRunningApplication.hide()`로 숨겼다.
  Orca는 창 프로세스가 내려가면 450~540MB까지 내려간다.
- 2026-12-11 메모리 나눠 보기 (「herdr보다 많이 잡아먹는 원인」): 키퍼 7.2MB + 홀더 1.2MB씩은 herdr(서버+클라이언트 17MB)보다 작고,
  나머지는 WebKit이다 (빈 페이지만 50MB: 웹뷰 29 + GPU 11 + 네트워크 6 + 오디오 3, 창 크기 바탕 그림이 레티나 2배라 20MB).
  웹뷰의 대부분은 GPU 버퍼(footprint의 `Owned physical footprint (unmapped) (graphics)`, `footprint -v`의 DRT 칸으로 하나씩):
  화면 밖 WKWebView로 잰 화면별 그래픽 = 편집기 62 · 깃 그래프 65 · 사무실 93 · 대화창 113MB. 사무실은 화면 크기 캔버스
  (그리는 것 + 바닥 그림 `paintFloor`), 대화창은 xterm WebGL이 칸 크기 버퍼 3벌. 탭을 바꿀 때마다 사무실 캔버스나 xterm을 새로 만들고
  (보이는 탭만 띄운다) 예전 것은 GC가 올 때까지 GPU 버퍼를 쥔다 (xterm WebGL은 `loseContext`를 안 부르고, 켤 때 확인용 문맥을 하나 더 만든다):
  사무실 ↔ 대화창 12번에 그래픽 94 → 185MB, 1분 뒤 92MB. 실제 앱은 켠 지 23초 194MB → 5분 350~384MB (11.3~11.8MB 버퍼 15개).
  그래서 사무실 캔버스는 1.5배로 그린다 (`MAX_DPR`, 「사무실 캔버스를 1.5배로」): 두 장이 11.8 → 6.7MB씩, 가만히 사무실 그래픽 93 → 83MB.
  아직 안 한 것: 내릴 때 캔버스 `width = 0`·WebGL `loseContext()`로 GC를 기다리지 않고 바로 놓기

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
