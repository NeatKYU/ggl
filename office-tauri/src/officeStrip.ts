// 사무실 아래 지표 띠 (2026-12-11 캔버스 「ggl 텍스트 아트 사무실 시안」의 J: 「최근 일 말고 내가 확인할 수 있는 유용한 그래프 지수」,
// 「h, i 정보가 같이」). 왼쪽 = 한 시간 흐름 (일하는 직원 수 · 허락 기다림 줄, Claude 5시간 사용량과 이 속도면 언제 다 쓰나),
// 오른쪽 = 직원별 숫자. 이름과 하는 일은 위 팀별 안내판에 있어서 번호로만 잇는다 (시안 I에서 이름 · 지금 칸을 뺐다).
// 상태 기록은 앱을 켠 뒤부터라 그 전 분은 비워 둔다. 사용량은 ccsw가 본 값 (보이는 동안 5분마다 새로 본다).
import { cell, fit, line, text, textMid } from "./officeArt";
import type { Pal } from "./officeArt";
import { minutes, startedAt, usageLog, waited } from "./officeStats";
import type { Tone, Use } from "./officeStats";
import type { Command } from "./types";

/** 표 한 줄 = 직원 하나 (팀장·혼자 일하는 에이전트·팀원). 모르는 값은 null (Codex·팀원은 대화 기록을 안 읽는다) */
export type StripRow = {
  id: string;
  no: string;
  glyph: string;
  tone: Tone;
  /** 번호 색 (팀 색), 팀원이면 null */
  color: string | null;
  context: { tokens: number; limit: number } | null;
  /** 지난 1시간 돌린 명령 */
  ran: Command[] | null;
  memMb: number | null;
};
export type StripData = { rows: StripRow[]; ramMb: number };

const MIN = 60_000;
const HOUR = 60 * MIN;
const EIGHTH = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const SPARK = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
/** 점자 한 칸의 점: 왼쪽 열·오른쪽 열, 아래에서 위로 */
const BR_L = [0x40, 0x04, 0x02, 0x01];
const BR_R = [0x80, 0x20, 0x10, 0x08];
/** 표는 이 줄 수까지 (넘으면 마지막 줄에 「그 밖 N명」) */
const MAX_ROWS = 12;

const two = (n: number) => String(n).padStart(2, "0");
const clockAt = (t: number) => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
/** 걸린 시간: 0:42, 1:05:09 */
const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
const hm = (ms: number) => {
  const m = Math.max(0, Math.round(ms / MIN));
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
};
const dh = (ms: number) => {
  const h = Math.max(0, Math.floor(ms / HOUR));
  return h >= 24 ? `${Math.floor(h / 24)}일 ${h % 24}시간` : `${h}시간 ${Math.floor(ms / MIN) % 60}분`;
};
const gb = (mb: number) => `${(mb / 1024).toFixed(1)}GB`;

/** 막대 [████▌·····] : frac 0~1, 안쪽 n칸 */
function bar(ctx: CanvasRenderingContext2D, P: Pal, r: number, c: number, n: number, frac: number, color: string) {
  cell(ctx, r, c, "[", P.muted);
  cell(ctx, r, c + n + 1, "]", P.muted);
  const f = Math.max(0, Math.min(1, frac)) * n;
  const full = Math.floor(f);
  const part = Math.round((f - full) * 8);
  for (let i = 0; i < n; i++) {
    const ch = i < full || (i === full && part === 8) ? "█" : i === full && part > 0 ? EIGHTH[part] : "·";
    cell(ctx, r, c + 1 + i, ch, ch === "·" ? P.dim : color);
  }
}

/** 컨텍스트 색: 자동 압축이 가까우면 주황, 곧이면 빨강 */
const contextColor = (P: Pal, pct: number) => (pct >= 85 ? P.ask : pct >= 70 ? P.work : P.done);

/** 5시간 사용량 (%): 초기화 시각이 지났으면 0 (ccsw 목록과 같다) */
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** 그 기록의 그 시각 주간 사용량 (초기화가 지났으면 0) */
const weekAt = (u: Use, t: number) => (u.weekReset !== null && u.weekReset <= t ? 0 : u.week ?? 0);

