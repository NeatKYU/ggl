// 단축키 (2026-12-11 「설정에서 단축키 변경할 수 있도록 해줘」): 앱이 듣는 키를 이 표 하나에 모은다.
// 설정 → 단축키에서 바꾼 것만 `ggl.settings`의 `keys`에 남는다 (id → 키, 빈 글 = 없음). 나머지는 처음 값(`def`).
// 키는 누른 자리(`KeyboardEvent.code`)로 적는다: 한글 입력 중에도 ⌘ㅔ가 아니라 ⌘P로 잡힌다. 모양은 "Ctrl+Alt+Shift+Meta+KeyP"처럼
// 꾸밈키를 늘 이 차례로.
// 앱 전체 키(`app`)는 App.tsx가 창에서 가장 먼저(capture) 잡아서 편집기·대화창의 키보다 앞선다. 편집기 키는 편집기(extensions.ts)가,
// 미리보기·그림 탭 배율은 Workspace가, 비교 칸 키는 GitDiff가, 그림 비교 배율은 ImageDiff가 이 표로 본다.
import { getSettings, setSettings } from "./settings";

export type ShortcutId =
  | "quickOpen"
  | "findFiles"
  | "git"
  | "agents"
  | "files"
  | "side"
  | "closeTab"
  | "reopenTab"
  | "nextTab"
  | "prevTab"
  | "settings"
  | "nextNeed"
  | "newTab"
  | "save"
  | "find"
  | "replace"
  | "preview"
  | "diffPrev"
  | "diffNext"
  | "imgIn"
  | "imgOut"
  | "imgFit";

export type Shortcut = { id: ShortcutId; title: string; def: string; where?: string; app?: boolean };

export const SHORTCUTS: Shortcut[] = [
  { id: "quickOpen", title: "파일 찾기", def: "Meta+KeyP", app: true },
  // 2026-12-15 「vscode에서 검색어로 전체파일 검색하는 기능 … cmd+shift+f 로」
  { id: "findFiles", title: "파일 내용 찾기", def: "Shift+Meta+KeyF", app: true },
  { id: "git", title: "깃 그래프", def: "Ctrl+Shift+KeyG", app: true },
  { id: "agents", title: "에이전트 목록", def: "Shift+Meta+KeyA", app: true },
  { id: "files", title: "파일 목록", def: "Shift+Meta+KeyE", app: true },
  { id: "side", title: "옆 패널 접기 · 펴기", def: "Meta+KeyB", app: true },
  { id: "closeTab", title: "탭 닫기", def: "Meta+KeyW", app: true },
  // 2026-12-17 탭 메뉴에 여러 탭 닫기를 넣은 뒤 「닫은 탭 다시 열기」: 실수로 「전부 닫기」를 눌러도 되돌린다
  { id: "reopenTab", title: "닫은 탭 다시 열기", def: "Shift+Meta+KeyT", app: true },
  { id: "nextTab", title: "다음 탭", def: "Ctrl+Tab", app: true },
  { id: "prevTab", title: "이전 탭", def: "Ctrl+Shift+Tab", app: true },
  { id: "settings", title: "설정", def: "Meta+Comma", app: true },
  // 2026-12-15 페르소나 평가: 「나를 기다리는 에이전트로 바로 가는 키가 없다」. 허락 → 답 기다림 → 안 읽음 차례로, 목록 순서대로 돈다
  { id: "nextNeed", title: "다음 나 필요 (허락 · 안 읽음)", def: "Shift+Meta+KeyU", app: true },
  { id: "newTab", title: "새 터미널 · 새 에이전트 메뉴", def: "Meta+KeyT", app: true },
  { id: "save", title: "저장", def: "Meta+KeyS", where: "편집기" },
  { id: "find", title: "찾기", def: "Meta+KeyF", where: "편집기" },
  { id: "replace", title: "바꾸기", def: "Alt+Meta+KeyF", where: "편집기" },
  { id: "preview", title: "마크다운 미리보기", def: "Shift+Meta+KeyV", where: "편집기" },
  { id: "diffPrev", title: "앞의 바뀐 곳", def: "Alt+ArrowUp", where: "깃 그래프 비교 칸" },
  { id: "diffNext", title: "다음 바뀐 곳", def: "Alt+ArrowDown", where: "깃 그래프 비교 칸" },
  { id: "imgIn", title: "그림 확대", def: "Meta+Equal", where: "그림 탭 · 그림 비교" },
  { id: "imgOut", title: "그림 축소", def: "Meta+Minus", where: "그림 탭 · 그림 비교" },
  { id: "imgFit", title: "그림 맞춤 ↔ 실제 크기", def: "Meta+Digit0", where: "그림 탭 · 그림 비교" },
];

const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));
const MODS: ["ctrlKey" | "altKey" | "shiftKey" | "metaKey", string, string][] = [
  ["ctrlKey", "Ctrl", "⌃"],
  ["altKey", "Alt", "⌥"],
  ["shiftKey", "Shift", "⇧"],
  ["metaKey", "Meta", "⌘"],
];

