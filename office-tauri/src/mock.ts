// 브라우저 미리보기(`npm run dev`)용 가짜 에이전트와 저장소. 화면을 손볼 때 키퍼 없이 볼 수 있게.
// 주소 뒤에 `?pick=<에이전트 id>&git=1&theme=dark`를 붙여 연다 (자세한 것은 App.tsx).
import { mockEmit } from "./bridge";
import type { Activity, CommitInfo, Desk, GitBar, GitItem, GitMenu, GitOp, Graph, GraphRow, Office, Project, ToolUse } from "./types";

const HOME = "/Users/sun";
const now = Math.floor(Date.now() / 1000);
const ms = Date.now();

const inDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
const ACCOUNTS = [
  { n: 1, email: "work@example.com", plan: "Max 20x", current: false,
    usage: { fetched_at: Math.floor(Date.now() / 1000) - 7200, error: null,
      limits: [{ name: "주간", percent: 3, resets_at: inDays(6.5) }, { name: "Fable 주간", percent: 2, resets_at: inDays(6.5) }] } },
  { n: 2, email: "side@example.com", plan: "Max 5x", current: false, usage: { fetched_at: 1, error: "expired", limits: [] } },
  { n: 3, email: "me@example.com", plan: "Max 20x", current: true,
    usage: { fetched_at: Math.floor(Date.now() / 1000), error: null,
      limits: [{ name: "5시간", percent: 41, resets_at: inDays(0.1) }, { name: "주간", percent: 17, resets_at: inDays(5.3) },
        { name: "Fable 주간", percent: 92, resets_at: inDays(5.3) }] } },
];

function desk(id: string, title: string, project: string, status: Desk["status"], mem: number, extra: Partial<Desk> = {}): Desk {
  return {
    id,
    kind: "claude",
    title,
    project,
    status,
    pane: id,
    cwd: `${HOME}/dev/${project}`,
    mem_mb: mem,
    can_sleep: status === "idle" || status === "done",
    session: `s-${id}`,
    ...extra,
  };
}

const lead = desk("w1:p1", "Rust 기반 ggl IDE", "skein", "working", 540, {
  cwd: `${HOME}/skein`,
  can_sleep: false,
});

const OFFICE: Office = {
  rooms: [
    {
      id: "w1:p1",
      lead,
      desks: [
        { ...lead, id: "w1:p1/agent-a1", title: "에이전트 그래프 화면 만들기", pane: null, mem_mb: null, session: null },
        { ...lead, id: "w1:p1/agent-a2", title: "깃 그래프 레인 옮기기", pane: null, mem_mb: null, session: null },
        { ...lead, id: "w1:p1/agent-a3", title: "아이콘 정리", status: "quiet", pane: null, mem_mb: null, session: null },
      ],
      done_helpers: 1,
    },
  ],
  shared: [
    desk("w2:p1", "worker01 디바이스팜 빌드", "Sun-Onboarding", "working", 360),
    desk("w3:pP", "BFF 서버 동기화", "freezz-web-server", "blocked", 470),
    desk("w4:p1", "토스 디바이스 연동", "Sun-Onboarding", "done", 730),
    desk("w5:pC", "결제 웹훅 검증", "freezz-payment-service", "working", 410, { kind: "codex", can_sleep: false, session: null }),
    desk("w2:p6", "안드로이드 예약 화면", "Sun-Onboarding", "idle", 750),
    desk("w3:p0", "예약후 이용 안내 문구", "freezz-web-client", "idle", 820),
    // 쉬는데 뒤에서 명령 하나 · Monitor 하나가 돈다 (뒤로 돌린 일)
    desk("w3:p1Q", "차주되기 앱 개선", "mobility-core-service", "idle", 520, { bg: 2, can_sleep: false }),
    desk("w4:pS", "혜택, 월별출석 이벤트", "freezz-web-client", "idle", 480),
    // 홈 폴더 = 사무실의 비서실
    desk("w6:p1", "메모 정리", "홈 (~)", "idle", 300, { cwd: HOME }),
  ],
  sleepers: [
    {
      pane: "w1:pB",
      session: "189e297c",
      title: "1+1 계산",
      project: "sleep-test",
      kind: "claude",
      slept_at: now - 3600,
      saved_mb: 230,
      cwd: `${HOME}/sleep-test`,
    },
    // 떠 있는 에이전트가 있는 프로젝트 안에도 (2026-12-17 화면 점검 P3)
    { pane: "k31", session: "5c0ffee1", title: "결제 화면 손보기", project: "Sun-Onboarding", kind: "claude", slept_at: now - 86400 * 2, saved_mb: 310, cwd: `${HOME}/dev/client/Sun-Onboarding` },
  ],
  shells: [
    { pane: "k20", cwd: `${HOME}/skein/office-tauri`, program: "npm", left_by: null, mem_mb: 180 },
    { pane: "k21", cwd: `${HOME}/dev/client/Sun-Onboarding`, program: null, left_by: "claude", mem_mb: null },
  ],
  payroll_mb: 5080,
  ram_mb: 16384,
};

const PROJECT: Project = {
  root: `${HOME}/skein`,
  branch: "feat/office-tauri",
  ahead: 2,
  behind: 0,
  files: [
    { path: "office-tauri/src/App.tsx", status: "M", added: 182, removed: 141, untracked: false },
    { path: "office-tauri/src/AgentGraph.tsx", status: "?", added: 420, removed: null, untracked: true },
    { path: "office-tauri/src/app.css", status: "?", added: 610, removed: null, untracked: true },
    { path: "office-tauri/src-tauri/src/activity.rs", status: "?", added: 260, removed: null, untracked: true },
    { path: "office-tauri/src-tauri/src/office.rs", status: "M", added: 4, removed: 0, untracked: false },
    { path: "lib/features/booking/booking_card.dart", status: "M", added: 14, removed: 4, untracked: false },
    // 바뀐 그림 (그림 비교: HEAD는 mockPng(true))
    { path: "docs/screen.png", status: "M", added: null, removed: null, untracked: false },
    // 바뀐 SVG (깃 그래프 비교 칸에서 그림 ↔ 글)
    { path: "assets/logo.svg", status: "M", added: 1, removed: 1, untracked: false },
  ],
};

function tool(name: string, group: ToolUse["group"], target: string, secondsAgo: number, done = true): ToolUse {
  return { name, group, target, time: ms - secondsAgo * 1000, done, failed: false };
}

