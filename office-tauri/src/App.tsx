// 화면 뼈대 (편집기 바탕): 왼쪽 끝 아이콘 줄, 옆 패널(에이전트 목록 | 파일), 가운데 탭(파일 · 에이전트 대화창 · 깃 그래프),
// 아래 상태 줄. 편집기(CodeMirror)는 파일을 처음 열 때만 불러온다.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import AgentTab from "./AgentTab";
import logoUrl from "./assets/logo-128.png";
import logoDarkUrl from "./assets/logo-dark-128.png";
import wordmarkUrl from "./assets/wordmark.svg";
import wordmarkDarkUrl from "./assets/wordmark-dark.svg";
import { KindMark } from "./agentNode";
import { AccountButton } from "./accounts";
import { AgentDots, AgentsPanel, agentsOf, allDesks, isKeep, Loading, mb, resetAgentOrder, shellName, SleepMenu, useMenuBox, useShowBusy } from "./agents";
import { call, listenTo } from "./bridge";
import type { WorkspaceHandle } from "./editor/Workspace";
import { FileTypeIcon } from "./fileIcons";
import { base, FilesPanel, QuickOpen } from "./files";
import { SearchPanel } from "./search";
import GitGraph from "./GitGraph";
import { AddProjectDialog } from "./github";
import { getSettings, launchArgs, setSettings, useSettings } from "./settings";
import SettingsView, { showSettingsSection } from "./SettingsView";
import { hint, isRecording, which, type ShortcutId } from "./shortcuts";
import { Start } from "./Start";
import { dropFolder, onDrop, overTerminal } from "./drops";
import { allowText, lastLine, listOrder, needQueue, type Need } from "./need";
import { agentName, commandWord, menuAgents, useCatalog } from "./agentKinds";
import { AgentSetup } from "./AgentSetup";
import { Splitter, useStoredSize } from "./split";
import { alwaysMove, reducedMotion, setFps, setMotion, stopMotion } from "./ticker";
import { Tips } from "./tips";
import { Slide } from "./slide";
import { Chatter } from "./chatter";
import type { AskTo } from "./Ledger";
import {
  Bot,
  Branch,
  Chip,
  Close,
  CloseAll,
  CloseLeft,
  CloseOthers,
  CloseRight,
  Copy,
  Files,
  Gear,
  GitGraph as GitIcon,
  Ledger as LedgerIcon,
  PanelLeft,
  Pin,
  Plus,
  Power,
  Reopen,
  Terminal,
  TextSearch,
  Leave,
} from "./icons";
import { DiskItem } from "./disk";
import type { Activity, Agent, FileFlags, FileRef, LedgerItem, LedgerTalk, Office, OpenRequest, Outcome, Project, Sleeper, Tab } from "./types";
/** 일 장부 (실험실, `labLedger`): 켜고 열 때만 불러온다 */
const LedgerView = lazy(() => import("./Ledger").then((m) => ({ default: m.LedgerView })));

type Theme = "light" | "dark";
type View = "agents" | "files" | "search";

const Workspace = lazy(() => import("./editor/Workspace"));
const AgentTerminal = lazy(() => import("./AgentTerminal"));

const query = new URLSearchParams(location.search);

/** 허락·끝남이 몰려오면 이만큼 모았다가 알림 하나로 */
const ALERT_GATHER_MS = 1200;

function saved<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const asked = query.get(key.replace("ggl.", ""));
  if (asked && (allowed as readonly string[]).includes(asked)) return asked as T;
  try {
    const v = localStorage.getItem(key);
    if (v && (allowed as readonly string[]).includes(v)) return v as T;
  } catch {
    // 저장소를 못 쓰는 창이면 기본값
  }
  return fallback;
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 다음에 열 때 기본값일 뿐
  }
}

