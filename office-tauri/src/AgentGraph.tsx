// 에이전트 탭: 위에 상태 그래프(켜고 끌 수 있다), 아래에 herdr에서 보는 그 Claude Code 대화창.
// 그래프는 hide처럼 동그라미: 나 ─ 에이전트(종류 아이콘, 링 색이 상태) ─ 오른쪽에 도우미들과 코드·터미널·웹·도구.
// 선의 색과 모양은 상태를 따르고, 지금 주고받는 선은 점선 무늬가 천천히 흐른다: 최근 8초 안에 쓴 도구의 선, 일하는 도우미의 선,
// 허락 요청과 보고는 상태가 바뀐 뒤 6초 동안만. 점선 무늬와 도는 호는 공용 타이머(ticker.ts)가 옮긴다.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { call } from "./bridge";
import { AgentNode } from "./agentNode";
import { currentTool, IconButton, isKeep, KIND_LABEL, mb, STATUS_TEXT, ToolIcon, toolText, VERB } from "./agents";
import { type Edge, type Flow, Lines, link, linkCircles, type Tone } from "./graphParts";
import { Splitter, useStoredSize } from "./split";
import { Bot, Code, Diagram, Files, GitGraph, Globe, OpenOut, Person, Plug, Terminal, Zzz } from "./icons";
import type { Activity, Agent, HelperActivity, Project, Status, ToolGroup } from "./types";

const AgentTerminal = lazy(() => import("./AgentTerminal"));

type Res = "code" | "shell" | "web" | "mcp";

/** 이 시간 안에 쓴 도구의 선은 아직 주고받는 중으로 본다 (활동은 2초마다 다시 읽는다) */
const RECENT_MS = 8000;
/** 허락 요청·보고 점이 움직이는 시간 */
const NOTICE_MS = 6000;
/** 동그라미 지름. 아래 대화창에 자리를 내주려고 작게 둔다. */
const SIZE = { me: 44, lead: 84, sat: 34 };
/** 오른쪽 줄(도우미·도구) 사이 */
const ROW = 46;
const RES_OF: Partial<Record<ToolGroup, Res>> = { read: "code", write: "code", shell: "shell", web: "web", mcp: "mcp" };
const RES_NAME: Record<Res, string> = { code: "코드", shell: "터미널", web: "웹", mcp: "도구 (MCP)" };
/** 도구 줄의 색 */
const GROUP_TONE: Partial<Record<ToolGroup, Tone>> = { read: "read", write: "write", shell: "shell", web: "web", mcp: "mcp" };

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
  /** 탭이 붙은 herdr 창. 에이전트가 끝나 목록에서 빠져도 그 창의 셸을 계속 보여 준다. */
  tabPane: string | null;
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
  const pane = lead?.pane ?? props.tabPane;
  /** 그래프 높이: 처음에는 내용에 맞추고, 아래 대화창과의 사이를 끌면 그 높이로 (두 번 누르면 다시 맞춤) */
  const graphH = useStoredSize("ggl.agentGraphHeight", null, 160, () => Math.max(200, window.innerHeight - 340));
  const mapBox = useRef<HTMLDivElement>(null);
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
            <Diagram size={16} />
          </button>
          {pane && !isKeep(pane) && (
            <IconButton label="herdr에서 보기 (터미널 앱을 앞으로 가져와요)" onClick={() => props.onFocus(pane)}>
              <OpenOut size={16} />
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
              <Zzz size={16} />
            </IconButton>
          )}
        </header>
      ) : (
        <header className="ag-head">
          <span className="ag-title">
            <b>{props.title}</b>
            <span>
              {pane ? "에이전트가 끝나서 그 창의 터미널이에요. 여기서 다시 claude를 켜면 에이전트로 돌아와요" : "이 에이전트는 끝났거나 퇴근했어요. 탭을 닫아도 돼요."}
            </span>
          </span>
          <span className="state shell">터미널</span>
          <span className="grow" />
          {pane && !isKeep(pane) && (
            <IconButton label="herdr에서 보기 (터미널 앱을 앞으로 가져와요)" onClick={() => props.onFocus(pane)}>
              <OpenOut size={16} />
            </IconButton>
          )}
        </header>
      )}

      {agent && lead && graph && (
        <>
          <div className="ag-map" ref={mapBox}>
            <AgentMap key={lead.id} {...props} agent={agent} height={graphH.size} />
          </div>
          <Splitter
            dir="y"
            label="그래프 높이"
            className="ag-split"
            get={() => graphH.size ?? mapBox.current?.offsetHeight ?? 240}
            onSize={graphH.set}
            onDone={graphH.commit}
            onReset={graphH.reset}
          />
        </>
      )}

      {pane ? (
        <div className="ag-term">
          <Suspense fallback={<div className="agt-note">대화창 여는 중…</div>}>
            <AgentTerminal pane={pane} dark={props.dark} alive={!!lead} />
          </Suspense>
        </div>
      ) : (
        <div className="ag-gone">
          <Bot size={28} />
        </div>
      )}
    </div>
  );
}

