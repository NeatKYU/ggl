// 에이전트 탭: 위에 상태 그래프(켜고 끌 수 있다), 아래에 herdr에서 보는 그 Claude Code 대화창.
// 그래프는 hide의 미션 그래프처럼 나 ─ 에이전트 ─ 도우미들, 에이전트 아래로 코드·터미널·웹·도구.
// 선의 색과 모양은 상태를 따르고, 지금 주고받는 선에만 점이 오간다: 최근 8초 안에 쓴 도구의 선, 일하는 도우미의 선,
// 허락 요청과 보고는 상태가 바뀐 뒤 6초 동안만. 점은 공용 타이머(ticker.ts)가 옮긴다.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { call } from "./bridge";
import { currentTool, IconButton, KIND_LABEL, mb, STATUS_TEXT, ToolIcon, toolText, VERB } from "./agents";
import { Code, Files, GitGraph, Globe, Graph, LogOut, Person, Plug, Sparkles, Terminal } from "./icons";
import { onFrame, reducedMotion } from "./ticker";
import type { Activity, Agent, HelperActivity, Project, Status, ToolGroup } from "./types";

const AgentTerminal = lazy(() => import("./AgentTerminal"));

type Pt = [number, number];
/** 선의 색. 클래스 이름은 `t-` 를 붙인다 (`shell` 같은 다른 클래스와 겹치지 않게) */
type Tone = "work" | "ask" | "report" | "idle" | "quiet" | "done" | "read" | "write" | "shell" | "web" | "mcp";
/** out: 앞 노드 → 뒤 노드, in: 뒤 노드 → 앞 노드 */
type Flow = "none" | "out" | "in" | "both";
type Edge = { id: string; d: string; pts: Pt[]; mid: Pt; tone: Tone; flow: Flow; dashed: boolean; label: string; slow?: boolean };
type Res = "code" | "shell" | "web" | "mcp";

/** 이 시간 안에 쓴 도구의 선은 아직 주고받는 중으로 본다 (활동은 2초마다 다시 읽는다) */
const RECENT_MS = 8000;
/** 허락 요청·보고 점이 움직이는 시간 */
const NOTICE_MS = 6000;
/** 선 하나에 한 방향으로 오가는 점 수 */
const DOTS = 1;
// 아래 대화창에 자리를 내주려고 노드를 작게 둔다
const SIZE = {
  me: { w: 132, h: 54 },
  lead: { w: 264, h: 90 },
  helper: { w: 224, h: 52 },
  res: { w: 184, h: 52 },
};
const RES_OF: Partial<Record<ToolGroup, Res>> = { read: "code", write: "code", shell: "shell", web: "web", mcp: "mcp" };
const RES_NAME: Record<Res, string> = { code: "코드", shell: "터미널", web: "웹", mcp: "도구 (MCP)" };

