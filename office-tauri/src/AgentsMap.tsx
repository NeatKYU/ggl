// 에이전트 지도 (⌃⇧A): 에이전트 전부를 한 화면에. 프로젝트마다 테두리 친 칸, 모든 것은 그 칸 안에서 움직인다.
// 칸 왼쪽 아래의 프로젝트 동그라미(저장소)에서 이름표 아래로 가로줄이 지나고, 에이전트마다 곧게 올라가는 선이 이어진다
// (한 줄에 놓인 에이전트들을 선이 꿰뚫지 않게 꺾은 곧은 선). 일하는 에이전트의 선에는 점이 오가고,
// 동그라미 위 말풍선에 지금 하는 일이 뜬다 (나를 기다리면 무엇을 묻는지와 "답하기", 끝났으면 "보고 도착").
// 바탕을 끌면 움직이고, 트랙패드를 오므리거나 ⌘+휠로 확대·축소한다. 오른쪽 아래 단추로도 된다.
// 프로젝트 순서와 그 안의 순서는 왼쪽 목록에서 끌어 바꾼 순서를 따른다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentNode } from "./agentNode";
import { agentOrder, currentTool, projectOrder, STATUS_TEXT, toolText } from "./agents";
import { ClaudeMark, CodexMark } from "./brandIcons";
import { FolderIcon } from "./fileIcons";
import { type Dot, type Edge, Packets, type Pt, straight, type Tone, useDots } from "./graphParts";

/** 꺾은 곧은 선 (점이 따라갈 지점들 포함) */
function polyline(pts: Pt[]) {
  const n = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  return { d: `M${pts.map(n).join(" L")}`, pts, mid: pts[Math.floor(pts.length / 2)] };
}
import type { Activity, Agent, ToolGroup } from "./types";

/** 동그라미 지름 */
const NODE = 52;
const HELPER = 22;
const HUB = 40;
/** 이름표 너비, 이름표 높이, 말풍선 자리 높이 */
const CARD = 176;
const CARD_H = 52;
const BUBBLE = 38;
/** 한 칸 안 에이전트 사이 (가로), 줄 높이 */
const DX = 200;
/** 이름표 아래 가로줄까지 (이름표 바닥에서) */
const RAIL_GAP = 16;
const ROW_H = BUBBLE + NODE + 8 + CARD_H + RAIL_GAP + 18;
/** 칸 안쪽 여백, 칸 이름 줄 높이, 프로젝트 동그라미 자리 너비, 칸 사이 */
const PAD = 20;
const HEAD = 44;
const HUB_W = 84;
const GAP = 28;
const MIN_Z = 0.3;
const MAX_Z = 2.5;
/** 프로젝트 색 (이름으로 하나 고른다) */
const HUES = ["#d9774f", "#4f7fe0", "#8a63d2", "#1b9aaa", "#c2528f", "#5a9b3a"];
/** 말풍선 글자 색 (도구 종류) */
const GROUP_TONE: Partial<Record<ToolGroup, Tone>> = { read: "read", write: "write", shell: "shell", web: "web", mcp: "mcp" };

