// 설정 (설정 탭에서 바꾼다). 이 컴퓨터의 localStorage `ggl.settings`에 남는다.
// 테마·편집기 설정은 원래 자리(App, 편집기)에 따로 남고, 여기에는 그 밖의 것만 둔다.
import { useSyncExternalStore } from "react";
import type { CustomAgent } from "./types";

export type Settings = {
  /** 로딩 글자 · 상태 점 맥박 · 말풍선이 나타날 때를 움직인다 */
  motion: boolean;
  /** 움직임을 초당 몇 번 옮길지 */
  fps: number;
  /** 대화창 글자 크기 */
  termFontSize: number;
  /** 대화창에서 휠 한 칸에 넘기는 줄 수 */
  wheelLines: number;
  /** + 단추로 새 Claude를 켤 때 권한 확인 건너뛰기 (`--dangerously-skip-permissions`) */
  claudeBypass: boolean;
  /** 새 Claude의 모델 (`--model`). 빈 글이면 붙이지 않는다 = Claude 설정(`~/.claude/settings.json`) 그대로 */
  claudeModel: string;
  /** 새 Claude의 추론 강도 (`--effort`, low~max). 빈 글이면 Claude 설정 그대로 */
  claudeEffort: string;
  /** 새 Claude에 더 붙일 옵션 (셸처럼 빈칸으로 나누고 따옴표로 묶는다) */
  claudeArgs: string;
  /** 새 Codex를 켤 때 승인·샌드박스 건너뛰기 (`--dangerously-bypass-approvals-and-sandbox`) */
  codexBypass: boolean;
  /** 새 Codex의 모델 (`--model`). 빈 글이면 Codex 설정(`~/.codex/config.toml`) 그대로 */
  codexModel: string;
  /** 새 Codex의 추론 강도 (`-c model_reasoning_effort=`). 빈 글이면 Codex 설정 그대로 */
  codexEffort: string;
  codexArgs: string;
  /** 앱을 켤 때 열 탭 (none = 탭 없이 빈 안내) */
  startTab: "none" | "git";
  /** 탭 줄의 + 메뉴에 보일 에이전트 (agents.rs 목록의 id). null이면 아직 안 골랐다: 처음 켤 때 묻는다 */
  agents: string[] | null;
  /** 설정에서 직접 추가한 에이전트 (늘 + 메뉴에 보인다) */
  customAgents: CustomAgent[];
  /** 바꾼 단축키만: 단축키 id → 키 ("Meta+KeyP", 빈 글 = 없앰). 나머지는 shortcuts.ts의 처음 값 */
  keys: Record<string, string>;
  /** Skein 창이 뒤에 있을 때 허락을 기다리거나 일을 끝낸 에이전트를 맥 알림으로 알린다 (2026-12-15) */
  notify: boolean;
  /** 알림 소리: macOS 소리 이름 (`NOTIFY_SOUNDS`), 빈 글 = 소리 없음 */
  notifySound: string;
  /** 알림을 끈 프로젝트의 이름 (에이전트 목록 묶음 이름 = `Agent.lead.project`, 그 묶음의 … 메뉴에서) */
  notifyMuted: string[];
  /** 실험실 › 채팅 보기 (2026-12-16): Claude 에이전트 탭을 대화 기록으로 그린 말풍선으로 읽는다 (`ChatView.tsx`) */
  labChat: boolean;
  /** 실험실 › 일 장부 (2026-12-16 「일 장부도 실험기능으로 넣어두고 개발할게」): 도크 단추 · 배지 · 뒤에서 10분마다 다시 만들기 (`Ledger.tsx`, Rust `ledger_watch`) */
  labLedger: boolean;
  /** 왼쪽 에이전트가 가끔 하는 일을 혼잣말 말풍선으로 (2026-12-16, `chatter.tsx`) */
  chatter: boolean;
  /** 아래 상태 줄에 이 맥에 남은 저장공간 (2026-12-17, `disk.tsx`). 보고 싶은 사람만 켠다: 끄면 묻지도 않는다 */
  showDisk: boolean;
  /** 편집기에서 마지막 줄 아래로도 한 화면만큼 더 스크롤 (VS Code `editor.scrollBeyondLastLine`, CodeMirror `scrollPastEnd`, 2026-12-17) */
  scrollPastEnd: boolean;
};

export const DEFAULTS: Settings = {
  motion: true,
  fps: 30,
  termFontSize: 13,
  wheelLines: 3,
  claudeBypass: false,
  claudeModel: "",
  claudeEffort: "",
  claudeArgs: "",
  codexBypass: false,
  codexModel: "",
  codexEffort: "",
  codexArgs: "",
  startTab: "none",
  agents: null,
  customAgents: [],
  keys: {},
  notify: true,
  notifySound: "Glass",
  notifyMuted: [],
  labChat: false,
  labLedger: false,
  chatter: true,
  showDisk: false,
  scrollPastEnd: true,
};

