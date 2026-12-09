# 에이전트 아이콘 (2026-12-09)

+ 메뉴, 에이전트 목록, 고르기 창에 그리는 각 회사의 공식 아이콘. `python3 scripts/make-agent-icons.py`가
이 폴더를 읽어 `src/agentIcons.ts`를 만든다 (손으로 고치지 말고 여기 파일을 바꾸고 다시 만든다).
파일 이름 = Skein의 에이전트 id (`src-tauri/src/agents.rs`의 `CATALOG`). Claude·Codex는 `src/brandIcons.tsx`.

| 파일 | 어디서 |
| --- | --- |
| copilot, gemini, cursor, opencode, amp, grok, qwen, kimi, kilo, cline, devin, kiro, agy, hermes, qodercli, muse, mastracode | lobe-icons 1.107.0 (`@lobehub/icons-static-svg`, MIT, 아래): githubcopilot, gemini-color, cursor, opencode, amp-color, grok, qwen-color, kimi-color, kilocode, cline, devin-color, kiro-color, antigravity-color, hermesagent, qoder-color, muse-color, mastra |
| pi | pi.dev `logo-auto.svg` (pi-mono), 둘레 여백을 줄였다 |
| omp | oh-my-pi `assets/icon.svg`, 흰 막대를 글자색으로·정사각형으로 |
| droid | factory.ai `favicon.svg`, 검은 바탕을 빼고 꽃 모양만 글자색으로 |
| letta | letta.com 첫 화면의 로고에서 기호만 |
| maki | maki `site/android-chrome-192x192.png`를 64px로 |

로고와 이름은 각 회사의 상표다. 그 에이전트를 가리키는 데만 쓴다.

## lobe-icons 라이선스

MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
