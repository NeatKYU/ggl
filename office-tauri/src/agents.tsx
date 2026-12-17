// 왼쪽 에이전트 목록 (herdr처럼): 프로젝트 폴더 아래에 파일 트리처럼 들여 쓴다. 순서는 상태가 바뀌어도 그대로다.
// 줄이나 폴더를 끌어서 순서를 바꿀 수 있고, 바꾼 순서는 이 컴퓨터에 남는다 (새 에이전트는 그 묶음 맨 아래에 붙는다).
// 상태 점의 색은 herdr와 같다 (일함 노랑, 허락 빨강, 안 읽음 청록). 쉼만 회색 빈 동그라미 (herdr는 초록).
// 일하는 점과 끝난(보고를 아직 안 본) 점은 맥박이 뛴다.
// 누르면 오른쪽에 그 에이전트 탭이 열린다. 줄 끝의 … 를 누르면 메뉴 (퇴근, 종료).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentName } from "./agentKinds";
import { KindMark } from "./agentNode";
import { teamNames, useTeams } from "./teams";
import { setSettings, useSettings } from "./settings";
import { useSpeech } from "./chatter";
import {
  Alarm,
  Bell,
  BellOff,
  ChevronDown,
  ChevronRight,
  Eye,
  Globe,
  More,
  Pencil,
  Plug,
  Plus,
  Power,
  Sparkles,
  Terminal,
  Leave,
  Spinner,
  Trash,
} from "./icons";
import type { Activity, Agent, Desk, Kind, Office, Shell, Sleeper, Status, ToolGroup, ToolUse } from "./types";

/** Skein의 키퍼(keep.rs)가 띄운 자리 (`k3`). 키퍼를 못 쓸 때 Skein 안에서 연 셸 탭(`term:…`)은 아니다. */
export const isKeep = (pane: string | null | undefined) => !!pane && /^k\d+$/.test(pane);

export const STATUS_TEXT: Record<Status, string> = {
  working: "일하는 중",
  idle: "쉬는 중",
  blocked: "허락 기다림",
  done: "안 읽음",
  quiet: "조용함",
  unknown: "알 수 없음",
};

/** 쉬는데 뒤에서 도는 일(뒤로 돌린 명령 · Monitor · Codex background terminal)이 있다 (2026-12-17 「background나 shell로 뒤에서 작업하고있으면
 * 쉬고있는거랑은 구분지어줘」): 링 · 점을 일하는 색 점선으로. 일하는 중 · 허락 기다림 · 안 읽음이 먼저다 */
export const inBackground = (d: Desk) => d.status === "idle" && !!d.bg;
/** 말풍선 · 읽어 주기에 쓰는 상태 글 (뒤에서 일하면 그 수) */
export const deskStatusText = (d: Desk) => (inBackground(d) ? `뒤에서 일하는 중 ${d.bg}개` : STATUS_TEXT[d.status]);

/** 에이전트 종류 이름 (Claude, Codex, 목록의 이름, 직접 추가할 때 정한 이름. 모르는 것은 "에이전트") */
export const kindLabel = (kind: Kind): string => (kind === "other" || !kind ? "에이전트" : agentName(kind));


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
 * 순서는 상태와 상관없이 고정한다 (프로젝트 이름, 그 안에서 자리 순서). 예전에는 나를 기다리는 에이전트를 위로 올렸는데,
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

// ── 내가 정한 순서: 끌어서 바꾸고 localStorage에 남긴다. 저장된 게 없으면 agentsOf 순서 그대로. ──

const ORDER_KEY = "ggl.agentOrder";
type Order = { groups: string[]; agents: string[] };

function loadOrder(): Order {
  try {
    const o = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "{}");
    return { groups: Array.isArray(o.groups) ? o.groups : [], agents: Array.isArray(o.agents) ? o.agents : [] };
  } catch {
    return { groups: [], agents: [] };
  }
}

function saveOrder(o: Order) {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(o));
  } catch {
    // 저장할 수 없는 곳 (미리보기 등): 이번 실행 동안만 유지
  }
}

const orderSubs = new Set<() => void>();

/** 끌어서 바꾼 순서를 지우고 처음 순서로 (설정 탭) */
export function resetAgentOrder() {
  saveOrder({ groups: [], agents: [] });
  orderSubs.forEach((f) => f());
}

/** 순서를 기억하는 이름: 대화(세션)가 있으면 세션, 없으면 자리. 퇴근했다 깨워도 같은 세션이라 순서가 그대로다. */
const orderKey = (d: Desk) => d.session ?? d.pane ?? d.id;

/** 저장된 순서대로. 저장에 없는 것은 원래 순서를 지키며 맨 뒤로 (상태가 바뀌거나 새로 생겨도 위로 올라오지 않는다). */
function arrange<T>(items: T[], key: (t: T) => string, saved: string[]): T[] {
  const at = new Map(saved.map((k, i) => [k, i]));
  return items
    .map((t, i) => ({ t, i, k: at.get(key(t)) }))
    .sort((a, b) =>
      a.k !== undefined && b.k !== undefined ? a.k - b.k : a.k !== undefined ? -1 : b.k !== undefined ? 1 : a.i - b.i,
    )
    .map((x) => x.t);
}

/** keys에서 from을 빼서 to 앞(또는 뒤)에 넣는다 */
function moved(keys: string[], from: string, to: string, after: boolean): string[] {
  const rest = keys.filter((k) => k !== from);
  const i = rest.indexOf(to);
  if (i < 0) return keys;
  rest.splice(after ? i + 1 : i, 0, from);
  return rest;
}

type Drop = { key: string; after: boolean };
/** 끄는 중: 무엇을(폴더 또는 에이전트), 어느 묶음 안에서 */
type Dragging = { what: "group" | "agent"; key: string; group: string };

/** 에이전트 종류 아이콘 (파일 트리의 파일 종류 아이콘 자리): Claude, Codex 공식 아이콘 */
export function KindIcon({ kind, size = 14 }: { kind: Kind; size?: number }) {
  return <KindMark kind={kind} size={size} />;
}

/** 에이전트 목록과 같은 순서의 프로젝트 이름들 (목록에서 끌어 바꾼 순서를 따른다) */
export function projectOrder(agents: Agent[]): string[] {
  return arrange([...new Set(agents.map((a) => a.lead.project))], (n) => n, loadOrder().groups);
}

/** 한 프로젝트 안 에이전트들을 목록과 같은 순서로 */
export function agentOrder(list: Agent[]): Agent[] {
  return arrange(list, (a) => orderKey(a.lead), loadOrder().agents);
}

export function allDesks(agents: Agent[]): Desk[] {
  return agents.flatMap((a) => [a.lead, ...a.helpers]);
}