/** 고를 수 있는 알림 소리 (`/System/Library/Sounds`) */
export const NOTIFY_SOUNDS = ["Glass", "Ping", "Tink", "Pop", "Purr", "Hero", "Submarine", "Funk", "Bottle", "Frog", "Morse", "Sosumi", "Blow", "Basso"];

/**
 * 걷는 빠르기 (초당 걸음, 설정의 밀대).
 * far = 먼 길도 이 걸음 수 안에 닿는다 (길이 더 길면 한 걸음에 여러 칸)
 */

/** 고르기 전(예전 Skein에서 넘어온 사람)에는 Claude·Codex만 */
export const FIRST_AGENTS = ["claude", "codex"];

export const BYPASS_FLAG = { claude: "--dangerously-skip-permissions", codex: "--dangerously-bypass-approvals-and-sandbox" };

/** 셸처럼 옵션 글을 나눈다: 빈칸으로 나누고, 따옴표('…', "…") 안의 빈칸은 그대로 둔다 */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let has = false;
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else cur += c;
  }
  if (has || cur) out.push(cur);
  return out;
}

const KEY = "ggl.settings";

/** 남긴 값에서 지금 있는 설정만 읽는다 (뺀 설정이 남아 다시 저장되지 않게) */
function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const s: Settings = { ...DEFAULTS };
    if (saved && typeof saved === "object")
      for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (k in saved) (s as Record<string, unknown>)[k] = saved[k];
    const keys: unknown = s.keys;
    s.keys =
      keys && typeof keys === "object" && !Array.isArray(keys)
        ? Object.fromEntries(Object.entries(keys).filter(([, v]) => typeof v === "string"))
        : {};
    const muted: unknown = s.notifyMuted;
    s.notifyMuted = Array.isArray(muted) ? muted.filter((m): m is string => typeof m === "string") : [];
    if (typeof s.notifySound !== "string") s.notifySound = DEFAULTS.notifySound;
    if (typeof s.labChat !== "boolean") s.labChat = DEFAULTS.labChat;
    if (typeof s.labLedger !== "boolean") s.labLedger = DEFAULTS.labLedger;
    if (typeof s.chatter !== "boolean") s.chatter = DEFAULTS.chatter;
    if (typeof s.showDisk !== "boolean") s.showDisk = DEFAULTS.showDisk;
    if (typeof s.scrollPastEnd !== "boolean") s.scrollPastEnd = DEFAULTS.scrollPastEnd;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const subs = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

/** `save: false`면 이번 실행 동안만 바꾼다 (자가 시험이 사용자 설정을 남기지 않게) */
export function setSettings(patch: Partial<Settings>, { save = true } = {}) {
  current = { ...current, ...patch };
  if (save) {
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      // 저장할 수 없는 곳: 이번 실행 동안만
    }
  }
  subs.forEach((f) => f());
}

export function onSettings(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function useSettings(): Settings {
  return useSyncExternalStore(onSettings, getSettings);
}

/** 새 에이전트를 켤 때 붙일 옵션 (설정에서). Claude·Codex만 옵션 칸이 있다.
 * 권한 건너뛰기 → 모델 → 추론 강도 → 추가 옵션 차례. 추가 옵션에 같은 것을 적었으면 그쪽을 따른다 */
export function launchArgs(kind: string, s: Settings = current): string[] {
  if (kind !== "claude" && kind !== "codex") return [];
  const claude = kind === "claude";
  const bypass = claude ? s.claudeBypass : s.codexBypass;
  const model = (claude ? s.claudeModel : s.codexModel).trim();
  const effort = (claude ? s.claudeEffort : s.codexEffort).trim();
  const extra = splitArgs(claude ? s.claudeArgs : s.codexArgs);
  // Codex는 -m도 같은 뜻이다
  const ownModel = extra.some((a) => a === "--model" || a.startsWith("--model=") || (!claude && a === "-m"));
  // Codex는 추론 강도 옵션이 따로 없어서 설정 값 덮어쓰기(-c)로 준다
  const ownEffort = claude ? extra.some((a) => a === "--effort" || a.startsWith("--effort=")) : extra.some((a) => a.includes("model_reasoning_effort"));
  return [
    ...(bypass && !extra.includes(BYPASS_FLAG[kind]) ? [BYPASS_FLAG[kind]] : []),
    ...(model && !ownModel ? ["--model", model] : []),
    ...(effort && !ownEffort ? (claude ? ["--effort", effort] : ["-c", `model_reasoning_effort=${effort}`]) : []),
    ...extra,
  ];
}
