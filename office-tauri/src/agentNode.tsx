// 에이전트 동그라미 (hide처럼): 안쪽 아이콘은 종류(각 회사의 공식 아이콘, 직접 추가한 것은 이름 첫 글자), 바깥 링 색은 상태 (herdr 색).
// 일하는 중이면 링 바깥의 호가 돌고, 나를 기다리면 빨간 빛이 퍼지고 물음표가, 보고가 오면 청록 빛이 퍼지고 체크가 붙는다.
// 도는 호와 퍼지는 빛은 공용 타이머(ticker.ts) 하나로 옮긴다. 다른 앱을 쓰는 동안은 멈춘다.
import { useRef } from "react";
import { monoColor, monoLetter } from "./agentKinds";
import { AGENT_ICONS } from "./agentIcons";
import { AgentIconMark, ClaudeMark, CodexMark } from "./brandIcons";
import { Bot } from "./icons";
import { onFrame, reducedMotion } from "./ticker";
import type { Kind, Status } from "./types";

const spinners = new Set<SVGElement>();
const pings = new Set<SVGCircleElement>();
let stop: (() => void) | null = null;
/** 호가 한 바퀴 도는 초 */
const TURN = 3;
const PING = 1.6;

function tick({ t, focused }: { t: number; focused: boolean }) {
  if (!focused) return;
  const deg = ((t % TURN) / TURN) * 360;
  for (const el of spinners) el.setAttribute("transform", `rotate(${deg.toFixed(1)} 40 40)`);
  const p = (t % PING) / PING;
  for (const el of pings) {
    el.setAttribute("r", (29 + p * 10).toFixed(1));
    el.setAttribute("opacity", (0.75 * (1 - p)).toFixed(2));
  }
}

function track<T extends SVGElement>(set: Set<T>, el: T | null, prev: { el: T | null }) {
  if (prev.el) set.delete(prev.el);
  prev.el = el;
  if (el && !reducedMotion()) set.add(el);
  const any = spinners.size + pings.size > 0;
  if (any && !stop) stop = onFrame(tick);
  if (!any && stop) {
    stop();
    stop = null;
  }
}

export function KindMark({ kind, size }: { kind: Kind; size: number }) {
  if (kind === "claude") return <ClaudeMark size={size} />;
  if (kind === "codex") return <CodexMark size={size} />;
  if (kind === "other" || !kind) return <Bot size={size} />;
  const icon = AGENT_ICONS[kind];
  if (icon) return <AgentIconMark icon={icon} size={size} />;
  // 직접 추가한 에이전트: 이름 첫 글자를 종류마다 다른 색 바탕에
  return (
    <svg className="brand mono" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="6.5" fill={monoColor(kind)} />
      <text x="12" y="16.7" textAnchor="middle" fontSize="14" fontWeight="700" fill="#fff" fontFamily="-apple-system, BlinkMacSystemFont, system-ui, sans-serif">
        {monoLetter(kind)}
      </text>
    </svg>
  );
}

type Props = {
  kind: Kind;
  status: Status;
  size: number;
  /** 도우미처럼 작은 동그라미: 배지를 붙이지 않는다 */
  small?: boolean;
};

export function AgentNode({ kind, status, size, small }: Props) {
  const arc = useRef<{ el: SVGPathElement | null }>({ el: null });
  const ping = useRef<{ el: SVGCircleElement | null }>({ el: null });
  const badge = small ? null : status === "blocked" ? "?" : status === "done" ? "✓" : null;
  return (
    <span className={`an ${status}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 80 80" width={size} height={size} aria-hidden="true">
        {(status === "blocked" || status === "done") && !small && (
          <circle className="an-ping" cx="40" cy="40" r="29" ref={(el) => track(pings, el, ping.current)} />
        )}
        <circle className="an-disk" cx="40" cy="40" r="28" />
        {(status === "working" || status === "quiet") && (
          <path className="an-arc" d="M71.95 51.63A34 34 0 0 1 40 74" ref={(el) => track(spinners, el, arc.current)} />
        )}
      </svg>
      <span className="an-icon">
        <KindMark kind={kind} size={Math.round(size * 0.4)} />
      </span>
      {badge && <i className={`an-badge ${status}`}>{badge}</i>}
    </span>
  );
}