/** 누른 키 → "Ctrl+Shift+KeyA" (꾸밈키만 눌렀으면 null) */
export function chordOf(e: KeyboardEvent): string | null {
  if (!e.code || /^(Shift|Control|Alt|Meta|OS|CapsLock|Fn)/.test(e.code)) return null;
  return [...MODS.filter(([k]) => e[k]).map(([, name]) => name), e.code].join("+");
}

/** 지금 쓰는 키 (빈 글 = 없음) */
export function keyOf(id: ShortcutId): string {
  const own = getSettings().keys[id];
  return typeof own === "string" ? own : (BY_ID.get(id)?.def ?? "");
}

/** e가 이 단축키인가 (한글 조합 중인 키는 아니다) */
export function hit(e: KeyboardEvent, id: ShortcutId): boolean {
  const key = keyOf(id);
  return !!key && !e.isComposing && chordOf(e) === key;
}

/** e에 맞는 단축키 (`app`이면 앱 전체 키만) */
export function which(e: KeyboardEvent, app?: boolean): ShortcutId | null {
  if (e.isComposing) return null;
  const chord = chordOf(e);
  if (!chord) return null;
  return SHORTCUTS.find((s) => (app === undefined || !!s.app === app) && keyOf(s.id) === chord)?.id ?? null;
}

const NAMES: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Tab: "Tab",
  Enter: "↩",
  Space: "Space",
  Backspace: "⌫",
  Delete: "⌦",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Home: "Home",
  End: "End",
  PageUp: "PgUp",
  PageDown: "PgDn",
};

/** "Ctrl+Shift+KeyA" → "⌃⇧A" (macOS 차례: ⌃⌥⇧⌘) */
export function label(chord: string): string {
  if (!chord) return "";
  const parts = chord.split("+");
  const code = parts.pop()!;
  const mods = MODS.filter(([, name]) => parts.includes(name))
    .map(([, , sym]) => sym)
    .join("");
  const key = NAMES[code] ?? code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "숫자판 ");
  return mods + key;
}

/** 말풍선 끝에 붙일 " (⌘P)" (없앴으면 빈 글) */
export function hint(id: ShortcutId): string {
  const k = keyOf(id);
  return k ? ` (${label(k)})` : "";
}

/** macOS와 글 편집이 쓰는 키: 앱이 가져가면 복사·붙여넣기·끄기가 안 된다 */
const RESERVED: Record<string, string> = {
  "Meta+KeyC": "복사",
  "Meta+KeyV": "붙여넣기",
  "Meta+KeyX": "잘라내기",
  "Meta+KeyA": "모두 고르기",
  "Meta+KeyZ": "되돌리기",
  "Shift+Meta+KeyZ": "다시 하기",
  "Meta+KeyQ": "끄기",
  "Meta+KeyH": "가리기",
  "Alt+Meta+KeyH": "다른 앱 가리기",
  "Meta+KeyM": "내리기",
  "Meta+Tab": "앱 바꾸기",
  "Meta+Space": "Spotlight",
  "Meta+Backquote": "창 바꾸기",
};

/** 이 키를 단축키로 쓸 수 없는 까닭 (쓸 수 있으면 null) */
export function problem(chord: string): string | null {
  if (RESERVED[chord]) return `macOS의 ${RESERVED[chord]} 키예요`;
  const parts = chord.split("+");
  const code = parts[parts.length - 1];
  const fn = /^F\d+$/.test(code);
  if (!fn && !parts.some((p) => p === "Meta" || p === "Ctrl" || p === "Alt")) return "⌘·⌃·⌥ 가운데 하나와 같이 눌러 주세요 (F1~F12는 혼자도 돼요)";
  return null;
}

/**
 * id에 chord를 정한다 (빈 글 = 없앰). 같은 키를 쓰던 다른 단축키는 비우고 그 이름을 돌려준다.
 * 처음 값과 같아지면 남긴 것을 지운다.
 */
export function setKey(id: ShortcutId, chord: string): string | null {
  const keys = { ...getSettings().keys };
  let moved: string | null = null;
  if (chord) {
    for (const s of SHORTCUTS) {
      if (s.id !== id && keyOf(s.id) === chord) {
        keys[s.id] = "";
        moved = s.title;
      }
    }
  }
  if (chord === BY_ID.get(id)?.def) delete keys[id];
  else keys[id] = chord;
  setSettings({ keys });
  return moved;
}

/** 처음 값으로 (그 키를 다른 단축키가 쓰고 있으면 그쪽을 비운다) */
export function resetKey(id: ShortcutId): string | null {
  return setKey(id, BY_ID.get(id)?.def ?? "");
}

export function resetAllKeys() {
  setSettings({ keys: {} });
}

/** 설정에서 키를 받는 중: 앱 단축키가 그 키를 가져가지 않게 (App.tsx가 본다) */
let recording = false;
export const isRecording = () => recording;
export const setRecording = (on: boolean) => {
  recording = on;
};