/** 채팅 보기 예시 대화 (`chat.rs`의 Item 모양) */
const CHAT_ITEMS = [
  { kind: "me", text: "에이전트 탭에 채팅 보기 붙여줘. 실험실에서 꺼 두면 지금이랑 똑같이.", time: ms - 9 * 60_000 },
  {
    kind: "tools",
    time: ms - 9 * 60_000,
    tools: [
      { name: "Read", group: "read", target: "office-tauri/src/AgentTab.tsx", add: 0, del: 0, done: true, failed: false },
      { name: "Read", group: "read", target: "office-tauri/src/settings.ts", add: 0, del: 0, done: true, failed: false },
      { name: "Edit", group: "write", target: "office-tauri/src/settings.ts", add: 4, del: 0, done: true, failed: false },
      { name: "Edit", group: "write", target: "office-tauri/src/SettingsView.tsx", add: 31, del: 2, done: true, failed: false },
      { name: "Edit", group: "write", target: "office-tauri/src/AgentTab.tsx", add: 18, del: 3, done: true, failed: false },
      { name: "Bash", group: "shell", target: "npm run build", add: 0, del: 0, done: true, failed: false },
    ],
  },
  {
    kind: "ai",
    time: ms - 6 * 60_000,
    text:
      "채팅 보기를 붙였어요. 설정 › 실험실에서 켜면 탭 머리에 채팅 | 터미널 스위치가 생기고, 꺼 두면 스위치도 안 그리고 `ChatView`도 불러오지 않아요.\n\n" +
      "**바꾼 곳**\n- `settings.ts`에 `labChat` 추가 (처음 값은 꺼짐)\n- `SettingsView.tsx` 목차 맨 아래, 초기화 바로 위에 「실험실」\n- `AgentTab.tsx` 머리에 스위치, 채팅으로 바꾸면 대화창 붙기를 끊어요\n\n" +
      "| 해 본 것 | 결과 |\n|---|---|\n| `npm run build` | 통과 |\n| 꺼 두고 탭 열기 | 지금과 같음 |\n\n" +
      "허락·고르는 창은 아직 터미널에서 답해야 해요.",
  },
  { kind: "me", text: "대화 기록 읽는 건 끝에서부터 2MB만 읽게 하고, 그림 읽은 줄은 건너뛰어줘", time: ms - 3 * 60_000 },
  {
    kind: "tools",
    time: ms - 3 * 60_000,
    tools: [
      { name: "Read", group: "read", target: "office-tauri/src-tauri/src/activity.rs", add: 0, del: 0, done: true, failed: false },
    ],
  },
  // 일하는 동안의 중간 말 (채팅에서는 「작업 과정」 안으로 접힌다)
  { kind: "ai", time: ms - 3 * 60_000 + 20_000, text: "지금은 기록을 처음부터 다 읽고 있어요. 끝에서부터 읽게 `chat.rs`를 고칠게요." },
  {
    kind: "tools",
    time: ms - 3 * 60_000 + 30_000,
    tools: [
      { name: "Edit", group: "write", target: "office-tauri/src-tauri/src/chat.rs", add: 86, del: 12, done: true, failed: false },
      { name: "Bash", group: "shell", target: "cargo test chat::", add: 0, del: 0, done: true, failed: false },
    ],
  },
  {
    kind: "ai",
    time: ms - 2 * 60_000,
    text:
      "처음엔 기록 끝 2MB만 읽고, 그 뒤로는 새로 붙은 줄만 읽게 바꿨어요. 한 줄이 256KB가 넘는 도구 결과는 풀지 않고 결과 번호만 찾아요.\n\n" +
      "```rust\nif line.len() > BIG_LINE && line.contains(\"\\\"tool_use_id\\\":\\\"\") {\n    return self.big(line);\n}\n```",
  },
  { kind: "note", text: "멈췄어요", time: ms - 90_000 },
  { kind: "me", text: "가장 큰 대화 기록으로 읽기 시간 재 봐줘", time: ms - 70_000 },
  {
    kind: "tools",
    time: ms - 60_000,
    tools: [
      { name: "Task", group: "agent", target: "가장 큰 대화 기록으로 읽기 시간 재기", add: 0, del: 0, done: false, failed: false },
      { name: "Bash", group: "shell", target: "npm run build", add: 0, del: 0, done: false, failed: false },
    ],
  },
];

function mockChat(args?: Record<string, unknown>) {
  const have = Number(args?.have ?? 0);
  const epoch = Number(args?.epoch ?? 0);
  if (epoch !== 1) return { found: true, epoch: 1, from: 0, items: CHAT_ITEMS, start: 0 };
  const from = Math.max(0, Math.min(have - 1, CHAT_ITEMS.length));
  return { found: true, epoch: 1, from, items: CHAT_ITEMS.slice(from), start: 0 };
}

const ACTIVITY: Record<string, Activity> = {
  "w1:p1": {
    found: true,
    prompt: {
      text: "왼쪽 패널에 herdr처럼 에이전트 목록을 두고, 자세히 보기를 누르면 hide처럼 그래프로 보여 줘. 깃 그래프는 단축키로.",
      time: ms - 14 * 60_000,
    },
    reply: null,
    tools: [
      tool("Edit", "write", "office-tauri/src/AgentGraph.tsx", 2, false),
      tool("Read", "read", "office-tauri/src/agents.tsx", 5),
      tool("Bash", "shell", "Run Rust tests", 40),
      tool("Grep", "read", "fn layout", 70),
      tool("WebSearch", "web", "WebKit composited transform animation", 130),
      tool("Write", "write", "office-tauri/src-tauri/src/activity.rs", 200),
      tool("Read", "read", "office-tauri/src-tauri/src/office.rs", 260),
      tool("mcp__plugin_dart-flutter_dart-mcp-server__analyze_files", "mcp", "dart-mcp-server · analyze_files", 400),
    ],
    helpers: [
      { id: "agent-a1", title: "에이전트 그래프 화면 만들기", status: "working", last: tool("Edit", "write", "src/AgentGraph.tsx", 3, false), time: ms - 3000 },
      { id: "agent-a2", title: "깃 그래프 레인 옮기기", status: "working", last: tool("Bash", "shell", "Run graph lane tests", 25, false), time: ms - 6000 },
      { id: "agent-a3", title: "아이콘 정리", status: "quiet", last: tool("Read", "read", "src/icons.tsx", 400), time: ms - 400_000 },
      { id: "agent-a0", title: "사무실 도트 지우기", status: "done", last: tool("Bash", "shell", "git rm desks.tsx", 900), time: ms - 900_000 },
    ],
    background: [{ id: "bvite01", kind: "shell", label: "vite 개발 서버", time: ms - 25 * 60_000 }],
    context: { tokens: 231_000, compact_at: 368_000 },
  },
  "w3:pP": {
    found: true,
    prompt: { text: "BFF 응답 캐시를 서버 쪽 동기화에 맞춰 줘", time: ms - 6 * 60_000 },
    reply: { text: "마이그레이션을 돌려야 해서 허락이 필요해요.", time: ms - 20_000 },
    tools: [
      tool("Bash", "shell", "npm run migrate -- --env dev", 18, false),
      tool("Edit", "write", "src/sync/cache.ts", 60),
      tool("Read", "read", "src/sync/cache.ts", 90),
    ],
    helpers: [],
    background: [],
    context: { tokens: 322_000, compact_at: 0 },
  },
  "w4:p1": {
    found: true,
    prompt: { text: "토스 기기 연동 붙이고 테스트까지 해 줘", time: ms - 50 * 60_000 },
    reply: {
      text: "연동 끝났어요. 실기기에서 결제창이 뜨는 것까지 확인했고, 바뀐 파일은 6개예요. 커밋은 아직 안 했어요.",
      time: ms - 3 * 60_000,
    },
    tools: [tool("Bash", "shell", "flutter test", 200), tool("Edit", "write", "lib/payment/toss.dart", 400)],
    helpers: [],
    background: [{ id: "bwatch1", kind: "watch", label: "개발계 배포 CI 결과", time: ms - 4 * 60_000 }],
    context: { tokens: 120_000, compact_at: 0 },
  },
  // 쉬는 에이전트도 뒤에 돌려 둔 일(하청)이 있다
  "w2:p6": {
    found: true,
    prompt: { text: "예약 화면 에뮬레이터에 띄워 줘", time: ms - 80 * 60_000 },
    reply: { text: "에뮬레이터에 띄워 뒀어요. 핫 리로드로 바로 볼 수 있어요.", time: ms - 70 * 60_000 },
    tools: [tool("Bash", "shell", "flutter run -d emulator-5554", 4200)],
    helpers: [],
    background: [{ id: "bflutr1", kind: "shell", label: "flutter run -d emulator-5554", time: ms - 70 * 60_000 }],
  },
};

