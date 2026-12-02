// 왼쪽 에이전트 목록 (herdr처럼): 프로젝트마다 묶고, 순서는 바뀌지 않는다.
// 상태 점의 색은 herdr와 같다 (일함 노랑, 허락 빨강, 끝남 청록, 쉼 초록 빈 동그라미). 일하는 점은 맥박이 뛴다.
// 누르면 오른쪽에 그 에이전트 탭이 열린다. 줄 끝의 … 를 누르면 메뉴 (herdr에서 보기, 퇴근, 종료).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onFrame, reducedMotion } from "./ticker";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  Globe,
  LogIn,
  LogOut,
  More,
  Pencil,
  Plug,
  Power,
  Sparkles,
  Terminal,
} from "./icons";
import type { Activity, Agent, Desk, Kind, Office, Sleeper, Status, ToolGroup, ToolUse } from "./types";

export const STATUS_TEXT: Record<Status, string> = {
  working: "일하는 중",
  idle: "쉬는 중",
  blocked: "허락 기다림",
  done: "끝남 · 보고 있음",
  quiet: "조용함",
  unknown: "알 수 없음",
};

export const KIND_LABEL: Record<Kind, string> = { claude: "Claude", codex: "Codex", other: "에이전트" };


export function mb(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}GB` : `${n}MB`;
}

/** 밀리초 시각 → "3분 전" */
export function ago(ms: number): string {
  if (!ms) return "";
  const s = (Date.now() - ms) / 1000;
  if (s < 10) return "방금";
  if (s < 60) return `${Math.floor(s)}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

/**
 * 순서는 상태와 상관없이 고정한다 (프로젝트 이름, 그 안에서 herdr 창 순서). 예전에는 나를 기다리는 에이전트를 위로 올렸는데,
 * 에이전트 상태는 계속 바뀌어서 줄과 묶음이 쉴 새 없이 자리를 바꿨다. 기다리는 에이전트는 색과 왼쪽 아이콘의 숫자로 알린다.
 */
export function agentsOf(office: Office): Agent[] {
  const list: Agent[] = [
    ...office.rooms.map((r) => ({ lead: r.lead, helpers: r.desks, doneHelpers: r.done_helpers })),
    ...office.shared.map((d) => ({ lead: d, helpers: [], doneHelpers: 0 })),
  ];
  const pane = (a: Agent) => a.lead.pane ?? a.lead.id;
  return list.sort(
    (a, b) => a.lead.project.localeCompare(b.lead.project) || pane(a).localeCompare(pane(b), undefined, { numeric: true }),
  );
}

export function allDesks(agents: Agent[]): Desk[] {
  return agents.flatMap((a) => [a.lead, ...a.helpers]);
}

export const VERB: Record<ToolGroup, string> = {
  read: "읽기",
  write: "고치기",
  shell: "명령",
  web: "웹",
  agent: "도우미",
  mcp: "도구",
  other: "",
};

export function ToolIcon({ group, size = 13 }: { group: ToolGroup; size?: number }) {
  const Icon = { read: Eye, write: Pencil, shell: Terminal, web: Globe, agent: Sparkles, mcp: Plug, other: Sparkles }[group];
  return <Icon size={size} />;
}

/** "고치기 · lib/a.dart" */
export function toolText(t: ToolUse): string {
  const verb = VERB[t.group] || t.name;
  return t.target ? `${verb} · ${t.target}` : verb;
}

/** 지금 하는 도구: 일하거나 허락을 기다리는 동안 결과가 아직 안 온 것 */
export function currentTool(status: Status, activity: Activity | null | undefined): ToolUse | null {
  if (!activity || (status !== "working" && status !== "blocked")) return null;
  return activity.tools.find((t) => !t.done) ?? null;
}

// ── 맥박: 일하는 점마다 고리 하나. 모든 고리가 같은 박자로 뛴다 (타이머 하나). 창이 뒤에 있으면 멈춘다. ──

const rings = new Set<HTMLElement>();
let stopRings: (() => void) | null = null;
const BEAT = 1.6;