/** 상태 그래프 */
function AgentMap(props: Props & { agent: Agent; height: number | null }) {
  const { agent, activity } = props;
  const lead = agent.lead;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [project, setProject] = useState<Project | null>(null);
  const [noRepo, setNoRepo] = useState(false);
  /** 허락 요청이나 보고가 막 생겼다 (잠깐만 점을 보낸다) */
  const [notice, setNotice] = useState(false);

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
  // 바뀐 파일 수 (코드 줄에 적는다): 상태가 바뀔 때, 그리고 일하는 동안 10초마다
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


  const status: Status = lead.status;
  const pending = currentTool(status, activity);
  const now = Date.now();
  const tools = activity?.tools ?? [];
  const helpers = helpersOf(agent, activity);
  const used = new Set<Res>(["code"]);
  for (const t of tools) {
    const r = RES_OF[t.group];
    if (r) used.add(r);
  }
  const res = (["code", "shell", "web", "mcp"] as Res[]).filter((r) => used.has(r));

  // ── 자리: 나 ─ 에이전트 ─ 오른쪽 한 줄 (도우미들, 그 아래 도구들) ──
  const W = width;
  const n = helpers.length + res.length;
  const top = 14;
  // 높이는 내용에 맞추거나, 칸 사이를 끌어서 고른 높이. 좁으면 오른쪽 줄 간격을 줄인다.
  const H = props.height ?? top + Math.max(n * ROW, 196) + 14;
  const areaH = H - top - 14;
  const row = Math.min(ROW, Math.max(34, areaH / Math.max(n, 1)));
  const cy = top + Math.max(Math.min(52, areaH / 2), areaH / 2 - 36);
  const meX = Math.max(48, W * 0.08);
  const leadX = Math.max(meX + 190, W * 0.3);
  const satX = Math.max(leadX + 190, W * 0.56);
  const satY = (i: number) => top + (areaH - n * row) / 2 + row / 2 + i * row;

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
    ...linkCircles([meX, cy], SIZE.me / 2 + 3, [leadX, cy], SIZE.lead / 2 + 4),
    tone: meTone,
    // 허락 요청과 보고는 에이전트 → 나. 상태가 바뀐 뒤 잠깐만 움직이고, 그 뒤로는 색과 이름표로 남는다.
    flow: (status === "blocked" || status === "done") && notice ? "in" : "none",
    dashed: meTone === "idle",
    slow: status === "done",
    label: status === "blocked" ? "허락 요청" : status === "done" ? "보고" : working ? "시킨 일" : "쉬는 중",
  });
  const from = [leadX + SIZE.lead / 2 + 4, cy] as [number, number];
  const to = (i: number) => [satX - SIZE.sat / 2 - 4, satY(i)] as [number, number];
  helpers.forEach((h, i) => {
    edges.push({
      id: `h-${h.id}`,
      ...link(from, to(i), "h"),
      tone: h.status === "working" ? "work" : h.status === "quiet" ? "quiet" : "done",
      flow: h.status === "working" ? "both" : "none",
      dashed: h.status !== "working",
      faint: h.status === "done",
      label: "",
    });
  });
  res.forEach((r, j) => {
    const flow = flowOf(live.get(r));
    edges.push({
      id: `r-${r}`,
      ...link(from, to(helpers.length + j), "h"),
      tone: askingRes === r ? "ask" : flow !== "none" ? (r === "code" ? (flow === "out" ? "write" : "read") : r) : "idle",
      flow,
      dashed: flow === "none" && askingRes !== r,
      faint: flow === "none" && askingRes !== r,
      label: "",
    });
  });

  const files = project?.files ?? [];
  const added = files.reduce((k, f) => k + (f.added ?? 0), 0);
  const removed = files.reduce((k, f) => k + (f.removed ?? 0), 0);
  const counts = (r: Res) => {
    const c = new Map<ToolGroup, number>();
    for (const t of tools) if (RES_OF[t.group] === r) c.set(t.group, (c.get(t.group) ?? 0) + 1);
    if (r === "code")
      return [c.get("read") && `읽기 ${c.get("read")}`, c.get("write") && `고치기 ${c.get("write")}`].filter(Boolean).join(" · ");
    const k = [...c.values()].reduce((a, b) => a + b, 0);
    return k ? `${VERB[r as ToolGroup]} ${k}` : "";
  };
  const resSub = (r: Res): string => {
    if (r === "code") {
      if (noRepo) return "git 저장소가 아니에요";
      return files.length ? `바뀐 파일 ${files.length}개 · +${added} −${removed}` : "바뀐 파일 없음";
    }
    const t = tools.find((x) => RES_OF[x.group] === r);
    return t?.target || (t ? t.name : "");
  };
  const ResIcon = { code: Code, shell: Terminal, web: Globe, mcp: Plug };
  const shownTool = pending ?? tools[0] ?? null;
  const satW = Math.max(120, W - satX - SIZE.sat / 2 - 16);

  return (
    <div className="ag-canvas" ref={box} style={{ height: H }}>
      <Lines edges={edges} w={W} h={H} />
      {edges.map(
        (e) =>
          e.label && (
            <span key={e.id} className={`gl t-${e.tone}`} style={{ left: e.mid[0], top: e.mid[1] }}>
              {e.label}
            </span>
          ),
      )}

      <div className={`mapnode me ${status}`} style={{ left: meX - 40, top: cy - SIZE.me / 2, width: 80 }}>
        <span className="me-dot">
          <Person size={18} />
        </span>
        <span className="mn-name">나</span>
      </div>

      <div className="mapnode lead" style={{ left: leadX - 130, top: cy - SIZE.lead / 2, width: 260 }}>
        <AgentNode kind={lead.kind} status={status} size={SIZE.lead} />
        <div className="mn-card">
          <b title={lead.title}>{lead.title}</b>
          <span className={`mn-state ${status}`}>
            {STATUS_TEXT[status]} · {KIND_LABEL[lead.kind]}
          </span>
          {shownTool ? (
            <span className={`mn-tool${pending ? " live" : ""} t-${GROUP_TONE[shownTool.group] ?? "idle"}`} title={shownTool.target}>
              <ToolIcon group={shownTool.group} size={12} />
              <span>{toolText(shownTool)}</span>
            </span>
          ) : (
            <span className="mn-tool">{activity?.found ? "아직 도구를 안 썼어요" : "활동 기록 없음"}</span>
          )}
        </div>
      </div>

      {helpers.map((h, i) => (
        <div
          key={h.id}
          className={`sat${props.highlight === h.id ? " picked" : ""}`}
          style={{ left: satX - SIZE.sat / 2, top: satY(i) - SIZE.sat / 2, maxWidth: satW }}
          title={h.title}
        >
          <AgentNode
            kind={lead.kind}
            status={h.status === "working" ? "working" : h.status === "quiet" ? "quiet" : "idle"}
            size={SIZE.sat}
            small
          />
          <span className="sat-text">
            <b>{h.title}</b>
            <small>
              도우미 · {h.last ? toolText(h.last) : h.status === "done" ? "끝남" : h.status === "quiet" ? "조용함" : "일하는 중"}
            </small>
          </span>
        </div>
      ))}

      {res.map((r, j) => {
        const Icon = ResIcon[r];
        // 허락을 기다리는 줄은 빨강으로만 (쓰는 중 색과 겹치지 않게)
        const on = live.has(r) && askingRes !== r;
        const code = r === "code";
        const c = counts(r);
        return (
          <div
            key={r}
            className={`sat${code ? " clickable" : ""}`}
            style={{ left: satX - SIZE.sat / 2, top: satY(helpers.length + j) - SIZE.sat / 2, maxWidth: satW }}
            title={code ? `${resSub(r)} · 누르면 파일 목록` : resSub(r)}
            onClick={code ? () => props.onFiles(lead.cwd) : undefined}
          >
            <span className={`res-dot ${r}${on ? " on" : ""}${askingRes === r ? " asking" : ""}`}>
              <Icon size={15} />
            </span>
            <span className="sat-text">
              <b>
                {RES_NAME[r]}
                {c && <em className={`sat-count t-${r === "code" ? "read" : r}`}> · {c}</em>}
                {askingRes === r && <em className="sat-count t-ask"> · 허락 기다림</em>}
              </b>
              <small className="mono">{resSub(r)}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}
