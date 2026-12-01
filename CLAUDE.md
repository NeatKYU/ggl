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