export const VERB: Record<ToolGroup, string> = {
  read: "읽기",
  write: "고치기",
  shell: "명령",
  web: "웹",
  agent: "팀원",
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

// ── 맥박: 일하는 중 · 안 읽음 · 허락 기다림 줄마다 점 · 링 둘레의 빛이 숨 쉰다 (`.sd-ring`의 CSS 애니메이션, transform · opacity만) ──
// 2026-12-17 화면 점검 D3로 허락 기다림만 뛰게 했다가 같은 날 「pulse 효과 다시 살려줘」로 일하는 중 · 안 읽음을 되돌렸고 (허락 기다림도 뛴다),
// 「이어져서 커지게 … 개기일식처럼 주변이 빛나도록」으로 떨어져 퍼지던 고리를 붙은 채 커졌다 작아지는 빛으로 바꿨다.
// 빛은 줄마다 작은 레이어 하나(`app.css`의 `.sd-ring` · `.rm .sd-ring`)라 메모리는 거의 그대로이고, 타이머 없이 Core Animation이 돌린다.
// macOS Core Animation이 돌려서 화면(WebContent)은 그림마다 손대지 않는다. 2026-12-17 「pulse 애니메이션때문에 cpu를 10프로나 써?」:
// 전에는 ticker.ts가 초당 30번 고리마다 style을 바꿔서 창이 앞에 있는 동안 웹 6~8% + 앱 4~5%였다 (CSS는 웹 0.5~0.7% + 앱 0.2~0.3%).
// 모든 고리가 같은 박자: 애니메이션은 생기거나 다시 켜진 그림 차례에 시작하니, 그때 animation-delay를 −(지금 % 박자)로 당겨
// 박자를 시계에 붙인다 (도는 중에 delay를 바꾸면 그 자리에서 튀니 시작할 때만).
// 다른 앱을 쓰는 동안은 고리를 감춘다 (`:root.away`, 점만 남는다). 움직임을 끄거나 동작 줄이기면 `:root.still` (App.tsx).

const rings = new Set<HTMLElement>();
const BEAT_MS = 1600;

function sync(el: HTMLElement) {
  el.style.animationDelay = `${-Math.round(performance.now() % BEAT_MS)}ms`;
}

const root = document.documentElement;
const has = (c: string) => root.classList.contains(c);
const stopped = () => (has("away") && !has("move-always")) || has("still");
let wasStopped = stopped();
// 감췄다가 다시 켜지면 고리들이 한꺼번에 처음부터 시작하니 그 순간 박자를 다시 맞춘다
new MutationObserver(() => {
  const now = stopped();
  if (wasStopped && !now) rings.forEach(sync);
  wasStopped = now;
}).observe(root, { attributes: true, attributeFilter: ["class"] });
window.addEventListener("blur", () => root.classList.add("away"));
window.addEventListener("focus", () => root.classList.remove("away"));
root.classList.toggle("away", !document.hasFocus());

function PulseRing() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    rings.add(el);
    sync(el);
    return () => void rings.delete(el);
  }, []);
  return <i className="sd-ring" ref={ref} />;
}

/** 맥박이 뛰는 상태: 일하는 중 · 안 읽음 · 허락 기다림 */
const PULSE: ReadonlySet<string> = new Set(["working", "done", "blocked"]);

/** herdr와 같은 상태 점 (팀원 줄) */
export function StatusIcon({ status, small }: { status: Status; small?: boolean }) {
  return (
    <span className={`sd ${status}${small ? " sm" : ""}`} title={STATUS_TEXT[status]}>
      {PULSE.has(status) && <PulseRing />}
    </span>
  );
}

/**
 * 목록 줄의 에이전트 표시 (2026-12-17 화면 점검 D1): 회사 아이콘 둘레에 상태 링. 접은 도크의 동그라미(`Dot`)와 같은 말이다.
 * 링 색 = 상태, 허락 기다림 · 안 읽음은 링 바깥 모서리에 작은 점 (아이콘을 가리지 않게), 쉬는 줄 · 퇴근한 줄은 아이콘을 옅게.
 * 전에는 상태 점과 회사 아이콘이 따로 서서 한 줄에 표시가 둘이었다. 맥박은 링이 링 색으로 퍼진다 (일하는 중 · 안 읽음 · 허락 기다림).
 */
function RowMark({ kind, status, bg }: { kind: Kind; status: Status | "sleeping"; bg?: boolean }) {
  return (
    <span className={`rm ${status}${bg ? " bg" : ""}`}>
      <KindMark kind={kind} size={13} />
      {PULSE.has(status) && <PulseRing />}
      {(status === "blocked" || status === "done") && <i className={`rm-bd ${status}`} />}
    </span>
  );
}

type IconButtonProps = {
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
  disabled?: boolean;
  /** 이 단추가 시킨 일을 하는 중: 아이콘 대신 도는 고리, 누를 수 없다 */
  busy?: boolean;
  className?: string;
};

export function IconButton({ label, onClick, children, disabled, busy, className }: IconButtonProps) {
  return (
    <button type="button" className={`ib${busy ? " busy" : ""}${className ? ` ${className}` : ""}`} onClick={onClick} disabled={disabled || busy} title={label} aria-label={label} aria-busy={busy}>
      {busy ? <Spinner size={15} /> : children}
    </button>
  );
}

/** "…읽는 중" 한 줄. 금방 끝나면 깜빡이지 않게 0.2초 뒤에 보인다 (그동안 자리만 잡아 둔다). */
export function Loading({ text, className = "" }: { text: string; className?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <span className={`loading-line${shown ? "" : " wait"} ${className}`} role="status">
      <Spinner size={14} />
      {text}
    </span>
  );
}

/** 누른 일이 너무 빨리 끝나도 도는 고리가 `min` ms는 보이게 (새로 읽었다는 걸 알 수 있게) */
export function useShowBusy(busy: boolean, min = 500): boolean {
  const [shown, setShown] = useState(busy);
  const since = useRef(0);
  useEffect(() => {
    if (busy) {
      since.current = performance.now();
      setShown(true);
      return;
    }
    const left = min - (performance.now() - since.current);
    if (left <= 0) return setShown(false);
    const t = window.setTimeout(() => setShown(false), left);
    return () => window.clearTimeout(t);
  }, [busy]);
  return busy || shown;
}

type PanelProps = {
  office: Office;
  agents: Agent[];
  selected: string | null;
  /** 에이전트(또는 팀원)를 눌렀다. 오른쪽에 그 에이전트 탭을 연다. `pin`이면 미리보기 탭이 아닌 고정 탭으로. */
  onSelect: (id: string, pin: boolean) => void;
  onSleep: (panes: string[]) => void;
  onEnd: (pane: string) => void;
  onWake: (s: Sleeper) => void;
  /** 퇴근 명부에서 빼기 (퇴근한 줄의 … 메뉴 「에이전트 종료」) */
  onEndSleeper: (s: Sleeper) => void;
  /** 키퍼의 셸 자리를 탭으로 연다 */
  onOpenShell: (s: Shell) => void;
  leaving: string[];
  ending: string[];
  waking: string | null;
  errors: Record<string, string>;
  /** 지금 탭이 이 터미널 자리다 (그 줄을 칠한다) */
  shellOn: string | null;
  /** 사용자가 더한 프로젝트 (저장소 맨 위 폴더, 아이콘 줄의 + 로 더한다). 에이전트가 없어도 목록에 폴더로 보인다 */
  projects: string[];
  /** 더한 프로젝트를 목록에서 뺀다 (폴더는 그대로) */
  onRemoveProject: (root: string) => void;
  /** 그 프로젝트 폴더에서 새 에이전트·터미널 (탭 줄 + 메뉴를 그 자리에 연다) */
  onNewIn: (folder: string, at: DOMRect) => void;
  /** 퇴근 창 (모두 퇴근 · 퇴근 명부에서 깨우기)을 그 단추 자리에 열거나 닫는다. 상태 줄의 「퇴근 N」과 같은 창 */
  onSleepMenu: (at: DOMRect) => void;
  /** 머리(에이전트 N · 퇴근) 없이: 도크 머리(로고 · 에이전트 | 파일 | 찾기 탭 · 접기)는 App이 그린다 (2026-12-16) */
  bare?: boolean;
};