// ── 깃 그래프: main에 feature 두 개가 합쳐지는 모양 ──
function row(i: number, subject: string, lane: number, color: number, edges: GraphRow["edges"], extra: Partial<GraphRow> = {}): GraphRow {
  const sha = (0x9c1e2a4 + i * 7919).toString(16).padStart(7, "0") + "0".repeat(33);
  return { sha, short: sha.slice(0, 7), subject, author: "sun", time: now - i * 5400, refs: [], merge: false, lane, color, edges, ...extra };
}

const GRAPH: Graph = {
  root: `${HOME}/skein`,
  branch: "feat/office-tauri",
  lanes: 3,
  more: false,
  rows: [
    { ...row(0, "커밋 안 한 변경 6개", 0, 0, [[0, 0, 0, 1]]), sha: "", short: "", author: "", time: 0 },
    row(1, "Add a Tauri prototype of the agent office screen", 0, 0, [[0, 0, 0, 0]], {
      refs: [{ name: "feat/office-tauri", kind: "head" }],
    }),
    row(2, "Make the file editor work like VS Code", 1, 1, [[0, 0, 0, 0], [1, 1, 1, 0]], {
      refs: [{ name: "feat/vscode-editor", kind: "branch" }],
    }),
    row(3, "Merge branch 'feat/quick-open'", 0, 0, [[0, 0, 0, 0], [1, 1, 1, 0], [0, 2, 2, 0]], {
      merge: true,
      refs: [
        { name: "main", kind: "branch" },
        { name: "origin/main", kind: "remote" },
      ],
    }),
    row(4, "Add quick open (⌘P) to find files by fuzzy name", 2, 2, [[0, 0, 0, 0], [1, 1, 1, 0], [2, 1, 2, 0]]),
    row(5, "Draw changed-line marks in the gutter", 1, 1, [[0, 0, 0, 0], [1, 0, 1, 0]]),
    row(6, "Add CLAUDE.md with a file map, rules and a performance baseline", 0, 0, [[0, 0, 0, 0]]),
    row(7, "Add creating and pushing tags from the commit context menu", 0, 0, [[0, 0, 0, 0]], {
      refs: [{ name: "v0.3.0", kind: "tag" }],
    }),
    row(8, "Remove the tree pet", 0, 0, [[0, 0, 0, 0]]),
    row(9, "Draw the commit graph with lanes", 0, 0, []),
  ],
};

const COMMIT = (sha: string): CommitInfo => {
  const r = GRAPH.rows.find((x) => x.sha === sha) ?? GRAPH.rows[1];
  return {
    sha: r.sha,
    short: r.short,
    subject: r.subject,
    body: "Rooms for agents that spawn helpers, desks that disappear when a helper ends.",
    author: r.author,
    email: "kyu@wegooli.com",
    time: r.time,
    parents: r.merge ? ["d3f84aa0", "a0be9120"] : ["4b7d0130"],
    files: [...PROJECT.files.slice(0, 4), PROJECT.files[6], PROJECT.files[7]].map((f) => ({ ...f, status: f.untracked ? "A" : f.status, untracked: false })),
  };
};

const FILES = [
  "README.md",
  "docs/screen.png",
  "assets/logo.svg",
  "pubspec.yaml",
  "lib/main.dart",
  "lib/app.dart",
  "lib/features/booking/booking_page.dart",
  "lib/features/booking/booking_card.dart",
  "lib/features/onboarding/onboarding_page.dart",
  "lib/core/theme.dart",
  "test/widget_test.dart",
  "office-tauri/src/App.tsx",
  "office-tauri/src/AgentGraph.tsx",
  "office-tauri/src/app.css",
  "office-tauri/src-tauri/src/activity.rs",
  "office-tauri/src-tauri/src/office.rs",
  "notes/옵시디언.md",
];

/** 옵시디언 노트 문법 시험 (`?root=/r&edit=notes/옵시디언.md&md=split`): 속성, [[링크]], ![[그림]], 콜아웃, ==칠함==, %%주석%% */
const NOTE = `---
tags: [작업, skein]
날짜: 2026-12-17
별명:
  - 노트 시험
---
# 옵시디언 노트

[[README]] · [[README#설치하기|설치 보기]] · [[없는 노트]] · [[#할 일]] · ==칠한 글== %%안 보이는 주석%%

![[screen.png|240]]

> [!tip] 이렇게 쓰면
> 콜아웃이 **색 상자**로 보여요.

> [!warning]- 접힌 경고
> 펼치면 보여요.

> 그냥 인용은 그대로

## 할 일

- [ ] [[booking_page.dart]] 고치기
`;

/** 마크다운 미리보기 시험: 제목, 표, 할 일, 코드 블록, 저장소 안 그림, 링크, 걸러야 하는 HTML */
const README = `---
title: 앞머리는 안 보여야 한다
---
# ggl 미리보기

**굵게**, *기울임*, ~~지움~~, \`인라인 코드\`, <kbd>⌘</kbd><kbd>P</kbd>.
[설치](#설치하기)로 가기 · [가이드](docs/guide.md) · [웹](https://example.com)

## 설치하기

1. 저장소를 받는다
2. 앱을 빌드한다
   - [x] cargo
   - [ ] npm

| 명령 | 하는 일 |
| --- | :---: |
| \`npm run dev\` | 미리보기 |
| \`./bundle.sh\` | 앱 빌드 |

\`\`\`ts
// 주석
export function hello(name: string): number {
  return name.length + 42;
}
\`\`\`

\`\`\`bash
cd office-tauri && npx tauri build --bundles app
\`\`\`

> 인용: 에이전트가 고친 파일도 바로 다시 그린다.

![화면](docs/screen.png)

<details><summary>펼쳐 보기</summary>

안쪽 글. <img src="x" onerror="document.body.style.background='red'"> <script>document.body.style.background='red'</script>

</details>

---

[맨 위로](#ggl-미리보기)
`;

/** 바뀌기 전 SVG (깃 그래프 그림 비교) */
const OLD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">
  <circle cx="60" cy="60" r="50" fill="#2f72d6"/>
</svg>
`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">
  <rect x="10" y="10" width="100" height="100" rx="24" fill="#e8734a"/>
  <circle cx="60" cy="60" r="26" fill="none" stroke="#fff" stroke-width="8"/>
</svg>
`;

