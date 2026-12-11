// 사무실 아래 지표 띠가 쓰는 기록 (2026-12-11 캔버스 「ggl 텍스트 아트 사무실 시안」의 J).
// - 상태: 에이전트·팀원마다 상태가 바뀐 시각. App이 목록을 받을 때마다 적는다 (사무실이 안 보여도). 타이머 없이 바뀔 때만.
//   앱을 끄면 잊는다 (켠 뒤부터 쌓인다).
// - Claude 사용량: 계정 창·상태 줄·사무실이 ccsw에서 받은 값을 받을 때마다 적는다. 지난 6시간을 localStorage에 남긴다.
import type { Account, Agent, Limit, Status } from "./types";

export type Tone = "work" | "ask" | "done" | "idle";
export const toneOf = (s: Status): Tone =>
  s === "working" || s === "quiet" ? "work" : s === "blocked" ? "ask" : s === "done" ? "done" : "idle";
/** 한 분에 여러 상태를 봤으면 더 급한 것을 그 분의 상태로 */
const RANK: Record<Tone, number> = { idle: 0, done: 1, work: 2, ask: 3 };

const MIN = 60_000;
/** 상태 기록을 남기는 시간 (오늘 합을 내려면 하루보다 조금 길게) */
const KEEP_MS = 26 * 3600_000;

/** 그 시각부터 이 상태 (null = 목록에 없음) */
type Mark = { t: number; s: Tone | null };
const marks = new Map<string, Mark[]>();

function push(id: string, s: Tone | null, t: number) {
  const list = marks.get(id);
  if (!list) {
    if (s !== null) marks.set(id, [{ t, s }]);
    return;
  }
  if (list[list.length - 1].s === s) return;
  list.push({ t, s });
  // 오래된 것은 버린다 (지금 상태를 알려 주는 마지막 하나는 남긴다)
  while (list.length > 1 && list[1].t < t - KEEP_MS) list.shift();
}

/** 목록을 받았다: 상태가 바뀐 에이전트·팀원만 적는다. 목록에서 빠지면 "없음" */
export function noteAgents(agents: Agent[], now = Date.now()) {
  const seen = new Set<string>();
  for (const a of agents)
    for (const d of [a.lead, ...a.helpers]) {
      seen.add(d.id);
      push(d.id, toneOf(d.status), now);
    }
  for (const [id, list] of marks) {
    if (seen.has(id)) continue;
    push(id, null, now);
    // 하루 넘게 없던 것은 잊는다
    if (list[list.length - 1].t < now - KEEP_MS) marks.delete(id);
  }
}

/** 지난 59분 + 지금 분 (60칸, 시계 분에 맞춘다). 그 분에 본 가장 급한 상태, 없었으면 null */
export function minutes(id: string, now = Date.now()): (Tone | null)[] {
  const out: (Tone | null)[] = Array(60).fill(null);
  const list = marks.get(id);
  if (!list) return out;
  const m0 = Math.floor(now / MIN) * MIN - 59 * MIN;
  list.forEach(({ t, s }, i) => {
    const end = i + 1 < list.length ? list[i + 1].t : now;
    if (!s || end < m0) return;
    const a = Math.max(0, Math.floor((t - m0) / MIN));
    const b = Math.min(59, Math.floor((Math.max(t, end - 1) - m0) / MIN));
    for (let k = a; k <= b; k++) if (out[k] === null || RANK[s] > RANK[out[k]!]) out[k] = s;
  });
  return out;
}

/** 그 시각부터 지금까지 허락을 기다린 밀리초와 허락을 기다리기 시작한 수. ids가 없으면 모두 */
export function waited(since: number, now = Date.now(), ids?: string[]): { ms: number; asks: number } {
  let ms = 0;
  let asks = 0;
  for (const id of ids ?? marks.keys()) {
    const list = marks.get(id) ?? [];
    list.forEach(({ t, s }, i) => {
      if (s !== "ask") return;
      const end = i + 1 < list.length ? list[i + 1].t : now;
      if (end > since) ms += end - Math.max(t, since);
      if (t >= since) asks++;
    });
  }
  return { ms, asks };
}

/** 앱을 켠 시각 (상태 기록은 이때부터. 미리보기는 흉내 낸 기록의 처음) */
export let startedAt = Date.now();