/** 목록의 프로젝트 이름 (office.rs의 project_name과 같게): 폴더 이름, 홈이면 홈 (~). 브랜치 작업 폴더는 원래 저장소 */
const projectRoot = (cwd: string) => cwd.split("/.claude/worktrees/")[0];
const projectName = (root: string) => (/^\/Users\/[^/]+\/?$/.test(root) ? "홈 (~)" : root.slice(root.lastIndexOf("/") + 1));

/** 옆 패널 목록(`box`)만 굴려서 `el` 줄이 보이게 한다. 이미 보이면 그대로, 아니면 가운데쯤으로.
 * `scrollIntoView`는 바깥 화면까지 밀어 올릴 수 있어서 쓰지 않는다 */
export function revealIn(box: HTMLElement, el: HTMLElement) {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.top >= b.top && r.bottom <= b.bottom) return;
  box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}


/**
 * 목록의 묶음 (옆 패널 목록과 접은 도크의 동그라미가 같이 쓴다): 프로젝트 이름 → 에이전트, 그 폴더, 더한 프로젝트, 터미널.
 * 순서는 내가 끌어서 정한 순서(`order`)대로.
 */
export function groupAgents(office: Office, agents: Agent[], projects: string[], order: Order) {
  const groups = new Map<string, Agent[]>();
  /** 묶음 → 그 프로젝트 폴더 (+ 로 새 에이전트를 띄울 곳). 더한 프로젝트면 그 폴더, 아니면 첫 에이전트의 폴더 */
  const folderOf = new Map<string, string>();
  for (const a of agents) {
    const g = groups.get(a.lead.project) ?? [];
    g.push(a);
    groups.set(a.lead.project, g);
    if (!folderOf.has(a.lead.project)) folderOf.set(a.lead.project, projectRoot(a.lead.cwd));
  }
  // 더한 프로젝트는 에이전트가 없어도 폴더로 보인다 (거기서 + 로 새 에이전트를 띄운다)
  /** 에이전트 없이 더한 프로젝트만 있는 묶음 → 그 폴더 (목록에서 뺄 수 있다) */
  const added = new Map<string, string>();
  for (const root of projects) {
    const name = projectName(root);
    folderOf.set(name, root);
    if (groups.has(name)) continue;
    groups.set(name, []);
    added.set(name, root);
  }
  // 터미널은 그 셸이 있는 폴더의 프로젝트 맨 아래에 (2026-12-15 「에이전트에 터미널, 퇴근한 봇들도 있는데 보기가 불편」 → 1안:
  // 전에는 목록 맨 아래 「터미널」 묶음에 모두 모여 이름이 폴더라 같은 이름이 겹쳤다). 셸은 `cd`를 따라가니 그 폴더를 품은 가장 깊은
  // 프로젝트 폴더로, 없으면 그 폴더 이름의 묶음 (거기서 에이전트를 띄웠을 때와 같은 이름). 홈 (~) 묶음은 홈 폴더 그 자리만
  const shellsOf = new Map<string, Shell[]>();
  const shellGroup = new Map<string, string>();
  const homes = [...folderOf].filter(([n]) => n !== "홈 (~)").sort((a, b) => b[1].length - a[1].length);
  for (const sh of office.shells) {
    const hit = homes.find(([, f]) => sh.cwd === f || sh.cwd.startsWith(f.replace(/\/$/, "") + "/"));
    const name = hit?.[0] ?? projectName(projectRoot(sh.cwd));
    if (!groups.has(name)) groups.set(name, []);
    if (!folderOf.has(name)) folderOf.set(name, projectRoot(sh.cwd));
    shellsOf.set(name, [...(shellsOf.get(name) ?? []), sh]);
    shellGroup.set(sh.pane, name);
  }
  // 퇴근한 에이전트는 그 프로젝트 안에 (2026-12-17 화면 점검 P3, 퇴근 창은 그대로). 퇴근한 에이전트만 남은 프로젝트도 묶음으로 남는다
  const sleepersOf = new Map<string, Sleeper[]>();
  for (const s of office.sleepers) {
    if (!groups.has(s.project)) groups.set(s.project, []);
    if (!folderOf.has(s.project) && s.cwd) folderOf.set(s.project, projectRoot(s.cwd));
    sleepersOf.set(s.project, [...(sleepersOf.get(s.project) ?? []), s]);
  }
  const groupNames = arrange([...groups.keys()], (n) => n, order.groups);
  for (const [name, list] of groups) groups.set(name, arrange(list, (a) => orderKey(a.lead), order.agents));
  return { groups, folderOf, added, shellsOf, shellGroup, sleepersOf, groupNames };
}

/** 끌어서 정한 순서 (설정의 「처음 순서로」를 누르면 다시 읽는다) */
export function useOrder() {
  const [order, setOrder] = useState<Order>(loadOrder);
  useEffect(() => {
    const reload = () => setOrder(loadOrder());
    orderSubs.add(reload);
    return () => void orderSubs.delete(reload);
  }, []);
  return [order, setOrder] as const;
}

/** 접어 둔 묶음. 패널을 바꿨다 돌아와도(탭을 고르면 자주 바뀐다) 그대로 둔다 (앱을 끄면 잊는다) */
const folded = { closed: new Set<string>() };
/** 접힌 묶음 머리의 상태 점 (급한 것부터 넷까지) */
const RANK: Record<string, number> = { blocked: 0, done: 1, working: 2, bg: 3, quiet: 3, idle: 4, unknown: 5 };
/** 접힌 묶음 머리 점의 모양 (쉬는데 뒤에서 일하면 bg) */
const sumLook = (d: Desk) => (inBackground(d) ? "bg" : d.status);