function cubic(a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt {
  const u = 1 - t;
  const f = (i: 0 | 1) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  return [f(0), f(1)];
}

/** 두 점을 잇는 부드러운 곡선과, 점이 따라갈 17개 지점. 이름표는 `at` 자리에 붙는다. */
function link(from: Pt, to: Pt, axis: "h" | "v", at = 0.5) {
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

/** 꺾은선 위 `t`(0~1) 자리 */
function along(pts: Pt[], t: number): Pt {
  const at = t * (pts.length - 1);
  const i = Math.min(Math.floor(at), pts.length - 2);
  const f = at - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
}

type Dot = { el: HTMLElement; pts: Pt[]; dur: number; phase: number; back: boolean };

/** 등록된 점들을 공용 타이머에 맞춰 옮긴다 */
function useDots(dots: React.MutableRefObject<Map<string, Dot>>, on: boolean) {
  useEffect(() => {
    if (!on || reducedMotion()) return;
    return onFrame(({ t: now }) => {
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

function Packets({ edge, dots }: { edge: Edge; dots: React.MutableRefObject<Map<string, Dot>> }) {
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

function helpersOf(agent: Agent, activity: Activity | null): HelperActivity[] {
  if (activity?.found) return activity.helpers;
  return agent.helpers.map((d) => ({
    id: d.id.slice(d.id.indexOf("/") + 1),
    title: d.title,
    status: d.status === "quiet" ? "quiet" : "working",
    last: null,
    time: 0,
  }));
}

type Props = {
  agent: Agent | null;
  /** 탭을 열 때의 제목. 에이전트가 끝나도 남는다. */
  title: string;
  activity: Activity | null;
  /** 그래프를 보여 준다 (끄면 대화창만) */
  graph: boolean;
  onGraph: () => void;
  dark: boolean;
  onFocus: (pane: string) => void;
  onSleep: (panes: string[]) => void;
  onGit: (cwd: string) => void;
  onFiles: (cwd: string) => void;
  /** 목록에서 고른 도우미 (`agent-…`) */
  highlight: string | null;
  leaving: string[];
  error?: string;
};

export default function AgentGraph(props: Props) {
  const { agent, graph } = props;
  const lead = agent?.lead;
  const pane = lead?.pane ?? null;
  return (
    <div className="ag">
      {lead ? (
        <header className="ag-head">
          <span className="ag-title">
            <b>{lead.title}</b>
            <span>
              {lead.project} · {KIND_LABEL[lead.kind]}
              {lead.mem_mb != null && ` · ${mb(lead.mem_mb)}`}
            </span>
          </span>
          <span className={`state ${lead.status}`}>{STATUS_TEXT[lead.status]}</span>
          <span className="grow" />
          {props.error && <span className="err">{props.error}</span>}
          <button
            type="button"
            className={`ib toggle${graph ? " on" : ""}`}
            onClick={props.onGraph}
            title={graph ? "그래프 끄기" : "그래프 켜기"}
            aria-label="그래프"
            aria-pressed={graph}
          >
            <Graph size={16} />
          </button>
          {pane && (
            <IconButton label="herdr에서 보기 (터미널 앱을 앞으로 가져와요)" onClick={() => props.onFocus(pane)}>
              <Terminal size={16} />
            </IconButton>
          )}
          <IconButton label="이 저장소의 파일 목록" onClick={() => props.onFiles(lead.cwd)}>
            <Files size={16} />
          </IconButton>
          <IconButton label="이 저장소의 깃 그래프 (⌃⇧G)" onClick={() => props.onGit(lead.cwd)}>
            <GitGraph size={16} />
          </IconButton>
          {lead.can_sleep && pane && (
            <IconButton
              label={props.leaving.includes(pane) ? "퇴근시키는 중…" : "퇴근시키기 (Ctrl+C로 닫고, 나중에 같은 대화로 깨워요)"}
              onClick={() => props.onSleep([pane])}
              disabled={props.leaving.length > 0}
            >
              <LogOut size={16} />
            </IconButton>
          )}
        </header>
      ) : (
        <header className="ag-head">
          <span className="ag-title">
            <b>{props.title}</b>
            <span>이 에이전트는 끝났거나 퇴근했어요. 탭을 닫아도 돼요.</span>
          </span>
        </header>
      )}

      {agent && lead && graph && <AgentMap key={lead.id} {...props} agent={agent} />}

      {pane ? (
        <div className="ag-term">
          <Suspense fallback={<div className="agt-note">대화창 여는 중…</div>}>
            <AgentTerminal pane={pane} dark={props.dark} />
          </Suspense>
        </div>
      ) : (
        <div className="ag-gone">
          <Sparkles size={28} />
        </div>
      )}
    </div>
  );
}

/** 상태 그래프 */
function AgentMap(props: Props & { agent: Agent }) {
  const { agent, activity } = props;
  const lead = agent.lead;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [project, setProject] = useState<Project | null>(null);
  const [noRepo, setNoRepo] = useState(false);
  /** 허락 요청이나 보고가 막 생겼다 (잠깐만 점을 보낸다) */
  const [notice, setNotice] = useState(false);
  const dots = useRef(new Map<string, Dot>());

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(640, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const working = lead.status === "working";
  useEffect(() => {
    if (lead.status !== "blocked" && lead.status !== "done") return;
    setNotice(true);
    const timer = window.setTimeout(() => setNotice(false), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [lead.status]);
  // 바뀐 파일 수 (코드 노드에 적는다): 상태가 바뀔 때, 그리고 일하는 동안 10초마다
  useEffect(() => {
    let alive = true;
    const load = () =>
      call<Project>("project", { cwd: lead.cwd })
        .then((p) => {
          if (!alive) return;
          setProject(p);
          setNoRepo(false);
        })
        .catch(() => {
          if (!alive) return;
          setProject(null);
          setNoRepo(true);
        });
    load();
    const timer = working ? window.setInterval(load, 10_000) : undefined;
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [lead.cwd, lead.status]);

  useDots(dots, working || notice);

  const status: Status = lead.status;
  const pending = currentTool(status, activity);
  const now = Date.now();
  const tools = activity?.tools ?? [];
  const helpers = helpersOf(agent, activity);

  // ── 노드 자리 ──
  const W = width;
  const meX = Math.max(SIZE.me.w / 2 + 14, W * 0.1);
  const leadX = helpers.length ? W * 0.42 : W * 0.5;
  const helperX = W - SIZE.helper.w / 2 - 16;
  const gap = 60;
  const topH = Math.max(140, helpers.length * gap + 20);
  const cy = 12 + topH / 2;
  const used = new Set<Res>(["code"]);
  for (const t of tools) {
    const r = RES_OF[t.group];
    if (r) used.add(r);
  }
  const res = (["code", "shell", "web", "mcp"] as Res[]).filter((r) => used.has(r));
  const resY = 12 + topH + 66;
  const resX = (i: number) => leadX + (i - (res.length - 1) / 2) * Math.min(198, (W - 40) / res.length);
  const H = resY + SIZE.res.h / 2 + 12;
  const helperY = (i: number) => cy + (i - (helpers.length - 1) / 2) * gap;

  // ── 지금 주고받는 것 ──
  const live = new Map<Res, Set<"in" | "out">>();
  if (working) {
    for (const t of tools) {
      if (t.done && now - t.time > RECENT_MS) continue;
      const r = RES_OF[t.group];
      if (!r) continue;
      const dirs = live.get(r) ?? new Set();
      // 읽기·웹은 에이전트 쪽으로, 고치기는 코드 쪽으로, 명령과 도구는 양쪽으로
      if (t.group === "read" || t.group === "web") dirs.add("in");
      else if (t.group === "write") dirs.add("out");
      else (dirs.add("in"), dirs.add("out"));
      live.set(r, dirs);
    }
  }
  const flowOf = (dirs?: Set<"in" | "out">): Flow =>
    !dirs || dirs.size === 0 ? "none" : dirs.size === 2 ? "both" : dirs.has("in") ? "in" : "out";
  const askingRes = status === "blocked" && pending ? RES_OF[pending.group] : undefined;

  // ── 선 ──
  const edges: Edge[] = [];
  const meTone: Tone = status === "blocked" ? "ask" : status === "done" ? "report" : working ? "work" : "idle";
  edges.push({
    id: "me",
    ...link([meX + SIZE.me.w / 2, cy], [leadX - SIZE.lead.w / 2, cy], "h"),
    tone: meTone,
    // 허락 요청과 보고는 에이전트 → 나. 상태가 바뀐 뒤 잠깐만 움직이고, 그 뒤로는 색과 이름표로 남는다.
    flow: (status === "blocked" || status === "done") && notice ? "in" : "none",
    dashed: meTone === "idle",
    slow: status === "done",
    label: status === "blocked" ? "허락 요청" : status === "done" ? "보고" : working ? "시킨 일" : "쉬는 중",
  });
  helpers.forEach((h, i) => {
    const tone: Tone = h.status === "working" ? "work" : h.status === "quiet" ? "quiet" : "done";
    edges.push({
      id: `h-${h.id}`,
      ...link([leadX + SIZE.lead.w / 2, cy], [helperX - SIZE.helper.w / 2, helperY(i)], "h", 0.72),
      tone,
      flow: h.status === "working" ? "both" : "none",
      dashed: h.status !== "working",
      label: h.status === "working" ? (h.last ? VERB[h.last.group] || h.last.name : "맡김") : h.status === "quiet" ? "조용함" : "끝남",
    });
  });
  res.forEach((r, i) => {
    const counts = new Map<ToolGroup, number>();
    for (const t of tools) if (RES_OF[t.group] === r) counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
    const label =
      r === "code"
        ? [counts.get("read") && `읽기 ${counts.get("read")}`, counts.get("write") && `고치기 ${counts.get("write")}`]
            .filter(Boolean)
            .join(" · ")
        : `${VERB[r as ToolGroup]} ${[...counts.values()].reduce((a, b) => a + b, 0)}`;
    const flow = flowOf(live.get(r));
    const spread = (i - (res.length - 1) / 2) * 34;
    edges.push({
      id: `r-${r}`,
      ...link([leadX + spread, cy + SIZE.lead.h / 2], [resX(i), resY - SIZE.res.h / 2], "v"),
      tone: askingRes === r ? "ask" : flow !== "none" ? (r === "code" ? (flow === "out" ? "write" : "read") : r) : "idle",
      flow,
      dashed: flow === "none" && askingRes !== r,
      label: askingRes === r ? "허락 기다림" : label,
    });
  });

  const files = project?.files ?? [];
  const added = files.reduce((n, f) => n + (f.added ?? 0), 0);
  const removed = files.reduce((n, f) => n + (f.removed ?? 0), 0);
  const latest = (r: Res) => tools.find((t) => RES_OF[t.group] === r);
  const resSub = (r: Res): string => {
    if (r === "code") {
      if (noRepo) return "git 저장소가 아니에요";
      return files.length ? `파일 ${files.length}개 · +${added} −${removed}` : "바뀐 파일 없음";
    }
    const t = latest(r);
    return t?.target || (t ? t.name : "");
  };
  const ResIcon = { code: Code, shell: Terminal, web: Globe, mcp: Plug };
  const shownTool = pending ?? tools[0] ?? null;

  return (
    <div className="ag-canvas" ref={box} style={{ height: H }}>
      <svg className="ag-lines" width={W} height={H} aria-hidden="true">
        {edges.map((e) => (
          <path key={e.id} d={e.d} className={`ge t-${e.tone}${e.dashed ? " dashed" : ""}`} />
        ))}
      </svg>
      {edges.map((e) => (
        <Packets key={e.id} edge={e} dots={dots} />
      ))}
      {edges.map(
        (e) =>
          e.label && (
            <span key={e.id} className={`gl t-${e.tone}`} style={{ left: e.mid[0], top: e.mid[1] }}>
              {e.label}
            </span>
          ),
      )}

      <div
        className={`gn me ${status}`}
        style={{ left: meX - SIZE.me.w / 2, top: cy - SIZE.me.h / 2, width: SIZE.me.w, height: SIZE.me.h }}
      >
        <span className="gn-icon">
          <Person size={16} />
        </span>
        <span className="gn-text">
          <b>나</b>
          <small>{status === "blocked" ? "허락 필요" : status === "done" ? "보고 도착" : "대표"}</small>
        </span>
      </div>

      <div
        className={`gn lead ${status}`}
        style={{ left: leadX - SIZE.lead.w / 2, top: cy - SIZE.lead.h / 2, width: SIZE.lead.w, minHeight: SIZE.lead.h }}
      >
        <span className="gn-row">
          <span className="gn-icon sm ai">
            <Sparkles size={13} />
          </span>
          <b className="gn-name">{lead.title}</b>
        </span>
        {shownTool ? (
          <span className={`gn-tool${pending ? " live" : ""}`} title={shownTool.target}>
            <ToolIcon group={shownTool.group} size={12} />
            <span>{toolText(shownTool)}</span>
          </span>
        ) : (
          <span className="gn-tool muted">{activity?.found ? "아직 도구를 안 썼어요" : "활동 기록 없음"}</span>
        )}
      </div>

      {helpers.map((h, i) => (
        <div
          key={h.id}
          className={`gn helper ${h.status}${props.highlight === h.id ? " picked" : ""}`}
          style={{
            left: helperX - SIZE.helper.w / 2,
            top: helperY(i) - SIZE.helper.h / 2,
            width: SIZE.helper.w,
            height: SIZE.helper.h,
          }}
          title={h.title}
        >
          <span className="gn-row">
            <span className="gn-icon sm ai">
              <Sparkles size={12} />
            </span>
            <b className="gn-name">{h.title}</b>
          </span>
          <span className="gn-tool">
            {h.last ? (
              <>
                <ToolIcon group={h.last.group} size={12} />
                <span>{toolText(h.last)}</span>
              </>
            ) : (
              <span>{h.status === "done" ? "끝남" : h.status === "quiet" ? "조용함" : "일하는 중"}</span>
            )}
          </span>
        </div>
      ))}

      {res.map((r, i) => {
        const Icon = ResIcon[r];
        // 허락을 기다리는 노드는 빨강으로만 (쓰는 중 색과 겹치지 않게)
        const on = live.has(r) && askingRes !== r;
        const code = r === "code";
        return (
          <div
            key={r}
            className={`gn res ${r}${on ? " on" : ""}${askingRes === r ? " asking" : ""}${code ? " clickable" : ""}`}
            style={{ left: resX(i) - SIZE.res.w / 2, top: resY - SIZE.res.h / 2, width: SIZE.res.w, height: SIZE.res.h }}
            title={code ? `${resSub(r)} · 누르면 파일 목록` : resSub(r)}
            onClick={code ? () => props.onFiles(lead.cwd) : undefined}
          >
            <span className="gn-icon">
              <Icon size={15} />
            </span>
            <span className="gn-text">
              <b>{RES_NAME[r]}</b>
              <small>{resSub(r)}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}
