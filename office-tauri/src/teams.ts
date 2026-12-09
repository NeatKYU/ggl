// 사무실의 부서 = 팀 (2026-12-08 「홈, web-client … 하나의 팀 부서니까 그런 느낌 나도록」).
// 팀 이름은 프로젝트 폴더 이름에서 짓는다: 회사 앞말(`freezz-`)과 `-service` 같은 꼬리를 떼고, 아는 영어 낱말은 한국어로 바꿔
// 「팀」을 붙인다 (`freezz-payment-service` → 결제팀, `Sun-Onboarding` → 온보딩팀). 홈 폴더는 비서실 (대표의 잡일을 한다).
// 사무실 방 이름표를 두 번 눌러 바꿀 수 있다 (비우면 지어 준 이름으로).
// 팀 색은 처음 본 팀에 지금 보이는 팀들과 겹치지 않는 색을 골라 둔다 (방 이름표, 에이전트 목록의 폴더 아이콘).
// localStorage `ggl.teams` = { [프로젝트 이름]: { name?: 바꾼 이름, color: 색 번호 } }
import { useEffect, useSyncExternalStore } from "react";

/** 팀 색 수 (`app.css`의 `--team-0`…). 앞 번호끼리 더 잘 갈린다 */
export const TEAM_COLORS = 6;
/** 홈 폴더 프로젝트 이름 (`office.rs`의 `project_name`) */
const HOME = "홈 (~)";

export type Team = { name?: string; color?: number };
export type Teams = Record<string, Team>;
const KEY = "ggl.teams";