export function AgentsPanel(props: PanelProps) {
  const { office, agents, leaving } = props;
  const { notify } = useSettings();
  const [closed, setClosed] = useState<Set<string>>(() => folded.closed);
  useEffect(() => void (folded.closed = closed), [closed]);
  /** 메뉴가 열린 에이전트 */
  const [menu, setMenu] = useState<{ desk: Desk; at: DOMRect } | null>(null);
  /** 메뉴가 열린 프로젝트 줄 (… 단추나 오른쪽 클릭) */
  const [groupMenu, setGroupMenu] = useState<{ name: string; at: DOMRect } | null>(null);

  const [order, setOrder] = useOrder();
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  /** 방금 끌기를 끝냈다: 이어서 오는 click은 열기로 치지 않는다 */
  const dragged = useRef(false);

  // 고른 에이전트·터미널이 바뀌면(탭을 고르면) 그 묶음을 펼치고, 그려진 뒤에 그 줄이 보이게 한 번 굴린다
  const body = useRef<HTMLDivElement>(null);
  const reveal = useRef(true);
  useEffect(() => {
    reveal.current = true;
    const lead = props.selected?.split("/")[0];
    const project = agents.find((a) => a.lead.id === lead)?.lead.project;
    if (project) setClosed((c) => (c.has(project) ? new Set([...c].filter((n) => n !== project)) : c));
  }, [props.selected, props.shellOn]);
  useEffect(() => {
    const el = reveal.current && body.current?.querySelector<HTMLElement>(".row.on");
    if (!el) return;
    revealIn(body.current!, el);
    reveal.current = false;
  });

  const { groups, folderOf, added, shellsOf, shellGroup, sleepersOf, groupNames } = groupAgents(office, agents, props.projects, order);
  // 터미널 탭을 고르면 그 터미널이 든 묶음을 펼친다
  useEffect(() => {
    const name = props.shellOn && shellGroup.get(props.shellOn);
    if (name) setClosed((c) => (c.has(name) ? new Set([...c].filter((n) => n !== name)) : c));
  }, [props.shellOn]);
  // 프로젝트 = 팀 (일 장부도 쓴다): 팀 이름은 묶음 머리의 말풍선에
  const teams = useTeams(groupNames);
  const teamOf = teamNames(groupNames, teams);

  /** 줄(또는 폴더)을 누른 채 4px 넘게 움직이면 끌기. 같은 묶음 안의 줄 사이, 또는 폴더 사이에만 놓을 수 있다. */
  const startDrag = (e: React.PointerEvent, what: Dragging["what"], key: string, group: string) => {
    if (e.button !== 0) return;
    const y0 = e.clientY;
    const x0 = e.clientX;
    let active = false;
    let target: Drop | null = null;
    const attr = what === "group" ? "data-group-key" : "data-drag-key";
    const move = (m: PointerEvent) => {
      if (!active) {
        if (Math.abs(m.clientY - y0) + Math.abs(m.clientX - x0) < 5) return;
        active = true;
        setDragging({ what, key, group });
        setMenu(null);
        setGroupMenu(null);
      }
      const el = (document.elementFromPoint(m.clientX, m.clientY) as Element | null)?.closest(`[${attr}]`);
      const k = el?.getAttribute(attr);
      const sameGroup = what === "group" || el?.getAttribute("data-drag-group") === group;
      if (!el || !k || k === key || !sameGroup) {
        target = null;
      } else {
        const r = el.getBoundingClientRect();
        target = { key: k, after: m.clientY > r.top + r.height / 2 };
      }
      setDrop(target);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!active) return;
      dragged.current = true;
      window.setTimeout(() => (dragged.current = false), 0);
      setDragging(null);
      setDrop(null);
      if (!target) return;
      const t = target;
      setOrder((o) => {
        const next =
          what === "group"
            ? { ...o, groups: moved(groupNames, key, t.key, t.after) }
            : {
                ...o,
                // 이 묶음의 지금 순서 전체를 남긴다 (나중에 생기는 에이전트는 그 뒤에 붙는다)
                agents: [
                  ...o.agents.filter((k) => !groups.get(group)!.some((a) => orderKey(a.lead) === k)),
                  ...moved(groups.get(group)!.map((a) => orderKey(a.lead)), key, t.key, t.after),
                ],
              };
        saveOrder(next);
        return next;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const dropClass = (key: string) => (drop?.key === key ? (drop.after ? " drop-after" : " drop-before") : "");
  // 모두 퇴근은 쉬는 에이전트만. 보고를 아직 안 본(안 읽음) 에이전트는 하나씩 보낸다.
  const sleepable = agents.map((a) => a.lead).filter((d) => d.can_sleep && d.status === "idle" && d.pane);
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
      {!props.bare && (
      <header className="pane-head">
        <span className="pane-title">에이전트</span>
        <span className="count">{agents.length}</span>
        <span className="grow" />
        {/* 퇴근 창 (2026-12-15 1안): 모두 퇴근과 퇴근 명부(깨우기)를 한 창에. 퇴근 명부는 목록 아래에 늘 펼쳐 두던 것을 뺐다 */}
        <IconButton
          label={
            leaving.length
              ? `퇴근시키는 중… ${leaving.length}명`
              : `퇴근${sleepable.length ? ` · 쉬는 에이전트 ${sleepable.length}명 (${mb(sleepableMb)})` : ""}${
                  office.sleepers.length ? ` · 퇴근한 에이전트 ${office.sleepers.length}명` : ""
                }`
          }
          className="sleep-open"
          onClick={(e) => props.onSleepMenu(e.currentTarget.getBoundingClientRect())}
          disabled={leaving.length > 0 || (sleepable.length === 0 && office.sleepers.length === 0)}
        >
          <Leave size={15} />
        </IconButton>
      </header>
      )}
      {/* 찾기 칸 · 「전체 · 나 필요 · 일하는 중」 거르기는 2026-12-16에 넣었다가 뺐다 (「필요없을 듯, 더 많이 쓰게 되면 고려」 · 「에이전트 찾기도 없애줘」) */}

      <div
        className="pane-body"
        ref={body}
        onScroll={() => {
          setMenu(null);
          setGroupMenu(null);
        }}
      >
        {groupNames.length === 0 && <p className="notice">에이전트가 없어요. 위의 + 로 새 에이전트를 띄우거나 프로젝트를 더해요</p>}

        {groupNames.map((name) => {
          const list = groups.get(name)!;
          const shells = shellsOf.get(name) ?? [];
          const sleepers = sleepersOf.get(name) ?? [];
          const open = !closed.has(name);
          const lifted = dragging?.what === "group" && dragging.key === name;
          // … 메뉴 = 알림 끄기 · 프로젝트 빼기. 터미널만 있는 묶음은 둘 다 없다
          const hasMenu =
            (notify && list.length > 0) || list.some((a) => a.lead.pane) || props.projects.some((r) => projectName(r) === name);
          return (
            <div key={name} className={`group${lifted ? " dragging" : ""}${dropClass(name)}`} data-group-key={name}>
              <div className="group-line">
                <button
                  type="button"
                  className="group-head"
                  onClick={() => !dragged.current && toggle(name)}
                  onPointerDown={(e) => startDrag(e, "group", name, name)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu(null);
                    if (hasMenu) setGroupMenu({ name, at: new DOMRect(e.clientX, e.clientY, 0, 0) });
                  }}
                  aria-expanded={open}
                  title={`${teamOf.get(name)} · ${folderOf.get(name) ?? name} · 끌어서 순서 바꾸기`}
                >
                  {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span className="group-name">{name}</span>
                  {!open && list.length > 0 && (
                    <span className="group-sum" aria-hidden="true">
                      {[...list]
                        .sort((x, y) => RANK[sumLook(x.lead)] - RANK[sumLook(y.lead)])
                        .slice(0, 4)
                        .map((a) => (
                          <i key={a.lead.id} className={`gs-${sumLook(a.lead)}`} />
                        ))}
                    </span>
                  )}
                  {!open && list.some((a) => a.lead.status === "blocked") && (
                    <i className="group-ask">{list.filter((a) => a.lead.status === "blocked").length}</i>
                  )}
                  {(list.length > 0 || (shells.length === 0 && sleepers.length === 0)) && <span className="count">{list.length}</span>}
                </button>
                <span className="group-acts">
                  {folderOf.has(name) && (
                    <button
                      type="button"
                      className="group-add"
                      data-add-menu
                      title={`${name}에서 새 에이전트·터미널`}
                      aria-label={`${name}에서 새 에이전트·터미널`}
                      onClick={(e) => props.onNewIn(folderOf.get(name)!, e.currentTarget.getBoundingClientRect())}
                    >
                      <Plus size={14} />
                    </button>
                  )}
                  {hasMenu && (
                    <button
                      type="button"
                      className={`group-add group-more${groupMenu?.name === name ? " open" : ""}`}
                      title="메뉴 (프로젝트 빼기)"
                      aria-label={`${name} 메뉴`}
                      aria-haspopup="menu"
                      aria-expanded={groupMenu?.name === name}
                      onClick={(e) => {
                        setMenu(null);
                        setGroupMenu(groupMenu?.name === name ? null : { name, at: e.currentTarget.getBoundingClientRect() });
                      }}
                    >
                      <More size={14} />
                    </button>
                  )}
                </span>
              </div>
              {open && list.length === 0 && shells.length === 0 && sleepers.length === 0 && added.has(name) && (
                <div className="group-body">
                  <p className="group-empty">
                    에이전트가 없어요 ·{" "}
                    <button
                      type="button"
                      data-add-menu
                      onClick={(e) => props.onNewIn(added.get(name)!, e.currentTarget.getBoundingClientRect())}
                    >
                      새로 띄우기
                    </button>{" "}
                    ·{" "}
                    <button type="button" onClick={() => props.onRemoveProject(added.get(name)!)} title="목록에서만 빼요. 폴더는 그대로예요">
                      목록에서 빼기
                    </button>
                  </p>
                </div>
              )}
              {open && (list.length > 0 || shells.length > 0 || sleepers.length > 0) && (
                <div className="group-body">
                  {list.map((a) => {
                    const key = orderKey(a.lead);
                    return (
                      <div
                        key={a.lead.id}
                        className={`agent-block${dragging?.key === key ? " dragging" : ""}${dropClass(key)}`}
                        data-drag-key={key}
                        data-drag-group={name}
                      >
                        <AgentRows
                          agent={a}
                          {...props}
                          menuFor={menu?.desk.id ?? null}
                          onMenu={setMenu}
                          onGrab={(e) => startDrag(e, "agent", key, name)}
                          dragged={dragged}
                        />
                      </div>
                    );
                  })}
                  {sleepers.map((s) => (
                    <SleeperRow
                      key={s.session}
                      s={s}
                      waking={props.waking}
                      error={props.errors[s.pane]}
                      onWake={props.onWake}
                      onEnd={props.onEndSleeper}
                    />
                  ))}
                  {shells.map((sh) => (
                    <ShellRow
                      key={sh.pane}
                      sh={sh}
                      folder={folderOf.get(name)}
                      on={props.shellOn === sh.pane}
                      onOpen={props.onOpenShell}
                      onEnd={props.onEnd}
                      ending={props.ending.includes(sh.pane)}
                      error={props.errors[sh.pane]}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {menu && <RowMenu {...props} desk={menu.desk} at={menu.at} onClose={() => setMenu(null)} />}
      {groupMenu && groups.has(groupMenu.name) && (
        <GroupMenu
          {...props}
          name={groupMenu.name}
          list={groups.get(groupMenu.name)!}
          root={props.projects.find((r) => projectName(r) === groupMenu.name)}
          at={groupMenu.at}
          onClose={() => setGroupMenu(null)}
        />
      )}
    </section>
  );
}


/**
 * 옆 패널을 접으면 도크 가운데에 서는 작은 동그라미 (2026-12-16 시안 2-e 고침). 처음엔 한 줄, 창 높이에 다 안 들어가면
 * 26px부터 18px까지 줄이고 그래도 넘치면 두 줄 (「처음부터 두 줄로 나오지 말고」, 크기 · 줄 수는 App이 정한다).
 * 목록과 같은 순서 · 같은 묶음이고, 묶음 사이는 가는 선. 링 색 = 상태, 허락 기다림 · 안 읽음은 모서리의 작은 점.
 * 이름 옆 상태 · 시간 글자는 없다 (「쉼 4분째 이런 거 필요없고」): 이름과 프로젝트는 올리면 말풍선으로.
 * 누르면 그 에이전트 탭, 두 번 누르면 고정 탭, 오른쪽 클릭은 목록 줄의 … 메뉴와 같다.
 */
export function AgentDots(props: PanelProps & { two?: boolean; size?: number }) {
  const { office, agents, selected } = props;
  const [order] = useOrder();
  const [menu, setMenu] = useState<{ desk: Desk; at: DOMRect } | null>(null);
  const { groups, shellsOf, groupNames } = groupAgents(office, agents, props.projects, order);
  const shown = groupNames.filter((n) => groups.get(n)!.length > 0 || (shellsOf.get(n)?.length ?? 0) > 0);
  const lead = selected?.split("/")[0] ?? null;
  // 고른 동그라미가 가려져 있으면 보이게 한 번 굴린다
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(".ad-dot.on");
    if (el) revealIn(box.current!, el);
  }, [selected, props.shellOn]);
  return (
    <div
      className="ad-dots"
      ref={box}
      role="list"
      aria-label="에이전트"
      onScroll={() => setMenu(null)}
      style={{ "--ds": `${props.size ?? 26}px` } as React.CSSProperties}
    >
      {shown.length === 0 && (
        <span className="ad-empty" title="에이전트가 없어요">
          0
        </span>
      )}
      {shown.map((name, i) => (
        <div key={name} className="ad-group" role="group" aria-label={name}>
          {i > 0 && <span className="ad-sep" aria-hidden="true" />}
          <div className={`ad-grid${props.two ? " two" : ""}`}>
            {groups.get(name)!.map((a) => (
              <Dot
                key={a.lead.id}
                size={props.size ?? 26}
                agent={a}
                group={name}
                on={lead === a.lead.id}
                onSelect={props.onSelect}
                onMenu={(at) => a.lead.pane && setMenu({ desk: a.lead, at })}
              />
            ))}
            {(shellsOf.get(name) ?? []).map((sh) => {
              const what = sh.program ? `${sh.program} 도는 중` : sh.left_by ? `${kindLabel(sh.left_by)}가 끝나고 남은 터미널` : "터미널";
              return (
                <button
                  key={sh.pane}
                  type="button"
                  role="listitem"
                  className={`ad-dot ad-shell${sh.program ? " ad-run" : ""}${props.shellOn === sh.pane ? " on" : ""}`}
                  title={`${what} · ${name}`}
                  aria-label={`${what} · ${name}`}
                  onClick={() => props.onOpenShell(sh)}
                >
                  <Terminal size={12} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {menu && <RowMenu {...props} desk={menu.desk} at={menu.at} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** 접은 도크의 동그라미 하나. 허락 · 안 읽음은 바깥 모서리의 작은 점 (2026-12-16 「완료 닷이 너무 커서 아이콘을 가려」) */
function Dot(props: { agent: Agent; size: number; group: string; on: boolean; onSelect: (id: string, pin: boolean) => void; onMenu: (at: DOMRect) => void }) {
  const d = props.agent.lead;
  const say = useSpeech(d.id);
  const team = props.agent.helpers.length ? ` · 팀원 ${props.agent.helpers.length}` : "";
  return (
    <button
      type="button"
      role="listitem"
      className={`ad-dot ${d.status}${inBackground(d) ? " bg" : ""}${props.on ? " on" : ""}`}
      data-chat-id={d.id}
      title={say ? `${d.title}: “${say}”` : `${d.title} · ${props.group}${team}${inBackground(d) ? ` · ${deskStatusText(d)}` : ""}`}
      aria-label={`${d.title} · ${props.group} · ${deskStatusText(d)}${team}`}
      onClick={() => props.onSelect(d.id, false)}
      onDoubleClick={() => props.onSelect(d.id, true)}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onMenu(new DOMRect(e.clientX, e.clientY, 0, 0));
      }}
    >
      <KindMark kind={d.kind} size={Math.round(props.size / 2)} />
      {/* 말하는 동안은 상태 점 자리에 작은 말풍선이 잠깐 (2026-12-16 「말풍선이 점 위로 나와서 이상한데 점 대체해서 잠깐」) */}
      {say ? <i className="ad-say" /> : (d.status === "blocked" || d.status === "done") && <i className={`ad-bd ${d.status}`} />}
    </button>
  );
}

/** 셸 자리 이름: 폴더 이름 (홈이면 ~) */
export const shellName = (cwd: string) => (/^\/Users\/[^/]+\/?$/.test(cwd) ? "~" : (cwd.split("/").filter(Boolean).pop() ?? "/"));

/**
 * 키퍼의 셸 자리 하나. 그 셸이 있는 프로젝트 묶음의 에이전트 아래에 한 줄로 (2026-12-15 1안, 전에는 목록 맨 아래 「터미널」 묶음).
 * 폴더는 묶음 이름과 겹치니 줄에는 도는 프로그램을, 프로젝트 폴더보다 안쪽이면 그 폴더를 흐리게 붙인다.
 * 누르면 탭으로 열고, 탭을 닫아도 셸은 계속 돈다. 끄기 단추는 안에서 프로그램(서버, 빌드 …)이 돌고 있으면 한 번 더 묻는다.
 */
function ShellRow(props: {
  sh: Shell;
  /** 이 줄이 든 묶음의 프로젝트 폴더 */
  folder?: string;
  on: boolean;
  onOpen: (s: Shell) => void;
  onEnd: (pane: string) => void;
  ending: boolean;
  error?: string;
}) {
  const { sh, folder } = props;
  const [asking, setAsking] = useState(false);
  const what = sh.program ? `${sh.program} 도는 중` : sh.left_by ? `${kindLabel(sh.left_by)}가 끝나고 남은 터미널` : "터미널";
  const f = folder?.replace(/\/$/, "");
  const inner = f && sh.cwd.startsWith(f + "/") ? sh.cwd.slice(f.length + 1) : null;
  return (
    <>
      <div className={`row-wrap${props.on ? " on" : ""}`}>
        <button
          type="button"
          className={`row t-shell${props.on ? " on" : ""}`}
          onClick={() => props.onOpen(sh)}
          title={`${sh.cwd} · ${what}${sh.mem_mb != null ? ` · ${mb(sh.mem_mb)}` : ""}. Skein을 꺼도 계속 돌아요`}
        >
          <span className={`t-shell-mark${sh.program ? " on" : ""}`}>
            <Terminal size={13} />
          </span>
          <span className="row-title">{what}</span>
          {inner && <span className="t-shell-dir">{inner}</span>}
          {props.ending && <span className="row-note">끄는 중…</span>}
        </button>
        <button
          type="button"
          className="row-more"
          title="터미널 끄기"
          aria-label={`${shellName(sh.cwd)} ${what} 끄기`}
          onClick={() => (sh.program ? setAsking(true) : props.onEnd(sh.pane))}
        >
          <Power size={14} />
        </button>
      </div>
      {asking && (
        <div className="confirm" role="group" aria-label="터미널 끄기 확인">
          <span>
            지금 <b>{sh.program}</b> 도는 중이에요. 터미널을 끄면 같이 꺼져요.
          </span>
          <span className="confirm-btns">
            <button
              type="button"
              className="pill danger"
              autoFocus
              onClick={() => {
                setAsking(false);
                props.onEnd(sh.pane);
              }}
            >
              <Power size={13} /> 끄기
            </button>
            <button type="button" className="pill" onClick={() => setAsking(false)}>
              그만두기
            </button>
          </span>
        </div>
      )}
      {props.error && <p className="row-err">{props.error}</p>}
    </>
  );
}

/**
 * 퇴근한 에이전트 한 줄 (2026-12-17 화면 점검 P3 「퇴근한 에이전트를 목록 안에」): 그 프로젝트 묶음의 에이전트 아래에 흐리게.
 * 마우스를 올리면 줄 끝에 깨우기 (같은 대화로 같은 자리에 다시). 줄 자체는 누를 것이 없다 (열 화면이 없다).
 * 상태 줄의 퇴근 창(모두 퇴근 · 명부)은 그대로 둔다
 */
function SleeperRow(props: {
  s: Sleeper;
  waking: string | null;
  error?: string;
  onWake: (s: Sleeper) => void;
  onEnd: (s: Sleeper) => void;
}) {
  const { s } = props;
  const busy = props.waking === s.pane;
  // … 메뉴 (2026-12-17 「퇴근한거는 깨우기밖에 없는데 종료도 … 다른 것처럼 … 메뉴로」): 에이전트 줄처럼 … 단추 · 오른쪽 클릭
  const [menu, setMenu] = useState<DOMRect | null>(null);
  return (
    <>
      <div className={`row-wrap${busy ? " waking" : ""}`}>
        <div
          className="row sleeping"
          title={`${s.title} · ${kindLabel(s.kind)} · 퇴근함 · ${ago(s.slept_at * 1000)} · ${mb(s.saved_mb)} 아낌`}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!busy) setMenu(new DOMRect(e.clientX, e.clientY, 0, 0));
          }}
        >
          <RowMark kind={s.kind} status="sleeping" />
          <span className="row-main">
            <span className="row-title">{s.title}</span>
          </span>
          {busy && <Spinner size={12} />}
        </div>
        {!busy && (
          <button
            type="button"
            className={`row-more${menu ? " open" : ""}`}
            title="메뉴"
            aria-label={`${s.title} 메뉴`}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}
          >
            <More size={15} />
          </button>
        )}
      </div>
      {menu && (
        <SleeperMenu s={s} at={menu} waking={props.waking} onWake={props.onWake} onEnd={props.onEnd} onClose={() => setMenu(null)} />
      )}
      {props.error && <p className="row-err">{props.error}</p>}
    </>
  );
}

type RowsProps = PanelProps & {
  agent: Agent;
  menuFor: string | null;
  onMenu: (m: { desk: Desk; at: DOMRect } | null) => void;
  /** 줄을 누르기 시작했다 (끌기일 수도 있다) */
  onGrab?: (e: React.PointerEvent) => void;
  /** 방금 끌기를 끝냈으면 true: 이어지는 click을 무시한다 */
  dragged?: { current: boolean };
};

function AgentRows(props: RowsProps) {
  const { agent, selected, onSelect, errors, ending, onGrab, dragged } = props;
  const { lead, helpers } = agent;
  const say = useSpeech(lead.id);
  const pane = lead.pane;
  const open = (id: string, pin: boolean) => !dragged?.current && onSelect(id, pin);
  return (
    <>
      <div className={`row-wrap${selected === lead.id ? " on" : ""}`}>
        <button
          type="button"
          className={`row ${lead.status}${selected === lead.id ? " on" : ""}`}
          onClick={() => open(lead.id, false)}
          onDoubleClick={() => open(lead.id, true)}
          onPointerDown={onGrab}
          data-chat-id={lead.id}
          title={`${lead.title} · ${kindLabel(lead.kind)} · ${deskStatusText(lead)}${lead.mem_mb != null ? ` · ${mb(lead.mem_mb)}` : ""}`}
        >
          <RowMark kind={lead.kind} status={lead.status} bg={inBackground(lead)} />
          <span className="row-main">
            {say ? (
              <span className="row-say" key={say}>
                {say}
              </span>
            ) : (
              <span className="row-title">{lead.title}</span>
            )}
          </span>
          {pane && ending.includes(pane) && <span className="row-note">종료하는 중…</span>}
        </button>
        {pane && <MoreButton {...props} desk={lead} />}
      </div>
      {pane && errors[pane] && <p className="row-err">{errors[pane]}</p>}
      {helpers.length > 0 && (
        <div className="helpers">
          {helpers.map((h) => (
            <div key={h.id} className={`row-wrap${selected === h.id ? " on" : ""}`}>
              <button
                type="button"
                className={`row helper ${h.status}${selected === h.id ? " on" : ""}`}
                onClick={() => open(h.id, false)}
                onDoubleClick={() => open(h.id, true)}
                title={`${h.title} · 팀원 · ${STATUS_TEXT[h.status]}`}
              >
                <StatusIcon status={h.status} small />
                <span className="row-main">
                  <span className="row-title">{h.title}</span>
                </span>
              </button>
            </div>
          ))}
        </div>
      )}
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

/** 메뉴를 `at` 아래에 열고 (화면 아래가 모자라면 위로), 바깥을 누르거나 Esc면 닫는다. `opener`는 다시 누르면 단추가 닫는 그 단추 */
export function useMenuBox(at: DOMRect, opener: string, onClose: () => void, deps: unknown[]) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    const w = box.current?.offsetWidth ?? 0;
    const top = at.bottom + 4 + h > window.innerHeight - 8 ? at.top - 4 - h : at.bottom + 4;
    // 단추면 단추 오른쪽 끝에 맞추고, 오른쪽 클릭한 자리(폭 0)면 그 자리에서 오른쪽으로 편다
    const left = at.width ? at.right - w : at.left;
    setPos({ top, left: Math.max(8, Math.min(left, window.innerWidth - w - 8)) });
  }, [at, ...deps]);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if ((e.target as Element).closest?.(opener)) return;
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
  return { box, pos };
}

/**
 * 프로젝트 줄의 … 메뉴 (오른쪽 클릭도). 프로젝트 빼기: 목록에서만 빼고 폴더는 그대로다.
 * 에이전트가 일하는 폴더는 더하지 않아도 보이니, 그 에이전트를 퇴근시키거나 종료해야 목록에서 빠진다. 그래서 한 번 더 묻는다
 * (2026-12-10 「프로젝트 제거하는 방법도 있으면 좋겠어」).
 * 새 에이전트·터미널은 2026-12-15에 뺐다 (「… 메뉴에서 새 에이전트 터미널 안나오게」): 줄에 마우스를 올리면 뜨는 + 가 같은 일을 한다
 */
function GroupMenu(
  props: PanelProps & { name: string; list: Agent[]; root?: string; at: DOMRect; onClose: () => void },
) {
  const { name, list, root, at, onClose } = props;
  const [asking, setAsking] = useState(false);
  const { notify, notifyMuted } = useSettings();
  const muted = notifyMuted.includes(name);
  const { box, pos } = useMenuBox(at, ".group-more.open", onClose, [asking]);
  const leads = list.map((a) => a.lead).filter((d) => d.pane);
  const panes = leads.map((d) => d.pane!);
  const busy = leads.filter((d) => d.status === "working" || d.status === "blocked").length;
  // 모두 퇴근할 수 있을 때만 퇴근으로 뺀다 (쉬는 Claude, 팀원이 일하지 않을 때)
  const canSleep = leads.length > 0 && leads.every((d) => d.can_sleep) && props.leaving.length === 0;
  const remove = (how: "list" | "sleep" | "end") => () => {
    onClose();
    if (root) props.onRemoveProject(root);
    if (how === "sleep") props.onSleep(panes);
    if (how === "end") panes.forEach(props.onEnd);
  };
  return (
    <div className="menu" role="menu" ref={box} style={pos} aria-label={`${name} 메뉴`}>
      {asking ? (
        <div className="menu-ask">
          <b>{name} 빼기</b>
          <span>
            여기서 에이전트 {leads.length}명이 일해요{busy ? ` (지금 일하는 중 ${busy}명)` : ""}. 에이전트를 끝내야 목록에서 빠져요. 폴더는
            그대로예요.
            {canSleep && " 퇴근시키면 나중에 퇴근 명부에서 같은 대화로 깨울 수 있어요."}
          </span>
          <span className="confirm-btns">
            {canSleep && (
              <button type="button" className="pill dark" onClick={remove("sleep")} autoFocus>
                <Leave size={13} /> 퇴근하고 빼기
              </button>
            )}
            <button type="button" className="pill danger" onClick={remove("end")} autoFocus={!canSleep}>
              <Power size={13} /> 종료하고 빼기
            </button>
            <button type="button" className="pill" onClick={onClose}>
              그만두기
            </button>
          </span>
        </div>
      ) : (
        <>
          {notify && list.length > 0 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                setSettings({ notifyMuted: muted ? notifyMuted.filter((n) => n !== name) : [...notifyMuted, name] });
              }}
              title="Skein 창이 뒤에 있을 때 이 프로젝트의 에이전트가 허락을 기다리거나 일을 끝내면 맥 알림으로 알려요"
            >
              {muted ? <Bell size={14} /> : <BellOff size={14} />} {muted ? "알림 다시 켜기" : "이 프로젝트 알림 끄기"}
            </button>
          )}
          {/* 터미널만 있는 묶음(더한 프로젝트도, 에이전트도 없음)은 뺄 것이 없다: 터미널을 끄면 사라진다 */}
          {notify && list.length > 0 && (root || leads.length > 0) && <hr />}
          {!root && leads.length === 0 ? null : leads.length === 0 ? (
            <button type="button" role="menuitem" className="danger" onClick={remove("list")} title="목록에서만 빼요. 폴더는 그대로예요">
              <Trash size={14} /> 프로젝트 빼기
            </button>
          ) : (
            <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)} title="여기서 일하는 에이전트도 끝내야 빠져요">
              <Trash size={14} /> 프로젝트 빼기…
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** … 메뉴. 종료는 되돌릴 수 없으니 한 번 더 묻는다. */
/** 퇴근한 줄의 … 메뉴: 깨우기 · 에이전트 종료 (퇴근 명부에서 빼기 = 다시 깨울 수 없다, 메뉴 안에서 한 번 더 묻는다) */
function SleeperMenu(props: {
  s: Sleeper;
  at: DOMRect;
  waking: string | null;
  onWake: (s: Sleeper) => void;
  onEnd: (s: Sleeper) => void;
  onClose: () => void;
}) {
  const { s, at, onClose } = props;
  const [asking, setAsking] = useState(false);
  const { box, pos } = useMenuBox(at, ".row-more.open", onClose, [asking]);
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  return (
    <div className="menu" role="menu" ref={box} style={pos} aria-label={`${s.title} 메뉴`}>
      {asking ? (
        <div className="menu-ask">
          <b>{s.title}</b>
          <span>
            퇴근 명부에서 빼요. 대화는 나중에 <code>claude --resume</code>으로 다시 열 수 있어요.
          </span>
          <span className="confirm-btns">
            <button type="button" className="pill danger" onClick={run(() => props.onEnd(s))} autoFocus>
              <Power size={13} /> 종료
            </button>
            <button type="button" className="pill" onClick={onClose}>
              그만두기
            </button>
          </span>
        </div>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            disabled={props.waking !== null}
            onClick={run(() => props.onWake(s))}
            title="같은 대화로 같은 자리에 다시 열어요"
          >
            <Alarm size={14} /> 깨우기
          </button>
          <hr />
          <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)}>
            <Power size={14} /> 에이전트 종료
          </button>
        </>
      )}
    </div>
  );
}

function RowMenu(props: PanelProps & { desk: Desk; at: DOMRect; onClose: () => void }) {
  const { desk, at, onClose, leaving } = props;
  const [asking, setAsking] = useState(false);
  // 같은 … 단추를 다시 누르면 단추가 닫는다
  const { box, pos } = useMenuBox(at, ".row-more.open", onClose, [asking]);
  const pane = desk.pane!;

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
            {desk.status === "working" || desk.status === "blocked" ? "하던 일을 멈추고 나가요." : "에이전트를 끝내요."} 자리도
            같이 닫혀요. 대화는 나중에 <code>claude --resume</code>으로 다시 열 수 있어요.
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
          {/* 구분선은 위에 보기가 있을 때만 (2026-12-17 「이렇게 하나만 있으면 구분선 없애줘」) */}
          {desk.can_sleep && (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={leaving.length > 0}
                onClick={run(() => props.onSleep([pane]))}
                title="Ctrl+C로 닫고, 퇴근 목록에서 같은 대화로 다시 깨울 수 있어요"
              >
                <Leave size={14} /> 퇴근시키기
              </button>
              <hr />
            </>
          )}
          <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)}>
            <Power size={14} /> 에이전트 종료
          </button>
        </>
      )}
    </div>
  );
}

/**
 * 퇴근 창 (2026-12-15 「에이전트에 터미널, 퇴근한 봇들도 있는데 보기가 불편」 → 1안): 쉬는 에이전트 모두 퇴근 + 퇴근 명부(깨우기).
 * 퇴근 명부는 목록 아래에 늘 펼쳐 두던 묶음이었는데, 깨우기는 가끔이라 에이전트 패널 머리의 퇴근 단추와 상태 줄의 「퇴근 N」에서 여는 창으로 옮겼다.
 * 창을 연 것이 첫 누름이라 「모두 퇴근」은 다시 묻지 않는다. 깨우는 동안은 창을 그대로 두고, 깨어난 에이전트는 명부에서 빠진다
 */
export function SleepMenu(props: {
  office: Office;
  agents: Agent[];
  at: DOMRect;
  leaving: string[];
  waking: string | null;
  errors: Record<string, string>;
  onSleep: (panes: string[]) => void;
  onWake: (s: Sleeper) => void;
  onClose: () => void;
}) {
  const { office, at, onClose } = props;
  const sleepers = office.sleepers;
  const sleepable = props.agents.map((a) => a.lead).filter((d) => d.can_sleep && d.status === "idle" && d.pane);
  const sleepableMb = sleepable.reduce((n, d) => n + (d.mem_mb ?? 0), 0);
  // 여는 단추(패널 머리 · 상태 줄)를 다시 누르면 그 단추가 닫는다
  const { box, pos } = useMenuBox(at, ".sleep-open", onClose, [sleepers.length, sleepable.length]);
  return (
    <div className="menu sl-menu" role="menu" ref={box} style={pos} aria-label="퇴근">
      {props.leaving.length > 0 ? (
        <p className="menu-note">퇴근시키는 중… {props.leaving.length}명</p>
      ) : sleepable.length > 0 ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => props.onSleep(sleepable.map((d) => d.pane!))}
          title="쉬는 Claude를 Ctrl+C로 닫아요. 아래 명부에서 같은 대화로 다시 깨울 수 있어요. 안 읽은 보고가 있는 에이전트는 빼요"
        >
          <Leave size={14} /> 쉬는 에이전트 {sleepable.length}명 모두 퇴근
          <span className="menu-off">{mb(sleepableMb)} 아낌</span>
        </button>
      ) : (
        <p className="menu-note">퇴근시킬 쉬는 에이전트가 없어요</p>
      )}
      <hr />
      <p className="menu-note">퇴근 명부{sleepers.length ? ` ${sleepers.length}` : ""} · 같은 대화로 깨워요</p>
      {sleepers.length === 0 && <p className="sl-empty">퇴근한 에이전트가 없어요</p>}
      <div className="sl-list">
        {sleepers.map((s) => (
          <div key={s.session} className="sl-row" title={`${kindLabel(s.kind)} · ${s.project} · 퇴근함`}>
            <KindMark kind={s.kind} size={14} />
            <span className="sl-main">
              <span className="sl-title">{s.title}</span>
              <span className="sl-sub">
                {s.project} · {ago(s.slept_at * 1000)} · {mb(s.saved_mb)} 아낌
              </span>
              {props.errors[s.pane] && <span className="err">{props.errors[s.pane]}</span>}
            </span>
            <button
              type="button"
              className="pill sl-wake"
              onClick={() => props.onWake(s)}
              disabled={props.waking !== null}
              title="같은 대화로 다시 열어요"
            >
              {props.waking === s.pane ? (
                <>
                  <Spinner size={12} /> 깨우는 중
                </>
              ) : (
                <>
                  <Alarm size={13} /> 깨우기
                </>
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