// ── 컨텍스트가 압축되는 자리 ──

const COMPACT_KEY = "ggl.compactAt";
/** Claude Code 기본 컨텍스트 창. 자동 압축을 한 번도 못 봤을 때 이것에 견준다 */
const DEFAULT_COMPACT = 200_000;
let compact = Number(localStorage.getItem(COMPACT_KEY)) || 0;
/** 대화 기록에서 본 자동 압축 직전 토큰을 기억한다 (마지막 것. 그 대화에서 압축을 못 본 에이전트는 이것에 견준다) */
export function noteCompact(n: number) {
  if (!(n > 0) || n === compact) return;
  compact = n;
  try {
    localStorage.setItem(COMPACT_KEY, String(n));
  } catch {
    // 이번 실행 동안만
  }
}
export const compactAt = () => compact || DEFAULT_COMPACT;

// ── Claude 사용량 ──

/** 본 시각 · 5시간 % · 그 초기화 시각 · 주간 % · 그 초기화 시각 (모르면 null) */
/**
 * Claude 주간 사용량 기록 하나 (확인 시각, %, 초기화 시각). 2026-12-11 「5시간 사용량이 어차피 안 나오는데 200달러짜리라
 * 주간 사용량만」: 이 요금제는 ccsw의 five_hour가 비어 있어 주간만 적는다 (예전 기록의 five·fiveReset은 읽지 않는다)
 */
export type Use = { t: number; week: number | null; weekReset: number | null };
const USE_KEY = "ggl.usageLog";
/** 한 주 그래프를 그리게 8일 남긴다. 값이 그대로면 30분에 하나만 (5분마다 확인해도 기록이 늘지 않게) */
const USE_KEEP_MS = 8 * 24 * 3600_000;
const USE_EVERY_MS = 30 * 60_000;

/** 계정(이메일)마다 본 값, 오래된 것이 먼저 */
let uses: Record<string, Use[]> = {};
let current: string | null = null;
try {
  const v = JSON.parse(localStorage.getItem(USE_KEY) ?? "null");
  if (v && typeof v === "object") (uses = v.uses ?? {}), (current = v.current ?? null);
} catch {
  // 망가졌으면 새로
}

const resetAt = (l: Limit | undefined) => {
  const t = l?.resets_at ? Date.parse(l.resets_at) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** ccsw에서 받은 계정 목록: 지금 계정의 주간 값을 적는다 (같은 확인 시각이면 건너뛴다) */
export function noteUsage(list: Account[] | null) {
  const cur = list?.find((a) => a.current);
  const u = cur?.usage;
  if (!cur || !u || u.error || !u.fetched_at) return;
  const week = u.limits.find((l) => l.name === "주간");
  if (!week) return;
  const t = u.fetched_at * 1000;
  const mine = (uses[cur.email] ??= []);
  current = cur.email;
  const last = mine[mine.length - 1];
  if (last && last.t >= t) return;
  const use = { t, week: week.percent, weekReset: resetAt(week) };
  // 값·초기화가 그대로고 30분이 안 지났으면 마지막 것만 늦춘다 (마지막 확인 시각은 남긴다)
  const prev = mine[mine.length - 2];
  if (last && prev && last.week === use.week && last.weekReset === use.weekReset && prev.week === use.week && prev.weekReset === use.weekReset && t - prev.t < USE_EVERY_MS)
    mine[mine.length - 1] = use;
  else mine.push(use);
  for (const k of Object.keys(uses)) {
    uses[k] = uses[k].filter((x) => x.t >= t - USE_KEEP_MS);
    if (!uses[k].length) delete uses[k];
  }
  try {
    localStorage.setItem(USE_KEY, JSON.stringify({ current, uses }));
  } catch {
    // 저장을 못 해도 이번 실행 동안은 쓴다
  }
}

/** 지금 계정의 사용량 기록 (오래된 것이 먼저) */
export const usageLog = (): Use[] => (current ? uses[current] ?? [] : []);

/** 미리보기(mock)만: 지난 한 시간을 흉내 낸 상태 기록과 며칠의 주간 사용량을 넣는다 */
export function seedForPreview(from: number, fill: (mark: (id: string, s: Tone | null, t: number) => void) => void, use: Use[], who: string) {
  startedAt = from;
  fill(push);
  uses[who] = use;
  current = who;
}