/** 그림 시험용 PNG (캔버스로 만든다) */
/** 가짜 그림. before = 바뀌기 전(HEAD, 커밋 전) 그림: 크기와 색이 다르다 */
async function mockPng(before = false): Promise<ArrayBuffer> {
  const c = document.createElement("canvas");
  const [w, h] = before ? [480, 360] : [640, 360];
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, before ? "#6b7280" : "#2f72d6");
  grad.addColorStop(1, before ? "#c4b5a0" : "#e8734a");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff";
  g.font = "bold 40px sans-serif";
  g.fillText(`screen.png ${w}×${h}`, before ? 60 : 120, 190);
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/png"));
  return blob.arrayBuffer();
}

const HEAD_CARD = `import 'package:flutter/material.dart';

/// 예약 한 건을 보여 주는 카드
class BookingCard extends StatelessWidget {
  const BookingCard({super.key, required this.title, required this.time});

  final String title;
  final DateTime time;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: ListTile(
        title: Text(title),
        subtitle: Text(time.toString()),
      ),
    );
  }
}
`;

const CARD = `import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

/// 예약 한 건을 보여 주는 카드
class BookingCard extends StatelessWidget {
  const BookingCard({super.key, required this.title, required this.time, this.onCancel});

  final String title;
  final DateTime time;
  final VoidCallback? onCancel;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: ListTile(
        title: Text(title, style: theme.textTheme.titleMedium),
        subtitle: Text(DateFormat('M월 d일 HH:mm').format(time)),
        trailing: IconButton(
          icon: const Icon(Icons.close),
          onPressed: onCancel,
        ),
      ),
    );
  }
}
`;

// 대화창 미리보기: Claude Code 화면을 흉내 낸 글자 (진짜는 키퍼가 보낸다)
const E = "\x1b[";
const SCREEN = [
  `${E}2J${E}H`,
  `${E}38;2;217;119;87m ▐▛███▜▌${E}0m   ${E}1mClaude Code${E}0m v2.1.334`,
  `${E}38;2;217;119;87m▝▜█████▛▘${E}0m  Opus 5.5 · Claude Ultra`,
  `${E}38;2;217;119;87m  ▘▘ ▝▝${E}0m    ${E}2m~/skein${E}0m`,
  "",
  `${E}48;2;220;220;220m${E}38;2;102;102;102m❯${E}39m 에이전트 목록을 herdr처럼 보여 주고, 누르면 그래프와 대화창이 나오게 해 줘 ${E}0m`,
  "",
  `${E}38;2;40;160;80m⏺${E}0m 목록과 그래프를 만들고 있어요. 먼저 Rust 쪽부터 볼게요.`,
  "",
  `${E}38;2;40;160;80m⏺${E}0m ${E}1mRead${E}0m(office-tauri/src-tauri/src/office.rs)`,
  `  ⎿  Read 213 lines`,
  "",
  `${E}38;2;40;160;80m⏺${E}0m ${E}1mUpdate${E}0m(office-tauri/src/AgentGraph.tsx)`,
  `  ⎿  Updated with ${E}32m48 additions${E}0m and ${E}31m12 removals${E}0m`,
  "",
  // 파일 경로 링크 (⌘+클릭 = 편집기 탭): Claude Code처럼 경로는 파랑, 마크다운 링크는 밑줄까지. 붙은 조사는 떼고 찾는다
  `${E}38;2;40;160;80m⏺${E}0m 시작은 ${E}38;2;51;102;255mlib/main.dart:3${E}0m 이고, 자세한 순서는 ${E}38;2;51;102;255;4mREADME.md${E}0m에 적어 두었어요.`,
  "",
  // 그림 경로: 저장소 안 그림, 빈칸이 든 macOS 스크린숏 이름 (Read로 읽으면 이렇게 보인다)
  `${E}38;2;40;160;80m⏺${E}0m ${E}1mRead${E}0m(docs/screen.png)`,
  `${E}38;2;40;160;80m⏺${E}0m ${E}1mRead${E}0m(~/Desktop/스크린샷 2026-12-10 오후 5.29.43.png)`,
  "",
  `${E}38;2;217;119;87m✻${E}0m ${E}38;2;217;119;87mCooking…${E}0m ${E}2m(42s · ↓ 1.2k tokens · esc to interrupt)${E}0m`,
  "",
  `${E}2m────────────────────────────────────────────────────────────────────${E}0m`,
  `${E}1m❯${E}0m `,
  `${E}2m────────────────────────────────────────────────────────────────────${E}0m`,
  `  ${E}2m⏵⏵ bypass permissions on (shift+tab to cycle)${E}0m`,
].join("\r\n");

