// 설정 (설정 탭에서 바꾼다). 이 컴퓨터의 localStorage `ggl.settings`에 남는다.
// 테마·그래프 켜기·편집기 설정은 원래 자리(App, 편집기)에 따로 남고, 여기에는 그 밖의 것만 둔다.
import { useSyncExternalStore } from "react";

export type Settings = {
  /** 그래프 점·도는 호·맥박을 움직인다 */
  motion: boolean;
  /** 움직임을 초당 몇 번 옮길지 */
  fps: number;
  /** 끝난 에이전트를 ggl에서 열면 herdr에도 봤다고 알린다 (herdr 화면이 그 창으로 옮겨 간다) */
  markSeen: boolean;
  /** 대화창 글자 크기 */
  termFontSize: number;
  /** herdr가 휠 한 칸에 넘기는 줄 수 (herdr 설정과 같게) */
  wheelLines: number;
};

export const DEFAULTS: Settings = { motion: true, fps: 30, markSeen: true, termFontSize: 13, wheelLines: 3 };
const KEY = "ggl.settings";

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const subs = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // 저장할 수 없는 곳: 이번 실행 동안만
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