/** 그 시각의 주간 사용량: 앞뒤로 본 값 사이를 잇는다. 처음 본 값보다 앞이면 null */
function useAt(log: Use[], t: number): number | null {
  let i = log.length - 1;
  while (i >= 0 && log[i].t > t) i--;
  if (i < 0) return null;
  const a = log[i];
  const b = log[i + 1];
  // 그 사이에 초기화됐으면 잇지 않는다
  if (!b || (a.weekReset !== null && a.weekReset <= b.t)) return weekAt(a, t);
  return weekAt(a, a.t) + ((weekAt(b, b.t) - weekAt(a, a.t)) * (t - a.t)) / (b.t - a.t);
}

/** 지난 하루(초기화 뒤) 속도: 하루에 %p. 1시간이 안 되게 봤으면 null */
function slopeOf(log: Use[], now: number): number | null {
  const last = log[log.length - 1];
  if (!last) return null;
  const from = log.find((u) => u.t >= now - DAY && u.weekReset === last.weekReset);
  if (!from || last.t - from.t < HOUR) return null;
  return ((weekAt(last, last.t) - weekAt(from, from.t)) / (last.t - from.t)) * DAY;
}

const WEEKDAY = "일월화수목금토";
/** 12/14(일) 01:00 */
const dayClock = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAY[d.getDay()]}) ${clockAt(t)}`;
};

/**
 * r0 = 첫 줄, cols = 바닥 칸 수. 오른쪽 표는 오른쪽 끝에 붙이고, 남는 너비만큼 왼쪽 그래프를 늘린다
 * (2026-12-11 「화면 꽉차게」: 그 전에는 60칸, 1분에 한 칸)
 */
export function drawStrip(ctx: CanvasRenderingContext2D, P: Pal, r0: number, cols: number, data: StripData, now: number) {
  const m0 = Math.floor(now / MIN) * MIN - 59 * MIN;
  const known = (i: number) => m0 + (i + 1) * MIN > startedAt;
  const seqs = new Map(data.rows.map((x) => [x.id, minutes(x.id, now)]));
  const work = Array<number>(60).fill(0);
  const ask = Array<number>(60).fill(0);
  for (const seq of seqs.values())
    seq.forEach((s, i) => {
      if (s === "work") work[i]++;
      if (s === "ask") ask[i]++;
    });

  // ── 왼쪽 위: 일하는 직원 수 (점자 면, 1분에 한 칸) + 허락 줄 ──
  const fresh = startedAt > now - HOUR;
  line(ctx, r0, 1, [
    ["한 시간 흐름", P.text, true],
    ["   일하는 직원 수 · 허락 기다림", P.muted],
    [fresh ? ` · ${clockAt(startedAt)}에 켠 뒤부터` : "", P.muted],
  ]);
  const G0 = 6;
  const GR = 4;
  const top = r0 + 1;
  /** 오른쪽 표 첫 칸, 왼쪽 그래프 너비 (칸) */
  const T = Math.max(72, cols - 68);
  const GW = T - 12;
  /** 그래프 칸(소수) → 그 분 */
  const minAt = (x: number) => Math.min(59, Math.floor((x * 60) / GW));
  const colOf = (minute: number) => G0 + Math.floor((minute * GW) / 60);
  const MAX = Math.max(4, Math.ceil(Math.max(...work) / 2) * 2);
  const hOf = (v: number) => Math.round((Math.min(v, MAX) / MAX) * GR * 4);
  for (let x = 0; x < GW; x++) {
    const i = minAt(x);
    if (!known(i)) {
      cell(ctx, top + GR, G0 + x, "·", P.dim);
      continue;
    }
    const hl = hOf(work[i]);
    // 한 칸 = 1분이면 오른쪽 점은 다음 분과 사이 값, 넓으면 그 자리의 분
    const j = minAt(x + 0.5);
    const hr = j === i ? Math.round((hl + hOf(work[Math.min(59, i + 1)])) / 2) : hOf(work[j]);
    for (let k = 0; k < GR; k++) {
      const base = (GR - 1 - k) * 4;
      let bits = 0;
      for (let d = 0; d < 4; d++) {
        if (hl > base + d) bits |= BR_L[d];
        if (hr > base + d) bits |= BR_R[d];
      }
      if (bits) cell(ctx, top + k, G0 + x, String.fromCharCode(0x2800 + bits), P.work);
    }
    cell(ctx, top + GR, G0 + x, ask[i] ? (ask[i] > 1 ? "█" : "▄") : "─", ask[i] ? P.ask : P.dim);
  }
  text(ctx, top, 1, `${MAX}명`, P.muted, false, true);
  text(ctx, top + 2, 2, String(MAX / 2), P.muted, false, true);
  text(ctx, top + GR - 1, 2, "0", P.muted, false, true);
  text(ctx, top + GR, 1, "허락", P.ask, false, true);
  for (const k of [0, 15, 30, 45]) text(ctx, top + GR + 1, colOf(k), clockAt(m0 + k * MIN), P.muted, false, true);
  text(ctx, top + GR + 1, G0 + GW - 4, "지금", P.muted, false, true);
  const seen = work.filter((_, i) => known(i));
  const avg = seen.length ? seen.reduce((a, b) => a + b, 0) / seen.length : 0;
  const peak = Math.max(...work);
  const hourWait = waited(now - HOUR, now, data.rows.map((x) => x.id)).ms;
  line(ctx, top + GR + 2, G0, [
    ["일함 평균 ", P.muted],
    [`${avg.toFixed(1)}명`, P.text, true],
    [" · 가장 많을 때 ", P.muted],
    [`${peak}명`, P.text, true],
    [peak ? ` (${clockAt(m0 + work.lastIndexOf(peak) * MIN)})` : "", P.muted],
    [" · 나를 기다린 시간 합 ", P.muted],
    [hm(hourWait), hourWait ? P.ask : P.text, true],
  ]);

  // ── 왼쪽 아래: Claude 주간 사용량. 이번 주(초기화 7일 전 → 초기화)를 한 폭에: 본 값은 면, 고르게 쓸 때(0 → 100%)와
  // 지난 하루 속도로 초기화까지 그은 것은 점선 (2026-12-11 「200달러짜리라 주간 사용량만」, 그 전에는 5시간 사용량 1시간)
  const u0 = r0 + 9;
  const log = usageLog().filter((u) => u.week !== null);
  const last = log[log.length - 1];
  if (!last) {
    line(ctx, u0, 1, [["Claude 주간 사용량", P.text, true], ["   ccsw에서 아직 못 읽었어요 (계정 단추를 누르면 읽어요)", P.muted]]);
  } else {
    const nowUse = weekAt(last, now);
    // 초기화가 지났는데 새 값을 아직 못 받았으면 초기화 시각을 모른다: 지금부터 하루 뒤를 끝으로
    const reset = last.weekReset !== null && last.weekReset > now ? last.weekReset : null;
    const end = reset ?? now + DAY;
    const start = end - WEEK;
    const pace = reset === null ? null : ((now - start) / WEEK) * 100;
    const titleEnd = line(ctx, u0, 1, [
      ["Claude 주간 사용량", P.text, true],
      [`   지금 `, P.muted],
      [`${Math.round(nowUse)}%`, pace !== null && nowUse > pace + 5 ? P.ask : P.text, true],
      [pace === null ? "" : ` (고르게 쓰면 ${Math.round(pace)}%)`, P.muted],
      [reset === null ? "" : ` · 초기화 ${dayClock(reset)}`, P.muted],
    ]);
    const UR = 4;
    const dots = UR * 4;
    const utop = u0 + 1;
    const X = GW * 2 - 1;
    const slope = slopeOf(log, now);
    const perDay = slope === null ? null : Math.max(0, slope);
    const left = perDay ? ((100 - nowUse) / perDay) * DAY : Infinity;
    const before = reset !== null && left < reset - now;
    // 두 점선이 비슷해 보여서 제목 줄 오른쪽 끝(그래프 끝)에 무엇인지 적는다. 자리가 모자라면 뺀다
    const legend: [string, string][] = [
      ...(pace === null ? [] : ([["⠒⠒", P.dim], [" 고르게 쓸 때   ", P.muted]] as [string, string][])),
      ...(perDay === null ? [] : ([["⠒⠒", before ? P.ask : P.muted], [" 이 속도면", P.muted]] as [string, string][])),
    ];
    if (legend.length) {
      ctx.save();
      ctx.globalAlpha = 0;
      const w = line(ctx, u0, 0, legend, true);
      ctx.restore();
      const at = G0 + GW - w;
      if (at > titleEnd + 2) line(ctx, u0, at, legend, true);
    }
    const tAt = (x: number) => start + (x / X) * WEEK;
    const xAt = (t: number) => Math.round(((t - start) / WEEK) * X);
    const atReset = reset === null || perDay === null ? null : Math.min(100, nowUse + (perDay * (reset - now)) / DAY);
    // 점 하나 = (줄, 칸, 왼·오른쪽, 높이). 칸마다 색은 하나라 본 값 > 내다본 값 > 고르게 쓸 때 차례로 고른다
    const cells = new Map<number, { bits: number; rank: number; color: string }>();
    const dot = (x: number, yy: number, rank: number, color: string) => {
      const key = (UR - 1 - Math.floor(yy / 4)) * 1000 + (x >> 1);
      const o = cells.get(key);
      if (o && o.rank > rank) return;
      const bit = (x & 1 ? BR_R : BR_L)[yy % 4];
      if (!o || o.rank < rank) cells.set(key, { bits: bit, rank, color });
      else o.bits |= bit;
    };
    const hOf = (v: number) => Math.max(0, Math.min(dots - 1, Math.round((v / 100) * (dots - 1))));
    const nowX = xAt(now);
    for (let x = 0; x <= X; x++) {
      const t = tAt(x);
      if (pace !== null && x % 2 === 0) dot(x, hOf(((t - start) / WEEK) * 100), 0, P.dim);
      if (x > nowX) {
        if (perDay !== null && x % 2 === 0) dot(x, hOf(Math.min(100, nowUse + (perDay * (t - now)) / DAY)), 1, before ? P.ask : P.muted);
        continue;
      }
      const v = x === nowX ? nowUse : useAt(log, t);
      if (v === null) {
        if (x % 2 === 0) cell(ctx, utop + UR - 1, G0 + (x >> 1), "·", P.dim);
        continue;
      }
      for (let yy = 0; yy <= hOf(v); yy++) dot(x, yy, 2, P.hl);
    }
    for (const [key, o] of cells) cell(ctx, utop + Math.floor(key / 1000), G0 + (key % 1000), String.fromCharCode(0x2800 + o.bits), o.color);
    const nowCol = G0 + (nowX >> 1);
    for (let k = 0; k < UR; k++) cells.has((k * 1000) + (nowX >> 1)) || cell(ctx, utop + k, nowCol, "┊", P.dim);
    text(ctx, utop, 1, "100%", P.muted, false, true);
    text(ctx, utop + UR - 1, 4, "0", P.muted, false, true);
    // 날짜 눈금: 자정마다 (지금·끝 글자와 겹치면 뺀다)
    const nowLabel = nowCol - 1;
    const endLabel = G0 + GW - (reset === null ? 2 : 3);
    let lastLabel = -99;
    for (let d = new Date(start); d.getTime() <= end; d.setDate(d.getDate() + 1)) {
      const mid = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      if (mid < start) continue;
      const c = G0 + (xAt(mid) >> 1);
      const s = `${new Date(mid).getMonth() + 1}/${new Date(mid).getDate()}`;
      if (c - lastLabel < 7 || Math.abs(c - nowLabel) < 7 || c + s.length > endLabel - 1) continue;
      text(ctx, utop + UR, c, s, P.muted, false, true);
      lastLabel = c;
    }
    text(ctx, utop + UR, nowLabel, "지금", P.muted, false, true);
    text(ctx, utop + UR, endLabel, reset === null ? "" : "초기화", P.muted, false, true);
    const rate = perDay === null ? "" : ` · 하루에 +${Math.round(perDay)}%p`;
    if (perDay === null) line(ctx, utop + UR + 1, G0, [["속도를 재는 중이에요 (5분마다 확인, 1시간 넘게 봐야 해요)", P.muted]]);
    else if (before)
      line(ctx, utop + UR + 1, G0, [
        ["이 속도면 ", P.muted],
        [dayClock(now + left), P.ask, true],
        ["에 다 써요", P.ask],
        [` · 초기화보다 ${dh(reset! - now - left)} 먼저${rate}`, P.muted],
      ]);
    else
      line(ctx, utop + UR + 1, G0, [
        ["초기화 전까지 넉넉해요", P.done],
        [atReset === null ? "" : ` · 이 속도면 초기화 때 ${Math.round(atReset)}%`, P.muted],
        [rate, P.muted],
      ]);
  }

  // ── 오른쪽: 직원별 숫자 (이름과 하는 일은 위 팀별 안내판에) ──
  const C = { spark: T + 7, ctx: T + 21, cmd: T + 40, mem: T + 49, wait: T + 57 };
  line(ctx, r0, T, [["직원별", P.text, true], ["   이름 · 하는 일은 위 팀별 안내에 (번호로)", P.muted]]);
  for (const [c, s] of [[C.spark, "일한 시간 (5분씩)"], [C.ctx, "컨텍스트"], [C.cmd, "명령"], [C.mem, "메모리"], [C.wait, "기다림"]] as const)
    text(ctx, r0 + 1, c, s, P.muted, false, true);
  const over = data.rows.length > MAX_ROWS;
  const shown = over ? data.rows.slice(0, MAX_ROWS - 1) : data.rows;
  shown.forEach((x, i) => {
    const r = r0 + 2 + i;
    const seq = seqs.get(x.id)!;
    text(ctx, r, T, x.no, x.color ?? P.muted, true);
    cell(ctx, r, T + 4, x.glyph, P[x.tone], true);
    for (let k = 0; k < 12; k++) {
      const v = seq.slice(k * 5, k * 5 + 5).filter((s) => s === "work").length;
      if (!v) cell(ctx, r, C.spark + k, known(k * 5 + 4) ? "▁" : " ", P.dim);
      else cell(ctx, r, C.spark + k, SPARK[Math.min(7, Math.round((v / 5) * 7))], k === 11 && x.tone === "work" ? P.work : P.muted);
    }
    if (x.context) {
      const pct = Math.min(100, (x.context.tokens / x.context.limit) * 100);
      const col = contextColor(P, pct);
      bar(ctx, P, r, C.ctx, 10, pct / 100, col);
      text(ctx, r, C.ctx + 13, `${Math.round(pct)}%`, col, true);
    } else cell(ctx, r, C.ctx + 1, "·", P.dim);
    if (x.ran) {
      const fails = x.ran.filter((c) => c.failed).length;
      line(ctx, r, C.cmd, [[`${x.ran.length}번`, P.text2], [fails ? ` ✗${fails}` : "", P.ask, true]]);
    } else cell(ctx, r, C.cmd, "·", P.dim);
    if (x.memMb !== null) text(ctx, r, C.mem, gb(x.memMb), x.memMb >= 1024 ? P.work : P.text2);
    else cell(ctx, r, C.mem, "·", P.dim);
    const w = waited(now - HOUR, now, [x.id]).ms;
    text(ctx, r, C.wait, w >= MIN / 2 ? hm(w) : "·", w >= MIN / 2 ? P.ask : P.dim, w >= MIN / 2);
  });
  if (over) text(ctx, r0 + 2 + shown.length, T, `그 밖 ${data.rows.length - shown.length}명`, P.muted, false, true);

  // 합: 명령 (지난 1시간) · 메모리 · 나를 기다린 시간 (오늘, 켠 뒤부터)
  const all = data.rows.flatMap((x) => x.ran ?? []);
  const fails = all.filter((c) => c.failed).length;
  const longest = all.reduce<Command | null>((a, c) => (c.took > (a?.took ?? 0) ? c : a), null);
  line(ctx, r0 + 14, T, [
    ["명령 ", P.muted],
    [`${all.length}번`, P.text, true],
    [" · 실패 ", P.muted],
    [`${fails}번`, fails ? P.ask : P.text, true],
    [longest ? ` · 가장 오래 ${fit(longest.target, 22)} ${mmss(longest.took)}` : "", P.muted],
  ]);
  const mem = data.rows.reduce((a, x) => a + (x.memMb ?? 0), 0);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today = waited(Math.max(midnight, startedAt), now);
  line(ctx, r0 + 15, T, [
    ["메모리 합 ", P.muted],
    [data.ramMb ? `${gb(mem)} / ${Math.round(data.ramMb / 1024)}GB` : gb(mem), data.ramMb && mem * 4 >= data.ramMb ? P.work : P.text, true],
    [startedAt > midnight ? ` · 나를 기다린 시간 (${clockAt(startedAt)}부터) ` : " · 나를 기다린 시간 오늘 ", P.muted],
    [hm(today.ms), P.text, true],
    [` · 허락 ${today.asks}번`, P.muted],
  ]);
}