function load(): Teams {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

let saved = load();
const subs = new Set<() => void>();
function save(next: Teams) {
  saved = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 저장할 수 없는 곳: 이번 실행 동안만
  }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

/** 이 프로젝트들의 팀. 색이 없는 팀은 지금 보이는 팀들이 덜 쓰는 색(같으면 지금까지 덜 쓴 색, 앞 번호)으로 골라 둔다 */
export function useTeams(projects: string[]): Teams {
  const all = useSyncExternalStore(subscribe, () => saved);
  const key = projects.join("\n");
  useEffect(() => {
    if (projects.every((p) => saved[p]?.color !== undefined)) return;
    const next = { ...saved };
    const shown = (i: number) => projects.filter((p) => next[p]?.color === i).length;
    const ever = (i: number) => Object.values(next).filter((t) => t.color === i).length;
    for (const p of projects) {
      if (next[p]?.color !== undefined) continue;
      let best = 0;
      for (let i = 1; i < TEAM_COLORS; i++) if (shown(i) < shown(best) || (shown(i) === shown(best) && ever(i) < ever(best))) best = i;
      next[p] = { ...next[p], color: best };
    }
    save(next);
  }, [key]);
  return all;
}

/** 팀 색 (CSS 값). 아직 안 골랐으면 없다 */
export const teamColor = (t: Team | undefined) => (t?.color === undefined ? undefined : `var(--team-${t.color % TEAM_COLORS})`);

/** 팀 이름을 바꾼다. 비우면 지어 준 이름으로 */
export function renameTeam(project: string, name: string) {
  const t = { ...saved[project] };
  const v = name.trim().slice(0, 24);
  if (v) t.name = v;
  else delete t.name;
  save({ ...saved, [project]: t });
}

/** 팀 이름에 쓰는 낱말 (소문자 → 한국어) */
const WORDS: Record<string, string> = {
  web: "웹", site: "사이트", landing: "랜딩", blog: "블로그", home: "홈", client: "클라이언트", server: "서버",
  front: "프론트", frontend: "프론트", backend: "백엔드", api: "API", gateway: "게이트웨이",
  app: "앱", apps: "앱", mobile: "모바일", ios: "iOS", android: "안드로이드", flutter: "플러터",
  admin: "어드민", backoffice: "백오피스", console: "콘솔", dashboard: "대시보드", cms: "CMS", crm: "CRM",
  payment: "결제", payments: "결제", pay: "결제", billing: "정산", settlement: "정산", wallet: "지갑", card: "카드",
  order: "주문", orders: "주문", cart: "장바구니", shop: "쇼핑", store: "스토어", product: "상품", products: "상품",
  catalog: "카탈로그", coupon: "쿠폰", coupons: "쿠폰", point: "포인트", points: "포인트", reward: "리워드", rewards: "리워드",
  review: "리뷰", reviews: "리뷰", search: "검색", recommend: "추천",
  user: "회원", users: "회원", member: "회원", members: "회원", account: "계정", accounts: "계정", auth: "인증", login: "로그인",
  onboarding: "온보딩", core: "코어", common: "공통", shared: "공통", platform: "플랫폼",
  chat: "채팅", message: "메시지", messages: "메시지", notification: "알림", notifications: "알림", notify: "알림",
  push: "푸시", mail: "메일", email: "메일",
  map: "지도", maps: "지도", location: "위치", delivery: "배송", rental: "렌탈", reservation: "예약", booking: "예약",
  car: "차량", vehicle: "차량", partner: "파트너", partners: "파트너", driver: "드라이버",
  event: "이벤트", events: "이벤트", community: "커뮤니티", content: "콘텐츠", media: "미디어",
  data: "데이터", analytics: "분석", ml: "ML", ai: "AI", batch: "배치", worker: "워커", scheduler: "스케줄러",
  infra: "인프라", deploy: "배포", ci: "CI", monitoring: "모니터링", log: "로그", logs: "로그",
  design: "디자인", docs: "문서", doc: "문서", wiki: "위키", sdk: "SDK", ui: "UI", lib: "라이브러리", library: "라이브러리",
  tool: "도구", tools: "도구", script: "스크립트", scripts: "스크립트", config: "설정",
  test: "테스트", tests: "테스트", qa: "QA", e2e: "E2E", farm: "팜", device: "디바이스", devices: "디바이스", igloo: "이글루", bot: "봇",
};
/** 끝에 붙으면 떼는 낱말 */
const TAIL = new Set(["service", "services", "svc", "project", "repo", "mono", "monorepo"]);
const known = (w: string) => w.toLowerCase() in WORDS;
/** 한글끼리는 붙이고, 영어가 끼면 띄운다 */
const join = (parts: string[]) =>
  parts.reduce((out, p) => (out && !(/[가-힣]$/.test(out) && /^[가-힣]/.test(p)) ? `${out} ${p}` : out + p), "");

/** 폴더 이름으로 지은 팀 이름. full = 회사 앞말을 떼지 않는다 (지은 이름이 둘 이상 같을 때) */
export function autoTeam(project: string, full = false): string {
  if (project === HOME) return "비서실";
  let words = project
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[-_.\s]+/)
    .filter(Boolean);
  while (words.length > 1 && TAIL.has(words[words.length - 1].toLowerCase())) words = words.slice(0, -1);
  // 아는 낱말이 하나도 없으면 폴더 이름 그대로 (꼬리만 떼고)
  if (!words.some(known)) return `${words.join("-") || project}팀`;
  // 모르는 첫 낱말 뒤에 아는 낱말이 있으면 첫 낱말은 회사·사람 앞말로 보고 뗀다 (freezz-, Sun-, mobility-)
  if (!full && words.length > 1 && !known(words[0]) && words.slice(1).some(known)) words = words.slice(1);
  return `${join(words.map((w) => WORDS[w.toLowerCase()] ?? w))}팀`;
}

/** 보이는 팀들의 이름: 바꾼 이름, 아니면 지어 준 이름 (지어 준 이름이 겹치면 그 팀들은 앞말을 떼지 않는다) */
export function teamNames(projects: string[], all: Teams): Map<string, string> {
  const auto = new Map(projects.map((p) => [p, autoTeam(p)]));
  const count = new Map<string, number>();
  for (const n of auto.values()) count.set(n, (count.get(n) ?? 0) + 1);
  return new Map(projects.map((p) => [p, all[p]?.name || ((count.get(auto.get(p)!) ?? 0) > 1 ? autoTeam(p, true) : auto.get(p)!)]));
}