/** 깃 작업 메뉴·단추 (Rust ops.rs가 보내는 모양) */
const gi = (text: string, op: GitOp, confirm: boolean, command: string, progress: string, failed: string, hint: string | null = null): GitItem => ({
  text,
  op,
  confirm,
  command,
  hint,
  progress,
  failed,
});
const HEAD_BRANCH = GRAPH.branch;
const PULL = gi(`풀: origin/${HEAD_BRANCH} → ${HEAD_BRANCH}`, { kind: "pull" }, true, "git pull", "풀 받는 중…", "풀 받지 못했어요", "리모트의 새 커밋을 받아서 현재 브랜치에 합쳐요.");
const PUSH = gi(
  `푸시: ${HEAD_BRANCH} → origin/${HEAD_BRANCH}`,
  { kind: "push", remote: "origin", refspec: HEAD_BRANCH, upstream: false },
  true,
  `git push origin ${HEAD_BRANCH}`,
  "푸시하는 중…",
  "푸시하지 못했어요",
  "로컬 커밋을 리모트에 올려요. 리모트에 내가 받지 않은 커밋이 있으면 덮어쓰지 않고 거절돼요.",
);
const checkoutItem = (name: string, kind: string): GitItem | null => {
  if (kind === "branch") return gi(`체크아웃: ${name}`, { kind: "checkout", branch: name }, false, `git switch ${name}`, "체크아웃하는 중…", "체크아웃하지 못했어요");
  if (kind === "remote") return gi(`체크아웃: ${name.replace(/^origin\//, "")}`, { kind: "checkout", branch: name.replace(/^origin\//, "") }, false, `git switch ${name.replace(/^origin\//, "")}`, "체크아웃하는 중…", "체크아웃하지 못했어요");
  return null;
};
function gitMenu(sha: string | null): GitMenu {
  const r = GRAPH.rows.find((x) => x.sha === sha);
  const groups: GitItem[][] = [];
  if (r) {
    groups.push(r.refs.map((x) => checkoutItem(x.name, x.kind)).filter((x): x is GitItem => !!x));
    if (!r.refs.some((x) => x.kind === "head")) {
      const names = r.refs.filter((x) => x.kind === "branch" || x.kind === "remote").map((x) => x.name);
      const what = names.length ? names : [r.short];
      const apply = what.map((w) => gi(`머지: ${w} → ${HEAD_BRANCH}`, { kind: "merge", what: w }, true, `git merge --no-edit ${w}`, "머지하는 중…", "머지하지 못했어요", "충돌이 없으면 현재 브랜치에 바로 합쳐져요."));
      if (!r.merge) apply.push(gi(`체리픽: ${r.short} → ${HEAD_BRANCH}`, { kind: "cherryPick", sha: r.sha }, true, `git cherry-pick ${r.short}`, "체리픽하는 중…", "체리픽하지 못했어요", "이 커밋의 변경만 현재 브랜치에 새 커밋으로 복사해요."));
      groups.push(apply);
    }
  }
  groups.push([PULL, PUSH]);
  const tags = r ? r.refs.filter((x) => x.kind === "tag") : [];
  return {
    groups: groups.filter((g) => g.length),
    tag: !!r,
    tag_pushes: tags.map((t) => gi(`태그 푸시: ${t.name} → origin`, { kind: "pushTag", remote: "origin", refname: `refs/tags/${t.name}` }, true, `git push origin refs/tags/${t.name}`, "태그 푸시하는 중…", "태그를 푸시하지 못했어요")),
    names: r ? r.refs.filter((x) => x.kind !== "tag").map((x) => x.name) : [],
  };
}
function gitBar(): GitBar {
  const stalled = new URLSearchParams(location.search).get("stalled") === "1";
  return {
    branch: HEAD_BRANCH,
    upstream: `origin/${HEAD_BRANCH}`,
    ahead: 2,
    behind: 1,
    pull: stalled ? null : PULL,
    pushes: stalled ? [] : [PUSH],
    push_hint: stalled ? "멈춘 작업을 먼저 끝내거나 취소해 주세요" : null,
    fetch: gi("리모트 새로고침", { kind: "fetch" }, false, "git fetch --all --prune --quiet", "리모트 가져오는 중…", "리모트를 가져오지 못했어요"),
    stalled: stalled ? "머지가 끝나지 않았어요. 충돌을 해결해서 커밋하거나 취소할 수 있어요." : null,
    abort: stalled ? gi("머지 취소", { kind: "abort", state: "merge" }, true, "git merge --abort", "취소하는 중…", "취소하지 못했어요", "충돌을 해결하던 내용은 사라지고, 시작하기 전 상태로 돌아가요.") : null,
  };
}

/** 비교 칸 시험용: 같은 파일의 전·후 (몇 줄을 고치고, 지우고, 더했다) */
function sample(path: string, after: boolean): string {
  const lines: string[] = [`// ${path}`, `import { useState } from "react";`, ""];
  for (let i = 1; i <= 80; i++) {
    if (i === 12) lines.push(after ? `export const LIMIT = 600; // 한 번에 읽는 커밋 수` : `export const LIMIT = 300;`);
    else if (i === 40 && !after) lines.push(`function old${i}() { return ${i}; } // 지운 줄`);
    else if (i === 41 && after) lines.push(`function added${i}() {`, `  return ${i} * 2; // 새로 넣은 줄`, `}`);
    else lines.push(`export function line${i}(n: number): number { return n + ${i}; }`);
  }
  return lines.join("\n") + "\n";
}

/** agents.rs 목록 (이 맥에는 Claude·Codex·Copilot만 있다고 친다) */
const MOCK_AGENTS = (
  [
    ["claude", "Claude Code", "claude"],
    ["codex", "Codex", "codex"],
    ["copilot", "GitHub Copilot CLI", "copilot"],
    ["gemini", "Gemini CLI", "gemini"],
    ["cursor", "Cursor Agent", "cursor-agent"],
    ["opencode", "OpenCode", "opencode"],
    ["amp", "Amp", "amp"],
    ["droid", "Droid", "droid"],
    ["grok", "Grok CLI", "grok"],
    ["qwen", "Qwen Code", "qwen"],
    ["kimi", "Kimi Code CLI", "kimi"],
    ["kilo", "Kilo Code CLI", "kilo"],
    ["cline", "Cline", "cline"],
    ["devin", "Devin CLI", "devin"],
    ["kiro", "Kiro CLI", "kiro-cli"],
    ["agy", "Antigravity CLI", "agy"],
    ["hermes", "Hermes Agent", "hermes"],
    ["qodercli", "Qoder CLI", "qodercli"],
    ["letta", "Letta Code", "letta"],
    ["pi", "Pi", "pi"],
    ["omp", "OMP", "omp"],
    ["mastracode", "MastraCode", "mastracode"],
    ["maki", "Maki", "maki"],
    ["muse", "Muse", "muse"],
  ] as const
).map(([id, name, cmd]) => ({
  id,
  name,
  cmd,
  path: ["claude", "codex", "copilot"].includes(id) ? `/Users/sun/.local/bin/${cmd}` : null,
  rules: !["omp", "mastracode"].includes(id),
}));

/** 폰 연결 (설정 › 폰 연결) */
const MOBILE = {
  on: true,
  port: 47821,
  addrs: ["192.168.0.12"],
  mac: "sun의 MacBook Pro",
  phones: [
    {
      id: "a1b2c3d4",
      name: "iPhone",
      key: "",
      added: Date.now() / 1000 - 3 * 86400,
      last: Date.now() / 1000,
      online: true,
      relayed: true,
      viewing: "k3",
    },
  ],
  pairing: null,
  error: null,
  relay: { on: true, url: "wss://skein-relay.skein-relay.workers.dev", custom: false, running: true, up: true, error: null },
};

/** 파일 트리에 끌어 놓기 (`copy_in`): 가짜 목록에 더한다. 확장자 없는 이름은 폴더로 보고 안에 README.md 하나 */
function mockCopyIn(args?: Record<string, unknown>) {
  const dir = String(args?.dir ?? "");
  const at = dir ? `${dir}/` : "";
  const names = ((args?.paths as string[] | undefined) ?? []).map((p) => p.slice(p.lastIndexOf("/") + 1));
  const isDir = (n: string) => !/\.[a-z0-9]+$/i.test(n);
  const exists = (n: string) => FILES.some((f) => f === at + n || f.startsWith(`${at}${n}/`));
  if (args?.clash === "ask") {
    const taken = names.filter(exists).map((n) => (isDir(n) ? `${n}/` : n));
    if (taken.length) return { copied: [], taken };
  }
  const copied = names.map((n) => {
    let name = n;
    if (exists(n) && args?.clash !== "replace") {
      const dot = isDir(n) ? n.length : n.lastIndexOf(".");
      for (let i = 2; exists(name); i++) name = `${n.slice(0, dot)} ${i}${n.slice(dot)}`;
    }
    const add = isDir(name) ? `${at}${name}/README.md` : at + name;
    if (!FILES.includes(add)) FILES.push(add);
    return at + name;
  });
  return { copied, taken: [] };
}

/** 미리보기에서 GitHub 로그인을 마쳤다 (gh=out이어도 그 뒤로는 로그인한 맥처럼) */
let ghLoggedIn = false;
/** 미리보기에서 「이 계정 쓰기」로 고른 계정 (gh=two) */
let ghActive = "NeatKYU";

/** 되돌리기로 줄어드는 커밋 안 한 변경 (커밋 내용 COMMIT은 처음 목록을 쓴다) */
let wip = [...PROJECT.files];

/** 파일 내용 찾기 (⇧⌘F): 가짜 파일 글에서 Rust `search.rs`처럼 찾는다 (넣을 · 뺄 파일은 `*`만 아는 간단한 글로브) */
function mockSearch(args?: Record<string, unknown>) {
  const q = (args?.query ?? {}) as { text?: string; case?: boolean; word?: boolean; regex?: boolean; include?: string; exclude?: string };
  const empty = { files: [], count: 0, truncated: false, searched: 0, stale: false };
  if (!q.text) return empty;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let re: RegExp;
  try {
    const body = q.regex ? q.text : esc(q.text);
    re = new RegExp(q.word ? `\\b(?:${body})\\b` : body, q.case ? "gu" : "giu");
  } catch (e) {
    throw new Error(`정규식이 맞지 않아요: ${(e as Error).message}`);
  }
  const globs = (list = "") =>
    list
      .split(",")
      .map((g) => g.trim().replace(/^\.?\//, "").replace(/\/$/, ""))
      .filter(Boolean)
      .map((g) => new RegExp(`${g.includes("/") ? "^" : "(^|/)"}${g.split("*").map(esc).join("[^/]*")}(/|$)`, "i"));
  const inc = globs(q.include);
  const exc = globs(q.exclude);
  const files: { path: string; lines: unknown[] }[] = [];
  let count = 0;
  let searched = 0;
  for (const path of FILES) {
    if (/\.(png|jpe?g|gif|webp)$/i.test(path)) continue;
    if ((inc.length && !inc.some((r) => r.test(path))) || exc.some((r) => r.test(path))) continue;
    searched++;
    const text = path.endsWith("booking_card.dart") ? CARD : path.endsWith(".md") ? README : /\.svg$/i.test(path) ? SVG : sample(path, true);
    const lines: unknown[] = [];
    text.split("\n").forEach((line, i) => {
      const hits = [...line.matchAll(re)].filter((m) => m[0].length).map((m) => [m.index!, m.index! + m[0].length]);
      if (!hits.length) return;
      const lead = line.length - line.trimStart().length;
      const cut = Math.min(lead, hits[0][0]);
      lines.push({ line: i + 1, text: line.slice(cut, cut + 160), cut, head: false, tail: line.length - cut > 160, hits, count: hits.length });
      count += hits.length;
    });
    if (lines.length) files.push({ path, lines });
  }
  return { files, count, truncated: false, searched, stale: false };
}

function mockDiscard(args?: Record<string, unknown>) {
  const paths = (args?.paths as string[]) ?? [];
  wip = wip.filter((f) => !paths.includes(f.path));
  return paths.length;
}

/** 미리보기에서 장부 처음 설정을 마쳤다 */
let mockLedgerDone = false;
/** 가짜 터미널 입력칸에 쓰던 글 (자리마다) */
const mockTerm = new Map<string, string>();

export async function mockCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  // 미리보기 주소 값 slow=<ms>: 읽는 명령을 그만큼 늦게 돌려준다 (읽는 중 고리·막대 확인)
  const slow = Number(new URLSearchParams(location.search).get("slow"));
  if (slow && ["git_graph", "git_bar", "git_menu", "commit_detail", "list_files", "project", "read_file", "git_run"].includes(cmd)) {
    await new Promise((r) => setTimeout(r, slow));
  }
  // 노트 폴더 (이름에 Obsidian이 든 폴더): git 저장소가 아니다
  const notesAt = (p: unknown) => typeof p === "string" && p.includes("/Obsidian");
  if (cmd === "project_roots" && ((args?.cwds as string[]) ?? []).some(notesAt))
    return ((args?.cwds as string[]).filter((c) => !notesAt(c) || ((args?.folders as string[]) ?? []).includes(c)) as unknown) as T;
  if ((cmd === "project" && notesAt(args?.cwd)) || (cmd === "git_graph" && notesAt(args?.root)))
    throw "git 저장소가 아니에요";
  // 미리보기 주소 값 vanish=<에이전트 id>: 2.5초 뒤 그 에이전트가 끝난 것처럼 목록에서 뺀다 (끝난 뒤 터미널 보기 확인)
  const vanish = new URLSearchParams(location.search).get("vanish");
  if (cmd === "office" && vanish) {
    window.setTimeout(() => {
      mockEmit("office-changed", {
        ...OFFICE,
        rooms: OFFICE.rooms.filter((r) => r.lead.id !== vanish),
        shared: OFFICE.shared.filter((d) => d.id !== vanish),
      });
    }, 2500);
  }
  // 빈 화면 시작 화면 (mockUsage.ts): usage=wait|fail|empty
  if (cmd === "usage_get" || cmd === "usage_folders") return (await import("./mockUsage")).mockUsage(cmd) as Promise<T>;
  // 일 장부 (mockLedger.ts): ledger=setup|found면 처음 설정부터
  if (cmd.startsWith("ledger_")) {
    const { LEDGER, CANDIDATES, FOUND } = await import("./mockLedger");
    const mode = new URLSearchParams(location.search).get("ledger");
    if (cmd === "ledger_get") {
      const done = mockLedgerDone || !(mode === "setup" || mode === "found");
      return { ...LEDGER, done, need: done ? LEDGER.need : 0 } as T;
    }
    if (cmd === "ledger_candidates") return CANDIDATES as T;
    if (cmd === "ledger_detect") {
      await new Promise((r) => setTimeout(r, 400));
      return FOUND as T;
    }
    if (cmd === "ledger_save") {
      mockLedgerDone = true;
      return null as T;
    }
    if (cmd === "ledger_resume") return "w2:p6" as T;
    return null as T;
  }
  // 키퍼처럼 「봤다」면 안 읽음(끝남)을 쉬는 중으로
  if (cmd === "seen") {
    const pane = String(args?.pane ?? "");
    const idle = <D extends { pane?: string | null; status: string }>(d: D) =>
      d.pane === pane && d.status === "done" ? { ...d, status: "idle" } : d;
    OFFICE.rooms = OFFICE.rooms.map((r) => ({ ...r, lead: idle(r.lead) }));
    OFFICE.shared = OFFICE.shared.map(idle);
    window.setTimeout(() => mockEmit("office-changed", OFFICE), 200);
    return null as T;
  }
  if (cmd === "term_write") {
    // 진짜 터미널처럼 친 글자를 되돌려 보낸다 (Ctrl+U는 줄을 지운다)
    const data = String(args?.data ?? "");
    // Shift+Enter(kitty 형식)는 Claude처럼 입력칸 아래 줄로 내려간다
    const echo = data === "\u0015" ? "\r\x1b[2K❯ " : data === "\x1b[13;2u" ? "\r\n  " : data;
    mockEmit("term-output", { id: args?.id, data: echo });
    return null as T;
  }
  if (cmd === "github_login") {
    // 코드를 알리고 3초 뒤 승인된 것처럼 (주소 값 loginfail=1이면 시간이 지난 것처럼)
    await new Promise((r) => setTimeout(r, 500));
    mockEmit("gh-login-code", { code: "DF8D-979E", url: "https://github.com/login/device" });
    await new Promise((r) => setTimeout(r, 3000));
    if (new URLSearchParams(location.search).get("loginfail") === "1") throw new Error("코드 시간이 지났어요. 다시 눌러 주세요");
    ghLoggedIn = true;
    return "NeatKYU" as T;
  }
  if (cmd === "github_clone") {
    // 진짜처럼 단계를 알리며 2초쯤 받는다. 주소 값 fail=1이면 저장소를 못 찾은 것처럼
    const steps: [string, number | null][] = [["받기 시작하는 중", null], ["GitHub이 준비하는 중", 100]];
    for (let p = 8; p <= 100; p += 23) steps.push(["받는 중", p]);
    steps.push(["정리하는 중", 100], ["파일 쓰는 중", 100]);
    for (const [label, pct] of steps) {
      await new Promise((r) => setTimeout(r, 260));
      mockEmit("clone-progress", { label, pct });
    }
    if (new URLSearchParams(location.search).get("fail") === "1") throw new Error("저장소를 찾지 못했어요. 주소가 맞는지, 이 계정에 권한이 있는지 확인해 주세요");
    const input = String(args?.input ?? "");
    const name = input.replace(/\.git$/, "").split(/[/:]/).pop();
    return { root: `${args?.parent}/${name}`, existed: false } as T;
  }
  if (cmd === "git_run") {
    await new Promise((r) => setTimeout(r, 700));
    const op = args?.op as GitOp;
    if (new URLSearchParams(location.search).get("fail") === "1" && op.kind === "push") {
      throw new Error(" ! [rejected]        feat/office-tauri -> feat/office-tauri (fetch first)\nerror: failed to push some refs to 'github.com:NeatKYU/ggl.git'\nhint: Updates were rejected because the remote contains work that you do not have locally.");
    }
    return null as T;
  }
  if (cmd === "term_open") {
    const id = args?.id;
    window.setTimeout(() => mockEmit("term-output", { id, data: SCREEN }), 50);
    return null as T;
  }
  const path = String(args?.path ?? "");
  const card = path.endsWith("booking_card.dart");
  const answers: Record<string, unknown> = {
    office: OFFICE,
    // 되돌리기로 줄어든 목록을 다시 그리게 새 배열로
    project: { ...PROJECT, files: [...wip] },
    git_graph: GRAPH,
    commit_detail: COMMIT(String(args?.sha ?? "")),
    // 파일 되돌리기 (2026-12-15): 가짜 목록에서 뺀다
    git_discard: cmd === "git_discard" ? mockDiscard(args) : null,
    notify: null,
    notify_sound: null,
    dock_badge: null,
    file_at: card ? (String(args?.rev ?? "").endsWith("^") ? HEAD_CARD : CARD) : sample(path, !String(args?.rev ?? "").endsWith("^")),
    agent_activity: ACTIVITY[String(args?.pane ?? "")] ?? { found: false, prompt: null, reply: null, tools: [], helpers: [], background: [] },
    // 채팅 보기 (설정 › 실험실): 어느 에이전트든 같은 예시 대화. 처음 한 번만 다 주고 그 뒤로는 마지막 줄만
    agent_chat: cmd === "agent_chat" ? mockChat(args) : null,
    agent_chat_older: { items: [], start: 0 },
    agent_send: cmd === "agent_send" && mockTerm.delete(String(args?.pane ?? "")) ? null : null,
    agent_stop: null,
    // 허락 창 보기 (채팅 보기의 허락 카드): Claude Code 2.1.351의 Bash 허락 창 그대로
    agent_choices: [
      { n: 1, text: "Yes", on: true },
      { n: 2, text: "Yes, and always allow access to /Users/sun/dev/client/Sun-Onboarding from this project", on: false },
      { n: 3, text: "Yes, and switch to auto mode · auto mode handles these prompts for you", on: false },
      { n: 4, text: "No", on: false },
    ],
    agent_answer: null,
    // 터미널 입력칸 (채팅 ↔ 터미널 쓰던 글 옮기기): 넣은 글을 기억했다가 돌려준다
    agent_draft: { text: mockTerm.get(String(args?.pane ?? "")) ?? "", rows: 1, pasted: false },
    agent_type: cmd === "agent_type" && mockTerm.set(String(args?.pane ?? ""), String(args?.text ?? "")) ? null : null,
    focus: null,
    wake: null,
    sleeper_end: null,
    sleep_agents: [],
    accounts: ACCOUNTS,
    disk_free: { free: 56_180_933_824, total: 494_384_795_648 },
    account_usage: ACCOUNTS,
    account_use: "work@example.com 계정으로 바꿨어요",
    // 끌어 놓아 더하면 새 배열이어야 다시 그린다
    list_files: [...FILES],
    search_files: cmd === "search_files" ? mockSearch(args) : null,
    copy_in: cmd === "copy_in" ? mockCopyIn(args) : null,
    // 새 파일 · 새 폴더: 가짜 목록에 더한다 (폴더는 안에 아무것도 없어 목록에 안 보인다)
    create_file: cmd === "create_file" ? void (args?.folder ? null : FILES.push(String(args?.path))) : null,
    // 파일 트리에서 휴지통으로: 가짜 목록에서 뺀다 (폴더면 안까지)
    trash_files:
      cmd === "trash_files"
        ? ((args?.paths as string[]) ?? []).forEach((p) => {
            for (let i = FILES.length - 1; i >= 0; i--) if (FILES[i] === p || FILES[i].startsWith(`${p}/`)) FILES.splice(i, 1);
          })
        : null,
    git_bar: cmd === "git_bar" ? gitBar() : null,
    git_menu: cmd === "git_menu" ? gitMenu((args?.sha as string | null) ?? null) : null,
    git_checkouts:
      cmd === "git_checkouts"
        ? (GRAPH.rows.find((x) => x.sha === args?.sha)?.refs ?? [])
            .filter((x) => !args?.label || x.name === args.label)
            .map((x) => checkoutItem(x.name, x.kind))
            .filter(Boolean)
        : null,
    git_tag_problem: !String(args?.name ?? "") ? "태그 이름을 넣어 주세요" : args?.name === "v0.3.0" ? "이미 있는 태그예요" : null,
    read_file: {
      text: card ? CARD : path.endsWith("옵시디언.md") ? NOTE : path.endsWith(".md") ? README : /\.svg$/i.test(path) ? SVG : sample(path, true),
      mtime: 1,
      readonly: false,
    },
    read_bytes: cmd === "read_bytes" ? (path.endsWith(".svg") ? new TextEncoder().encode(SVG).buffer : await mockPng()) : null,
    // 커밋에 있던 그림: HEAD와 부모(^)는 바뀌기 전 그림, 커밋 번호면 지금 그림
    bytes_at:
      cmd === "bytes_at"
        ? path.endsWith(".png")
          ? await mockPng(String(args?.rev) === "HEAD" || String(args?.rev).endsWith("^"))
          : path.endsWith(".svg")
            ? // 바뀌기 전 SVG는 파란 동그라미, 커밋 번호면 지금 SVG
              new TextEncoder().encode(String(args?.rev) === "HEAD" || String(args?.rev).endsWith("^") ? OLD_SVG : SVG).buffer
          : (() => {
              throw new Error("none");
            })()
        : null,
    open_url: null,
    // 대화창 파일 경로: 가짜 저장소 파일 목록에 있으면 그 파일
    shown_files:
      cmd === "shown_files"
        ? ((args?.paths as string[] | undefined) ?? []).map((p) => {
            const rel = p.replace(/^\.\//, "");
            if (p === "~/Desktop/스크린샷 2026-12-10 오후 5.29.43.png") return { root: `${HOME}/Desktop`, path: p.slice(10) };
            // 끌어 놓은 파일 (절대 경로): 확장자가 있으면 파일, 없으면 폴더
            if (p.startsWith("/")) return /\.[a-z]+$/i.test(p) ? { root: p.slice(0, p.lastIndexOf("/")), path: p.slice(p.lastIndexOf("/") + 1) } : null;
            return FILES.includes(rel) ? { root: `${HOME}/dev/Sun-Onboarding`, path: rel } : null;
          })
        : null,
    head_text: card ? HEAD_CARD : path.endsWith(".md") || /\.svg$/i.test(path) ? null : sample(path, false),
    write_file: Date.now(),
    project_roots: [`${HOME}/skein`, `${HOME}/dev/Sun-Onboarding`],
    watch_files: null,
    lsp_sync: path.endsWith(".dart"),
    lsp_complete: [
      { label: "onCancel", kind: 5, detail: "VoidCallback?", insert: "onCancel", range: null },
      { label: "onPressed", kind: 5, detail: "VoidCallback?", insert: "onPressed", range: null },
    ],
    lsp_close: null,
    lsp_status: [{ lang: "dart", root: `${HOME}/dev/Sun-Onboarding`, mem_mb: 420, busy: false }],
    dev_query: "",
    term_write: null,
    new_tab: "k22",
    agent_catalog: {
      agents: MOCK_AGENTS,
      extra: Object.fromEntries(((args?.extra as string[] | undefined) ?? []).map((w) => [w, w === "aider" ? "/opt/homebrew/bin/aider" : null])),
    },
    // GitHub에서 가져오기 (주소 값 gh=none이면 gh가 없는 맥, gh=out이면 gh는 있는데 로그인 안 한 맥, gh=two면 계정 둘)
    github_repos:
      new URLSearchParams(location.search).get("gh") === "none"
        ? { repos: [], problem: "gh(GitHub CLI)가 없어서 내 저장소 목록은 못 보여 드려요. 주소나 owner/이름을 넣으면 받아요" }
        : new URLSearchParams(location.search).get("gh") === "out" && !ghLoggedIn
          ? { repos: [], problem: "gh에 로그인하지 않아서 내 저장소 목록을 못 읽었어요" }
        : {
            repos: [
              { full: "wegooli/freezz-farm", desc: "실제 폰으로 프리즈 앱을 시험하는 디바이스 팜", private: true, fork: false, archived: false, pushed: new Date(Date.now() - 40 * 60_000).toISOString(), url: "https://github.com/wegooli/freezz-farm.git" },
              { full: "NeatKYU/ggl", desc: "편집기 + 에이전트 모니터 (Skein)", private: false, fork: false, archived: false, pushed: new Date(Date.now() - 3 * 3600_000).toISOString(), url: "https://github.com/NeatKYU/ggl.git" },
              { full: "wegooli/freezz-admin", desc: "운영 관리 화면", private: true, fork: false, archived: false, pushed: new Date(Date.now() - 2 * 86400_000).toISOString(), url: "https://github.com/wegooli/freezz-admin.git" },
              { full: "wegooli/Sun-Onboarding", desc: "프리즈 앱 (Flutter)", private: true, fork: false, archived: false, pushed: new Date(Date.now() - 6 * 86400_000).toISOString(), url: "https://github.com/wegooli/Sun-Onboarding.git" },
              { full: "NeatKYU/Hello-World", desc: "My first repository on GitHub!", private: false, fork: true, archived: false, pushed: "2025-03-06T12:00:00Z", url: "https://github.com/NeatKYU/Hello-World.git" },
              { full: "NeatKYU/old-notes", desc: null, private: false, fork: false, archived: true, pushed: "2024-08-01T12:00:00Z", url: "https://github.com/NeatKYU/old-notes.git" },
            ],
            problem: null,
          },
    github_target: (() => {
      const m = String(args?.input ?? "").trim().match(/^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
      return m ? { url: `https://github.com/${m[1]}/${m[2]}.git`, name: m[2] } : null;
    })(),
    github_clone_cancel: null,
    github_status: (() => {
      const g = new URLSearchParams(location.search).get("gh");
      const me = { user: "NeatKYU", active: ghActive === "NeatKYU", ok: true, scopes: ["gist", "read:org", "repo", "workflow"] };
      if (g === "none") return { installed: false, accounts: [], git: false, problem: null };
      if (g === "out" && !ghLoggedIn) return { installed: true, accounts: [], git: false, problem: null };
      if (g === "two")
        return { installed: true, accounts: [me, { user: "kyu-work", active: ghActive === "kyu-work", ok: true, scopes: ["repo"] }], git: true, problem: null };
      return { installed: true, accounts: [me], git: false, problem: null };
    })(),
    github_login_cancel: null,
    github_switch: (() => {
      if (cmd === "github_switch") ghActive = String(args?.user);
      return null;
    })(),
    github_git: null,
    clone_parent: args?.pick ? `${HOME}/dev/client` : ((args?.start as string | null) ?? `${HOME}/dev`),
    pick_projects: { roots: [`${HOME}/dev/freezz-farm`, `${HOME}/dev/client/freezz-admin`], skipped: [`${HOME}/Downloads`] },
    agent_models: {
      claude: { default: "opus", effort: "high", effort_varies: true },
      codex: {
        default: "gpt-6-astra",
        effort: "medium",
        models: [
          { id: "gpt-6-luna", name: "GPT-6-Luna", desc: "Fast and affordable model for easier tasks.", efforts: ["low", "medium", "high", "xhigh", "max"] },
          { id: "gpt-5.6-luna", name: "GPT-5.6-Luna", desc: "Legacy fast model for simpler tasks.", efforts: ["low", "medium", "high", "xhigh", "max"] },
        ],
        efforts: ["low", "medium", "high", "xhigh", "max"],
      },
    },
    seen: null,
    term_resize: null,
    term_close: null,
    end_agent: null,
    mobile_status: MOBILE,
    mobile_set: { ...MOBILE, on: Boolean(args?.on) },
    mobile_pair: `skein://pair?v=1&n=sun%EC%9D%98%20MacBook%20Pro&a=192.168.0.12&p=47821&k=${"3f".repeat(32)}&c=${"a7".repeat(16)}&r=wss%3A%2F%2Fskein-relay.skein-relay.workers.dev`,
    mobile_forget: null,
    mobile_relay: {
      ...MOBILE,
      relay: args?.url === "" ? { ...MOBILE.relay, on: false, running: false, up: false } : { ...MOBILE.relay, url: String(args?.url ?? MOBILE.relay.url) },
    },
  };
  if (!(cmd in answers)) throw new Error(`가짜 데이터에 없는 명령: ${cmd}`);
  return answers[cmd] as T;
}
