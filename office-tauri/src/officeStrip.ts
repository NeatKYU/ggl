// 사무실 아래 지표 띠 (2026-12-11 캔버스 「ggl 텍스트 아트 사무실 시안」의 J: 「최근 일 말고 내가 확인할 수 있는 유용한 그래프 지수」,
// 「h, i 정보가 같이」). 왼쪽 = 한 시간 흐름 (일하는 직원 수 · 허락 기다림 줄)과 Claude 주간 사용량 게이지,
// 오른쪽 = 직원별 숫자. 이름과 하는 일은 위 팀별 안내판에 있어서 번호로만 잇는다 (시안 I에서 이름 · 지금 칸을 뺐다).
// 상태 기록은 앱을 켠 뒤부터라 그 전 분은 비워 둔다. 사용량은 ccsw가 본 값 (보이는 동안 5분마다 새로 본다).
import { CW, LH, cell, fit, line, text } from "./officeArt";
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

const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** 그 기록의 그 시각 주간 사용량 (초기화가 지났으면 0) */
const weekAt = (u: Use, t: number) => (u.weekReset !== null && u.weekReset <= t ? 0 : u.week ?? 0);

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

  // ── 왼쪽 위: 일하는 직원 수 (1분에 막대 하나, 위로) + 허락 기다림 (아래로) ──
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
  const colOf = (minute: number) => G0 + Math.floor((minute * GW) / 60);
  const MAX = Math.max(4, Math.ceil(Math.max(...work) / 2) * 2);
  // 막대 그래프 (2026-12-11 「한 시간 흐름 잘 보이게」: 그 전에는 점자 점으로 칠한 면과 허락 줄 글자라 흐릿했다).
  // 1분에 막대 하나: 일하는 직원 수는 바닥선 위로, 허락 기다림은 바닥선 아래로 (한 명이면 반, 둘 이상이면 한 줄). 앱을 켜기 전 분은 비운다
  const x0 = G0 * CW;
  const step = (GW * CW) / 60;
  const bw = Math.max(1, step - (step >= 4 ? 1.5 : 0.5));
  const yTop = top * LH + LH / 2;
  const yBase = (top + GR) * LH - 1;
  const yOf = (v: number) => yBase - (Math.min(v, MAX) / MAX) * (yBase - yTop);
  /** 그 높이(점)에 맞춘 작은 글의 줄 */
  const rowAt = (y: number) => (y - LH / 2 - 1) / LH;
  ctx.strokeStyle = P.dim;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  for (const v of [MAX, MAX / 2]) {
    const y = Math.round(yOf(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x0 + GW * CW, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (let i = 0; i < 60; i++) {
    if (!known(i)) continue;
    const x = x0 + i * step;
    if (work[i]) {
      ctx.fillStyle = P.work;
      ctx.fillRect(x, yOf(work[i]), bw, yBase - yOf(work[i]));
    }
    if (ask[i]) {
      ctx.fillStyle = P.ask;
      ctx.fillRect(x, yBase + 2, bw, ask[i] > 1 ? LH - 4 : (LH - 4) / 2);
    }
  }
  // 바닥선: 켠 뒤 분은 실선, 그 전은 점선
  const from = Array.from({ length: 60 }, (_, i) => i).find(known) ?? 59;
  ctx.fillStyle = P.muted;
  ctx.fillRect(x0 + from * step, yBase, (60 - from) * step, 1);
  ctx.fillStyle = P.dim;
  for (let x = x0; x < x0 + from * step; x += 4) ctx.fillRect(x, yBase, 2, 1);
  text(ctx, rowAt(yOf(MAX)), 1, `${MAX}명`, P.muted, false, true);
  text(ctx, rowAt(yOf(MAX / 2)), 2, String(MAX / 2), P.muted, false, true);
  text(ctx, rowAt(yBase), 4, "0", P.muted, false, true);
  text(ctx, rowAt(yBase + LH / 2), 1, "허락", P.ask, false, true);
  // 지금 몇 명: 마지막 막대 오른쪽에 (허락을 기다리는 직원이 있으면 그 수도)
  line(ctx, rowAt(Math.min(yOf(work[59]), yBase - LH / 2)), G0 + GW + 1, [[`${work[59]}명`, work[59] ? P.work : P.muted, true]]);
  if (ask[59]) line(ctx, rowAt(yBase + LH / 2), G0 + GW + 1, [[`${ask[59]}명`, P.ask, true]]);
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

  // ── 왼쪽 아래: Claude 주간 사용량 게이지 (2026-12-11 「그래프처럼 말고 게이지로」: 그 전에는 이번 주를 한 폭에 그린 점자 그래프,
  // 「200달러짜리라 주간 사용량만」 전에는 5시간 사용량). 채운 막대 = 지금, 세로 눈금 = 고르게 쓰면 지금쯤 (이번 주가 지난 만큼),
  // 막대 색 = 컨텍스트처럼: 넉넉함 · 고르게보다 5%p 넘게 빠름 · 이 속도면 초기화 전에 다 씀(또는 90% 넘음)
  const u0 = r0 + 9;
  const log = usageLog().filter((u) => u.week !== null);
  const last = log[log.length - 1];
  if (!last) {
    line(ctx, u0, 1, [["Claude 주간 사용량", P.text, true], ["   ccsw에서 아직 못 읽었어요 (계정 단추를 누르면 읽어요)", P.muted]]);
  } else {
    const nowUse = Math.min(100, weekAt(last, now));
    // 초기화가 지났는데 새 값을 아직 못 받았으면 초기화 시각을 모른다
    const reset = last.weekReset !== null && last.weekReset > now ? last.weekReset : null;
    const pace = reset === null ? null : Math.max(0, Math.min(100, ((now - (reset - WEEK)) / WEEK) * 100));
    const slope = slopeOf(log, now);
    const perDay = slope === null ? null : Math.max(0, slope);
    const left = perDay ? ((100 - nowUse) / perDay) * DAY : Infinity;
    const before = reset !== null && left < reset - now;
    const atReset = reset === null || perDay === null ? null : Math.min(100, nowUse + (perDay * (reset - now)) / DAY);
    const color = before || nowUse >= 90 ? P.ask : pace !== null && nowUse > pace + 5 ? P.work : P.done;
    line(ctx, u0, 1, [
      ["Claude 주간 사용량", P.text, true],
      [reset === null ? "" : `   초기화 ${dayClock(reset)} · ${dh(reset - now)} 남음`, P.muted],
    ]);
    // 막대: 그래프와 같은 폭, 끝에 %
    const x0 = G0 * CW;
    const x1 = (G0 + GW - 6) * CW;
    const gy = (u0 + 2) * LH + 1;
    const gh = LH - 2;
    const round = (x: number, w: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x, gy, w, gh, 3);
      ctx.fill();
    };
    round(x0, x1 - x0, P.dim);
    if (nowUse > 0) round(x0, Math.max(6, ((x1 - x0) * nowUse) / 100), color);
    // 25 · 50 · 75%에 바탕색 틈
    ctx.fillStyle = P.dark ? P.bg : P.floor;
    for (const q of [0.25, 0.5, 0.75]) ctx.fillRect(Math.round(x0 + (x1 - x0) * q), gy, 1, gh);
    text(ctx, u0 + 2, G0 + GW - 4, `${Math.round(nowUse)}%`, color, true);
    // 고르게 쓰면 지금쯤: 막대 위아래로 조금 나오는 세로 눈금 + 아래에 이름 (끝 쪽이면 눈금 왼쪽으로)
    if (pace !== null) {
      const px = Math.round(x0 + ((x1 - x0) * pace) / 100);
      ctx.fillStyle = P.text2;
      ctx.fillRect(px - 1, gy - 3, 2, gh + 6);
      const label = `고르게 쓰면 ${Math.round(pace)}%`;
      const pc = px / CW;
      ctx.save();
      ctx.globalAlpha = 0;
      const w = line(ctx, u0 + 3, 0, [[label, P.muted]], true) + 2;
      ctx.restore();
      if (pc + w < G0 + GW - 6) line(ctx, u0 + 3, pc - 0.5, [["▲ ", P.text2], [label, P.muted]], true);
      else line(ctx, u0 + 3, pc - w + 0.5, [[label, P.muted], [" ▲", P.text2]], true);
    }
    const rate = perDay === null ? "" : ` · 하루에 +${Math.round(perDay)}%p`;
    if (perDay === null) line(ctx, u0 + 5, G0, [["속도를 재는 중이에요 (5분마다 확인, 1시간 넘게 봐야 해요)", P.muted]]);
    else if (before)
      line(ctx, u0 + 5, G0, [
        ["이 속도면 ", P.muted],
        [dayClock(now + left), P.ask, true],
        ["에 다 써요", P.ask],
        [` · 초기화보다 ${dh(reset! - now - left)} 먼저${rate}`, P.muted],
      ]);
    else
      line(ctx, u0 + 5, G0, [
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