let resting = false;

function beat({ t, focused }: { t: number; focused: boolean }) {
  // 다른 앱을 쓰는 동안은 고리를 한 번 감추고 그대로 둔다 (점만 남는다)
  if (!focused) {
    if (!resting) for (const el of rings) el.style.opacity = "0";
    resting = true;
    return;
  }
  resting = false;
  const phase = (t % BEAT) / BEAT;
  for (const el of rings) {
    el.style.transform = `scale(${(1 + phase * 1.6).toFixed(2)})`;
    el.style.opacity = (0.55 * (1 - phase)).toFixed(2);
  }
}

function ring(el: HTMLElement | null, prev: { el: HTMLElement | null }) {
  if (prev.el) rings.delete(prev.el);
  prev.el = el;
  if (el && !reducedMotion()) rings.add(el);
  if (rings.size > 0 && !stopRings) stopRings = onFrame(beat);
  if (rings.size === 0 && stopRings) {
    stopRings();
    stopRings = null;
  }
}

function PulseRing() {
  const prev = useRef<{ el: HTMLElement | null }>({ el: null });
  return <i className="sd-ring" ref={(el) => ring(el, prev.current)} />;
}

/** herdr와 같은 상태 점 */
export function StatusIcon({ status, small }: { status: Status; small?: boolean }) {
  return (
    <span className={`sd ${status}${small ? " sm" : ""}`} title={STATUS_TEXT[status]}>
      {status === "working" && <PulseRing />}
    </span>
  );
}

type IconButtonProps = {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
};

export function IconButton({ label, onClick, children, disabled }: IconButtonProps) {
  return (
    <button type="button" className="ib" onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      {children}
    </button>
  );
}

type PanelProps = {
  office: Office;
  agents: Agent[];
  selected: string | null;
  /** 에이전트(또는 도우미)를 눌렀다. 오른쪽에 그래프를 연다. `pin`이면 미리보기 탭이 아닌 고정 탭으로. */
  onSelect: (id: string, pin: boolean) => void;
  onFocus: (pane: string) => void;
  onSleep: (panes: string[]) => void;
  onEnd: (pane: string) => void;
  onWake: (s: Sleeper) => void;
  leaving: string[];
  ending: string[];
  waking: string | null;
  errors: Record<string, string>;
};

