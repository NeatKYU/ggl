// 일 장부 미리보기용 가짜 데이터 (mock.ts가 쓴다, 개발 빌드에만). 12-17 기능 보기(고리): 이 맥의 실제 장부 이름으로 만든 장면.
// 주소 값 `ledger=1` 장부, `ledger=setup` 처음 설정 ①, `ledger=found` 찾은 규칙 ②
import type { Ledger, LedgerCandidate, LedgerFeature, LedgerFound, LedgerItem, LedgerTalk } from "./types";

const HOME = "/Users/sun";
const NOW = Date.now();
const H = 3_600_000;
const D = 24 * H;
const R = {
  app: { key: "wegooli/Sun-Onboarding", root: `${HOME}/dev/client/Sun-Onboarding` },
  core: { key: "wegooli/mobility-core-service", root: `${HOME}/dev/client/mobility-core-service` },
  web: { key: "wegooli/freezz-web-client", root: `${HOME}/dev/client/freezz-web-client` },
  bff: { key: "wegooli/freezz-web-server", root: `${HOME}/dev/client/freezz-web-server` },
  skein: { key: "NeatKYU/ggl", root: `${HOME}/skein` },
};

const talk = (id: string, title: string, root: string, ago: number, more: Partial<LedgerTalk> = {}): LedgerTalk => ({
  id,
  title,
  cwd: root,
  last: NOW - ago,
  prompt: `${title} 해줘`,
  reply: "다 했어요.",
  files: 4,
  agent: null,
  sleeper: null,
  ...more,
});

function item(id: string, r: { key: string; root: string }, o: Partial<LedgerItem>): LedgerItem {
  return {
    id,
    repo: r.key,
    root: r.root,
    branch: "develop",
    kind: "branch",
    title: id,
    subject: "",
    stage: 2,
    dirty: 0,
    unpushed: 0,
    upstream: true,
    commits: 1,
    missing_dev: null,
    missing_prod: null,
    last: NOW - H,
    talks: [],
    need: null,
    shipped: false,
    since: NOW - H,
    ...o,
  };
}

// ── 2026-12-17 기능 보기 시안: 이 맥의 실제 장부 · git(12-17 13시)을 기능으로 다시 묶은 장면 ──
const M = 60_000;
const tBoost = talk("s-boost", "AI 부스터 답변 작성 방식", R.web.root, 5 * M, { agent: "w1:p2" });
const tIntro = talk("s-intro", "앱 소개 페이지 아티팩트 주소", R.app.root, 5 * M, { agent: "w1:p3" });
const tSide = talk("s-side", "사이드바 탭 포커싱·펄스 애니메이션", R.skein.root, 6 * M, { agent: "w1:p1" });
const tHome = talk("s-home", "홈 맨 위 거점 메시지", R.app.root, 13 * M);
const tIcon = talk("s-icon", "산타 앱 아이콘", R.app.root, 2 * D);
const tLive = talk("s-live", "잠금 화면 이용 중 카드", R.app.root, 2 * D);
const tPass = talk("s-pass", "오너형·패스형 앱 시안", R.web.root, 20 * H);
const tAdmin = talk("s-admin", "관리자 페이지 채팅형 AI 비서 가드레일", R.web.root, 3 * D);
const tLanding = talk("s-landing", "랜딩페이지 차주되기 웹뷰", R.web.root, 10 * D);
const tOrca = talk("s-orca", "Orca 대화형 변경 이유", R.skein.root, D);