function hue(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

type Props = {
  agents: Agent[];
  /** 일하거나 나를 기다리는 에이전트의 활동 (말풍선) */
  activities: Record<string, Activity>;
  onOpen: (id: string, pin: boolean) => void;
  selected: string | null;
};

type Region = { name: string; x: number; y: number; w: number; h: number; color: string; n: number; hub: Pt; rails: Pt[][] };
type Placed = { agent: Agent; at: Pt; hub: Pt; rail: number };
type View = { x: number; y: number; z: number };

/** 칸들을 왼쪽에서 오른쪽으로 놓고, 넘치면 다음 줄로 (세계 좌표, 확대와 상관없다) */
function layout(agents: Agent[], maxW: number) {
  const regions: Region[] = [];
  const placed: Placed[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const name of projectOrder(agents)) {
    const list = agentOrder(agents.filter((a) => a.lead.project === name));
    const cols = list.length <= 3 ? list.length : list.length === 4 ? 2 : 3;
    const rows = Math.ceil(list.length / cols);
    const w = PAD + HUB_W + (cols - 1) * DX + CARD + PAD;
    const h = HEAD + rows * ROW_H - 4 + PAD;
    if (x > 0 && x + w > maxW) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
    // 줄마다 이름표 아래로 가로줄이 지나고, 프로젝트 동그라미는 칸 왼쪽에서 그 줄들을 세로로 잇는 기둥 가운데에 앉는다
    const nodeY = (row: number) => y + HEAD + row * ROW_H + BUBBLE + NODE / 2;
    const railY = (row: number) => nodeY(row) + NODE / 2 + 8 + CARD_H + RAIL_GAP;
    const hubX = x + PAD + HUB / 2 + 4;
    const hub: Pt = [hubX, (railY(0) + railY(rows - 1)) / 2];
    const nodeX = (row: number, k: number) => {
      const inRow = Math.min(cols, list.length - row * cols);
      return x + PAD + HUB_W + CARD / 2 + ((k % cols) + (cols - inRow) / 2) * DX;
    };
    const rails: Pt[][] = [];
    if (rows > 1) rails.push([[hubX, railY(0)], [hubX, railY(rows - 1)]]);
    for (let r = 0; r < rows; r++) {
      const last = Math.min(list.length, (r + 1) * cols) - 1;
      rails.push([[hubX, railY(r)], [nodeX(r, last), railY(r)]]);
    }
    regions.push({ name, x, y, w, h, color: hue(name), n: list.length, hub, rails });
    list.forEach((agent, k) => {
      const row = Math.floor(k / cols);
      placed.push({ agent, at: [nodeX(row, k), nodeY(row)], hub, rail: railY(row) });
    });
    x += w + GAP;
    rowH = Math.max(rowH, h);
  }
  const width = Math.max(1, ...regions.map((r) => r.x + r.w));
  const height = Math.max(1, ...regions.map((r) => r.y + r.h));
  return { regions, placed, width, height };
}

/** 말풍선: 일하는 중이면 지금 쓰는 도구, 기다리면 묻는 것, 끝났으면 보고. 쉬면 없다. */
function bubbleOf(agent: Agent, activity: Activity | undefined) {
  const s = agent.lead.status;
  if (s === "blocked") {
    const t = currentTool(s, activity);
    return { kind: "ask" as const, text: t ? `${toolText(t)} 해도 될까요?` : "허락을 기다려요", tone: "ask" as Tone };
  }
  if (s === "done") return { kind: "done" as const, text: "보고 도착 · 눌러서 보기", tone: "report" as Tone };
  if (s === "working" || s === "quiet") {
    const t = currentTool("working", activity) ?? activity?.tools[0] ?? null;
    if (!t) return { kind: "work" as const, text: "일하는 중", tone: "work" as Tone };
    return { kind: "work" as const, text: toolText(t), tone: GROUP_TONE[t.group] ?? ("work" as Tone) };
  }
  return null;
}

export default function AgentsMap({ agents, activities, onOpen, selected }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 640 });
  const [view, setView] = useState<View>({ x: 20, y: 16, z: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  /** 사용자가 움직이거나 확대했다: 화면 크기가 바뀌어도 맞춤으로 되돌리지 않는다 */
  const moved = useRef(false);
  const [grabbing, setGrabbing] = useState(false);
  /** 방금 끌었다: 이어지는 click은 무시 */
  const dragged = useRef(false);
  const dots = useRef(new Map<string, Dot>());

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setSize({ w: Math.max(600, Math.round(e.contentRect.width)), h: Math.max(400, Math.round(e.contentRect.height)) }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const asking = agents.filter((a) => a.lead.status === "blocked");
  const reports = agents.filter((a) => a.lead.status === "done");
  const working = agents.some((a) => a.lead.status === "working");
  useDots(dots, working);

  const availW = size.w - 40;
  const availH = size.h - 32;
  // 칸을 한 줄에 몇 개까지 놓을지 여러 너비로 놓아 보고, 화면에 가장 크게 들어가는 것을 고른다
  const { regions, placed, width, height, best } = useMemo(() => {
    let pick: ReturnType<typeof layout> & { best: number } = { ...layout(agents, availW), best: 0 };
    for (const k of [1, 1.3, 1.7, 2.2, 3, 4]) {
      const l = layout(agents, Math.max(420, availW * k));
      const z = Math.min(availW / l.width, availH / l.height);
      if (z > pick.best + 0.005) pick = { ...l, best: z };
    }
    return pick;
  }, [agents, availW, availH]);
  const shape = regions.map((r) => `${r.name}:${r.n}`).join("|");

  const fit = () => {
    const z = Math.min(1.15, Math.max(MIN_Z, best));
    setView({ x: 20 + (availW - width * z) / 2, y: 16 + Math.max(0, (availH - height * z) / 2), z });
  };
  // 처음, 그리고 화면 크기나 에이전트 구성이 바뀌면 다시 맞춘다 (사용자가 움직였으면 그대로 둔다)
  useLayoutEffect(() => {
    if (!moved.current) fit();
  }, [size.w, size.h, shape]);

  const zoomAt = (px: number, py: number, factor: number) => {
    const v = viewRef.current;
    const z = Math.min(MAX_Z, Math.max(MIN_Z, v.z * factor));
    moved.current = true;
    setView({ z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z });
  };

  // 휠: ⌘ 또는 트랙패드 오므리기(ctrlKey)는 확대·축소, 그냥 쓸면 움직이기. 페이지가 같이 밀리지 않게 passive를 끈다.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01));
      else {
        const v = viewRef.current;
        moved.current = true;
        setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // 끌어서 움직이기: 바탕이든 동그라미든 누른 채 4px 넘게 움직이면 끌기 (확대 단추는 빼고)
  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest(".am-zoom")) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const v0 = viewRef.current;
    let active = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0;
      const dy = m.clientY - y0;
      if (!active && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!active) {
        active = true;
        setGrabbing(true);
      }
      moved.current = true;
      setView({ ...v0, x: v0.x + dx, y: v0.y + dy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!active) return;
      setGrabbing(false);
      dragged.current = true;
      window.setTimeout(() => (dragged.current = false), 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const open = (id: string, pin: boolean) => !dragged.current && onOpen(id, pin);

  // ── 선: 프로젝트 동그라미 ─ 가로줄 ─ 에이전트 (꺾인 곧은 선), 에이전트 ─ 도우미. 칸 안에서만. ──
  // 가로줄과 기둥은 칸 색으로 한 번만 긋고, 에이전트마다 가로줄에서 올라가는 짧은 선만 상태 색으로 긋는다.
  // 일하는 에이전트는 저장소와 주고받는다: 점이 프로젝트 동그라미에서 가로줄을 따라 그 에이전트까지 오간다.
  const edges: Edge[] = [];
  const routes: Edge[] = [];
  for (const { agent, at, hub, rail } of placed) {
    const s = agent.lead.status;
    const tone: Tone = s === "blocked" ? "ask" : s === "done" ? "report" : s === "working" || s === "quiet" ? "work" : "idle";
    const top: Pt = [at[0], at[1] + NODE / 2 + 4];
    edges.push({
      id: agent.lead.id,
      ...polyline([[at[0], rail], top]),
      tone,
      flow: "none",
      dashed: s === "idle" || s === "unknown" || s === "quiet",
      faint: s === "idle" || s === "unknown",
      label: "",
    });
    if (s === "working")
      routes.push({
        id: `${agent.lead.id}:route`,
        ...polyline([hub, [hub[0], rail], [at[0], rail], top]),
        tone,
        flow: "both",
        dashed: false,
        label: "",
      });
    agent.helpers.slice(0, 3).forEach((h, j) => {
      edges.push({
        id: `${agent.lead.id}/${h.id}`,
        ...straight(at, NODE / 2 + 2, helperAt(at, j), HELPER / 2 + 2),
        tone: h.status === "working" ? "work" : "idle",
        flow: "none",
        dashed: true,
        faint: true,
        label: "",
      });
    });
  }

  return (
    <div className="am">
      <header className="ag-head">
        <span className="ag-title">
          <b>에이전트 지도</b>
          <span>
            프로젝트 {regions.length} · 에이전트 {agents.length}
          </span>
        </span>
        {asking.length > 0 && <span className="state blocked">나 필요 {asking.length}</span>}
        {reports.length > 0 && <span className="state done">보고 {reports.length}</span>}
        <span className="grow" />
        <span className="am-legend">
          <span>
            <ClaudeMark size={14} /> Claude
          </span>
          <span>
            <CodexMark size={14} /> Codex
          </span>
          <span>링 색 = 상태 · 도는 호 = 일하는 중</span>
        </span>
      </header>

      <div
        className={`am-canvas${grabbing ? " grabbing" : ""}`}
        ref={box}
        onPointerDown={startPan}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest(".am-zoom, button, .am-card, .am-bubble")) return;
          const r = box.current!.getBoundingClientRect();
          zoomAt(e.clientX - r.left, e.clientY - r.top, 1.5);
        }}
      >
        <div className="am-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          {regions.map((r) => (
            <div
              key={r.name}
              className="am-region"
              style={{ left: r.x, top: r.y, width: r.w, height: r.h, "--hue": r.color } as React.CSSProperties}
            >
              <span className="am-region-head">
                {r.name}
                <i>{r.n}</i>
              </span>
            </div>
          ))}
          <svg className="ag-lines" width={width} height={height} aria-hidden="true">
            {regions.flatMap((r) =>
              r.rails.map((line, i) => (
                <path
                  key={`${r.name}:${i}`}
                  d={polyline(line).d}
                  className="ge am-rail"
                  style={{ "--hue": r.color } as React.CSSProperties}
                />
              )),
            )}
            {edges.map((e) => (
              <path key={e.id} d={e.d} className={`ge t-${e.tone}${e.dashed ? " dashed" : ""}${e.faint ? " faint" : ""}`} />
            ))}
          </svg>
          {routes.map((e) => (
            <Packets key={e.id} edge={e} dots={dots} />
          ))}
          {regions.map((r) => (
            <span
              key={r.name}
              className="am-hub"
              style={{ left: r.hub[0] - HUB / 2, top: r.hub[1] - HUB / 2, "--hue": r.color } as React.CSSProperties}
              title={`${r.name} 저장소`}
            >
              <FolderIcon open size={20} />
            </span>
          ))}
          {placed.map(({ agent, at }) => {
            const d = agent.lead;
            const bubble = bubbleOf(agent, activities[d.id]);
            return (
              <div
                key={d.id}
                className={`am-node${selected === d.id ? " on" : ""}${d.status === "blocked" ? " asking" : ""}`}
                style={{ left: at[0] - CARD / 2, top: at[1] - NODE / 2 - BUBBLE, width: CARD }}
              >
                <div className="am-bubble-slot">
                  {bubble && (
                    <div className={`am-bubble b-${bubble.kind} t-${bubble.tone}`} title={bubble.text}>
                      <span>{bubble.text}</span>
                      {bubble.kind === "ask" && (
                        <button type="button" onClick={() => open(d.id, true)}>
                          답하기
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="am-dot"
                  onClick={() => open(d.id, false)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    open(d.id, true);
                  }}
                  title={`${d.title} · ${STATUS_TEXT[d.status]} · 누르면 열기`}
                >
                  <AgentNode kind={d.kind} status={d.status} size={NODE} />
                </button>
                {agent.helpers.slice(0, 3).map((h, j) => {
                  const [hx, hy] = helperAt(at, j);
                  return (
                    <span
                      key={h.id}
                      className="am-helper"
                      style={{ left: hx - (at[0] - CARD / 2) - HELPER / 2, top: hy - (at[1] - NODE / 2 - BUBBLE) - HELPER / 2 }}
                      title={`도우미 · ${h.title}`}
                    >
                      <AgentNode kind={d.kind} status={h.status === "working" ? "working" : "idle"} size={HELPER} small />
                    </span>
                  );
                })}
                <div className="am-card">
                  <b title={d.title}>{d.title}</b>
                  <span className={`mn-state ${d.status}`}>
                    {d.status === "blocked" ? "나 필요" : STATUS_TEXT[d.status]}
                    {agent.helpers.length > 0 && ` · 도우미 ${agent.helpers.length}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="am-zoom" role="group" aria-label="확대·축소">
          <button type="button" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)} title="축소 (⌘ + 휠, 트랙패드 오므리기)">
            −
          </button>
          <button
            type="button"
            className="am-fit"
            onClick={() => {
              moved.current = false;
              fit();
            }}
            title="화면에 맞추기"
          >
            {Math.round(view.z * 100)}%
          </button>
          <button type="button" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)} title="확대 (⌘ + 휠, 바탕 두 번 누르기)">
            +
          </button>
        </div>

        {agents.length === 0 && <p className="am-empty">herdr에 에이전트가 없어요</p>}
      </div>
    </div>
  );
}

/** 도우미 동그라미 자리: 에이전트 동그라미 오른쪽으로 줄지어 */
function helperAt(at: Pt, j: number): Pt {
  return [at[0] + NODE / 2 + 16 + j * (HELPER + 5), at[1]];
}
