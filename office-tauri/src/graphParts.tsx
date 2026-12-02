// 그래프 공용 부품: 곡선, 그 위를 오가는 점. 에이전트 탭 그래프와 에이전트 지도가 같이 쓴다.
// 점은 공용 타이머(ticker.ts)가 옮긴다.
import { useEffect } from "react";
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

/** 선 하나에 한 방향으로 오가는 점 수 */
const DOTS = 1;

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

/** 꺾은선 위 `t`(0~1) 자리 */
function along(pts: Pt[], t: number): Pt {
  const at = t * (pts.length - 1);
  const i = Math.min(Math.floor(at), pts.length - 2);
  const f = at - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
}

export type Dot = { el: HTMLElement; pts: Pt[]; dur: number; phase: number; back: boolean };

/** 재기용: 점을 하나라도 옮긴 장면 수 */
export const movedFrames = { n: 0 };

/** 등록된 점들을 공용 타이머에 맞춰 옮긴다 */
export function useDots(dots: React.MutableRefObject<Map<string, Dot>>, on: boolean) {
  useEffect(() => {
    if (!on || reducedMotion()) return;
    return onFrame(({ t: now }) => {
      if (dots.current.size) movedFrames.n++;
      for (const d of dots.current.values()) {
        let t = (now / d.dur + d.phase) % 1;
        if (d.back) t = 1 - t;
        const [x, y] = along(d.pts, t);
        d.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
        // 양 끝에서 나타나고 사라진다
        d.el.style.opacity = Math.min(1, t / 0.1, (1 - t) / 0.1).toFixed(2);
      }
    });
  }, [on]);
}

export function Packets({ edge, dots }: { edge: Edge; dots: React.MutableRefObject<Map<string, Dot>> }) {
  if (edge.flow === "none") return null;
  const dur = edge.slow ? 2.8 : 2.2;
  const dirs = edge.flow === "both" ? (["out", "in"] as const) : [edge.flow];
  return (
    <>
      {dirs.flatMap((dir, di) =>
        Array.from({ length: DOTS }, (_, k) => {
          const key = `${edge.id}:${dir}${k}`;
          return (
            <i
              key={key}
              className={`pk t-${edge.tone} ${dir}`}
              ref={(el) => {
                if (el) dots.current.set(key, { el, pts: edge.pts, dur, phase: (k + di * 0.5) / DOTS, back: dir === "in" });
                else dots.current.delete(key);
              }}
            />
          );
        }),
      )}
    </>
  );
}

/** 선들 (뒤에 깔린다) */
export function Lines({ edges, w, h }: { edges: Edge[]; w: number; h: number }) {
  return (
    <svg className="ag-lines" width={w} height={h} aria-hidden="true">
      {edges.map((e) => (
        <path key={e.id} d={e.d} className={`ge t-${e.tone}${e.dashed ? " dashed" : ""}${e.faint ? " faint" : ""}`} />
      ))}
    </svg>
  );
}