type P = [keyof typeof R, number, Partial<LedgerItem>?];
/** ledger.rs의 problem과 같은 차례: 앱만 먼저 운영 → 앱보다 다른 저장소 먼저 → 로컬에 묵음 → 개발계에서 기다림 */
function problem(parts: LedgerItem[]): LedgerFeature["problem"] {
  const late = (i: LedgerItem) => i.stage < 4 && i.kind !== "wip";
  if (parts.some((i) => i.repo === R.app.key && i.stage === 4) && parts.some((i) => i.repo !== R.app.key && late(i))) return "split";
  if (parts.some((i) => i.repo === R.app.key && i.stage < 4) && parts.some((i) => i.repo !== R.app.key && late(i))) return "order";
  if (parts.some((i) => i.need === "dirty" || i.need === "unpushed")) return "local";
  if (parts.some((i) => i.need === "waiting" || i.need === "stale")) return "wait";
  return null;
}
const ITEMS: LedgerItem[] = [];
const FEATURES: LedgerFeature[] = [];
let seq = 0;
function feat(title: string, ago: number, parts: P[], why: string[], topic: string | null = null, more: Partial<LedgerItem> = {}) {
  const id = `f${++seq}`;
  const ids = parts.map(([r, stage, o], n) => {
    const it = item(`${id}-${n}`, R[r], {
      title,
      stage,
      kind: stage === 0 ? "wip" : "branch",
      commits: stage === 0 ? 0 : 2,
      missing_prod: stage === 3 ? 2 : stage === 4 ? 0 : null,
      last: NOW - ago,
      since: NOW - ago,
      ...more,
      ...o,
    });
    ITEMS.push(it);
    return it.id;
  });
  FEATURES.push({ id, title, parts: ids, why, topic, problem: problem(ids.map((x) => ITEMS.find((i) => i.id === x)!)) });
  return id;
}
const PASS = "t-pass";
const ADMIN = "t-admin";
feat("AI 부스터 답변 작성 방식", 5 * M, [
  ["web", 0, { branch: "develop", dirty: 6, talks: [tBoost] }],
  ["web", 3, { branch: "feat/ai-booster", commits: 4, since: NOW - 5 * H, talks: [tBoost] }],
  ["bff", 3, { branch: "feat/ai-booster", since: NOW - H, talks: [tBoost] }],
], ["같은 브랜치 feat/ai-booster (웹 · BFF)", "「AI 부스터 답변 작성 방식」 대화가 이 브랜치만 고쳤어요 → 웹의 커밋 안 한 변경도 이 기능"]);
feat("앱 소개 페이지", 5 * M, [["app", 0, { branch: "feat/wide-screen", dirty: 3, talks: [tIntro] }]], []);
feat("사이드바 탭 포커싱 · 펄스 애니메이션", 6 * M, [["skein", 0, { branch: "feat/office-tauri", dirty: 4, talks: [tSide] }]], []);
feat("거점 메시지에 쓴 사람 그대로", 13 * M, [
  ["app", 1, { branch: "develop", unpushed: 2, talks: [tHome] }],
  ["core", 3, { branch: "fix/station-post-author", since: NOW - 2 * H, talks: [tHome] }],
], ["「홈 맨 위 거점 메시지」 대화가 이 일만 고쳤어요 (앱 · 코어)"]);
// 어긋남 예시 (시안용으로 넣음): 앱은 2.23.2로 운영에 나갔는데 코어 고침은 개발계에만
feat("등급별 프리즈 시간", 3 * H, [
  ["app", 4, { branch: "develop", since: NOW - 3 * D }],
  ["core", 3, { branch: "fix/tier-freeze-minutes", since: NOW - 3 * H }],
], ["「등급별 프리즈 시간」 대화가 이 일만 고쳤어요 (앱 · 코어)"]);
feat("앱 아이콘 고르기 · 산타 아이콘", 70 * M, [
  ["app", 4, { since: NOW - 70 * M, talks: [tIcon] }],
  ["bff", 4, { since: NOW - 2 * D, branch: "feat/app-icon" }],
  ["web", 4, { since: NOW - 2 * D, branch: "feat/app-icon" }],
], ["같은 브랜치 feat/app-icon (BFF · 웹)", "「산타 앱 아이콘」 대화가 이 일만 고쳤어요 → 앱 커밋도 이 기능"], null, { shipped: false });
feat("잠금 화면 이용 중 카드 · [1시간 연장]", 70 * M, [
  ["app", 4, { since: NOW - 70 * M, talks: [tLive] }],
  ["core", 4, { since: NOW - D, branch: "feat/live-activity-push" }],
], ["「잠금 화면 이용 중 카드」 대화가 이 일만 고쳤어요 (앱 · 코어)"]);
// 오너형·패스형 앱 시안 대화에서 한 일
feat("탁송 창 날짜·시간 한 칸 · 공용 셀렉트", 4 * H, [["web", 3, { branch: "fix/transport-pass-admin-polish", talks: [tPass] }]], [], PASS);
feat("배달 관리 시안 B · 패스 상세 다시 그림", 20 * H, [["web", 3, { branch: "feat/pass-detail-transport", talks: [tPass] }]], [], PASS);
feat("차 배달 › 탁송", 20 * H, [["web", 3, { branch: "feat/transport-page", talks: [tPass] }]], [], PASS);
feat("패스 승인 때 기존 거점 고르기", 21 * H, [
  ["web", 3, { branch: "feat/pass-existing-station", talks: [tPass] }],
  ["bff", 3, { branch: "feat/pass-existing-station" }],
  ["core", 3, { branch: "feat/pass-existing-station" }],
], ["같은 브랜치 feat/pass-existing-station (웹 · BFF · 코어)"], PASS);
feat("패스 보상 매달 → 매일 0시", 2 * D, [
  ["web", 3, { branch: "feat/pass-daily-coupon", talks: [tPass] }],
  ["bff", 3, { branch: "feat/pass-daily-coupon" }],
  ["core", 3, { branch: "feat/pass-daily-coupon" }],
], ["같은 브랜치 feat/pass-daily-coupon (웹 · BFF · 코어)"], PASS);
feat("패스형 거점", 2 * D, [
  ["core", 3, { branch: "feat/pass-station" }],
  ["web", 3, { branch: "feat/pass-station", talks: [tPass] }],
  ["bff", 3, { branch: "feat/pass-station" }],
], ["같은 브랜치 feat/pass-station (코어 · 웹 · BFF)"], PASS);
feat("차주되기 › 패스형 관리", 2 * D, [["web", 3, { branch: "feat/pass-console-tabs", talks: [tPass] }]], [], PASS);
feat("관리자 메뉴 「같이타기」를 「차주되기」로", 2 * D, [["web", 3, { branch: "feat/owner-pass-console", talks: [tPass] }]], [], PASS);
// 대화 기록이 안 붙은 서버 일 (그대로 따로)
feat("탁송 창구", 20 * H, [["core", 3, { branch: "feat/transport" }], ["bff", 3, { branch: "feat/transport" }]], ["같은 브랜치 feat/transport (코어 · BFF)"]);
feat("탁송 목록 거르기", 20 * H, [["core", 3, { branch: "feat/transport-ref-filter" }]], []);
feat("차 배달 ↔ 탁송", 20 * H, [["core", 3, { branch: "feat/delivery-transport" }]], []);
feat("거점 응답에 station_created", 21 * H, [["core", 3, { branch: "feat/pass-station-created" }], ["bff", 3, { branch: "feat/pass-station-created" }]], ["같은 브랜치 feat/pass-station-created (코어 · BFF)"]);
feat("패스 승인제", 2 * D, [["core", 3, { branch: "feat/pass-approval" }], ["bff", 3, { branch: "feat/pass-approval" }]], ["같은 브랜치 feat/pass-approval (코어 · BFF)"]);
feat("이용 중 프리즈 — 반납 시각까지만", 2 * D, [["core", 4, { branch: "feat/in-use-freeze", since: NOW - 2 * D }]], []);
feat("시간요금이 경계마다 10분 더 받던 것", 2 * D, [["core", 4, { branch: "fix/pricing-boundary", since: NOW - 2 * D }]], []);
// 관리자 페이지 채팅형 AI 비서 가드레일 대화에서 한 일
const admin: [string, P[]][] = [
  ["AI 부스터 지난 대화 지우기를 확인 창으로", [["web", 3, { branch: "feat/boost-delete-dialog" }]]],
  ["정규식 속도 시험을 세 번 재서 가장 빠른 값으로", [["bff", 3, { branch: "fix/sec3-timing-flaky" }]]],
  ["업무 비서 창구 목록에 「대화 지우기」", [["web", 3, { branch: "fix/endpoints-shape-delete-conversation" }]]],
  ["AI 부스터 입력칸 위 경계를 페이드로", [["web", 3, { branch: "feat/assistant-composer-fade" }]]],
  ["업무 비서에 help · 헬프 · 도움", [["bff", 3, { branch: "feat/assistant-help" }]]],
  ["업무 비서 답에 내부 기록 줄이 보이던 것", [["bff", 3, { branch: "fix/assistant-notes-echo" }]]],
  ["업무 비서에 운영 도구", [["web", 3, { branch: "feat/assistant-more-tools" }], ["bff", 3, { branch: "feat/assistant-more-tools" }]]],
  ["부스터 머리 줄 「○○에서 열었어요」 지우기", [["web", 3, { branch: "feat/assistant-boost-skein-icon" }]]],
  ["부스터 내 계정 동그라미가 넘치지 않게", [["web", 3, { branch: "feat/assistant-boost-bolt-icon" }]]],
  ["AI 부스터 모드를 시안 2 「말끔한 대화」로", [["web", 3, { branch: "feat/assistant-boost-look-n2" }]]],
  ["AI 부스터 머리 줄 단추를 로봇 아이콘으로", [["web", 3, { branch: "feat/assistant-boost-robot-icon" }]]],
  ["AI 부스터 단추 말풍선이 세 칸으로 갈라지던 것", [["web", 3, { branch: "fix/assistant-boost-tooltip" }]]],
  ["AI 부스터 모드", [["web", 3, { branch: "feat/assistant-boost-mode" }]]],
  ["AI 부스터 모드 대화 기록", [["bff", 3, { branch: "feat/assistant-boost-history" }]]],
  ["업무 비서 답의 괄호 감싼 굵게", [["web", 3, { branch: "fix/assistant-markdown-cjk-bold" }]]],
  ["업무 비서 답에 화면 단 부품", [["web", 3, { branch: "feat/admin-assistant-ui-blocks" }], ["bff", 3, { branch: "feat/admin-assistant-ui-blocks" }]]],
  ["관리자 업무 비서(채팅) 첫 시험", [["web", 3, { branch: "feat/admin-assistant-chat" }], ["bff", 3, { branch: "feat/admin-assistant-chat" }]]],
];
admin.forEach(([t, parts], n) =>
  feat(t, 3 * D + n * H, parts.map(([r, st, o]) => [r, st, { ...o, talks: [tAdmin] }] as P), parts.length > 1 ? [`같은 브랜치 ${parts[0][2]?.branch} (웹 · BFF)`] : [], ADMIN),
);
feat("카모지 모서리 아이콘", 6 * D, [
  ["core", 4, { branch: "feat/carmoji-corner-icon", since: NOW - 6 * D }],
  ["bff", 4, { branch: "feat/carmoji-corner-icon", since: NOW - 6 * D }],
  ["web", 4, { branch: "feat/carmoji-corner", since: NOW - 6 * D }],
], ["같은 작업 번호 TASK-1788 (코어 · BFF · 웹)"]);
feat("자부담금 안내 알림톡", 7 * D, [
  ["bff", 4, { branch: "feat/accident-charge-kakao", since: NOW - 7 * D }],
  ["web", 4, { branch: "feat/accident-charge-kakao", since: NOW - 7 * D }],
], ["같은 브랜치 feat/accident-charge-kakao (BFF · 웹)"]);
// 손댈 것
feat("Orca 대화형 변경 이유", D, [["skein", 0, { branch: "feat/ledger", dirty: 3, talks: [tOrca] }]], [], null, { need: "dirty" });
feat("커밋 안 한 변경 · develop", D + 2 * H, [["app", 0, { branch: "develop", dirty: 2 }]], [], null, { need: "dirty" });
feat("커밋 안 한 변경 · test", 2 * D, [["bff", 0, { branch: "test", dirty: 1 }]], [], null, { need: "dirty" });
feat("next 16.5.1 main으로 올리기", 3 * D, [["web", 0, { branch: "promote/next-16-5-1-main", dirty: 2 }]], [], null, { need: "dirty" });
feat("coupon push back", 9 * D, [["app", 0, { branch: "fix/coupon-push-back", dirty: 5 }]], [], null, { need: "dirty" });
feat("차주되기 소개 랜딩 (/main/owner)", 10 * D, [["web", 3, { branch: "feat/owner-recruit-landing", since: NOW - 10 * D, talks: [tLanding] }]], [], null, { need: "stale" });

