// 그래프 공용 부품: 곡선과 곧은 선, 주고받는 중인 선의 흐르는 점선. 에이전트 탭 그래프와 에이전트 지도가 같이 쓴다.
// 점선 무늬는 공용 타이머(ticker.ts)가 민다.
import { useRef } from "react";
import { onFrame, reducedMotion } from "./ticker";

export type Pt = [number, number];
/** 선의 색. 클래스 이름은 `t-` 를 붙인다 (`shell` 같은 다른 클래스와 겹치지 않게) */
export type Tone = "work" | "ask" | "report" | "idle" | "quiet" | "done" | "read" | "write" | "shell" | "web" | "mcp";
/** out: 앞 노드 → 뒤 노드, in: 뒤 노드 → 앞 노드 */
export type Flow = "none" | "out" | "in" | "both";
export type Edge = {
  id: string;
  d: string;
  pts: Pt[];
  mid: Pt;
  tone: Tone;
  flow: Flow;
  dashed: boolean;
  label: string;
  slow?: boolean;
  /** 흐리게 (지금 아무 일도 없는 연결) */
  faint?: boolean;
};

function cubic(a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt {
  const u = 1 - t;
  const f = (i: 0 | 1) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  return [f(0), f(1)];
}

/** 두 점을 잇는 부드러운 곡선과, 점이 따라갈 17개 지점. 이름표는 `at` 자리에 붙는다. */
export function link(from: Pt, to: Pt, axis: "h" | "v", at = 0.5) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const c1: Pt = axis === "h" ? [(x1 + x2) / 2, y1] : [x1, (y1 + y2) / 2];
  const c2: Pt = axis === "h" ? [(x1 + x2) / 2, y2] : [x2, (y1 + y2) / 2];
  const n = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  return {
    d: `M${n(from)} C${n(c1)} ${n(c2)} ${n(to)}`,
    pts: Array.from({ length: 17 }, (_, i) => cubic(from, c1, c2, to, i / 16)),
    mid: cubic(from, c1, c2, to, at),
  };
}

/** 두 동그라미(가운데와 반지름)를 테두리에서 테두리로 잇는다. 많이 벌어진 쪽 축으로 휜다. */
export function linkCircles(a: Pt, ra: number, b: Pt, rb: number, at = 0.5) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const from: Pt = [a[0] + (dx / len) * ra, a[1] + (dy / len) * ra];
  const to: Pt = [b[0] - (dx / len) * rb, b[1] - (dy / len) * rb];
  return link(from, to, Math.abs(dx) >= Math.abs(dy) ? "h" : "v", at);
}

/** 두 동그라미를 테두리에서 테두리로 곧게 잇는다 */
export function straight(a: Pt, ra: number, b: Pt, rb: number) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const from: Pt = [a[0] + (dx / len) * ra, a[1] + (dy / len) * ra];
  const to: Pt = [b[0] - (dx / len) * rb, b[1] - (dy / len) * rb];
  const at = (t: number): Pt => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
  const n = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  return { d: `M${n(from)} L${n(to)}`, pts: Array.from({ length: 17 }, (_, i) => at(i / 16)), mid: at(0.5) };
}

/** 재기용: 흐르는 점선을 한 번이라도 민 장면 수 */
export const movedFrames = { n: 0 };

// ── 흐르는 점선: 주고받는 중인 선은 점선 무늬를 공용 타이머로 조금씩 민다 (오가는 동그라미 대신) ──
const flows = new Map<SVGPathElement, number>();
let stopFlows: (() => void) | null = null;
/** 무늬가 흐르는 빠르기 (px/초), 무늬 한 마디 (점선 6 + 빈칸 6) */
const FLOW_SPEED = 14;
const FLOW_PERIOD = 12;

function flowTick({ t, focused }: { t: number; focused: boolean }) {
  if (!focused || flows.size === 0) return;
  movedFrames.n++;
  for (const [el, dir] of flows) {
    const off = (((-dir * t * FLOW_SPEED) % FLOW_PERIOD) + FLOW_PERIOD) % FLOW_PERIOD;
    el.setAttribute("stroke-dashoffset", off.toFixed(1));
  }
}

function trackFlow(el: SVGPathElement | null, dir: number, prev: { el: SVGPathElement | null }) {
  if (prev.el) flows.delete(prev.el);
  prev.el = el;
  if (el && !reducedMotion()) flows.set(el, dir);
  if (flows.size > 0 && !stopFlows) stopFlows = onFrame(flowTick);
  if (flows.size === 0 && stopFlows) {
    stopFlows();
    stopFlows = null;
  }
}

/** 흐르는 점선 하나. `dir` 1이면 선의 처음 → 끝으로, -1이면 거꾸로 흐른다. */
export function FlowPath({ d, className, dir }: { d: string; className: string; dir: number }) {
  const prev = useRef<{ el: SVGPathElement | null }>({ el: null });
  return <path d={d} className={className} ref={(el) => trackFlow(el, dir, prev.current)} />;
}

/** 선 하나: 주고받는 중이면 흐르는 점선, 아니면 그냥 선 */
export function EdgePath({ e }: { e: Edge }) {
  const cls = `ge t-${e.tone}${e.dashed ? " dashed" : ""}${e.faint ? " faint" : ""}`;
  if (e.flow === "none") return <path d={e.d} className={cls} />;
  return <FlowPath d={e.d} className={`${cls} flow`} dir={e.flow === "in" ? -1 : 1} />;
}

/** 선들 (뒤에 깔린다) */
export function Lines({ edges, w, h }: { edges: Edge[]; w: number; h: number }) {
  return (
    <svg className="ag-lines" width={w} height={h} aria-hidden="true">
      {edges.map((e) => (
        <EdgePath key={e.id} e={e} />
      ))}
    </svg>
  );
}