export function AgentsPanel(props: PanelProps) {
  const { office, agents, onSleep, leaving } = props;
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [showSleepers, setShowSleepers] = useState(true);
  /** 메뉴가 열린 에이전트 */
  const [menu, setMenu] = useState<{ desk: Desk; at: DOMRect } | null>(null);

  const groups = new Map<string, Agent[]>();
  for (const a of agents) {
    const g = groups.get(a.lead.project) ?? [];
    g.push(a);
    groups.set(a.lead.project, g);
  }
  // 모두 퇴근은 쉬는 에이전트만. 보고를 아직 안 본(끝남) 에이전트와 herdr에서 보고 있는 창은 하나씩 보낸다.
  const sleepable = agents.map((a) => a.lead).filter((d) => d.can_sleep && d.status === "idle" && !d.focused && d.pane);
  const sleepableMb = sleepable.reduce((n, d) => n + (d.mem_mb ?? 0), 0);
  const toggle = (name: string) =>
    setClosed((c) => {
      const next = new Set(c);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <section className="pane agents" aria-label="에이전트">
      <header className="pane-head">
        <span className="pane-title">에이전트</span>
        <span className="count">{agents.length}</span>
        <span className="grow" />
        <IconButton
          label={
            leaving.length
              ? `퇴근시키는 중… ${leaving.length}명`
              : sleepable.length
                ? `쉬는 에이전트 모두 퇴근 (${sleepable.length}명 · ${mb(sleepableMb)})`
                : "퇴근시킬 쉬는 에이전트가 없어요"
          }
          onClick={() => setConfirm((c) => !c)}
          disabled={leaving.length > 0 || sleepable.length === 0}
        >
          <LogOut size={15} />
        </IconButton>
      </header>

      {confirm && (
        <div className="confirm" role="group" aria-label="모두 퇴근 확인">
          <span>
            쉬는 에이전트 {sleepable.length}명을 퇴근시킬까요? <b>{mb(sleepableMb)}</b> 아껴요. 나중에 같은 대화로 깨울 수 있어요.
          </span>
          <span className="confirm-btns">
            <button
              type="button"
              className="pill dark"
              onClick={() => {
                setConfirm(false);
                onSleep(sleepable.map((d) => d.pane!));
              }}
            >
              <LogOut size={13} /> 퇴근
            </button>
            <button type="button" className="pill" onClick={() => setConfirm(false)}>
              그만두기
            </button>
          </span>
        </div>
      )}

      <div className="pane-body" onScroll={() => setMenu(null)}>
        {office.error && (
          <p className="notice bad" role="alert">
            herdr에 연결하지 못했어요. herdr가 켜져 있는지 봐 주세요.
            <small>{office.error}</small>
          </p>
        )}
        {!office.error && agents.length === 0 && <p className="notice">herdr에 에이전트가 없어요</p>}

        {[...groups.entries()].map(([name, list]) => {
          const open = !closed.has(name);
          return (
            <div key={name} className="group">
              <button type="button" className="group-head" onClick={() => toggle(name)} aria-expanded={open}>
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Folder size={13} />
                <span className="group-name">{name}</span>
                <span className="count">{list.length}</span>
              </button>
              {open &&
                list.map((a) => (
                  <AgentRows key={a.lead.id} agent={a} {...props} menuFor={menu?.desk.id ?? null} onMenu={setMenu} />
                ))}
            </div>
          );
        })}

        {office.sleepers.length > 0 && (
          <div className="group sleepers">
            <button
              type="button"
              className="group-head"
              onClick={() => setShowSleepers((s) => !s)}
              aria-expanded={showSleepers}
            >
              {showSleepers ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <LogOut size={13} />
              <span className="group-name">퇴근</span>
              <span className="count">{office.sleepers.length}</span>
            </button>
            {showSleepers &&
              office.sleepers.map((s) => (
                <div key={s.session} className="row sleeper" title={`${KIND_LABEL[s.kind]} · 퇴근함`}>
                  <span className="sd sleeping" />
                  <span className="row-main">
                    <span className="row-title">{s.title}</span>
                    <span className="row-sub">
                      {s.project} · {ago(s.slept_at * 1000)} · {mb(s.saved_mb)} 아낌
                    </span>
                    {props.errors[s.pane] && <span className="err">{props.errors[s.pane]}</span>}
                  </span>
                  <IconButton
                    label={props.waking === s.pane ? "깨우는 중…" : "깨우기 (같은 대화로 다시 열어요)"}
                    onClick={() => props.onWake(s)}
                    disabled={props.waking !== null}
                  >
                    <LogIn size={15} />
                  </IconButton>
                </div>
              ))}
          </div>
        )}
      </div>

      {menu && <RowMenu {...props} desk={menu.desk} at={menu.at} onClose={() => setMenu(null)} />}
    </section>
  );
}

type RowsProps = PanelProps & {
  agent: Agent;
  menuFor: string | null;
  onMenu: (m: { desk: Desk; at: DOMRect } | null) => void;
};

function AgentRows(props: RowsProps) {
  const { agent, selected, onSelect, errors, ending } = props;
  const { lead, helpers } = agent;
  const pane = lead.pane;
  return (
    <>
      <div className={`row-wrap${selected === lead.id ? " on" : ""}`}>
        <button
          type="button"
          className={`row ${lead.status}${selected === lead.id ? " on" : ""}`}
          onClick={() => onSelect(lead.id, false)}
          onDoubleClick={() => onSelect(lead.id, true)}
          title={`${lead.title} · ${KIND_LABEL[lead.kind]} · ${STATUS_TEXT[lead.status]}${lead.mem_mb != null ? ` · ${mb(lead.mem_mb)}` : ""}`}
        >
          <StatusIcon status={lead.status} />
          <span className="row-main">
            <span className="row-title">{lead.title}</span>
          </span>
          {pane && ending.includes(pane) && <span className="row-note">종료하는 중…</span>}
        </button>
        {pane && <MoreButton {...props} desk={lead} />}
      </div>
      {pane && errors[pane] && <p className="row-err">{errors[pane]}</p>}
      {helpers.map((h) => (
        <div key={h.id} className={`row-wrap${selected === h.id ? " on" : ""}`}>
          <button
            type="button"
            className={`row helper ${h.status}${selected === h.id ? " on" : ""}`}
            onClick={() => onSelect(h.id, false)}
            onDoubleClick={() => onSelect(h.id, true)}
            title={`${h.title} · ${STATUS_TEXT[h.status]}`}
          >
            <span className="branch-line" aria-hidden="true" />
            <StatusIcon status={h.status} small />
            <span className="row-main">
              <span className="row-title">{h.title}</span>
            </span>
          </button>
        </div>
      ))}
    </>
  );
}

function MoreButton(props: RowsProps & { desk: Desk }) {
  const { desk, menuFor, onMenu } = props;
  const open = menuFor === desk.id;
  return (
    <button
      type="button"
      className={`row-more${open ? " open" : ""}`}
      title="메뉴"
      aria-label={`${desk.title} 메뉴`}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={(e) => onMenu(open ? null : { desk, at: e.currentTarget.getBoundingClientRect() })}
    >
      <More size={15} />
    </button>
  );
}

/** … 메뉴. 종료는 되돌릴 수 없으니 한 번 더 묻는다. */
function RowMenu(props: PanelProps & { desk: Desk; at: DOMRect; onClose: () => void }) {
  const { desk, at, onClose, leaving } = props;
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: "hidden" });
  const pane = desk.pane!;

  // 단추 아래에 열고, 화면 아래가 모자라면 위로 연다
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    const w = box.current?.offsetWidth ?? 0;
    const top = at.bottom + 4 + h > window.innerHeight - 8 ? at.top - 4 - h : at.bottom + 4;
    setPos({ top, left: Math.max(8, at.right - w) });
  }, [asking]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      // 같은 … 단추를 다시 누르면 단추가 닫는다
      if ((e.target as Element).closest?.(".row-more.open")) return;
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const run = (f: () => void) => () => {
    onClose();
    f();
  };

  return (
    <div className="menu" role="menu" ref={box} style={pos} aria-label={`${desk.title} 메뉴`}>
      {asking ? (
        <div className="menu-ask">
          <b>{desk.title}</b>
          <span>
            {desk.status === "working" || desk.status === "blocked"
              ? "하던 일을 멈추고 나가요."
              : "Ctrl+C로 에이전트를 끝내요."}{" "}
            herdr 창은 셸로 남고, 대화는 나중에 <code>claude --resume</code>으로 다시 열 수 있어요.
          </span>
          <span className="confirm-btns">
            <button type="button" className="pill danger" onClick={run(() => props.onEnd(pane))} autoFocus>
              <Power size={13} /> 종료
            </button>
            <button type="button" className="pill" onClick={onClose}>
              그만두기
            </button>
          </span>
        </div>
      ) : (
        <>
          <button type="button" role="menuitem" onClick={run(() => props.onFocus(pane))}>
            <Terminal size={14} /> herdr에서 보기
          </button>
          {desk.can_sleep && (
            <button
              type="button"
              role="menuitem"
              disabled={leaving.length > 0}
              onClick={run(() => props.onSleep([pane]))}
              title="Ctrl+C로 닫고, 퇴근 목록에서 같은 대화로 다시 깨울 수 있어요"
            >
              <LogOut size={14} /> 퇴근시키기
            </button>
          )}
          <hr />
          <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)}>
            <Power size={14} /> 에이전트 종료
          </button>
        </>
      )}
    </div>
  );
}