export const LEDGER: Ledger = {
  done: true,
  checked_at: NOW,
  repos: [
    { key: R.app.key, name: "Sun-Onboarding", root: R.app.root, dev: null, prod: "태그 2.24.0", dev_skip: true, app: true, prod_at: NOW - 70 * M },
    { key: R.core.key, name: "mobility-core-service", root: R.core.root, dev: "test", prod: "release", dev_skip: false, app: false, prod_at: NOW - D },
    { key: R.web.key, name: "freezz-web-client", root: R.web.root, dev: "develop", prod: "main", dev_skip: false, app: false, prod_at: NOW - 2 * H },
    { key: R.bff.key, name: "freezz-web-server", root: R.bff.root, dev: "test", prod: "release", dev_skip: false, app: false, prod_at: NOW - 2 * D },
    { key: R.skein.key, name: "ggl", root: R.skein.root, dev: null, prod: "main", dev_skip: true, app: false, prod_at: NOW - 5 * H },
  ],
  items: ITEMS,
  features: FEATURES,
  topics: [
    { id: PASS, title: "오너형·패스형 앱 시안" },
    { id: ADMIN, title: "관리자 페이지 채팅형 AI 비서 가드레일" },
  ],
  need: FEATURES.filter((f) => f.problem).length,
  errors: [],
};

