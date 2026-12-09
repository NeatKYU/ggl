# 에이전트 상태 규칙

herdr(https://github.com/herdrdev/herdr, Apache-2.0)의 `distribution/agent-detection/*.toml`을 그대로 옮겨 왔다
(2026-12-05 판, 라이선스 전문은 `LICENSE-herdr.txt`). `src/agents.rs`가 앱에 넣어(`include_str!`) 키퍼가 화면을 읽을 때 쓴다.

- 규칙마다 화면의 한 영역(`region`)에서 글자(`contains`)·정규식(`regex`, `line_regex`)·`any`/`all`/`not` 묶음을 본다.
  맞은 규칙 가운데 `priority`가 가장 높은 것의 `state`가 지금 상태다 (같으면 먼저 적힌 것). 맞은 게 없으면 쉼.
- Claude와 Codex는 실제로 띄워서 맞춘 `src/detect.rs`를 쓴다 (그래서 herdr의 claude·codex 파일은 옮기지 않았다).
- 새 판으로 바꿀 때는 herdr 저장소의 같은 폴더에서 파일만 다시 복사하고 `cargo test agents`를 돌린다.