/** 사용자가 + 로 더한 프로젝트 (깃 그래프·파일 목록에서 고를 수 있다). 에이전트가 일하는 곳은 따로 저절로 들어간다. */
function savedProjects(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem("ggl.projects") ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function savedRoot(): string | null {
  if (query.get("root")) return query.get("root");
  try {
    return localStorage.getItem("ggl.root");
  } catch {
    return null;
  }
}

/** 마지막으로 연 깃 그래프 저장소 (파일 목록이 노트 폴더일 때 깃 그래프는 이 저장소로 연다) */
function savedLastGit(): string | null {
  try {
    return localStorage.getItem("ggl.lastGit");
  } catch {
    return null;
  }
}

const fileKey = (f: FileRef) => `${f.root}/${f.path}${f.rev ? `@${f.rev}` : ""}`;

function tabTitle(t: Tab): string {
  if (t.kind === "file") return base(t.file.path) + (t.file.rev ? ` @${t.file.rev.slice(0, 7)}` : "");
  if (t.kind === "agent") return t.title;
  if (t.kind === "term") return t.title;
  if (t.kind === "settings") return "설정";
  if (t.kind === "ledger") return "일 장부";
  return `깃 그래프 · ${base(t.root)}`;
}

/** 활동이 자주 바뀌는 에이전트: 일하거나 나를 기다리거나 팀원이 일한다 */
const lively = (a: Agent) =>
  a.lead.status === "working" || a.lead.status === "blocked" || a.lead.status === "quiet" || a.helpers.some((h) => h.status === "working");
const stateOf = (a: Agent) => `${a.lead.status}:${a.helpers.map((h) => h.status).join()}`;

/**
 * 보고 있는 에이전트의 활동을 읽는다 (Rust가 새로 붙은 줄만 읽는다). 보는 에이전트가 바뀌면 모두, 상태가 바뀌면 그 에이전트만,
 * 일하는 동안은 2초마다, 쉬는데 뒤에서 도는 일(하청)이 있으면 그 일이 끝났는지 10초마다.
 */
function useActivities(watch: string[], agents: Agent[]): Record<string, Activity> {
  const [found, setFound] = useState<Record<string, Activity>>({});
  const mounted = useRef(true);
  useEffect(() => {
    // 개발 빌드의 StrictMode는 효과를 껐다 다시 켠다
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  /** 에이전트마다 마지막으로 읽을 때의 상태, 그때 본 에이전트들, 마지막으로 받은 활동(글) */
  const read = useRef(new Map<string, string>());
  const ids = useRef("");
  const last = useRef(new Map<string, string>());
  const watched = watch.map((id) => agents.find((a) => a.lead.id === id)).filter((a): a is Agent => !!a);
  const hired = (a: Agent) => (found[a.lead.id]?.background?.length ?? 0) > 0;
  const key = watched.map((a) => `${a.lead.id}:${stateOf(a)}:${hired(a) ? "b" : ""}`).join("|");
  useEffect(() => {
    const load = (list: Agent[]) => {
      for (const a of list) {
        read.current.set(a.lead.id, stateOf(a));
        call<Activity>("agent_activity", { pane: a.lead.id })
          .then((act) => {
            // 그대로면 다시 그리지 않는다 (쉬는 에이전트를 10초마다 다시 읽을 때)
            if (!mounted.current) return;
            const text = JSON.stringify(act);
            if (text !== last.current.get(a.lead.id)) {
              last.current.set(a.lead.id, text);
              setFound((f) => ({ ...f, [a.lead.id]: act }));
            }
          })
          .catch(() => {});
      }
    };
    const now = watched.map((a) => a.lead.id).join();
    load(now === ids.current ? watched.filter((a) => read.current.get(a.lead.id) !== stateOf(a)) : watched);
    ids.current = now;
    const busy = watched.filter(lively);
    const hiring = watched.filter((a) => !lively(a) && hired(a));
    // 창이 가려져 있으면 건너뛴다
    const timers = [
      busy.length ? window.setInterval(() => document.hidden || load(busy), 2000) : undefined,
      hiring.length ? window.setInterval(() => document.hidden || load(hiring), 10_000) : undefined,
    ];
    return () => timers.forEach((t) => window.clearInterval(t));
  }, [key]);
  return found;
}

export default function App() {
  const [office, setOffice] = useState<Office | null>(null);
  const [theme, setTheme] = useState<Theme>(() => saved("ggl.theme", ["light", "dark"] as const, "light"));
  const [view, setView] = useState<View | null>(() => saved("ggl.view", ["agents", "files", "search"] as const, "agents"));
  const [selected, setSelected] = useState<string | null>(query.get("pick"));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  /**
   * 대화창에 포커스를 보내 달라는 부탁 수. 사람이 에이전트·터미널 탭을 열 때(옆 패널 · 접은 도크 · 탭 줄을 누르거나 + 로 새로 띄울 때)
   * 하나 늘리면 그 대화창이 입력칸에 포커스를 준다 (2026-12-10 「탭 클릭하고 터미널 또 클릭해야함」, `AgentTerminal`의 `focusKey`)
   */
  const [termFocus, setTermFocus] = useState(0);
  const focusTerm = () => setTermFocus((n) => n + 1);
  const [flags, setFlags] = useState<Record<string, FileFlags>>({});
  const [request, setRequest] = useState<OpenRequest | null>(null);
  const [editorWanted, setEditorWanted] = useState(false);
  const [root, setRootState] = useState<string | null>(savedRoot);
  const [roots, setRoots] = useState<string[]>([]);
  const [projects, setProjects] = useState<string[]>(savedProjects);
  /** git 저장소가 아닌 프로젝트 (노트 폴더, 2026-12-17): 깃 그래프 대신 파일 목록을 열고 새 파일은 .md로.
   * 늦게 부르는 곳(프로젝트 추가 뒤 `openGit`)에서도 읽게 ref로도 쥔다 */
  const [noteRoots, setNoteRoots] = useState<Set<string>>(() => new Set());
  const noteRootsRef = useRef(noteRoots);
  const markNote = (r: string, yes: boolean) => {
    if (noteRootsRef.current.has(r) === yes) return;
    const next = new Set(noteRootsRef.current);
    if (yes) next.add(r);
    else next.delete(r);
    noteRootsRef.current = next;
    setNoteRoots(next);
  };
  /** 늦게 부르는 곳(rootOf)에서 지금 프로젝트 목록을 읽게 */
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  /** 고를 수 있는 저장소: 에이전트가 일하는 곳 + 더한 프로젝트 */
  const allRoots = [...new Set([...roots, ...projects])];
  const [files, setFiles] = useState<string[] | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  /** ⌘P 창: null이면 닫힘, 글이면 처음 검색어 (보통 "") */
  const [quick, setQuick] = useState<string | null>(null);
  /** 퇴근 창 (모두 퇴근 · 퇴근 명부)을 연 단추 자리. 에이전트 패널 머리의 퇴근 단추와 상태 줄의 「퇴근 N」이 같이 쓴다 */
  const [sleepMenu, setSleepMenu] = useState<DOMRect | null>(null);
  const toggleSleepMenu = (at: DOMRect) => setSleepMenu((m) => (m ? null : at));
  /** 파일 내용 찾기 패널에 보내는 부탁: `n`이 늘면 찾을 글 칸에 포커스, `seed`가 있으면 그 글로 (편집기에서 고른 글) */
  const [searchAsk, setSearchAsk] = useState<{ n: number; seed: string | null }>({ n: 0, seed: null });
  const [recent, setRecent] = useState<string[]>([]);
  /** 바뀌면 파일 표시와 깃 그래프를 다시 읽는다 */
  const [stamp, setStamp] = useState(0);
  /** 옆 패널 너비 (끌어서 바꾼다) */
  const side = useStoredSize("ggl.sideWidth", 300, 220, () => Math.max(260, Math.min(720, window.innerWidth - 520)));
  const [leaving, setLeaving] = useState<string[]>([]);
  /** 종료하는 중인 자리들 */
  const [ending, setEnding] = useState<string[]>([]);
  const [waking, setWaking] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  /** 탭 줄 + 메뉴가 열렸다 (단추 자리) */
  const [addMenu, setAddMenu] = useState<DOMRect | null>(null);
  /** 탭 오른쪽 클릭 메뉴를 연 탭과 누른 자리 */
  const [tabMenu, setTabMenu] = useState<{ key: string; at: DOMRect } | null>(null);
  /** 고정한 탭 (탭 메뉴 「탭 고정」, 2026-12-17): 탭 줄 맨 앞에 모이고 여러 탭 닫기(다른 · 왼쪽 · 오른쪽 · 전부)에서 빠진다.
   *  닫기 · ⌘W로 하나씩은 닫힌다. 탭처럼 앱을 끄면 잊는다 */
  const [pinned, setPinned] = useState<Set<string>>(() => new Set());
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  /** 닫은 탭 (⇧⌘T · 탭 메뉴 「닫은 탭 다시 열기」, 새것이 끝, 20개까지): 그 탭, 있던 자리, 고정이었나, 파일이면 커서 줄 */
  const closedTabs = useRef<{ tab: Tab; at: number; pinned: boolean; line?: number }[]>([]);
  /** 닫기 직전에 읽어 둔 파일 탭의 커서 줄 (편집기가 탭을 지운 뒤에 `removeTab`이 불려서 미리 읽는다) */
  const closingLine = useRef(new Map<string, number>());
  /** 프로젝트 추가 창 (아이콘 줄 + : 폴더 / GitHub 고르기, 설정의 「GitHub에서…」는 목록부터).
   * `then` = 더한 저장소를 열 곳 (파일 패널을 보고 있었으면 그 저장소로) */
  const [adding, setAdding] = useState<{ step: "choose" | "github"; then?: (r: string) => void; initial?: string } | null>(null);
  /** 일 장부의 손댈 것 수 (아이콘 줄 배지, Rust가 10분마다 다시 센다) */
  const [ledgerNeed, setLedgerNeed] = useState(0);
  useEffect(() => {
    const off = listenTo<number>("ledger-need", setLedgerNeed);
    return () => void off.then((f) => f());
  }, []);
  /** 깃 그래프 비교 칸의 AI 단추: 그 에이전트 대화창 입력칸에 붙일 글 */
  const [paste, setPaste] = useState<{ id: string; text: string; n: number } | null>(null);
  /** 에이전트 목록의 프로젝트 + 로 연 메뉴면 그 폴더에서 띄운다 (탭 줄 + 는 null = 보고 있는 곳) */
  const [addFolder, setAddFolder] = useState<string | null>(null);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const ws = useRef<WorkspaceHandle>(null);
  /** 탭 줄 + 단추 (⌘T가 그 자리에 메뉴를 연다) */
  const addButton = useRef<HTMLButtonElement>(null);
  const tabsRef = useRef<Tab[]>([]);
  tabsRef.current = tabs;
  /** 에이전트마다 지난번 상태 (어느 에이전트가 바뀌었는지 보려고) */
  const lastStatus = useRef(new Map<string, string>());
  /** 알릴 에이전트 (잠깐 모았다가 한 번에), 모으는 타이머, 알리는 함수 (그때의 목록·설정으로) */
  const alerts = useRef(new Set<string>());
  const alertTimer = useRef<number>();
  const alertNow = useRef<(ids: string[]) => void>(() => {});
  /** 알림을 누르면 그 에이전트를 연다 (알림은 Rust에서 와서 그때의 `select`를 부른다) */
  const selectNow = useRef<(id: string, pin: boolean) => void>(() => {});
  /** 바뀌면 다시 읽어야 하는 저장소들: 파일 목록·상태 줄의 저장소와 열린 깃 그래프 탭들 */
  const watched = useRef<string[]>([]);
  watched.current = [...(root ? [root] : []), ...tabs.flatMap((t) => (t.kind === "git" ? [t.root] : []))];
  const stampTimer = useRef<number>();
  /** 폴더 → 저장소 맨 위 폴더. 에이전트를 누를 때마다 git을 띄우지 않게 기억해 둔다. */
  const roots_ = useRef(new Map<string, string | null>());

  const agents = office ? agentsOf(office) : [];
  const agentsRef = useRef<Agent[]>([]);
  agentsRef.current = agents;
  // 에이전트 탭 제목을 지금 이름으로 (+로 막 띄운 에이전트는 목록에 오기 전이라 자리 번호로 열린다)
  useEffect(() => {
    setTabs((ts) => {
      let changed = false;
      const next = ts.map((t) => {
        if (t.kind !== "agent") return t;
        const live = agents.find((a) => a.lead.id === t.id)?.lead.title;
        if (!live || live === t.title) return t;
        changed = true;
        return { ...t, title: live };
      });
      return changed ? next : ts;
    });
  }, [office]);
  const desks = allDesks(agents);
  const activeTab = tabs.find((t) => t.key === active) ?? null;
  // ── 끝난 에이전트를 Skein에서 보고 있으면 키퍼에 봤다고 알려서 안 읽음을 지운다. Skein 창이 앞에 있을 때만. ──
  const [windowFocused, setWindowFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setWindowFocused(true);
    const off = () => setWindowFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);
  const settings = useSettings();
  // 일 장부는 실험실 (2026-12-16 「일 장부도 실험기능으로 넣어두고 개발할게」): 끄면 단추 · 배지 · 탭을 빼고,
  // Rust에 알려 뒤에서 10분마다 장부를 만드는 일(git fetch 포함)도 쉬게 한다 (`ledger_on`)
  const labLedger = settings.labLedger;
  useEffect(() => {
    void call("ledger_on", { on: labLedger }).catch(() => {});
    if (labLedger) return;
    setLedgerNeed(0);
    if (tabsRef.current.some((t) => t.key === "ledger")) closeTab("ledger");
  }, [labLedger]);
  const [winH, setWinH] = useState(() => window.innerHeight);
  useEffect(() => {
    const f = () => setWinH(window.innerHeight);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  // 처음 켤 때 한 번: 쓸 에이전트 고르기 (미리보기는 주소에 setup=1일 때만, 자가 시험에서는 묻지 않는다)
  const [setup, setSetup] = useState(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("setup") === "1") return true;
    return !q.has("selftest") && getSettings().agents === null && "__TAURI_INTERNALS__" in window;
  });
  const viewing = activeTab?.kind === "agent" ? agents.find((a) => a.lead.id === activeTab.id)?.lead : undefined;
  useEffect(() => {
    if (!viewing?.pane || viewing.status !== "done" || !windowFocused || document.hidden) return;
    call("seen", { pane: viewing.pane }).catch(() => {});
  }, [viewing?.pane, viewing?.status, windowFocused]);
  // ── 부르기 (2026-12-15 페르소나 평가: 「창을 내리면 Skein이 나를 부르지 않는다」): 창이 뒤에 있을 때 허락을 기다리거나 일을 끝낸
  // 에이전트를 맥 알림으로 (`alert.rs`), 누르면 그 에이전트를 연다. 여러 명이 몰리면 한 알림으로. 설정에서 끄고 소리를 고르고,
  // 에이전트 목록의 프로젝트 메뉴에서 그 프로젝트만 끈다. Dock 아이콘에는 나를 기다리는 수(허락 + 안 읽음)
  alertNow.current = (ids) => {
    const s = getSettings();
    if (!s.notify || (document.hasFocus() && !document.hidden)) return;
    const list = ids
      .map((id) => agents.find((a) => a.lead.id === id))
      .filter((a): a is Agent => !!a && (a.lead.status === "blocked" || a.lead.status === "done") && !s.notifyMuted.includes(a.lead.project));
    if (!list.length) return;
    const acts = activitiesNow.current;
    const one = list[0];
    const ask = (a: Agent) => a.lead.status === "blocked";
    const detail = (a: Agent) => {
      const act = acts[a.lead.id];
      if (ask(a)) return allowText(a.lead, act);
      return act?.reply ? lastLine(act.reply.text, 120) : "일을 끝냈어요";
    };
    const title =
      list.length === 1
        ? `${ask(one) ? "허락 기다림" : "끝냈어요"} · ${one.lead.title}`
        : `에이전트 ${list.length}명이 기다려요`;
    const body =
      list.length === 1
        ? `${one.lead.project} · ${detail(one)}`
        : list.map((a) => `${a.lead.title} (${ask(a) ? "허락" : "끝남"})`).join(", ");
    call("notify", { title, body, pane: one.lead.id, sound: s.notifySound || null }).catch(() => {});
  };
  selectNow.current = (id, pin) => void select(id, pin);
  useEffect(() => {
    const off = listenTo<string>("notify-open", (id) => selectNow.current(id, false));
    return () => {
      off.then((f) => f());
    };
  }, []);
  const callers = agents.filter((a) => a.lead.status === "blocked" || a.lead.status === "done").length;
  useEffect(() => {
    call("dock_badge", { count: callers }).catch(() => {});
  }, [callers]);

  // 움직임 설정 (주소 값 fps=, motion=은 그 뒤에 덮어쓴다)
  useEffect(() => {
    setFps(settings.fps);
    setMotion(settings.motion);
    // CSS로 도는 것(읽는 중 고리)도 같이 멈춘다
    document.documentElement.classList.toggle("still", !settings.motion || reducedMotion());
  }, [settings.fps, settings.motion]);

  // 에이전트의 활동은 허락 · 안 읽음인 에이전트만 읽는다: 맥 알림에 무엇을 허락해 달라는지 · 마지막 말
  // (일하지 않으니 상태가 바뀔 때 한 번 읽는다). 말풍선(chatter.tsx)은 말할 때 그 에이전트 것만 따로 읽는다
  const viewingId = activeTab?.kind === "agent" ? activeTab.id : null;
  const activities = useActivities(
    agents.filter((a) => a.lead.status === "blocked" || a.lead.status === "done").map((a) => a.lead.id),
    agents,
  );
  const activitiesNow = useRef(activities);
  activitiesNow.current = activities;

  const say = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 5000);
  };

  const setRoot = (r: string) => {
    setRootState(r);
    // 미리보기·자가 시험 주소로 연 저장소는 남기지 않는다 (시험용 임시 저장소가 다음에 켤 때 열리지 않게)
    if (!query.has("root") && !query.has("selftest")) remember("ggl.root", r);
  };
  /** 에이전트가 일하는 폴더 → 저장소 맨 위 폴더 */
  const rootOf = async (cwd: string) => {
    if (roots_.current.has(cwd)) return roots_.current.get(cwd)!;
    const found = (await call<string[]>("project_roots", { cwds: [cwd], folders: projectsRef.current }).catch(() => []))[0] ?? null;
    roots_.current.set(cwd, found);
    return found;
  };

  // ── 탭 ──
  const addTab = (tab: Tab) => {
    setTabs((ts) => {
      if (ts.some((t) => t.key === tab.key)) return ts;
      // 지금 탭 바로 뒤에 연다 (지금 탭이 고정 탭이면 고정 탭들 뒤에)
      const cur = ts.findIndex((t) => t.key === active);
      const at = cur < 0 ? ts.length : Math.max(cur + 1, ts.filter((t) => pinnedRef.current.has(t.key)).length);
      return [...ts.slice(0, at), tab, ...ts.slice(at)];
    });
    setActive(tab.key);
  };
  const openFile = (f: FileRef) => {
    const key = fileKey(f);
    addTab({ key, kind: "file", file: f });
    setEditorWanted(true);
    setRequest((r) => ({ ...f, key, n: (r?.n ?? 0) + 1 }));
    if (!f.rev) setRecent((r) => [f.path, ...r.filter((p) => p !== f.path)].slice(0, 8));
  };
  /** 에이전트 탭. 한 번 누르면 미리보기 탭 하나를 바꿔 가며 쓰고, `pin`이면 남는 탭으로 연다. */
  const openAgent = (id: string, pin = false) => {
    const key = `agent:${id}`;
    const title = agents.find((x) => x.lead.id === id)?.lead.title ?? id;
    const ts = tabsRef.current;
    if (ts.some((t) => t.key === key)) {
      if (pin) setTabs(ts.map((t) => (t.key === key && t.kind === "agent" ? { ...t, preview: false } : t)));
    } else {
      const tab: Tab = { key, kind: "agent", id, title, preview: !pin };
      const at = ts.findIndex((t) => t.kind === "agent" && t.preview);
      if (at >= 0) setTabs(ts.map((t, i) => (i === at ? tab : t)));
      else return addTab(tab);
    }
    setActive(key);
  };
  const lastGit = useRef<string | null>(savedLastGit());
  /** git 저장소가 아닌 곳(노트 폴더)을 보다가 깃 그래프를 열 때 대신 열 저장소:
   * 열어 둔 깃 그래프 탭 → 마지막에 연 저장소 → 에이전트가 일하는 곳 · 더한 프로젝트 가운데 첫 저장소 */
  const someGit = () => {
    const open = tabsRef.current.flatMap((t) => (t.kind === "git" ? [t.root] : []));
    if (open.length) return open[open.length - 1];
    const git = allRoots.filter((r) => !noteRootsRef.current.has(r));
    const last = lastGit.current;
    return (last && git.includes(last) ? last : git[0]) ?? null;
  };
  /** 깃 그래프 탭. 노트 폴더(git 저장소가 아닌 프로젝트)면 깃 그래프 대신 그 폴더의 파일 목록을 연다
   * (2026-12-17 「옵시디언 파일 추가했는데 .git이 없다면서 안 열리는데」: 깃 그래프의 저장소 고르기에서 볼트를 고르면 git 오류만 떴다) */
  const openGit = (r: string) => {
    if (!noteRootsRef.current.has(r)) {
      lastGit.current = r;
      if (!query.has("root") && !query.has("selftest")) remember("ggl.lastGit", r);
      return addTab({ key: `git:${r}`, kind: "git", root: r });
    }
    setRoot(r);
    setView("files");
    remember("ggl.view", "files");
    say(`${base(r)}는 노트 폴더라 파일 목록으로 열었어요`);
  };
  // 켤 때 열 탭 (설정). 미리보기 주소 값으로 연 때는 그 값을 따른다
  useEffect(() => {
    if ([...query.keys()].length) return;
    if (getSettings().startTab === "git" && root) openGit(root);
  }, []);
  const openSettings = () => addTab({ key: "settings", kind: "settings" });
  const openLedger = () => addTab({ key: "ledger", kind: "ledger" });
  const saveProjects = (ps: string[]) => {
    setProjects(ps);
    remember("ggl.projects", JSON.stringify(ps));
  };
  /** 폴더 고르기 창(⌘·⇧로 여러 개)으로 프로젝트를 더하고 고른 첫 저장소를 `then`으로 연다.
   * 프로젝트는 한 목록(`ggl.projects`)이라 어디서 더해도 에이전트 목록·파일·깃 그래프에 같이 보인다 */
  const addProject = async (then?: (r: string) => void) => {
    try {
      const { roots: picked, skipped } = await call<{ roots: string[]; skipped: string[] }>("pick_projects", {
        start: root ?? undefined,
      });
      if (!picked.length && !skipped.length) return;
      const fresh = picked.filter((r) => !projects.includes(r));
      if (fresh.length) saveProjects([...projects, ...fresh]);
      // 고른 첫 폴더가 노트 폴더인지 먼저 알아 둔다 (`then`이 깃 그래프여도 파일 목록으로 열게)
      if (picked.length) {
        const git = await call<string[]>("project_roots", { cwds: [picked[0]] }).catch(() => [picked[0]]);
        markNote(picked[0], git.length === 0);
        then?.(picked[0]);
      }
      const names = (rs: string[]) => rs.map(base).join(", ");
      say(
        [
          fresh.length && `${names(fresh)} 프로젝트를 더했어요`,
          picked.length > fresh.length && `${names(picked.filter((r) => !fresh.includes(r)))}는 이미 있어요`,
          skipped.length && `너무 큰 폴더라 못 더했어요: ${names(skipped)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      );
    } catch (e) {
      say(String(e));
    }
  };
  /** GitHub에서 받은 저장소를 프로젝트로 더한다 (받기는 github.tsx 창이 한다) */
  const cloned = (r: string, existed: boolean) => {
    const fresh = !projects.includes(r);
    if (fresh) saveProjects([...projects, r]);
    adding?.then?.(r);
    setAdding(null);
    say(
      existed
        ? `${base(r)} 저장소는 이미 받아 둔 것이라 받지 않고 ${fresh ? "프로젝트로 더했어요" : "그대로 열었어요"}`
        : `${base(r)} 저장소를 받아서 ${fresh ? "프로젝트로 더했어요" : "열었어요"}`,
    );
  };
  const toggleGit = async () => {
    if (activeTab?.kind === "git") return closeTab(activeTab.key);
    // 에이전트 탭을 보고 있으면 그 에이전트의 저장소 (에이전트 머리의 깃 단추를 뺀 대신, 2026-12-16)
    const here = activeAgent ? await rootOf(activeAgent.lead.cwd) : root;
    // 노트 폴더처럼 git 저장소가 아니면 있는 저장소로 연다 (2026-12-17 「깃 저장소가 아닌 파일에서 작업하면 깃 그래프가
    // 안 열리는데 그냥 열리게」: 「git 저장소가 아니에요」만 떠서 파일 목록을 다른 저장소로 바꿔야 열렸다). 파일 목록은 그대로 둔다
    const r = here && !noteRootsRef.current.has(here) ? here : someGit();
    if (r) openGit(r);
    else addProject(openGit);
  };
  /** 탭을 뺀다. `remember`면 ⇧⌘T로 다시 열 수 있게 적어 둔다 (못 연 파일 · 종료한 에이전트처럼 다시 열 수 없는 것은 false) */
  const removeTab = (key: string, remember = true) => {
    const ts = tabsRef.current;
    const i = ts.findIndex((t) => t.key === key);
    if (i < 0) return;
    if (remember) {
      const gone = { tab: ts[i], at: i, pinned: pinnedRef.current.has(key), line: closingLine.current.get(key) };
      closedTabs.current = [...closedTabs.current.filter((c) => c.tab.key !== key), gone].slice(-20);
    }
    closingLine.current.delete(key);
    if (pinnedRef.current.has(key)) {
      const next = new Set(pinnedRef.current);
      next.delete(key);
      pinnedRef.current = next;
      setPinned(next);
    }
    const rest = ts.filter((t) => t.key !== key);
    // 이어서 다른 탭을 닫을 때(끈 자리의 터미널 탭 + 에이전트 탭) 다음 닫기가 이 결과에서 시작하게
    tabsRef.current = rest;
    setTabs(rest);
    setActive((a) => (a === key ? (rest[Math.min(i, rest.length - 1)]?.key ?? null) : a));
    setFlags(({ [key]: _, ...others }) => others);
  };
  const closeTab = (key: string) => {
    const tab = tabsRef.current.find((t) => t.key === key);
    if (tab?.kind === "file" && ws.current) {
      const line = ws.current.line(key);
      if (line) closingLine.current.set(key, line);
      ws.current.close(key);
    } else removeTab(key);
  };
  /** 탭 고정 · 고정 풀기: 고정하면 고정 탭들 맨 뒤로, 풀면 고정 탭들 바로 뒤로 옮긴다. 에이전트 미리보기 탭은 남는 탭이 된다 */
  const togglePin = (key: string) => {
    const next = new Set(pinnedRef.current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setTabs((ts) => {
      const tab = ts.find((t) => t.key === key);
      if (!tab) return ts;
      const rest = ts.filter((t) => t.key !== key);
      const at = rest.filter((t) => next.has(t.key)).length;
      return [...rest.slice(0, at), tab.kind === "agent" ? { ...tab, preview: false } : tab, ...rest.slice(at)];
    });
    pinnedRef.current = next;
    setPinned(next);
  };
  /** ⇧⌘T · 탭 메뉴: 마지막에 닫은 탭을 있던 자리에 다시 연다 (파일은 그 커서 줄로, 고정이었으면 고정으로).
   *  끝난 에이전트 · 꺼진 터미널 · 실험실에서 끈 일 장부처럼 다시 열 수 없는 것은 건너뛰고 그 앞 것을 연다 */
  const reopenTab = () => {
    while (closedTabs.current.length) {
      const c = closedTabs.current.pop()!;
      const t = c.tab;
      if (tabsRef.current.some((x) => x.key === t.key)) {
        setActive(t.key);
        return;
      }
      if (t.kind === "agent" && !agents.some((a) => a.lead.id === t.id.split("/")[0]) && !office?.shells.some((x) => x.pane === t.id)) continue;
      if (t.kind === "term" && !office?.shells.some((x) => x.pane === t.pane)) continue;
      if (t.kind === "ledger" && !labLedger) continue;
      const ts = tabsRef.current;
      const pins = ts.filter((x) => pinnedRef.current.has(x.key)).length;
      const at = c.pinned ? Math.min(c.at, pins) : Math.min(Math.max(c.at, pins), ts.length);
      const tab = t.kind === "agent" ? { ...t, preview: false } : t;
      const next = [...ts.slice(0, at), tab, ...ts.slice(at)];
      tabsRef.current = next;
      setTabs(next);
      setActive(t.key);
      if (c.pinned) {
        const p = new Set(pinnedRef.current).add(t.key);
        pinnedRef.current = p;
        setPinned(p);
      }
      if (t.kind === "file") {
        setEditorWanted(true);
        setRequest((r) => ({ ...t.file, line: c.line ?? t.file.line, key: t.key, n: (r?.n ?? 0) + 1 }));
      }
      if (t.kind === "agent" || t.kind === "term") focusTerm();
      return;
    }
    say("다시 열 탭이 없어요");
  };
  /** 탭 메뉴 「경로 복사」: 저장소 안이면 저장소에서부터, 밖이면 전체 경로. 편집기 탭이면 커서 줄을 붙인다 (`src/App.tsx:285`) */
  const copyPath = (t: Extract<Tab, { kind: "file" }>) => {
    const f = t.file;
    const path = allRoots.includes(f.root) ? f.path : `${f.root}/${f.path}`;
    const line = ws.current?.line(t.key);
    const text = line ? `${path}:${line}` : path;
    navigator.clipboard.writeText(text).then(
      () => say(`경로를 복사했어요 · ${text}`),
      (e) => say(`복사하지 못했어요: ${e}`),
    );
  };
  /** 여러 탭을 한 번에 닫는다 (탭 오른쪽 클릭 메뉴, 2026-12-17). 저장 안 한 파일 탭은 글을 잃지 않게 남긴다 (휴지통 삭제와 같은 규칙).
   *  지금 탭이 닫히면 `keep`(오른쪽 클릭한 탭)으로 옮긴다 */
  const closeTabs = (keys: string[], keep: string | null) => {
    const kept = keys.filter((k) => flags[k]?.dirty);
    const gone = keys.filter((k) => !flags[k]?.dirty);
    const activeGone = active !== null && gone.includes(active);
    gone.forEach(closeTab);
    if (activeGone && keep) setActive(keep);
    if (kept.length) say(`저장 안 한 탭 ${kept.length}개는 남겨 뒀어요`);
  };
  const cycleTab = (step: number) => {
    const i = tabs.findIndex((t) => t.key === active);
    if (tabs.length) setActive(tabs[(i + step + tabs.length) % tabs.length].key);
  };

  const showView = (v: View) => {
    setView((cur) => (cur === v ? null : v));
    remember("ggl.view", v);
  };
  // 탭을 고르면 옆 패널이 따라간다 (2026-12-09 「탭에서 파일을 고르면 사이드에서 파일이 골라지도록」·「에이전트를 고르면 에이전트 사이드가
  // 열리도록」): 파일 탭 = 파일 패널(그 파일의 저장소로 바꾸고, 폴더를 펼쳐 그 줄을 칠하고 보이게), 에이전트 탭 = 에이전트 패널(그 줄),
  // 터미널 탭 = 에이전트 패널의 터미널 줄. 지금 탭이 바뀔 때와 이미 고른 탭을 다시 누를 때.
  // 옆 패널을 접어 뒀으면(⌘B) 펴지 않는다. 미리보기 주소에 view=를 주면 그 패널을 지킨다
  const followTab = (t: Tab | undefined) => {
    if (!t || query.has("view")) return;
    if (t.kind === "file") {
      if (t.file.rev) return;
      // 프로젝트 밖 파일(끌어 놓은 바탕화면 사진, ⌘+클릭한 ~/Desktop 스크린숏)은 파일 목록에 없으니 패널을 그대로 둔다
      // (2026-12-11 「사이드에 파일목록으로 바뀌는데 파일에 없으면 바뀌지않게」)
      if (!allRoots.includes(t.file.root)) return;
      if (t.file.root !== root) setRoot(t.file.root);
      // 파일 내용 찾기 패널이면 그대로 (찾은 곳을 눌러 연 파일 탭이 패널을 파일 목록으로 바꾸지 않게)
      setView((v) => (v && v !== "search" ? "files" : v));
    } else if (t.kind === "agent" || t.kind === "term") {
      setView((v) => (v ? "agents" : v));
      // 팀원 줄을 골라 둔 것이면 그대로 (같은 팀장의 탭)
      setSelected((s) => (t.kind === "term" ? null : s?.split("/")[0] === t.id ? s : t.id));
    }
  };
  useEffect(() => followTab(tabs.find((x) => x.key === active)), [active]);
  /** 파일 내용 찾기 (⇧⌘F, VS Code처럼): 옆 패널을 찾기로 바꾸고 찾을 글 칸에 포커스.
   *  편집기에서 한 줄 안의 글을 골라 두었으면 그 글로 찾는다 */
  const openSearch = () => {
    const inEditor = !!document.activeElement?.closest(".cm-editor");
    const sel = inEditor ? (window.getSelection()?.toString() ?? "") : "";
    setView("search");
    remember("ggl.view", "search");
    setSearchAsk((a) => ({ n: a.n + 1, seed: sel.trim() && !sel.includes("\n") ? sel : null }));
  };
  const openQuick = () => {
    if (!root) return say("저장소를 먼저 골라 주세요");
    setQuick("");
  };

  // 켠 뒤 잠깐 쉬었다가 대화창 코드(xterm.js)를 미리 읽어 둔다. 처음 에이전트를 누를 때 멈칫하지 않게.
  useEffect(() => {
    const timer = window.setTimeout(() => void import("./AgentTerminal"), 3000);
    return () => window.clearTimeout(timer);
  }, []);

  // ── 테마 ──
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    remember("ggl.theme", theme);
  }, [theme]);

  // ── 에이전트 (키퍼) ──
  useEffect(() => {
    const apply = (next: Office) => {
      setOffice(next);
      // 지금 보는 저장소에서 일하는 에이전트의 상태가 바뀌면 파일을 고쳤을 수 있다: 바뀐 파일 표시와 깃 그래프를 다시 읽는다.
      // 다른 저장소의 에이전트까지 따라가면 큰 저장소에서 git을 쓸데없이 자주 돌렸다 (Sun-Onboarding 한 번에 70~130ms).
      // 몰려오면 1.5초에 한 번으로 모은다.
      let here = false;
      for (const a of agentsOf(next)) {
        const before = lastStatus.current.get(a.lead.id);
        lastStatus.current.set(a.lead.id, a.lead.status);
        const mine = watched.current.some((r) => a.lead.cwd.startsWith(r));
        if (before !== undefined && before !== a.lead.status && mine) here = true;
        // 허락을 기다리거나 일을 끝냈다: 창이 뒤에 있으면 알린다 (몰리면 묶어서 한 번)
        if (before !== undefined && before !== a.lead.status && (a.lead.status === "blocked" || a.lead.status === "done")) {
          alerts.current.add(a.lead.id);
          window.clearTimeout(alertTimer.current);
          alertTimer.current = window.setTimeout(() => {
            const ids = [...alerts.current];
            alerts.current.clear();
            alertNow.current(ids);
          }, ALERT_GATHER_MS);
        }
      }
      if (here && stampTimer.current === undefined) {
        stampTimer.current = window.setTimeout(() => {
          stampTimer.current = undefined;
          setStamp((n) => n + 1);
        }, 1500);
      }
    };
    call<Office>("office").then(apply);
    const off = listenTo<Office>("office-changed", apply);
    return () => {
      off.then((f) => f());
    };
  }, []);

  // 저장소 고르기: 에이전트들이 일하는 곳
  const cwdKey = [...new Set(desks.map((d) => d.cwd))].sort().join("|");
  useEffect(() => {
    if (!office) return;
    const cwds = cwdKey ? cwdKey.split("|") : [];
    call<string[]>("project_roots", { cwds, folders: projects })
      .then((rs) => {
        setRoots(rs);
        if (!root && rs.length) setRoot(rs[0]);
      })
      .catch(() => {});
  }, [cwdKey, office !== null, root === null, projects.join("|")]);
  // 지난번에 고른 저장소가 지워졌거나 git 저장소가 아니면 버리고 에이전트가 일하는 곳으로 (더해 둔 노트 폴더는 git이 아니어도 둔다)
  useEffect(() => {
    if (!root) return;
    call<string[]>("project_roots", { cwds: [root], folders: projects })
      .then((rs) => {
        if (rs.length === 0) setRootState(null);
      })
      .catch(() => {});
  }, [root]);

  // 그 저장소의 파일 목록 (파일 패널이나 ⌘P를 쓸 때만)과 바뀐 파일
  const needFiles = view === "files" || quick !== null;
  /** 파일 패널의 새로 읽기를 눌렀다: 다 읽을 때까지 그 단추에 도는 고리 (뒤에서 다시 읽을 때는 조용히) */
  const [filesLoading, setFilesLoading] = useState(0);
  const refreshAsked = useRef(false);
  const filesSpin = useShowBusy(filesLoading > 0 && refreshAsked.current);
  useEffect(() => {
    if (filesLoading === 0) refreshAsked.current = false;
  }, [filesLoading]);
  const reading = <T,>(p: Promise<T>) => {
    setFilesLoading((n) => n + 1);
    return p.finally(() => setFilesLoading((n) => n - 1));
  };
  useEffect(() => {
    setFiles(null);
  }, [root]);
  useEffect(() => {
    if (!root || !needFiles) return;
    reading(call<string[]>("list_files", { root }))
      .then(setFiles)
      .catch((e) => say(String(e)));
  }, [root, needFiles, stamp]);
  useEffect(() => {
    if (!root) return;
    const at = root;
    reading(call<Project>("project", { cwd: at }))
      .then((p) => (setProject(p), markNote(at, false)))
      .catch((e) => (setProject(null), /git 저장소가 아니/.test(String(e)) && markNote(at, true)));
  }, [root, stamp]);
  // 더해 둔 프로젝트마다 git 저장소인지 (깃 그래프의 저장소 고르기에서 노트 폴더를 빼고, 골라도 파일 목록으로)
  useEffect(() => {
    for (const p of projects)
      call<string[]>("project_roots", { cwds: [p] })
        .then((git) => markNote(p, git.length === 0))
        .catch(() => {});
  }, [projects.join("|")]);

  // ── 화면 확인용: 주소 뒤 ?pick=&git=1&root=&edit=&diff=1&quick=1|<검색어>&add=1&github=1|<검색어> (앱은 GGL_OFFICE_OPEN) ──
  useEffect(() => {
    if (!office) return;
    (async () => {
      const q = [...query.keys()].length ? query : new URLSearchParams(await call<string>("dev_query").catch(() => ""));
      const r = q.get("root");
      if (r) setRoot(r);
      const path = q.get("edit");
      if (r && path) openFile({ root: r, path, diff: q.get("diff") === "1" });
      if (r && q.get("git") === "1") openGit(r);
      // 설정 탭 (settings=1, 묶음을 바로 보려면 settings=<묶음 id> 예: lab)
      const st = q.get("settings");
      if (st && st !== "1") showSettingsSection(st as Parameters<typeof showSettingsSection>[0]);
      if (st) openSettings();
      // 일 장부는 실험실: 미리보기 주소로 열면 이번 실행에만 켠다 (설정에 남기지 않는다)
      if (q.get("ledger")) {
        setSettings({ labLedger: true }, { save: false });
        openLedger();
      }
      if (q.get("pick")) select(q.get("pick")!, false);
      const qo = q.get("quick");
      if (qo) setQuick(qo === "1" ? "" : qo);
      // 프로젝트 추가 창 (add=1), 그 창의 GitHub 목록 (github=1 또는 찾을 글)
      if (q.get("add") === "1") setAdding({ step: "choose" });
      const gh = q.get("github");
      if (gh) setAdding({ step: "github", initial: gh === "1" ? "" : gh });
      const v = q.get("view");
      if (v === "agents" || v === "files" || v === "search") setView(v);
      // 옆 패널을 접은 모양 (아이콘 줄이 동그라미 도크가 된다)
      if (v === "none") setView(null);
      // 파일 내용 찾기 패널을 그 글로 (search=<글>)
      const sq = q.get("search");
      if (sq) {
        setView("search");
        setSearchAsk((a) => ({ n: a.n + 1, seed: sq }));
      }
      // 실험실 › 채팅 보기를 이번 실행에만 켠다 (chat=1, 설정에 남기지 않는다)
      if (q.get("chat") === "1") setSettings({ labChat: true }, { save: false });
      if (q.get("motion") === "off") stopMotion();
      if (q.get("motion") === "always") alwaysMove();
      if (q.get("fps")) setFps(Number(q.get("fps")));
      const test = q.get("selftest");
      if (test) import("./selftest").then((m) => m.run(test, q.get("log") ?? "/tmp/ggl-selftest.log", q));
    })();
  }, [office !== null]);

  // ── 단축키 (키는 shortcuts.ts의 표, 설정 → 단축키에서 바꾼다) ──
  // 창에서 가장 먼저(capture) 잡아서 편집기·대화창보다 앞선다: 사람이 정한 키가 편집기 키(⌘D 같은)와 겹쳐도 어디서나 같게.
  // 잡은 키는 편집기·대화창(xterm)에 가지 않는다 (예전엔 ⌃Tab을 xterm이 Tab으로 바꿔 에이전트에 보냈다). 설정에서 키를 받는 중이면 건드리지 않는다
  useEffect(() => {
    const run: Record<string, () => boolean | void> = {
      quickOpen: () => openQuick(),
      findFiles: () => openSearch(),
      git: () => void toggleGit(),
      settings: () => openSettings(),
      agents: () => showView("agents"),
      files: () => showView("files"),
      side: () => setView((v) => (v ? null : "agents")),
      closeTab: () => (active ? closeTab(active) : false),
      reopenTab: () => reopenTab(),
      nextTab: () => cycleTab(1),
      prevTab: () => cycleTab(-1),
      nextNeed: () => goNeed(),
      newTab: () => {
        setAddFolder(null);
        setAddMenu(addMenu && !addFolder ? null : (addButton.current?.getBoundingClientRect() ?? null));
      },
    } satisfies Partial<Record<ShortcutId, () => boolean | void>>;
    const onKey = (e: KeyboardEvent) => {
      if (isRecording()) return;
      // ⌥1–9: 목록 차례의 N번째 에이전트 (바꿀 수 없다, 설정 → 단축키에 적어 둔다). 그 에이전트가 없으면 키는 그대로 간다
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        const a = listOrder(agents)[Number(e.code.slice(5)) - 1];
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        return void select(a.lead.id, false);
      }
      const id = which(e, true);
      if (!id || run[id]?.() === false) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // ── 끌어 놓은 파일 (drops.ts): 대화창 위가 아니면 새 탭으로 연다 (2026-12-11 「사진을 끌어오면 새로운 탭에서 사진이 열리게」).
  // 저장소 안 파일은 그 저장소의 파일로, 밖이면 그 파일이 든 폴더를 root로 (`shown_files`). 대화창 위는 AgentTerminal이 대화에 붙인다
  /** 대화창 밖에서 끄는 중인 파일들 (탭 줄에 새 탭이 생길 자리를 보여 준다) */
  const [dropTab, setDropTab] = useState<string[] | null>(null);
  const openDropped = async (paths: string[]) => {
    const found: (FileRef | null)[] = await call<(FileRef | null)[]>("shown_files", { pane: "", cwd: null, paths, roots: allRoots }).catch(() => []);
    const files = found.filter((f): f is FileRef => !!f);
    // 탭마다 편집기가 열기 요청을 받게 한 번에 하나씩 (한꺼번에 바꾸면 React가 마지막 요청만 남긴다)
    for (const f of files) {
      openFile({ root: f.root, path: f.path });
      await new Promise((r) => window.setTimeout(r, 30));
    }
    if (files.length < paths.length) say(files.length ? "폴더는 빼고 열었어요" : "폴더는 탭으로 열 수 없어요");
  };
  const openDroppedNow = useRef(openDropped);
  openDroppedNow.current = openDropped;
  useEffect(
    () =>
      onDrop((d) => {
        if (d.type === "leave") return setDropTab(null);
        // 파일 패널 위는 그 폴더에 넣는다 (FilesPanel → dropIn)
        const here = !overTerminal(d.x, d.y) && dropFolder(d.x, d.y) === null;
        // over 알림은 같은 경로 배열을 다시 주므로 끄는 동안 다시 그리지 않는다
        if (d.type !== "drop") return setDropTab(here ? d.paths : null);
        setDropTab(null);
        if (here && d.paths.length) void openDroppedNow.current(d.paths);
      }),
    [],
  );

  // ── 파일 패널에 끌어 놓은 파일·폴더를 그 폴더에 복사 (2026-12-11 「바탕화면에서 파일을 왼쪽 파일트리에 끌어다 놓으면 파일이 생기도록
  // vscode 처럼」, `files.rs`의 `copy_in`). 같은 이름이 있으면 먼저 묻고(덮어쓰기 · 둘 다 두기 · 그만두기), 파일 하나면 VS Code처럼 연다
  const [clash, setClash] = useState<{ root: string; dir: string; paths: string[]; taken: string[] } | null>(null);
  const dropIn = async (paths: string[], dir: string, mode: "ask" | "replace" | "keep") => {
    const at = root;
    if (!at) return;
    setClash(null);
    let got: { copied: string[]; taken: string[] };
    try {
      got = await call("copy_in", { root: at, dir, paths, clash: mode });
    } catch (e) {
      return say(String(e));
    }
    if (got.taken.length) return setClash({ root: at, dir, paths, taken: got.taken });
    setStamp((n) => n + 1);
    const list = await call<string[]>("list_files", { root: at }).catch(() => null);
    const { copied } = got;
    // 「둘 다 두기」로 이름이 바뀐 것, .gitignore에 걸리거나 빈 폴더라 목록에 안 나오는 것
    const renamed = copied.filter((p, i) => base(p) !== base(paths[i] ?? p)).map(base);
    const hidden = list ? copied.filter((p) => !list.some((f) => f === p || f.startsWith(`${p}/`))).length : 0;
    const where = `${dir || base(at)}/`;
    say(
      (copied.length === 1 ? `${where}에 넣었어요 · ${base(copied[0])}` : `${where}에 ${copied.length}개 넣었어요`) +
        (renamed.length && copied.length > 1 ? ` · 이름 바꿈 ${renamed.join(", ")}` : "") +
        (hidden ? ` · ${hidden === copied.length ? "" : `${hidden}개는 `}.gitignore에 걸리거나 빈 폴더라 목록엔 안 보여요` : ""),
    );
    if (copied.length === 1 && list?.includes(copied[0])) openFile({ root: at, path: copied[0] });
  };

  // ── 파일 트리 오른쪽 클릭 → 휴지통으로 (2026-12-11 「삭제하는 기능도 만들어줘야지」, `files.rs`의 `trash`).
  // 그 파일(폴더면 안의 파일)을 보던 탭은 닫는다. 고치고 저장 안 한 탭은 글을 잃지 않게 남긴다 (저장하면 다시 생긴다)
  /** 파일 트리의 새 파일 · 새 폴더 (2026-12-17 노트 폴더): 만들고 파일이면 바로 탭으로 연다 */
  const createIn = async (path: string, folder: boolean) => {
    const at = root;
    if (!at) return;
    try {
      await call("create_file", { root: at, path, folder });
    } catch (e) {
      return say(String(e));
    }
    setStamp((n) => n + 1);
    if (!folder) openFile({ root: at, path });
    say(`만들었어요 · ${base(path)}${folder ? "/" : ""}`);
  };
  const trashIn = async (path: string, dir: boolean) => {
    const at = root;
    if (!at) return;
    try {
      await call("trash_files", { root: at, paths: [path] });
    } catch (e) {
      return say(String(e));
    }
    const gone = (p: string) => p === path || (dir && p.startsWith(`${path}/`));
    const hit = tabsRef.current.filter((t) => t.kind === "file" && t.file.root === at && !t.file.rev && gone(t.file.path));
    const kept = hit.filter((t) => flags[t.key]?.dirty);
    hit.filter((t) => !flags[t.key]?.dirty).forEach((t) => closeTab(t.key));
    setStamp((n) => n + 1);
    say(`삭제했어요 · ${base(path)}${dir ? "/" : ""}${kept.length ? ` · 저장 안 한 탭 ${kept.length}개는 남겨 뒀어요` : ""}`);
  };

  // ── 퇴근 · 깨우기 ──
  const sleep = async (panes: string[]) => {
    setLeaving(panes);
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([p]) => !panes.includes(p))));
    const out = await call<Outcome[]>("sleep_agents", { panes });
    setLeaving([]);
    const ok = out.filter((o) => o.ok);
    const failed = out.filter((o) => !o.ok);
    const freed = ok.reduce((n, o) => n + o.saved_mb, 0);
    if (ok.length) say(`퇴근 ${ok.length}명${freed ? ` · ${mb(freed)} 아낌` : ""}${failed.length ? ` · 못 보낸 에이전트 ${failed.length}명` : ""}`);
    else if (failed.length === 1) say(`퇴근 못 함: ${failed[0].message}`);
    setErrors((e) => ({ ...e, ...Object.fromEntries(failed.map((o) => [o.pane, o.message])) }));
  };
  const wake = async (s: Sleeper) => {
    setWaking(s.pane);
    try {
      await call("wake", { pane: s.pane });
      say(`깨웠어요 · ${s.title}`);
      setErrors(({ [s.pane]: _, ...rest }) => rest);
    } catch (e) {
      setErrors((x) => ({ ...x, [s.pane]: String(e) }));
    } finally {
      setWaking(null);
    }
  };
  /** 퇴근 명부에서 빼기 (왼쪽 목록 퇴근한 줄의 … 메뉴 「에이전트 종료」): 다시 깨울 수 없게 될 뿐 대화 기록은 남는다 */
  const endSleeper = async (s: Sleeper) => {
    try {
      await call("sleeper_end", { pane: s.pane, session: s.session });
      say(`퇴근 명부에서 뺐어요 · ${s.title}`);
      setErrors(({ [s.pane]: _, ...rest }) => rest);
    } catch (e) {
      setErrors((x) => ({ ...x, [s.pane]: String(e) }));
    }
  };

  /** 목록에서 에이전트(또는 팀원)를 눌렀다: 그 팀장의 탭을 오른쪽에 연다 */
  const select = async (id: string, pin: boolean) => {
    setSelected(id);
    openAgent(id.split("/")[0], pin);
    focusTerm();
    const d = desks.find((x) => x.id === id);
    const r = d && (await rootOf(d.cwd));
    if (r) setRoot(r);
  };
  const end = async (pane: string) => {
    setEnding((e) => [...e, pane]);
    setErrors(({ [pane]: _, ...rest }) => rest);
    const shell = office?.shells.find((s) => s.pane === pane);
    const title = desks.find((d) => d.pane === pane)?.title ?? (shell ? shellName(shell.cwd) : pane);
    try {
      await call("end_agent", { pane });
      // 끈 자리에 붙은 탭도 닫는다: 터미널 탭, 에이전트 탭 (끝난 에이전트의 셸을 터미널로도 열었으면 둘 다).
      // 2026-12-10 「사이드에서 종료시켰는데 탭에 여전히 남아 있어」. 퇴근은 깨우면 같은 자리로 이어지니 탭을 그대로 둔다
      removeTab(`term:${pane}`, false);
      removeTab(`agent:${pane}`, false);
      say(shell ? `터미널을 껐어요 · ${title}` : `종료했어요 · ${title}`);
    } catch (e) {
      setErrors((x) => ({ ...x, [pane]: String(e) }));
    } finally {
      setEnding((e) => e.filter((p) => p !== pane));
    }
  };
  /** 비교 칸의 AI 단추: 고른 줄을 그 에이전트 탭 입력칸에 `경로:줄` + 인용으로 붙인다 (보내기는 사람이 Enter) */
  const askAgent = (id: string, text: string) => {
    openAgent(id, true);
    setPaste((p) => ({ id, text, n: (p?.n ?? 0) + 1 }));
  };

  // ── 일 장부의 단추: 대화로 데려가기 ──
  /** 막 띄우거나 깨운 에이전트가 목록에 뜨고 쉬게 될 때까지 (입력칸이 준비되기 전에 붙이면 글이 사라질 수 있다) */
  const whenReady = async (id: string) => {
    for (let t = 0; t < 60; t++) {
      const a = agentsRef.current.find((x) => x.lead.id === id);
      if (a && a.lead.status !== "working") return;
      await new Promise((r) => setTimeout(r, 300));
    }
  };
  /** 그 대화를 연다: 떠 있으면 그 탭, 퇴근했으면 깨워서, 닫혔으면 같은 대화로 다시 띄워서. 연 에이전트 id */
  const openTalk = async (talk: LedgerTalk, root: string): Promise<string | null> => {
    try {
      if (talk.agent) {
        openAgent(talk.agent, true);
        focusTerm();
        return talk.agent;
      }
      say(talk.sleeper ? `깨우는 중 · ${talk.title || "대화"}` : `대화를 이어서 띄우는 중 · ${talk.title || "대화"}`);
      let id: string;
      if (talk.sleeper) {
        await call("wake", { pane: talk.sleeper });
        id = talk.sleeper;
      } else {
        id = await call<string>("ledger_resume", { cwd: talk.cwd || root, session: talk.id, args: launchArgs("claude") });
      }
      await whenReady(id);
      openAgent(id, true);
      focusTerm();
      return id;
    } catch (e) {
      say(`대화를 열지 못했어요: ${e}`);
      return null;
    }
  };
  const ledgerAsk = async (to: AskTo, text: string) => {
    let id: string | null;
    if ("talk" in to) id = await openTalk(to.talk, to.talk.cwd);
    else {
      say("Claude 켜는 중…");
      try {
        id = await call<string>("new_tab", { cwd: to.fresh, agent: "claude", args: launchArgs("claude"), command: null, name: null, rules: null });
        await whenReady(id);
      } catch (e) {
        say(`열지 못했어요: ${e}`);
        return;
      }
    }
    if (id) askAgent(id, text);
  };
  const ledgerPush = async (item: LedgerItem) => {
    try {
      await call("git_run", { root: item.root, op: { kind: "push", remote: "origin", refspec: item.branch, upstream: !item.upstream } });
      say(`올렸어요 · ${item.branch}`);
    } catch (e) {
      say(`올리지 못했어요: ${e}`);
    }
  };

  /** 「다음 나 필요」(⇧⌘U): 허락 → 안 읽음, 목록 차례로 지금 보는 것 다음 에이전트. `only`면 그 가운데 하나만 */
  const goNeed = (only?: Need) => {
    const q = needQueue(agents, only);
    if (!q.length) return say(only === "done" ? "안 읽은 보고가 없어요" : "나를 기다리는 에이전트가 없어요");
    const i = q.findIndex((a) => a.lead.id === viewingId);
    void select(q[(i + 1) % q.length].lead.id, false);
  };

  if (!office)
    return (
      <div className="loading">
        <Loading text="에이전트를 불러오는 중…" />
      </div>
    );

  /** 에이전트 메모리가 맥 메모리의 4분의 1을 넘으면 상태 줄에서 칠한다 (16GB 맥이면 4GB) */
  const heavy = office.ram_mb > 0 && office.payroll_mb * 4 >= office.ram_mb;
  const waiting = agents.filter((a) => a.lead.status === "blocked");
  const activeFile = activeTab?.kind === "file" ? activeTab.key : null;
  const activeAgent = activeTab?.kind === "agent" ? (agents.find((a) => a.lead.id === activeTab.id) ?? null) : null;
  const pane = activeAgent?.lead.pane;

  // ── 탭 줄의 +: 폴더는 보고 있는 에이전트의 폴더, 없으면 고른 저장소, 없으면 홈.
  //    새 터미널과 새 에이전트는 Skein의 키퍼(keep.rs)에 띄운다 (Skein을 꺼도 계속 돈다). 에이전트는 그 탭을 연다. ──
  const newTabCwd = activeAgent?.lead.cwd ?? root ?? null;
  /** 키퍼의 셸 자리를 탭으로 연다 (이미 열려 있으면 그 탭으로) */
  const openShell = (pane: string, cwd: string) => addTab({ key: `term:${pane}`, kind: "term", pane, cwd, title: `${shellName(cwd)} · 터미널` });
  /** `at`: 이 폴더에서 (빈 화면 시작 화면의 폴더 줄) */
  const newTab = async (agent: string | null, at?: string) => {
    setAddMenu(null);
    const cwd = at ?? addFolder ?? newTabCwd;
    if (!agent) {
      // 셸도 키퍼에 띄운다 (Skein을 꺼도 남는다). 키퍼를 못 쓰면 예전처럼 Skein 안에서 연다
      try {
        openShell(await call<string>("new_tab", { cwd }), cwd ?? "");
        focusTerm();
      } catch (e) {
        const key = `term:${Date.now()}`;
        addTab({ key, kind: "term", pane: key, cwd: cwd ?? "", title: `${cwd ? base(cwd) : "~"} · 터미널` });
        focusTerm();
        say(`키퍼에 못 띄워서 Skein 안에서 열었어요 (Skein을 끄면 같이 꺼져요): ${e}`);
      }
      return;
    }
    const custom = getSettings().customAgents.find((a) => a.id === agent);
    say(`${agentName(agent)} 켜는 중…`);
    try {
      const id = await call<string>("new_tab", {
        cwd,
        agent,
        args: launchArgs(agent),
        command: custom?.command ?? null,
        name: custom?.name ?? null,
        rules: custom?.rules ?? null,
      });
      openAgent(id, true);
      focusTerm();
    } catch (e) {
      say(`열지 못했어요: ${e}`);
    }
  };

  // ── 왼쪽 도크의 로고 · 접기 · 아이콘 단추 (펼친 도크와 접은 도크가 같이 쓴다) ──
  const logo = <img className="logo" src={theme === "dark" ? logoDarkUrl : logoUrl} alt="" aria-hidden="true" />;
  const fold = (
    <button type="button" className="ib dock-fold" title={`옆 패널 접기${hint("side")}`} aria-label="옆 패널 접기" onClick={() => setView(null)}>
      <PanelLeft size={17} />
    </button>
  );
  // + = 새 터미널 · 새 에이전트 메뉴(⌘T), 맨 아래에 프로젝트 추가 (시안: 「새 에이전트 · 터미널 · 프로젝트」). 탭 줄의 + 는 뺐다
  const plusBtn = (
    <ActButton
      on={!!addMenu && !addFolder}
      label={`새 터미널 · 새 에이전트 · 프로젝트 추가${hint("newTab")}`}
      btnRef={addButton}
      addMenu
      onClick={(e) => {
        setAddFolder(null);
        setAddMenu(addMenu && !addFolder ? null : (e.currentTarget as HTMLElement).getBoundingClientRect());
      }}
    >
      <Plus size={19} />
    </ActButton>
  );
  const gitBtn = (
    <ActButton on={activeTab?.kind === "git"} label={`깃 그래프${hint("git")}`} onClick={toggleGit}>
      <GitIcon size={18} />
    </ActButton>
  );
  const ledgerBtn = labLedger && (
    <ActButton on={activeTab?.kind === "ledger"} label={`일 장부${ledgerNeed ? ` · 손댈 것 ${ledgerNeed}` : ""}`} onClick={openLedger}>
      <LedgerIcon size={18} />
      {ledgerNeed > 0 && <i className="act-dot" />}
    </ActButton>
  );
  const settingsBtn = (
    <ActButton on={activeTab?.kind === "settings"} label={`설정${hint("settings")}`} onClick={openSettings}>
      <Gear size={18} />
    </ActButton>
  );
  const dockTop = (
    <div className="dock-top">
      {/* 첫 줄 = Skein 로고 · 접기, 둘째 줄 = 보기 탭 (2026-12-16 「아이콘 사라졌는데? 내 skein 아이콘도 나오게」: 한 줄에 다 넣으면 좁은 패널에서 로고 · 아이콘을 빼야 했다) */}
      <div className="dock-brand">
        {logo}
        {/* Skein 글자 로고 (설정 화면 맨 위와 같은 그림, 「위쪽에 skein 아이콘과 글자까지」) */}
        <img className="dock-word" src={theme === "dark" ? wordmarkDarkUrl : wordmarkUrl} alt="Skein" />
        <span className="grow" />
        {/* 깃 그래프 · (일 장부) · 설정은 접기 단추 옆 (2026-12-17 시안 B 「b로 해줘」: 단추 두 개뿐인 아래 줄을 없애고 목록을 한 줄 더 길게) */}
        {gitBtn}
        {ledgerBtn}
        {settingsBtn}
        {fold}
      </div>
      <div className="dock-tabrow">
        <Slide
          className="dock-tabs"
          label="도크 보기"
          value={view ?? "agents"}
          onChange={(v) => (v === "search" && view !== "search" ? openSearch() : showView(v))}
          items={[
            {
              id: "agents",
              title: `에이전트${hint("agents")}`,
              label: (
                <>
                  <Bot size={14} />
                  <span className="sl-txt">에이전트</span>
                  {view !== "agents" && waiting.length > 0 && <i className="dock-ask" aria-label={`허락 기다림 ${waiting.length}`} />}
                </>
              ),
            },
            { id: "files", title: `파일${hint("files")}`, label: (<><Files size={14} /><span className="sl-txt">파일</span></>) },
            { id: "search", title: `파일 내용 찾기${hint("findFiles")}`, label: (<><TextSearch size={14} /><span className="sl-txt">찾기</span></>) },
          ]}
        />
        {/* + = 새 터미널 · 새 에이전트 · 프로젝트 추가. 탭 칸 오른쪽에 따로 떨어진 단추로 (2026-12-16 「+ 버튼도 찾기 버튼 오른쪽에, 따로 동떨어져 있도록」) */}
        {plusBtn}
      </div>
    </div>
  );
  // 접은 도크의 동그라미: 처음엔 한 줄, 창 높이에 다 안 들어가면 두 줄 (2026-12-16 「엄청 많아지면 두 줄로, 처음부터 두 줄로 나오지 말고」).
  // 한 칸 = 동그라미 + 그 0.3배 사이 · 묶음 선 15px, 로고 · + · 아래 아이콘 · 여백 · 상태 줄을 뺀 높이와 견준다
  // 2026-12-16 다시 「접으면 메뉴도 한 줄, 가로 길이를 줄이고, 에이전트가 너무 많아지면 두 줄로 유동적으로」:
  // 처음엔 동그라미 · 메뉴 모두 한 줄(도크 60px). 동그라미를 26px부터 18px까지 줄여 보고 그래도 넘치면 둘 다 두 줄(도크 80px, 24 또는 20px)
  const dotCount = agents.length + office.shells.length;
  const dotGroups = new Set([...agents.map((a) => a.lead.project), ...office.shells.map((s) => s.cwd)]).size;
  const menuCount = labLedger ? 3 : 2;
  // 로고(펴기) · + · 여백 · 상태 줄(약 170px) + 아래 메뉴 (한 줄이면 한 칸 36px씩, 두 줄이면 그 반)
  const dotRoom = (cols: number) => winH - 170 - Math.ceil(menuCount / cols) * 36;
  const dotsHigh = (size: number, cols: number) => Math.ceil(dotCount / cols) * (size + Math.round(size * 0.3)) + Math.max(0, dotGroups - 1) * 15;
  let dotSize = 26;
  while (dotSize > 18 && dotsHigh(dotSize, 1) > dotRoom(1)) dotSize -= 2;
  const dotsTwo = dotsHigh(dotSize, 1) > dotRoom(1);
  if (dotsTwo) dotSize = dotsHigh(24, 2) <= dotRoom(2) ? 24 : 20;

  /** 옆 패널 에이전트 목록과 접은 도크의 동그라미가 같이 받는 것 */
  const panelProps: React.ComponentProps<typeof AgentsPanel> = {
    office: office,
    agents: agents,
    selected: selected,
    onSelect: select,
    onSleep: sleep,
    onEnd: end,
    onWake: wake,
    onEndSleeper: endSleeper,
    onOpenShell: (s) => {
      openShell(s.pane, s.cwd);
      focusTerm();
    },
    leaving: leaving,
    ending: ending,
    waking: waking,
    errors: errors,
    shellOn: activeTab?.kind === "term" ? activeTab.pane : null,
    projects: projects,
    onRemoveProject: (r) => saveProjects(projects.filter((p) => p !== r)),
    onNewIn: (folder, at) => {
      const same = !!addMenu && addFolder === folder;
      setAddFolder(folder);
      setAddMenu(same ? null : at);
    },
    onSleepMenu: toggleSleepMenu,
  };

  return (
    <div
      className={`frame${view ? "" : " no-side"}`}
      style={{ gridTemplateColumns: `${view ? (side.size ?? 300) + 12 : dotsTwo ? 92 : 72}px minmax(0, 1fr)` }}
    >
      {/* 왼쪽 도크 (2026-12-16 캔버스 「Skein 시안 모음」 › 새 모양 2-e 고침): 아이콘 줄과 목록이 둥근 카드 하나.
          펼치면 로고 · 글자 로고 · 깃 · (일 장부) · 설정 · 접기 / 에이전트 | 파일 | 찾기 탭 · + / 목록 (아래 아이콘 줄은 2026-12-17에 로고 줄로 올렸다),
          접으면 60px에 로고(펴기) · + · 동그라미 · 아이콘 한 줄 (많아지면 80px에 두 줄) */}
      {view ? (
        <nav className="dock wide" aria-label="에이전트와 화면 고르기">
          {dockTop}
          <div className="dock-body">
            {view === "agents" ? (
              <AgentsPanel {...panelProps} bare />
            ) : (
              <>
                {view === "search" && root ? (
            <SearchPanel
              root={root}
              roots={allRoots}
              onRoot={setRoot}
              onOpen={openFile}
              focusKey={searchAsk.n}
              seed={searchAsk.seed}
            />
          ) : root ? (
            <FilesPanel
              root={root}
              roots={allRoots}
              onRoot={setRoot}
              files={files}
              project={project}
              active={activeTab?.kind === "file" && activeTab.file.root === root && !activeTab.file.rev ? activeTab.file.path : null}
              onOpen={(path) => openFile({ root, path })}
              onQuick={openQuick}
              onRefresh={() => {
                refreshAsked.current = true;
                setStamp((n) => n + 1);
              }}
              refreshing={filesSpin}
              onDropIn={(paths, dir) => void dropIn(paths, dir, "ask")}
              clash={clash?.root === root ? clash : null}
              onClash={(choice) => (choice && clash ? void dropIn(clash.paths, clash.dir, choice) : setClash(null))}
              onTrash={(path, dir) => void trashIn(path, dir)}
              onCreate={(path, folder) => void createIn(path, folder)}
              notes={noteRoots.has(root)}
            />
          ) : (
            <p className="notice">에이전트가 일하는 저장소가 아직 없어요. 왼쪽 위 + 로 프로젝트를 더해요</p>
          )}
              </>
            )}
          </div>
          <Splitter
            dir="x"
            label="옆 패널 너비"
            className="side-split"
            get={() => side.size ?? 300}
            onSize={side.set}
            onDone={side.commit}
            onReset={side.reset}
          />
        </nav>
      ) : (
        <nav className={`dock narrow${dotsTwo ? " two" : ""}`} aria-label="에이전트와 화면 고르기">
          {/* 로고 = 펴기 (2026-12-16 제안 1 「1번으로」, 누르면 펼친다. 마우스를 올리면 사이드바 아이콘이 덮던 것은 「호버하면 아이콘 나오는데 안 나오게」로 뺐다).
              그래서 위쪽은 로고 · + 둘 (펼친 도크에서 + 가 탭 옆 위쪽이라 접어도 위쪽에) */}
          <button type="button" className="dock-logo" title={`옆 패널 펴기${hint("side")}`} aria-label="옆 패널 펴기" onClick={() => setView("agents")}>
            {logo}
          </button>
          {plusBtn}
          <AgentDots {...panelProps} two={dotsTwo} size={dotSize} />
          <div className="act-grid">
            {gitBtn}
            {ledgerBtn}
            {settingsBtn}
          </div>
        </nav>
      )}

      <main className="main">
        {(tabs.length > 0 || dropTab) && (
        <div className="tabs" role="tablist" aria-label="열린 탭">
          {tabs.map((t) => {
            const f = flags[t.key];
            const on = t.key === active;
            const icon =
              t.kind === "file" ? (
                <FileTypeIcon path={t.file.path} size={15} />
              ) : t.kind === "agent" ? (
                <Bot size={13} />
              ) : t.kind === "term" ? (
                <Terminal size={13} />
              ) : t.kind === "settings" ? (
                <Gear size={13} />
              ) : t.kind === "ledger" ? (
                <LedgerIcon size={13} />
              ) : (
                <GitIcon size={13} />
              );
            const preview = t.kind === "agent" && t.preview;
            return [
              <div
                key={t.key}
                className={`tab ${t.kind}${on ? " on" : ""}${preview ? " preview" : ""}${pinned.has(t.key) ? " pinned" : ""}${tabMenu?.key === t.key ? " menu-on" : ""}`}
                role="tab"
                aria-selected={on}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTabMenu({ key: t.key, at: new DOMRect(e.clientX, e.clientY, 0, 0) });
                }}
              >
                <button
                  type="button"
                  className="tab-name"
                  onClick={() => {
                    if (t.kind === "agent" || t.kind === "term") focusTerm();
                    if (t.key === active) followTab(t);
                    else setActive(t.key);
                  }}
                  onDoubleClick={() => t.kind === "agent" && openAgent(t.id, true)}
                  onAuxClick={(e) => e.button === 1 && closeTab(t.key)}
                  title={t.kind === "file" ? `${t.file.root}/${t.file.path}` : tabTitle(t)}
                >
                  {icon}
                  {tabTitle(t)}
                </button>
                {/* 고정한 탭은 × 자리에 압정: 누르면 고정을 푼다 (VS Code처럼). 저장 안 한 점이 먼저 */}
                {pinned.has(t.key) && !f?.dirty ? (
                  <button type="button" className="tab-x tab-pin" onClick={() => togglePin(t.key)} title="고정 풀기" aria-label={`${tabTitle(t)} 고정 풀기`}>
                    <Pin size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`tab-x${f?.dirty ? " dirty" : ""}`}
                    onClick={() => closeTab(t.key)}
                    title={`닫기${hint("closeTab")}`}
                    aria-label={`${tabTitle(t)} 닫기`}
                  >
                    {f?.dirty ? <i className="dirty-dot" /> : <Close size={12} />}
                  </button>
                )}
              </div>,
              on && dropTab && <DropGhost key="drop-ghost" paths={dropTab} />,
            ];
          })}
          {/* 고른 탭이 없으면 새 탭은 맨 끝에 붙는다 */}
          {dropTab && !tabs.some((t) => t.key === active) && <DropGhost paths={dropTab} />}
        </div>
        )}
        {tabMenu && tabs.some((t) => t.key === tabMenu.key) && (
          <TabMenu
            tab={tabs.find((t) => t.key === tabMenu.key)!}
            keys={tabs.map((t) => t.key)}
            pinned={pinned}
            at={tabMenu.at}
            onClose={() => setTabMenu(null)}
            onCloseTab={closeTab}
            onCloseTabs={closeTabs}
            canReopen={closedTabs.current.length > 0}
            onReopen={reopenTab}
            onPin={togglePin}
            onCopyPath={copyPath}
            agent={(() => {
              const t = tabs.find((x) => x.key === tabMenu.key);
              return t?.kind === "agent" ? agents.find((a) => a.lead.id === t.id)?.lead : undefined;
            })()}
            leaving={leaving}
            onSleep={sleep}
            onEnd={end}
          />
        )}
        {addMenu && (
          <AddMenu
            at={addMenu}
            folder={addFolder ?? newTabCwd}
            onPick={newTab}
            onMore={() => {
              setAddMenu(null);
              showSettingsSection("agents");
              openSettings();
            }}
            onProject={() => {
              setAddMenu(null);
              setAdding({ step: "choose", then: view === "files" ? setRoot : undefined });
            }}
            onClose={() => setAddMenu(null)}
          />
        )}

        <div className={`stage${activeTab?.kind === "agent" || activeTab?.kind === "term" || !activeTab ? " flat" : ""}`}>
          {editorWanted && (
            <div className={`ed-wrap${activeFile ? "" : " off"}`}>
              <Suspense fallback={<div className="stage-empty">편집기 여는 중…</div>}>
                <Workspace
                  ref={ws}
                  request={request}
                  active={activeFile}
                  appDark={theme === "dark"}
                  statusSlot={statusSlot}
                  onFlags={(key, f) => setFlags((x) => ({ ...x, [key]: f }))}
                  onFailed={(key, message) => {
                    removeTab(key, false);
                    say(message);
                  }}
                  onClosed={removeTab}
                  onShow={setActive}
                  onSaved={() => setStamp((n) => n + 1)}
                  onQuickOpen={openQuick}
                  onOpenFile={(root, path) => openFile({ root, path })}
                />
              </Suspense>
            </div>
          )}
          {activeTab?.kind === "agent" && (
            <AgentTab
              key="agent"
              agent={activeAgent}
              title={activeTab.title}
              tabPane={activeTab.id.includes("/") ? null : activeTab.id}
              dark={theme === "dark"}
              error={pane ? errors[pane] : undefined}
              focusKey={termFocus}
              onOpenFile={openFile}
              roots={allRoots}
              paste={paste?.id === activeTab.id ? paste : null}
            />
          )}
          {activeTab?.kind === "term" && (
            <div className="term-tab" key={activeTab.key}>
              <Suspense fallback={<div className="stage-empty">터미널 여는 중…</div>}>
                <AgentTerminal
                  pane={activeTab.pane}
                  cwd={isKeep(activeTab.pane) ? undefined : activeTab.cwd}
                  shell={isKeep(activeTab.pane)}
                  dark={theme === "dark"}
                  focusKey={termFocus}
                  onOpenFile={openFile}
                  roots={allRoots}
                />
              </Suspense>
            </div>
          )}
          {activeTab?.kind === "ledger" && labLedger && (
            <Suspense fallback={null}>
              <LedgerView
                roots={allRoots}
                onAsk={(to, text) => void ledgerAsk(to, text)}
                onOpenTalk={(talk, r) => void openTalk(talk, r)}
                onOpenGit={openGit}
                onPush={ledgerPush}
                onNeed={setLedgerNeed}
                onLater={() => closeTab("ledger")}
                say={say}
              />
            </Suspense>
          )}
          {activeTab?.kind === "settings" && (
            <SettingsView
              theme={theme}
              onTheme={setTheme}
              onEditor={(p) => ws.current?.setEditor(p)}
              onResetOrder={resetAgentOrder}
              projects={projects}
              agentRoots={roots}
              onAddProject={() => void addProject()}
              onAddGithub={() => setAdding({ step: "github" })}
              onRemoveProject={(r) => saveProjects(projects.filter((p) => p !== r))}
            />
          )}
          {/* 깃 그래프 탭은 다른 탭을 보는 동안에도 그대로 두어서 돌아오면 고른 커밋·스크롤·비교 칸이 그대로다 */}
          {tabs.map(
            (t) =>
              t.kind === "git" && (
                <div key={t.key} className={`gg-wrap${t.key === activeTab?.key ? "" : " off"}`}>
                  <GitGraph
                    root={t.root}
                    roots={allRoots.filter((r) => !noteRoots.has(r))}
                    active={t.key === activeTab?.key}
                    onRoot={(r) => {
                      closeTab(t.key);
                      openGit(r);
                    }}
                    onOpenFile={openFile}
                    stamp={stamp}
                    agentsHere={desks.filter((d) => d.cwd === t.root || d.cwd.startsWith(`${t.root}/`)).length}
                    agentsIn={agents
                      .filter((a) => a.lead.cwd === t.root || a.lead.cwd.startsWith(`${t.root}/`))
                      .map((a) => ({ id: a.lead.id, title: a.lead.title, cwd: a.lead.cwd, status: a.lead.status }))}
                    onAsk={askAgent}
                    onChanged={() => setStamp((n) => n + 1)}
                    appDark={theme === "dark"}
                  />
                </div>
              ),
          )}
          {/* 고른 탭이 없으면 시작 화면: 최근 폴더에서 바로 시작 + 쓴 토큰 통계 (2026-12-17 캔버스 「Skein 시안 모음」 › 빈 화면 통계의
              A-3 「적용해줘」. 그 전에는 「왼쪽에서 에이전트를 골라요」 안내만, 사무실은 2026-12-16에 뺐다) */}
          {!activeTab && (
            <Start
              onStart={(cwd, agent) => void newTab(agent, cwd)}
              onPickFolder={(agent) => void addProject((r) => void newTab(agent, r))}
              onGithub={(agent) => setAdding({ step: "github", then: (r) => void newTab(agent, r) })}
            />
          )}
          {toast && <div className="toast">{toast}</div>}
        </div>
      </main>

      <footer className="statusbar">
        <span className="sb-editor" ref={setStatusSlot} />
        <span className="grow" />
        {/* 나를 기다리는 것(허락·보고)은 아이콘 줄의 에이전트 배지 한 곳에만. 여기는 맥 사정만 (메모리 · 저장공간) */}
        <span
          className={`sb-item${heavy ? " heavy" : ""}`}
          title={
            heavy
              ? `깨어 있는 에이전트가 이 맥 메모리(${mb(office.ram_mb)})의 4분의 1을 넘게 써요. 쉬는 에이전트를 퇴근시키면 줄어요`
              : "깨어 있는 에이전트가 쓰는 메모리 (Activity Monitor와 같은 값)"
          }
        >
          <Chip size={12} /> {mb(office.payroll_mb)}
        </span>
        {/* 저장공간은 설정 › 모양에서 켠 사람만 (끄면 묻지도 않는다) */}
        {settings.showDisk && <DiskItem />}
        {(office.sleepers.length > 0 || agents.some((a) => a.lead.can_sleep && a.lead.status === "idle" && a.lead.pane)) && (
          <button
            type="button"
            className="sb-item sleep-open"
            title={office.sleepers.length ? `퇴근한 에이전트 ${office.sleepers.length}명 · 눌러서 깨우기 · 모두 퇴근` : "쉬는 에이전트 모두 퇴근"}
            onClick={(e) => toggleSleepMenu(e.currentTarget.getBoundingClientRect())}
          >
            <Leave size={12} /> {office.sleepers.length || ""}
          </button>
        )}
        {project && (
          <button type="button" className="sb-item" onClick={toggleGit} title={`${base(project.root)} · 깃 그래프${hint("git")}`}>
            <Branch size={12} /> {project.branch}
            {project.ahead ? ` ↑${project.ahead}` : ""}
            {project.behind ? ` ↓${project.behind}` : ""}
          </button>
        )}
        <AccountButton say={say} />
      </footer>

      <Tips />
      <Chatter agents={agents} activities={activities} on={settings.chatter} />
      {setup && <AgentSetup onDone={() => setSetup(false)} />}
      {sleepMenu && (
        <SleepMenu
          office={office}
          agents={agents}
          at={sleepMenu}
          leaving={leaving}
          waking={waking}
          errors={errors}
          onSleep={sleep}
          onWake={wake}
          onClose={() => setSleepMenu(null)}
        />
      )}

      {adding && (
        <AddProjectDialog
          step={adding.step}
          initial={adding.initial}
          projects={projects}
          onFolder={() => {
            setAdding(null);
            void addProject(adding.then);
          }}
          onCloned={cloned}
          onClose={() => setAdding(null)}
        />
      )}

      {quick !== null && root && (
        <QuickOpen
          initial={quick}
          files={files ?? []}
          recent={recent}
          onClose={() => setQuick(null)}
          onPick={(p) => {
            setQuick(null);
            openFile({ root, path: p });
          }}
        />
      )}
    </div>
  );
}

function ActButton(props: {
  on?: boolean;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  btnRef?: React.Ref<HTMLButtonElement>;
  /** + 메뉴를 여는 단추 (메뉴 바깥 누르기로 치지 않는다) */
  addMenu?: boolean;
}) {
  return (
    <button
      type="button"
      ref={props.btnRef}
      data-add-menu={props.addMenu ? "" : undefined}
      className={`act${props.on ? " on" : ""}`}
      onClick={props.onClick}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.on}
    >
      {props.children}
    </button>
  );
}

/** 탭 줄 + 메뉴: 새 터미널, 새 에이전트 (모두 키퍼에) */
function AddMenu(props: {
  at: DOMRect;
  folder: string | null;
  onPick: (agent: string | null) => void;
  /** 설정 → 에이전트 열기 */
  onMore: () => void;
  /** 프로젝트 추가 창 (도크의 + 에서 열 때) */
  onProject?: () => void;
  onClose: () => void;
}) {
  const s = useSettings();
  const catalog = useCatalog();
  const agents = menuAgents(s, catalog);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if ((e.target as Element).closest?.(".tab-add, [data-add-menu]")) return;
      if (!box.current?.contains(e.target as Node)) props.onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    // 첫 줄에 포커스: ⌘T로 열면 ↑↓·Enter로 바로 고른다 (2026-12-15)
    box.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
    };
  }, []);
  /** ↑↓로 줄을 옮긴다 (Enter는 단추가 받는다) */
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const where = props.folder ? base(props.folder) : "홈 폴더";
  // 단추 아래에 펴고, 창 아래로 넘치면 단추 위로 (에이전트 목록 아래쪽 프로젝트의 + 에서 열 때)
  const [top, setTop] = useState(props.at.bottom + 4);
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    const below = props.at.bottom + 4;
    setTop(below + h > window.innerHeight - 8 ? Math.max(8, props.at.top - 4 - h) : below);
  }, [props.at]);
  return (
    <div className="menu add-menu" role="menu" ref={box} style={{ top, left: Math.max(8, props.at.right - 240) }} onKeyDown={arrows}>
      <span className="menu-note">{where}에서 열어요</span>
      <button
        type="button"
        role="menuitem"
        onClick={() => props.onPick(null)}
        title="키퍼에 셸을 띄워요. 탭이나 Skein을 닫아도 셸과 그 안의 서버·빌드는 계속 돌아요 (에이전트 목록의 터미널 묶음에서 다시 열고 꺼요)"
      >
        <Terminal size={14} /> 새 터미널
      </button>
      {agents.map((a) => (
        <button
          key={a.id}
          type="button"
          role="menuitem"
          onClick={() => props.onPick(a.id)}
          disabled={a.installed === false}
          title={a.installed === false ? `${a.custom ? commandWord(a.custom.command) : a.name} 명령을 이 맥에서 찾지 못했어요` : "키퍼에 띄워요 (Skein을 꺼도 남아요)"}
        >
          <KindMark kind={a.id} size={14} /> 새 {a.name}
          {a.installed === false && <small className="menu-off">없음</small>}
        </button>
      ))}
      <hr />
      {props.onProject && (
        <button type="button" role="menuitem" onClick={props.onProject} title="이 맥의 폴더나 GitHub 저장소를 프로젝트로 더해요">
          <Plus size={14} /> 프로젝트 추가…
        </button>
      )}
      <button type="button" role="menuitem" className="menu-more" onClick={props.onMore}>
        에이전트 고르기·더하기…
      </button>
    </div>
  );
}

/**
 * 탭 오른쪽 클릭 메뉴 (2026-12-17 「위에 탭 contextmenu로 현재탭 닫기, 오른쪽 탭 닫기, 전부 닫기 왼쪽탭 닫기」).
 * 닫기는 그 탭 하나라 저장 안 한 파일이면 편집기가 묻고, 여러 개를 닫는 나머지는 저장 안 한 파일 탭을 남긴다 (`closeTabs`).
 * 에이전트·터미널 탭은 탭만 닫혀서 에이전트는 계속 돈다
 */
function TabMenu(props: {
  tab: Tab;
  keys: string[];
  /** 고정한 탭: 여러 탭 닫기에서 빠진다 */
  pinned: Set<string>;
  at: DOMRect;
  onClose: () => void;
  onCloseTab: (key: string) => void;
  onCloseTabs: (keys: string[], keep: string | null) => void;
  canReopen: boolean;
  onReopen: () => void;
  onPin: (key: string) => void;
  onCopyPath: (tab: Extract<Tab, { kind: "file" }>) => void;
  /** 에이전트 탭이면 그 에이전트 (퇴근 · 종료, 왼쪽 목록 줄의 … 메뉴와 같다) */
  agent?: Agent["lead"];
  leaving: string[];
  onSleep: (panes: string[]) => void;
  onEnd: (pane: string) => void;
}) {
  const { tab, keys, pinned, at, onClose, onCloseTab, onCloseTabs, agent } = props;
  const tabKey = tab.key;
  /** 「에이전트 종료」를 누르고 한 번 더 묻는 중 */
  const [asking, setAsking] = useState(false);
  // 다시 누를 단추가 없다 (":not(*)"는 아무것도 안 맞는다): 탭을 누르면 메뉴가 닫히고, 다른 탭을 오른쪽 클릭하면 그 탭에서 다시 열린다
  const { box, pos } = useMenuBox(at, ":not(*)", onClose, [asking]);
  const free = (ks: string[]) => ks.filter((k) => !pinned.has(k));
  const i = keys.indexOf(tabKey);
  const left = free(keys.slice(0, i));
  const right = free(keys.slice(i + 1));
  const all = free(keys);
  const isPinned = pinned.has(tabKey);
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  const key = (id: ShortcutId) => hint(id).trim().slice(1, -1);
  const pane = agent?.pane;
  if (asking && agent && pane)
    return (
      <div className="menu tab-menu" role="menu" ref={box} style={pos} aria-label="탭 메뉴">
        <div className="menu-ask">
          <b>{agent.title}</b>
          <span>
            {agent.status === "working" || agent.status === "blocked" ? "하던 일을 멈추고 나가요." : "에이전트를 끝내요."} 자리도 같이
            닫혀요. 대화는 나중에 <code>claude --resume</code>으로 다시 열 수 있어요.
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
      </div>
    );
  return (
    <div className="menu tab-menu" role="menu" ref={box} style={pos} aria-label="탭 메뉴">
      <button type="button" role="menuitem" onClick={run(() => onCloseTab(tabKey))}>
        <Close size={14} /> 닫기{key("closeTab") && <span className="menu-key">{key("closeTab")}</span>}
      </button>
      <button type="button" role="menuitem" disabled={!left.length && !right.length} onClick={run(() => onCloseTabs([...left, ...right], tabKey))}>
        <CloseOthers size={14} /> 다른 탭 닫기
      </button>
      <button type="button" role="menuitem" disabled={!left.length} onClick={run(() => onCloseTabs(left, tabKey))}>
        <CloseLeft size={14} /> 왼쪽 탭 닫기
      </button>
      <button type="button" role="menuitem" disabled={!right.length} onClick={run(() => onCloseTabs(right, tabKey))}>
        <CloseRight size={14} /> 오른쪽 탭 닫기
      </button>
      <hr />
      <button type="button" role="menuitem" disabled={!all.length} onClick={run(() => onCloseTabs(all, isPinned ? tabKey : null))}>
        <CloseAll size={14} /> 전부 닫기
      </button>
      <button type="button" role="menuitem" disabled={!props.canReopen} onClick={run(props.onReopen)}>
        <Reopen size={14} /> 닫은 탭 다시 열기{key("reopenTab") && <span className="menu-key">{key("reopenTab")}</span>}
      </button>
      <hr />
      <button
        type="button"
        role="menuitem"
        onClick={run(() => props.onPin(tabKey))}
        title={isPinned ? undefined : "탭 줄 맨 앞에 두고, 여러 탭을 한 번에 닫을 때 남겨요"}
      >
        <Pin size={14} /> {isPinned ? "고정 풀기" : "탭 고정"}
      </button>
      {tab.kind === "file" && (
        <button type="button" role="menuitem" onClick={run(() => props.onCopyPath(tab))} title="저장소에서부터의 경로와 커서 줄 (src/App.tsx:285)">
          <Copy size={14} /> 경로 복사
        </button>
      )}
      {agent && pane && (
        <>
          <hr />
          {agent.can_sleep && (
            <button
              type="button"
              role="menuitem"
              disabled={props.leaving.length > 0}
              onClick={run(() => props.onSleep([pane]))}
              title="Ctrl+C로 닫고, 퇴근 창에서 같은 대화로 다시 깨울 수 있어요"
            >
              <Leave size={14} /> 퇴근시키기
            </button>
          )}
          <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)}>
            <Power size={14} /> 에이전트 종료
          </button>
        </>
      )}
    </div>
  );
}

/** 끄는 동안 탭 줄에 뜨는 유령 탭: 놓으면 새 탭이 이 자리(지금 탭 바로 뒤, `addTab`)에 생긴다.
 *  2026-12-11 「놓으면 새 탭을 열어요 위치가 제일 상단 탭에」 (처음엔 화면 위쪽 가운데에 떠 있는 안내였다) */
function DropGhost({ paths }: { paths: string[] }) {
  const first = paths[0] ?? "";
  const name = first.slice(first.lastIndexOf("/") + 1);
  return (
    <div
      className="tab ghost"
      aria-hidden="true"
      ref={(el) => {
        // 탭이 많아 넘치면 보이게 탭 줄만 민다 (scrollIntoView는 바깥 화면까지 민다)
        const bar = el?.parentElement;
        if (!el || !bar) return;
        if (el.offsetLeft + el.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = el.offsetLeft + el.offsetWidth - bar.clientWidth;
        else if (el.offsetLeft < bar.scrollLeft) bar.scrollLeft = el.offsetLeft;
      }}
    >
      <span className="tab-name">
        <FileTypeIcon path={first} size={15} />
        {name}
        {paths.length > 1 && <em>외 {paths.length - 1}개</em>}
      </span>
      <span className="tab-ghost-note">놓으면 새 탭에서 열어요</span>
    </div>
  );
}