export const CANDIDATES: LedgerCandidate[] = [
  { ...R.web, talks: 89, on: true },
  { ...R.app, talks: 81, on: true },
  { ...R.core, talks: 13, on: true },
  { ...R.skein, talks: 4, on: true },
  { ...R.bff, talks: 2, on: true },
];

const opt = (label: string, target: LedgerFound["asks"][number]["options"][number]["target"]) => ({ label, target });
export const FOUND: LedgerFound[] = [
  {
    ...R.app,
    sure: false,
    asks: [
      { id: "dev", label: "개발계", options: [opt("develop", { kind: "branch", name: "develop" }), opt("없음", { kind: "skip" }), opt("모름", { kind: "unknown" })], pick: 2, why: "", unsure: true },
      {
        id: "prod",
        label: "운영 · iOS",
        options: [opt("앱스토어", { kind: "store", bundle: "com.wegooli.freezz" }), opt("태그를 찍으면", { kind: "tag", globs: ["*"] }), opt("모름", { kind: "unknown" })],
        pick: 0,
        why: "앱스토어 조회 com.wegooli.freezz → 지금 2.23.2 (12-15) · 태그 2.23.2 (12-14)",
        unsure: false,
      },
      { id: "android", label: "운영 · Android", options: [opt("태그를 찍으면", { kind: "tag", globs: ["*"] }), opt("모름", { kind: "unknown" })], pick: 1, why: "플레이스토어는 공개 조회가 없어요", unsure: false },
    ],
    notes: ["prod 브랜치는 이름만 운영이에요 · 08-14 뒤로 안 움직여서 운영으로 안 봤어요"],
  },
  {
    ...R.skein,
    sure: false,
    asks: [
      { id: "dev", label: "개발계", options: [opt("없음", { kind: "skip" }), opt("모름", { kind: "unknown" })], pick: 1, why: "", unsure: true },
      { id: "prod", label: "운영", options: [opt("v* 태그", { kind: "tag", globs: ["v*"] }), opt("main", { kind: "branch", name: "main" }), opt("모름", { kind: "unknown" })], pick: 0, why: "release.yml", unsure: false },
      { id: "tags", label: "skein-v* 태그", options: [opt("운영 아님", { kind: "skip" }), opt("운영", { kind: "tag", globs: ["skein-v*"] })], pick: 0, why: "최근 태그 skein-v0.4.0은 v*에 안 걸려요", unsure: false },
    ],
    notes: [],
  },
  ...[
    [R.core, "test", "release", "deploy_freezz_dev.yml", "deploy_freezz_prod.yml"],
    [R.web, "develop", "main", "deploy-admin-test-client.yaml · 환경 development", "deploy-admin-release-client.yaml · 환경 main"],
    [R.bff, "test", "release", "deploy_freezz_admin_web_backend_dev.yaml", "deploy_freezz_admin_web_backend_prod.yaml"],
  ].map(([r, dev, prod, dw, pw]) => {
    const repo = r as { key: string; root: string };
    return {
      ...repo,
      sure: true,
      asks: [
        { id: "dev", label: "개발계", options: [opt(dev as string, { kind: "branch", name: dev as string }), opt("없음", { kind: "skip" }), opt("모름", { kind: "unknown" })], pick: 0, why: dw as string, unsure: false },
        { id: "prod", label: "운영", options: [opt(prod as string, { kind: "branch", name: prod as string }), opt("모름", { kind: "unknown" })], pick: 0, why: pw as string, unsure: false },
      ],
      notes: [],
    } satisfies LedgerFound;
  }),
];
