<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="office-tauri/src/assets/logo-dark-128.png">
  <img src="office-tauri/src/assets/logo-128.png" width="88" alt="">
</picture>
<br>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="office-tauri/src/assets/wordmark-dark.svg">
  <img src="office-tauri/src/assets/wordmark.svg" height="56" alt="Skein">
</picture>

### AI 코딩 에이전트 여럿을 한 창에서 띄우고, 지켜보고, 말을 거는 macOS 편집기

Claude Code · Codex 같은 에이전트를 프로젝트마다 띄우고, 지금 무엇을 하는지 사무실 그림으로 보고,<br>대화창에서 바로 말을 걸어요. 앱을 꺼도 에이전트는 계속 돌아요.

[![macOS](https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white)](#설치) [![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app) [![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)](https://www.rust-lang.org) [![React 18](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev) [![폰 앱 Flutter](https://img.shields.io/badge/%ED%8F%B0%20%EC%95%B1-Flutter-02569B?logo=flutter&logoColor=white)](#폰-앱-설치)

[왜 Skein인가](#왜-skein인가) · [기능](#기능) · [설치](#설치) · [사용법](#사용법) · [단축키](#단축키) · [구조](#구조) · [개발](#개발)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/skein/office-dark.webp">
  <img src="assets/skein/office-light.webp" alt="Skein 사무실: 왼쪽은 프로젝트별 에이전트 목록, 가운데는 빌딩 단면으로 그린 사무실, 오른쪽은 팀별 안내판">
</picture>

<p align="center"><sub>탭을 다 닫으면 보이는 사무실. 프로젝트마다 팀 층이 있고, 에이전트는 하는 일에 따라 층을 오가요.</sub></p>

## 왜 Skein인가

비슷한 일을 하는 [Orca](https://github.com/stablyai/orca)(Electron 앱)와 [herdr](https://github.com/herdrdev/herdr)(터미널 안에서 도는 TUI)를
같은 맥에서 같은 조건으로 깔아 재 봤어요 (2026-12-11).

| | **Skein** | Orca 1.4.304 | herdr 0.9.5 |
|---|---|---|---|
| 설치 크기 | **9.7MB** | 649MB (67배) | 22MB + 터미널 앱 |
| 메모리, 프로젝트 하나를 연 채 가만히 | **146MB** | 880MB (6.0배) | 16MB + 터미널 앱 |
| 메모리, 터미널 4개를 띄운 채 | **176MB** | 975MB (5.5배) | 17MB + 터미널 앱 |
| CPU, 가만히 둔 60초 평균 | **0.13%** | 3.2% | 0.6% |
| CPU, 터미널 4개 60초 평균 | **0.03%** | 1.8% | 0.6% |
| 앱을 강제로 끄면 | 터미널 · 에이전트 계속 돎 | 계속 돎 | 계속 돎 |
| 뒤에서 터미널을 쥔 프로세스까지 죽으면 | **계속 돎** | 꺼짐 | 꺼짐 |

- **Orca보다 67배 작고 메모리는 6분의 1**: Electron 앱은 Chromium 브라우저를 통째로 싣고 다니지만,
  Skein은 macOS에 들어 있는 WebKit으로 화면을 그리고 나머지는 Rust예요. 앱 안에 키퍼 · 홀더 · 폰 브리지까지 들어 있는데도
  herdr 실행 파일(22MB)보다 작아요.
- **가만히 있으면 CPU를 거의 안 써요**: 바뀐 게 있을 때만 다시 그리고, 창이 가려지면 움직임도 멈춰요.
- **무엇이 죽어도 에이전트는 살아 있어요**: Skein은 자리마다 작은 홀더(`skein-hold`, 1.2MB)가 그 자리의 터미널을 쥐어요.
  시험에서 앱과 키퍼를 둘 다 `kill -9`로 꺼도 터미널 4개가 그대로 살아 있었어요. Orca는 터미널 데몬(`orca-terminal-host`),
  herdr는 서버가 죽으면 그 안의 명령이 같이 꺼졌어요.
- **내 설정을 건드리지 않아요**: Orca는 켤 때 `~/.claude/settings.json`의 훅 16곳과 상태 줄, Codex · Cursor · Gemini · OpenCode
  설정을 고치고 스킬을 깔았어요. Skein은 Claude에 자기 설정 파일을 `--settings`로 따로 붙여서 사용자 파일은 그대로예요.
- herdr는 터미널 안에서 도는 만큼 Skein보다 가볍지만, 띄울 터미널 앱(iTerm, Ghostty …)이 따로 있어야 하고
  편집기 · 깃 그래프 · 사무실 같은 화면은 없어요.

<details>
<summary><b>어떻게 쟀나</b></summary>
<br>

- MacBook Air (Apple M2, 메모리 16GB), macOS 26.4.1. 셋 다 공식 배포판 (Orca는 GitHub Releases의 arm64 zip, herdr는 공식 설치 스크립트)을
  잠깐 깔아 재고 지웠어요. 서로 섞이지 않게 Skein은 따로 둔 데이터 폴더로, Orca는 기록이 빈 새 상태로 켰어요.
- 모두 이 저장소 하나만 열었어요 (Orca는 홈 폴더를 기본으로 하나 더 열어요). 앱은 뒤에서 켜고 창은 다른 창 뒤에 두거나 숨겼어요.
- 메모리는 Activity Monitor와 같은 `phys_footprint`를 그 앱 몫의 모든 프로세스에 더한 값이에요: macOS가 그 앱 몫으로 치는
  WebKit · Electron 도우미, 데몬, 키퍼 · 홀더. 셸과 그 안에서 도는 명령은 셋 다 뺐어요. 켜고 1~2분 뒤에 쟀어요.
- CPU는 60초 동안 그 프로세스들이 쓴 CPU 시간을 60초로 나눈 값이에요.
- 터미널 4개: Skein은 키퍼에 셸 자리 4개(터미널 탭 하나를 연 채), Orca는 `orca terminal create` 4번, herdr는 칸 4개로 나눴어요.
- 살아남기: 터미널에서 `sleep`을 돌려 두고 앱을 `kill -9`로 끈 뒤, 뒤에서 터미널을 쥔 프로세스(Skein 키퍼, Orca `orca-terminal-host`,
  herdr 서버)도 `kill -9`로 껐어요.
- herdr 값에는 herdr를 띄운 터미널 앱이 빠져 있어요. 한 번씩 잰 값이라 조금씩 흔들려요. Orca는 창을 닫으면(창 프로세스가 내려가면)
  메모리가 450~540MB까지 내려갔어요.
- 재는 스크립트: [`office-tauri/scripts/measure-app.py`](office-tauri/scripts/measure-app.py)

</details>

## 기능

### 에이전트를 한곳에서

- **여러 에이전트**: Claude Code, Codex와 Copilot, Gemini, Cursor, OpenCode, Amp, Droid, Grok, Qwen, Kimi, Kilo, Cline, Devin, Kiro,
  Antigravity, Hermes, Qoder, Letta, Pi, OMP, MastraCode, Maki, Muse. 목록에 없는 에이전트도 명령을 적어 직접 더할 수 있어요.
- **꺼도 계속 도는 에이전트**: 에이전트와 터미널은 따로 떠 있는 프로세스(키퍼)가 맡고, 자리마다 작은 홀더(`skein-hold`)가 그 자리의
  터미널을 쥐고 있어요. Skein을 끄거나 다시 켜도, 새 판을 깔아 키퍼가 바뀌거나 키퍼가 죽어도 에이전트는 그대로예요.
  맥을 다시 켜면 떠 있던 에이전트를 다시 띄워요 (Claude·Codex는 같은 대화로).
- **상태를 한눈에**: 에이전트마다 일하는 중(노랑) · 허락 기다림(빨강) · 안 읽음(청록) · 쉬는 중(회색). 일하거나 끝나면 맥박이 뛰고, 나를 기다리면 빨간 빛이 퍼져요.
- **퇴근 · 깨우기**: 쉬는 Claude를 내려 메모리를 비우고, 나중에 같은 대화로 다시 띄워요.
- **Claude 계정 전환**: 계정 전환 도구 `ccsw`가 깔려 있으면 상태 줄에 지금 계정과 한도가 보이고 눌러서 바꿀 수 있어요.

### 사무실

- 탭을 다 닫으면 텍스트 아트 빌딩 단면이 떠요. 맨 위층은 자료실 · 휴게실 · 대표실, 그 아래 프로젝트마다 팀 층(팀 이름과 팀 색, 층 번호는 없어요), 맨 아래는 서버실이에요.
- 에이전트는 직원이에요. 하는 일에 따라 승강기로 층을 오가요: 웹을 찾으면 자료실, 명령을 돌리면 서버실, 허락을 기다리면 대표실 앞. 새 직원은 서버실 왼쪽 입구로 들어와 승강기를 타요.
- 서버실 콘솔은 세 대씩 세로로 쌓여 있고, 명령을 돌리는 직원이 많아지면 오른쪽에 한 줄씩 늘어나요. 직원은 콘솔 옆에 서고, 화면에 번호 · 명령 · 돈 시간이 떠요 (끝나면 ✓·✗와 걸린 시간이 잠깐 남고, 비운 책상에는 `>_`).
- 뒤에 돌려 둔 명령은 「하청」으로 맡긴 에이전트 옆자리에 앉아 있어요 (같은 줄이면 점선으로 잇고, 마우스를 올리거나 그 에이전트 탭을 고르면 같이 칠해요).
- 오른쪽 팀별 안내판에는 팀마다 직원의 번호 · 이름 · 하는 일 · 컨텍스트 · 메모리가 보여요. 팀원 · 하청은 맡긴 에이전트 밑에 들여 써요.
  컨텍스트는 자동 압축까지 얼마나 찼는지(%, 70%부터 노랑 · 85%부터 빨강), 메모리는 그 에이전트가 쓰는 양이고, 팀 줄 끝에는 팀 메모리 합이 떠요.
- 화면 크기에 맞춰 꽉 차요 (넓은 화면이면 건물 · 안내판이 넓어지고, 남는 높이만큼 층이 높아지고, 팀이 많으면 작게 그려요).

### 대화창

- 에이전트 탭은 머리 한 줄(이름 · 프로젝트 · 상태)과 대화창이에요. 한글 입력이 그대로 되고, ⌘+클릭으로 링크를 열어요.
- 파일을 대화창 위에 놓으면 대화에 붙고 (그림은 Claude가 `[Image #N]`으로 받아요), 그 밖에 놓으면 새 탭으로 열려요.
- 에이전트가 말한 파일 경로(`docs/app-icons.md`, `src/App.tsx:285`)를 ⌘+클릭하면 Skein 편집기 탭으로 열려요 (`:줄`이 있으면 그 줄로).

### 편집기와 git

- 파일 목록, `⌘P` 빠른 열기, `⇧⌘F` 모든 파일 내용에서 찾기, VS Code 같은 편집기, 마크다운 · SVG 미리보기, 언어 서버(Dart, 깔려 있으면 rust-analyzer).
- 깃 그래프(체크아웃 · 풀 · 푸시 · 머지 · 체리픽 · 태그)와 비교 칸. 커밋 안 한 파일을 되돌리고, 고른 줄을 에이전트에게 다시 건네요.
- 그림(PNG · JPG · GIF · WebP · SVG…)은 바뀌기 전과 후를 나란히 놓고 크기 · 용량을 같이 보여 줘요. 마우스 휠과 트랙패드로 확대 · 축소돼요.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/skein/editor-dark.webp">
        <img src="assets/skein/editor-light.webp" alt="편집기에서 마크다운을 글과 미리보기로 나란히 본 화면">
      </picture>
      <p align="center"><sub>편집기 · 마크다운 나란히 보기</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/skein/git-dark.webp">
        <img src="assets/skein/git-light.webp" alt="깃 그래프 아래 비교 칸에서 SVG 그림을 커밋 전과 후로 나란히 본 화면">
      </picture>
      <p align="center"><sub>깃 그래프 · 그림 비교</sub></p>
    </td>
  </tr>
</table>

### 폰 앱

같은 Wi-Fi의 폰(`office-tauri/mobile`, Flutter)에서 에이전트 목록과 화면을 보고, 글을 보내고, 허락 · 거절해요.
처음 한 번 맥 화면의 QR을 찍어 등록해요. 중계 서버나 Tailscale 없이 폰이 맥에 바로 붙고, 주고받는 것은 모두 암호화해요.

## 설치

아직 내려받는 판(`.dmg`)은 없어요. 이 맥에서 직접 빌드해서 `/Applications`에 앱으로 깔아요.

### 1. 준비물

Xcode 명령줄 도구(git 포함), [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 18 이상이 필요해요. 이미 있으면 건너뛰어요
(`xcode-select -p`, `cargo --version`, `node --version`으로 확인).

```sh
xcode-select --install                                            # Xcode 명령줄 도구
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # Rust
brew install node                                                 # Node.js (Homebrew가 없으면 nodejs.org에서)
```

### 2. 빌드해서 깔기

```sh
git clone https://github.com/NeatKYU/ggl.git skein
cd skein/office-tauri
npm install
sh scripts/install-app.sh --open
```

처음 빌드는 Rust 꾸러미를 받아 컴파일하느라 몇 분 걸려요 (다음부터는 바뀐 것만). 끝나면 `/Applications/Skein.app`에 깔리고 뒤에서 켜져요.
Launchpad · Spotlight에서 「Skein」으로 찾을 수 있으니 Dock에 고정해 두면 편해요.
`--open` 없이 `sh scripts/install-app.sh`만 하면 깔기만 하고 켜지 않아요. `/Applications`에 쓸 수 없는 계정이면 `~/Applications`에 깔아요.

<details>
<summary><b>설치 스크립트가 하는 일</b></summary>
<br>

1. `npx tauri build --bundles app`으로 앱을 빌드해요.
2. 자리마다 터미널을 쥐는 홀더 `skein-hold`를 앱 안(`Contents/MacOS/`)에 넣어요.
3. 이 맥에서만 쓰는 인증서로 늘 같은 서명을 해요 (`scripts/sign-app.sh`). 처음 한 번 인증서를 만들어 Skein 데이터 폴더의 `signing/` 키체인에 두고,
   로그인 키체인은 건드리지 않아요. 그래서 에이전트가 바탕화면 · 문서 · 다운로드 폴더를 열 때 macOS가 묻는 허락을 한 번 하면 다시 깔아도 기억해요.
4. 앱을 `/Applications`에 복사하고 Launchpad에 알려요.
5. `--open`이면 떠 있던 Skein을 끄고 새로 깐 것을 뒤에서 켜요. 키퍼는 끄지 않아서 에이전트는 그대로예요.

</details>

### 3. 처음 켤 때

- 쓸 에이전트를 고르는 창이 떠요. 이 맥에 설치된 것은 미리 켜져 있어요.
- 왼쪽 아이콘 줄 맨 위(로고 아래)의 `+`로 프로젝트를 더해요: 이 맥의 폴더(git 저장소)를 고르거나, GitHub에서 저장소를 받아요.
- 에이전트가 바탕화면 · 문서 · 다운로드 폴더를 열면 macOS가 Skein의 접근을 허락할지 물어요. 한 번 허락하면 돼요.

### 업데이트

```sh
cd skein && git pull
cd office-tauri && npm install && sh scripts/install-app.sh --open
```

다시 깔아도 에이전트는 꺼지지 않아요. 새로 깐 Skein이 켜지면 키퍼도 새 판으로 바꾸는데, 에이전트는 홀더에 남아 있어서
열린 대화창은 잠깐 끊겼다가 저절로 다시 붙어요.

판은 `skein-v0.2.0` 같은 태그로 남아요. 새 기능이면 가운데 수, 고침이면 끝 수, 쓰던 것이 깨지면(에이전트를 다시 띄워야 하거나 설정을 다시 해야 하면) 앞 수가 올라요.
판마다 바뀐 것은 `git tag -n30 --sort=-v:refname 'skein-v*'`로 봐요.

### 지우기

1. Skein에서 에이전트와 터미널을 모두 종료하거나 퇴근시키고 앱을 꺼요. 키퍼는 자리도 지켜보는 Skein도 없으면 10분 뒤 스스로 끝나요.
2. 앱을 지워요.
   ```sh
   rm -rf /Applications/Skein.app
   ```
3. 설정 · 기록 · 서명 인증서까지 지우려면:
   ```sh
   rm -rf ~/Library/Application\ Support/com.neatkyu.skein ~/Library/Caches/com.neatkyu.skein ~/Library/WebKit/com.neatkyu.skein
   ```

### 폰 앱 설치

[Flutter](https://flutter.dev) 3.41 이상이 필요해요. 폰을 USB로 맥에 연결하고:

```sh
cd office-tauri/mobile
flutter run --release              # 연결된 폰에 깔고 켜기
flutter build apk --release        # 안드로이드 설치 파일만 만들기 (build/app/outputs/flutter-apk/app-release.apk)
```

아이폰은 처음 한 번 `open ios/Runner.xcworkspace`로 Xcode를 열어 Signing & Capabilities에서 서명 팀을 고른 뒤 `flutter run --release`를 해요.
깐 뒤에는 맥의 `설정 → 폰 연결`에서 QR을 띄워 폰 앱으로 찍어요.

## 사용법

### 에이전트 띄우기

- 처음 켜면 쓸 에이전트를 고르는 창이 떠요. 나중에 `설정 → 에이전트`에서 바꾸거나 직접 더해요 (설치 안 된 에이전트는 맨 아래에 접혀 있어요).
  「쓸 에이전트」 목록에서 Claude Code · Codex 줄을 누르면 그 아래에 모델 · 추론 강도 · 권한 건너뛰기 · 추가 옵션이 펴져요.
  「설정 그대로」면 각자의 설정 파일을 따르고, 목록에 없는 이름은 「직접 입력…」으로 적어요.
- 탭 줄의 `+`를 누르면 새 터미널이나 새 에이전트를 띄워요. 지금 보는 에이전트의 폴더(없으면 지금 프로젝트)에서 켜져요.
- 프로젝트 줄에 마우스를 올리면 끝에 `+`가 떠요: 그 폴더에서 새 에이전트 · 터미널을 띄워요.

### 왼쪽 목록

- 프로젝트 폴더별로 에이전트를 보여 줘요. 누르면 에이전트 탭이 열리고 대화창에 바로 칠 수 있어요 (탭 줄 · 사무실에서 열어도, `+`로 새로 띄워도 같아요). 끌어서 순서를 바꿀 수 있어요.
- 프로젝트는 왼쪽 아이콘 줄 맨 위(로고 아래)의 `+`나 `설정 → 프로젝트`로 더해요. `+`를 누르면 「프로젝트 추가」 창에서 두 가지 가운데 골라요 (←→ · Enter로도).
  - 「이 맥에서 폴더 고르기」: 폴더 고르기 창에서 git 저장소를 골라요 (⌘를 누른 채 여러 폴더를 한 번에 골라도 돼요).
  - 「GitHub에서 가져오기」: 같은 창이 저장소 목록으로 바뀌어요 (`‹`로 돌아가요). 내 저장소 목록(내 것 · 함께 일하는 것 · 조직의 것, 최근에 푸시한 차례)에서 찾아 고르거나,
    주소(`https://github.com/owner/이름`, `git@github.com:…`)나 `owner/이름`을 붙여 넣고 받기(Enter)를 눌러요.
    받을 곳(처음엔 더한 프로젝트들이 가장 많이 모인 폴더, 「바꾸기」로 바꾸면 기억해요) 아래에 저장소 이름으로 받고 프로젝트로 더해요.
    받는 동안 진행 막대가 보이고 「그만두기」를 누르면 멈추고 받던 폴더를 지워요. 그 자리에 같은 저장소가 이미 있으면 받지 않고 그 폴더를 더해요.
    목록은 연결한 GitHub 계정이 볼 수 있는 저장소예요. 검색 칸 오른쪽의 계정 이름을 누르면 그 자리에서 계정을 바꾸거나 더해요. 주소로 받기는 연결 없이도 돼요.
  - 창 아래 「GitHub 연결」 칸에서 바로 연결해요: 「GitHub로 로그인」을 누르면 일회용 코드가 뜨고, 「코드 복사하고 브라우저 열기」 → GitHub에서 승인하면 끝이에요.
    연결돼 있으면 지금 계정이 보이고, 「계정 추가」로 계정을 더하거나 「이 계정 쓰기」로 바꿔요.
  더한 프로젝트는 파일 목록 · 깃 그래프에도 같이 보이고, 에이전트가 없어도 목록에 폴더로 보여요.
- `설정 → GitHub`: 같은 GitHub 연결(로그인 · 계정 바꾸기)에 「git도 이 계정으로」가 더 있어요. 켜면 이 맥의 git이 GitHub에 푸시 · 풀할 때도 그 계정을 써요.
  로그인은 [GitHub CLI](https://cli.github.com)(`gh`)가 키체인에 맡고 Skein은 토큰을 갖지 않아요. `gh`가 없으면 `brew install gh`로 먼저 깔아요.
- 빼기는 프로젝트 줄의 `…`(오른쪽 클릭도) → 「프로젝트 빼기」나 `설정 → 프로젝트`의 「빼기」로 해요. 목록에서만 빠지고 폴더는 그대로예요.
  에이전트가 일하는 폴더는 더하지 않아도 보이니, 거기서 일하는 에이전트가 있으면 「퇴근하고 빼기」(쉬는 Claude만, 나중에 깨울 수 있어요)나 「종료하고 빼기」로 한 번 더 물어요.
- 폴더 이름을 바꾸고 옛 이름을 링크로 남겼으면 옛 경로에서 띄운 에이전트도 새 이름 프로젝트에 같이 묶여요.
- `+`로 띄운 터미널은 그 터미널이 있는 폴더의 프로젝트 안, 에이전트 아래에 한 줄로 보여요 (도는 프로그램 이름, 프로젝트 폴더보다 안쪽이면 그 폴더).
  탭을 닫아도 셸과 그 안의 서버는 계속 돌아요. 줄에 마우스를 올려 끄거나 종료하면 열려 있던 탭도 같이 닫혀요.
- 줄 끝 `…` 메뉴에서 퇴근 · 종료를 해요. 에이전트 목록 머리의 퇴근 단추나 아래 상태 줄의 「퇴근 N」을 누르면 퇴근 창이 떠요:
  쉬는 에이전트를 모두 퇴근시키거나, 퇴근한 에이전트를 같은 대화로 깨워요.
- 탭을 고르면 왼쪽 패널이 따라와요: 파일 탭이면 파일 목록에서 그 파일을, 에이전트 · 터미널 탭이면 에이전트 목록에서 그 줄을 보여 줘요
  (`⌘B`로 접어 두면 그대로 접혀 있어요. 프로젝트 밖 파일(바탕화면 사진 같은)을 열면 왼쪽 패널은 그대로예요).
- 허락을 기다리거나 끝내고 보고를 기다리는 에이전트 수는 왼쪽 아이콘 줄의 에이전트 단추 배지와 Dock 아이콘에 떠요 (허락이 먼저, 마우스를 올리면 둘 다).
  배지를 누르거나 `⇧⌘U`를 누르면 나를 기다리는 에이전트로 가요 (허락 → 안 읽음 차례, 누를 때마다 다음). `⌥1`~`⌥9`는 목록 위에서 N번째 에이전트예요.
- 끝냈는데 아직 안 본 것(안 읽음)은 Skein이나 맥을 껐다 켜도 남아요.
- Skein 창이 뒤에 있을 때 에이전트가 허락을 기다리거나 일을 끝내면 맥 알림이 와요 (여러 명이 몰리면 한 알림으로). 알림을 누르면 그 에이전트가 열려요.
  `설정 → 알림`에서 끄거나 소리를 바꾸고, 프로젝트 줄의 `…` → 「이 프로젝트 알림 끄기」로 그 프로젝트만 조용히 해요.
  아래 상태 줄의 메모리는 깨어 있는 에이전트가 맥 메모리의 4분의 1을 넘게 쓰면 주황으로 바뀌어요. 테마는 `설정 → 모양`에서 바꿔요.

### 에이전트 탭

- 머리의 제목 왼쪽 점이 상태예요: 목록과 같은 색이고 일하는 중 · 안 읽음이면 맥박이 뛰어요 (마우스를 올리면 글로).
- 파일을 대화창 위에 놓으면 대화에 붙고, 왼쪽 파일 목록에 놓으면 그 폴더에 복사되고 (아래 「편집기와 깃 그래프」),
  그 밖(탭 줄 · 편집기 · 에이전트 목록 · 사무실)에 놓으면 새 탭으로 열려요.
  끄는 동안 대화창 위면 대화창에, 파일 목록 위면 넣을 폴더가 칠해지고, 밖이면 탭 줄의 새 탭이 생길 자리에 점선 탭으로 안내가 떠요.
- 에이전트가 말한 파일 경로와 주소는 ⌘를 누른 채 올리면 밑줄이 생기고, ⌘+클릭하면 파일은 Skein 편집기로, 주소는 기본 브라우저로 열려요.

### 사무실

- 탭이 없으면 사무실이 보여요. 탭을 연 채로 보려면 에이전트 패널 머리의 사무실 단추(퇴근 단추 왼쪽의 건물 아이콘)나 `⌃⇧A`를 눌러요 (다시 누르면 보던 탭으로).
- 책상 위에는 번호만 보여요 (팀원 · 하청은 `3-1`처럼 팀장 번호를 붙여요). 이름과 하는 일은 오른쪽 팀별 안내판에, 직원이나 책상에 마우스를 올리면 말풍선에도 떠요.
- 직원을 누르면 그 에이전트 탭이 열려요. 팀 이름표를 두 번 누르면 팀 이름을 바꿀 수 있어요.
- 머리의 「나 필요 N」 · 「보고 N」을 누르면 그 에이전트로 가요 (여럿이면 누를 때마다 다음).

### 편집기와 깃 그래프

- `⇧⌘F`(또는 아이콘 줄의 줄+돋보기)로 옆 패널에 「파일 내용 찾기」가 열려요. 치면 잠깐 뒤에 그 저장소의 모든 파일에서 찾고 (Enter는 바로),
  결과는 파일마다 묶여요. 줄을 누르면 그 글자를 골라 둔 채 편집기 탭으로 열려요. `Aa` 대소문자 구분, `ab` 단어 단위, `.*` 정규식은
  편집기 찾기 창과 같아요. `⋯`를 누르면 넣을 파일 · 뺄 파일(`*.dart, lib/`처럼 쉼표로)을 넣어요. .gitignore에 걸린 파일과 바이너리 파일은 빼요.
  편집기에서 한 줄 안의 글을 골라 두고 `⇧⌘F`를 누르면 그 글로 찾아요. 찾을 글 칸에서 `↓`로 결과에 들어가 `↑` `↓` `Enter`로 열어요.
  한 번에 2,000곳까지 보여 줘요.
- 바탕화면 · Finder에서 파일이나 폴더를 왼쪽 파일 목록에 끌어다 놓으면 VS Code처럼 그 폴더에 복사돼요.
  폴더 줄이나 펼친 폴더 안에 놓으면 그 폴더, 맨 위 파일이나 빈 곳에 놓으면 저장소 맨 위예요. 끄는 동안 넣을 폴더가 칠해지고, 닫힌 폴더 위에 잠깐 머물면 펼쳐져요.
  같은 이름이 있으면 「덮어쓰기 · 둘 다 두기(Finder처럼 `이름 2`) · 그만두기」를 물어요 (폴더를 덮어쓰면 안의 같은 이름 파일만 바뀌어요). 파일 하나를 넣으면 바로 탭으로 열려요.
- 파일 목록에서 파일이나 폴더를 오른쪽 클릭 → 「삭제」로 지워요. 한 번 더 묻고 macOS 휴지통으로 옮기니 휴지통에서 다시 꺼낼 수 있어요.
  그 파일(폴더면 안의 파일)을 보던 탭은 닫혀요. 고치고 저장하지 않은 탭은 글을 잃지 않게 남겨 둬요.
- 깃 그래프에서 바뀐 파일을 누르면 아래에 비교 칸이 커밋 목록과 위아래 반반으로 열려요. 안 바뀐 부분도 접지 않고 다 보여요.
  나란히 볼 때는 전 · 후가 좌우 반반이고, 가운데 선을 끌어 너비를 바꿔요 (두 번 누르면 다시 반반). 끈 높이 · 너비는 비교 칸을 닫을 때까지 가요.
- 깃 그래프 맨 위 「커밋 안 한 변경」의 파일 줄에 마우스를 올리면 끝에 되돌리기 단추가 떠요. 한 번 더 묻고 마지막 커밋 내용으로 되돌려요 (새 파일은 휴지통으로 옮겨요).
- 비교 칸 머리의 별 모양(AI) 단추를 누르면 고른 줄(없으면 지금 바뀐 곳)을 `경로:줄` + 인용으로 그 저장소 에이전트의 입력칸에 붙여요. 보내기(Enter)는 직접 해요.
  에이전트가 여럿이면 누구에게 붙일지 골라요.
- 그림 비교는 깃 그래프 비교 칸, 커밋에서 연 그림 탭, 마지막 커밋과 달라진 그림 탭의 비교 단추에서 봐요.
  깃 그래프에서는 SVG도 그림으로 비교하고, 머리의 `</>` 단추로 글(코드) 비교와 오가요.
- 그림은 확대 · 축소돼요: 마우스 휠, 트랙패드 두 손가락(위아래로 쓸기, 벌리기 · 오므리기)으로 마우스 자리를 붙잡고, 위쪽 `− 배율 +` 단추,
  `⌘=` `⌘-` `⌘0`, 두 번 누르기(맞춤 ↔ 실제 크기). 칸보다 커지면 끌기 · `⇧`+휠 · 옆으로 쓸기로 옮기고, 400%부터는 픽셀이 네모로 보여요.
  비교에서는 두 쪽이 같은 배율로 같이 움직여요. SVG 미리보기도 같은 방법으로 확대 · 축소되고, 맞춤이면 칸에 꽉 차게 키워 보여 줘요.

### 폰으로 보기

- `설정 → 폰 연결`에서 켜고 「QR 띄우기」를 누른 뒤 폰의 Skein 앱으로 찍어요. 맥과 폰이 같은 Wi-Fi에 있어야 하고, Skein이 켜져 있을 때만 붙어요.
- 폰은 한 대만 등록돼요 (새 폰을 등록하면 전 폰은 지워져요). 등록한 폰은 같은 화면에서 지워요.
- 폰이 에이전트 화면을 보는 동안은 그 자리 크기가 폰에 맞춰지고, 폰이 나가면 맥 화면 크기로 돌아와요.

## 단축키

아래는 처음 키예요. **설정 → 단축키**에서 키를 누르고 새 키를 누르면 바뀌어요 (Esc 그만두기, ⌫ 없애기, 처음으로).
다른 동작이 쓰던 키를 고르면 그쪽은 비워요. ⌘C · ⌘V · ⌘Q처럼 macOS와 글 편집이 쓰는 키는 고를 수 없어요.

| 키 | 동작 |
|---|---|
| `⌘P` | 파일 찾기 |
| `⇧⌘F` | 파일 내용 찾기 (모든 파일에서) |
| `⇧⌘U` | 다음 나를 기다리는 에이전트 (허락 → 안 읽음) |
| `⌥1` … `⌥9` | 목록 위에서 N번째 에이전트 (바꿀 수 없어요) |
| `⌘T` | 새 터미널 · 새 에이전트 메뉴 (↑↓ · Enter) |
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
| `⌘=` `⌘-` `⌘0` | 그림 확대 · 축소 · 맞춤 ↔ 실제 크기 (그림 탭, 그림 비교) |
| `⌘` + 클릭 | 대화창 · 터미널의 링크를 기본 브라우저로, 파일 경로를 Skein 편집기로 열기 (바꿀 수 없어요) |
| `⌘,` | 설정 |

## 구조

```mermaid
flowchart LR
  app["Skein 앱<br/>편집기 · 사무실 · 대화창"] -- "keep.sock" --> keeper["키퍼<br/>skein keep"]
  phone["폰 앱"] -- "같은 Wi-Fi · Noise 암호화" --> bridge["브리지<br/>Skein 앱 안"] --> keeper
  keeper --> h1["홀더 k1"] --> a1["Claude Code"]
  keeper --> h2["홀더 k2"] --> a2["Codex"]
  keeper --> h3["홀더 k3"] --> a3["셸 · 서버"]
```

- **키퍼**(`skein keep`)는 앱과 같은 실행 파일로 따로 떠서 자리(에이전트 · 터미널)를 들고 있어요. 화면을 해석해 상태를 정하고, 붙은 클라이언트에 흘려 줘요.
- **홀더**(`skein-hold`)는 자리마다 하나씩 떠서 그 자리의 가짜 터미널(PTY)을 쥐어요. 키퍼가 새 판으로 바뀌거나 죽어도 에이전트가 살아 있는 이유예요.
- **Skein 앱**과 **폰 앱**은 키퍼에 붙어 화면을 그리는 클라이언트예요. 여럿이 동시에 붙을 수 있어요.

## 개발

```sh
cd office-tauri
npx vite                        # 가짜 데이터로 브라우저 미리보기 (http://localhost:1420)
npx tauri dev                   # 실제 앱
cd src-tauri && cargo test      # Rust 시험
```

폰 앱 (`office-tauri/mobile`):

```sh
cd office-tauri/mobile
flutter run                                   # 연결된 폰에 띄우기 (아이폰은 Xcode에서 서명 팀을 골라야 해요)
# 맥의 브리지와 진짜로 붙어 보는 시험 (먼저 src-tauri에서 cargo build)
SKEIN_BIN=$PWD/../src-tauri/target/debug/skein flutter test
sh scripts/make-icons.sh                      # 앱 아이콘 · 스플래시 그림 다시 만들기 (맥 아이콘과 같은 매듭)
```

고칠 곳, 미리보기 주소 값, 시험 방법은 [CLAUDE.md](CLAUDE.md)에 정리돼 있어요.

## 빌려 온 것

- 에이전트 상태 규칙: [herdr](https://github.com/herdrdev/herdr)의 감지 규칙 (Apache-2.0, `office-tauri/src-tauri/agent-rules/`)
- 에이전트 아이콘: [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT)와 각 회사 사이트 (출처는 `office-tauri/scripts/agent-icons/README.md`)
- 파일 아이콘: [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT)
- 터미널 화면 해석: [vt100](https://crates.io/crates/vt100) 0.18.1 (MIT), 고친 사본은 `office-tauri/src-tauri/vendor/vt100/`
- 폰 앱 터미널 글꼴: [D2Coding](https://github.com/naver/d2-coding-font) 1.4.0 (NAVER, SIL OFL 1.1), `office-tauri/mobile/assets/fonts/`
