// 일 장부 미리보기용 가짜 데이터 (mock.ts가 쓴다, 개발 빌드에만). 캔버스 「Skein 일 장부 시안」의 B와 같은 장면.
// 주소 값 `ledger=1` 장부, `ledger=setup` 처음 설정 ①, `ledger=found` 찾은 규칙 ②
import type { Ledger, LedgerCandidate, LedgerFound, LedgerItem, LedgerTalk } from "./types";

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

const freeze = talk("s-freeze", "등급별 프리즈 시간", R.core.root, 5 * H);
const ITEMS: LedgerItem[] = [
  item("app-freeze", R.app, { title: "등급 화면 프리즈 시간", branch: "develop", kind: "direct", stage: 4, missing_prod: 0, since: NOW - 3 * H, talks: [freeze] }),
  item("core-freeze", R.core, {
    title: "등급별 프리즈 시간 값",
    branch: "feat/grade-freeze",
    stage: 3,
    commits: 3,
    missing_dev: 0,
    missing_prod: 3,
    since: NOW - 2 * D,
    talks: [freeze],
  }),
  item("app-extend", R.app, {
    title: "연장하기 버튼 시안",
    kind: "wip",
    stage: 0,
    dirty: 8,
    branch: "feat/extend-button",
    last: NOW - 2 * H,
    need: "dirty",
    talks: [talk("s-extend", "연장하기 버튼 시안", R.app.root, 2 * H, { sleeper: "k12" })],
  }),
  item("web-sales", R.web, { title: "매출통계 화면", branch: "feat/ai-booster", stage: 1, unpushed: 2, commits: 2, need: "unpushed", last: NOW - 3 * H }),
  item("bff-sales", R.bff, { title: "어시스턴트 위임 API", branch: "feat/ai-booster", stage: 1, unpushed: 1, need: "unpushed", last: NOW - 3 * H }),
  item("app-coupon", R.app, {
    title: "쿠폰 푸시 뒤로가기",
    branch: "fix/coupon-push-back",
    stage: 2,
    commits: 3,
    missing_dev: 3,
    since: NOW - 4 * D,
    need: "waiting",
    talks: [talk("s-coupon", "쿠폰 푸시 뒤로가기", R.app.root, 4 * D)],
  }),
  item("app-pass", R.app, {
    title: "오너형·패스형 앱 시안",
    kind: "wip",
    stage: 0,
    dirty: 12,
    branch: "develop",
    last: NOW - 10 * 60_000,
    talks: [talk("s-pass", "오너형·패스형 앱 시안", R.app.root, 60_000, { agent: "w2:p1" })],
  }),
  item("core-coupon", R.core, { title: "패스 데일리 쿠폰", branch: "feat/pass-daily-coupon", stage: 3, missing_dev: 0, missing_prod: 1 }),
  item("web-coupon", R.web, { title: "패스 데일리 쿠폰 화면", branch: "feat/pass-daily-coupon", stage: 3, missing_dev: 0, missing_prod: 1 }),
  item("web-owner", R.web, {
    title: "차주되기 페이지",
    branch: "feat/owner-recruit-landing",
    stage: 3,
    missing_dev: 0,
    missing_prod: 1,
    since: NOW - D,
    talks: [talk("s-owner", "랜딩페이지 차주되기 웹뷰", R.web.root, D)],
  }),
  item("web-sec", R.web, { title: "관리자화면 취약점", branch: "fix/admin-sec", stage: 3, missing_dev: 0, missing_prod: 2, commits: 2, since: NOW - 6 * H }),
  item("web-attend", R.web, { title: "출석체크 시즌3", branch: "feat/attendance-s3", stage: 4, missing_dev: 0, missing_prod: 0, shipped: true, since: NOW - 2 * H }),
  item("skein-icon", R.skein, { title: "Skein 0.4.0", branch: "main", kind: "direct", stage: 4, missing_prod: 0, shipped: true, since: NOW - 5 * H }),
];

export const LEDGER: Ledger = {
  done: true,
  checked_at: NOW,
  repos: [
    { key: R.app.key, name: "Sun-Onboarding", root: R.app.root, dev: null, prod: "앱스토어 2.23.2", dev_skip: false, prod_at: NOW - 3 * H },
    { key: R.core.key, name: "mobility-core-service", root: R.core.root, dev: "test", prod: "release", dev_skip: false, prod_at: NOW - D },
    { key: R.web.key, name: "freezz-web-client", root: R.web.root, dev: "develop", prod: "main", dev_skip: false, prod_at: NOW - 2 * H },
    { key: R.bff.key, name: "freezz-web-server", root: R.bff.root, dev: "test", prod: "release", dev_skip: false, prod_at: NOW - D },
    { key: R.skein.key, name: "ggl", root: R.skein.root, dev: null, prod: "태그 skein-v0.4.0", dev_skip: true, prod_at: NOW - 5 * H },
  ],
  items: ITEMS,
  bundles: [
    { id: "b:freeze", title: "등급별 프리즈 시간", items: ["app-freeze", "core-freeze"], why: ["「등급별 프리즈 시간」 대화가 둘 다 고쳤어요"], split: true },
    { id: "b:sales", title: "AI부스터 매출통계", items: ["web-sales", "bff-sales"], why: ["같은 브랜치 feat/ai-booster"], split: false },
    { id: "b:pass", title: "패스형 상품", items: ["app-pass", "core-coupon", "web-coupon"], why: ["같은 브랜치 feat/pass-daily-coupon"], split: false },
  ],
  need: 4,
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
