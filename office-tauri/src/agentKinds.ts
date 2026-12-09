// 띄울 수 있는 에이전트 목록 (Rust agents.rs, herdr와 같은 24가지)과 직접 추가한 에이전트.
// 이 맥에 설치됐는지는 로그인 셸로 찾아서(0.5초쯤) 처음 쓸 때 한 번만 묻는다. 설정의 에이전트 묶음을 열면 다시 찾는다.
import { useSyncExternalStore } from "react";
import { call } from "./bridge";
import { FIRST_AGENTS, getSettings, type Settings } from "./settings";
import type { AgentEntry, CustomAgent } from "./types";

export type Catalog = {
  agents: AgentEntry[];
  /** 직접 추가한 명령의 첫 낱말 → 찾은 자리 (없으면 null) */
  extra: Record<string, string | null>;
  loading: boolean;
  error: string | null;
};

let state: Catalog = { agents: [], extra: {}, loading: false, error: null };
let asked: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** 명령의 첫 낱말 (설치됐는지 볼 실행 파일) */
export function commandWord(command: string): string {
  return command.trim().split(/\s+/)[0] ?? "";
}

/** 목록과 설치된 자리를 (다시) 받는다. `force`: 다시 묻는다 (적어 둔 결과를 쓰고 새 이름만 찾는다). `refresh`: 설치된 것을 모두 다시 찾는다 (설정의 다시 찾기) */
export function loadCatalog(force = false, refresh = false): Promise<void> {
  if (asked && !force) return asked;
  state = { ...state, loading: true, error: null };
  emit();
  const extra = getSettings().customAgents.map((c) => commandWord(c.command)).filter(Boolean);
  asked = call<{ agents: AgentEntry[]; extra: Record<string, string | null> }>("agent_catalog", { extra, refresh })
    .then((r) => {
      state = { agents: r.agents, extra: r.extra, loading: false, error: null };
    })
    .catch((e) => {
      state = { ...state, loading: false, error: String(e) };
    })
    .finally(emit);
  return asked;
}

function subscribe(f: () => void) {
  subs.add(f);
  if (!asked) void loadCatalog();
  return () => subs.delete(f);
}

export function useCatalog(): Catalog {
  return useSyncExternalStore(subscribe, () => state);
}

/** 화면에 부를 이름: Claude·Codex는 짧게, 직접 추가한 것은 정한 이름, 나머지는 목록의 이름 */
export function agentName(kind: string, s: Settings = getSettings()): string {
  if (kind === "claude") return "Claude";
  if (kind === "codex") return "Codex";
  return s.customAgents.find((c) => c.id === kind)?.name ?? state.agents.find((a) => a.id === kind)?.name ?? kind;
}

/** + 메뉴에 보일 에이전트 하나 */
export type MenuAgent = {
  id: string;
  name: string;
  /** 설치돼 있다 (모르면 null: 목록을 받는 중) */
  installed: boolean | null;
  custom: CustomAgent | null;
};

/** + 메뉴의 에이전트들: 고른 목록 차례대로, 그다음 직접 추가한 것 */
export function menuAgents(s: Settings, c: Catalog): MenuAgent[] {
  const ids = s.agents ?? FIRST_AGENTS;
  const known = c.agents.length > 0;
  const fromList = ids.map((id) => {
    const e = c.agents.find((a) => a.id === id);
    return { id, name: agentName(id, s), installed: known ? !!e?.path : null, custom: null };
  });
  const custom = s.customAgents.map((a) => {
    const word = commandWord(a.command);
    const found = c.extra[word];
    return { id: a.id, name: a.name, installed: found === undefined ? null : found !== null, custom: a };
  });
  return [...fromList.filter((a) => !known || c.agents.some((e) => e.id === a.id)), ...custom];
}

// ── 글자 아이콘 (Claude·Codex 말고): 이름 첫 글자 + 종류마다 다른 색 ──

const HUES = ["#4f7cff", "#0ea5a4", "#8b5cf6", "#e0566d", "#d98a00", "#2f9e5b", "#c2549d", "#5b6b84"];

export function monoColor(kind: string): string {
  let h = 0;
  for (const c of kind) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

export function monoLetter(kind: string): string {
  const name = agentName(kind);
  return (name.match(/[A-Za-z0-9가-힣]/)?.[0] ?? "?").toUpperCase();
}
