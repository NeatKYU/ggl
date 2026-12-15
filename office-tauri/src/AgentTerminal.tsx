// 에이전트 대화창: 키퍼 자리의 화면을 그대로 띄운다 (Rust가 키퍼 소켓에 붙는다, term.rs).
// 눌러서 고르면 키가 에이전트로 간다. 탭을 닫거나 다른 탭으로 가면 붙은 것만 끊고 에이전트는 그대로다.
// 파일을 창 어디에 끌어다 놓아도 iTerm처럼 경로를 붙여 넣는다 (Claude Code가 그림 경로를 [Image #1]로 바꾼다).
// 화면의 주소는 ⌘+클릭으로 기본 브라우저, 파일 경로는 ⌘+클릭으로 Skein 편집기 탭에서 연다 (termLinks.ts).
// xterm.js는 이 화면을 처음 열 때만 불러온다.
import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { isKeep, Loading } from "./agents";
import { call, followTerm, listenTo } from "./bridge";
import { getSettings, useSettings } from "./settings";
import { onDrop } from "./drops";
import { freeCanvases } from "./gpu";
import { linkClicks, type ResolvePaths } from "./termLinks";
import type { FileRef } from "./types";

/** termLinks가 받는 "열 곳" 가운데 Skein에서 열 파일 (뒤에 FileRef JSON) */
const FILE_LINK = "skein-file:";
/** 있는 파일인지 물은 답을 이만큼 기억한다 (마우스를 줄 위로 움직일 때마다 묻지 않게, 새로 생긴 파일은 그 뒤에 보이게) */
const SHOWN_FOR = 10_000;

// catppuccin 색 (밝게: latte, 어둡게: mocha). 바탕은 앱 바탕과 맞춘다.
const LIGHT: ITheme = {
  background: "#ffffff",
  foreground: "#4c4f69",
  cursor: "#d97757",
  cursorAccent: "#ffffff",
  selectionBackground: "#d9764a40",
  black: "#5c5f77",
  red: "#d20f39",
  green: "#40a02b",
  yellow: "#df8e1d",
  blue: "#1e66f5",
  magenta: "#ea76cb",
  cyan: "#179299",
  white: "#acb0be",
  brightBlack: "#6c6f85",
  brightRed: "#d20f39",
  brightGreen: "#40a02b",
  brightYellow: "#df8e1d",
  brightBlue: "#1e66f5",
  brightMagenta: "#ea76cb",
  brightCyan: "#179299",
  brightWhite: "#bcc0cc",
};

const DARK: ITheme = {
  background: "#2c2d31",
  foreground: "#cdd6f4",
  cursor: "#e48a69",
  cursorAccent: "#2c2d31",
  selectionBackground: "#e48a6940",
  black: "#585a6e",
  red: "#f38ba8",
  green: "#a6e3a1",
  yellow: "#f9e2af",
  blue: "#89b4fa",
  magenta: "#f5c2e7",
  cyan: "#94e2d5",
  white: "#bac2de",
  brightBlack: "#6c6f85",
  brightRed: "#f38ba8",
  brightGreen: "#a6e3a1",
  brightYellow: "#f9e2af",
  brightBlue: "#89b4fa",
  brightMagenta: "#f5c2e7",
  brightCyan: "#94e2d5",
  brightWhite: "#a6adc8",
};

let lastId = 0;
/** 대화창이 자리 하나에 붙은 것: Rust 쪽 번호, 열렸는지, 글자 그만 받기 */
type Attach = { id: number; opened: boolean; stop?: () => void };

/**
 * 글자 입력은 xterm 대신 직접 보낸다.
 * 이 WebKit에서 macOS 한글 입력기는 조합 이벤트를 쓰지 않고, 앞 글자를 바꿔 끼운다
 * (`insertText "ㅁ"` 다음 `insertReplacementText "뮤"`). xterm은 바꿔 끼우기를 버려서 모음과 받침이 사라졌다
 * (뮤 → ㅁ, 호 → ㅎ). 그래서 숨은 입력칸의 글이 바뀔 때마다 앞과 비교해서, 바뀐 글자 수만큼 지우개(DEL)를 보내고
 * 새 글을 보낸다. 에이전트 입력창에도 조합 중인 글자가 바로 보인다.
 * Enter·지우개·화살표처럼 입력기를 거치지 않은 키는 xterm이 처리하고, 그때 입력칸을 비워서 다음 조합이 새로 시작되게 한다.
 */
function handleTextInput(t: Terminal, send: (data: string) => void): () => void {
  const ta = t.textarea!;
  const host = t.element!;
  // 빈칸이 줄 안 바꾸는 빈칸(NBSP)으로 나가지 않게. xterm의 `white-space: nowrap`에서는 WebKit이 입력칸 끝의 빈칸을 U+00A0으로 넣고
  // 다음 글자를 칠 때에야 보통 빈칸으로 바꿔서(그때 지우개 + 빈칸을 다시 보냈다), `flutter `까지 치고 ↑(앞이 같은 예전 명령 찾기)나
  // Tab을 누르면 셸이 NBSP로 찾아 아무것도 못 찾았다 (2026-12-14 「flutter run 여기까지 입력하고 화살표 위로 누르면 … 여기서는 안해주네」).
  // `pre`도 줄을 바꾸지 않아서 입력기 창 자리는 그대로다.
  ta.style.whiteSpace = "pre";
  let last = ta.value;
  let composing = false;
  /**
   * 마지막 줄바꿈(Enter, Shift+Enter, Ctrl+U)이나 입력칸이 밖에서 바뀐 뒤로 이 길로 보낸 글자 수. 지우개는 이보다 많이 보내지 않는다.
   * 한글 입력기가 줄바꿈 앞에서 조합하던 글자를 줄바꿈 뒤에 다시 고치면(바꿔 끼우기) 그만큼 지우개가 나가서
   * 방금 넣은 줄바꿈까지 지워 커서가 윗줄로 올라갔다.
   */
  let sinceBreak = 0;
  const flush = () => {
    const now = ta.value;
    let same = 0;
    while (same < last.length && same < now.length && last[same] === now[same]) same++;
    const removed = Math.min(last.length - same, sinceBreak);
    const added = now.slice(same);
    if (removed > 0 || added) send("\x7f".repeat(removed) + added);
    sinceBreak = sinceBreak - removed + added.length;
    last = now;
  };
  /**
   * xterm은 숨은 입력칸의 글을 이벤트 없이 바꾼다: Enter·Ctrl+C·붙여넣기 뒤와 포커스가 빠질 때 비우고, 오른쪽 클릭 때 고른 글을 넣는다.
   * `last`가 예전 글로 남으면 다음 글자를 비교할 때 써 둔 글 수만큼 지우개가 나가서, 글을 쓰다가 다른 곳을 눌렀다 돌아와
   * 한글을 치면 에이전트 입력칸에 써 둔 글이 지워졌다. 그래서 값을 바꾸는 곳을 붙잡아, 바뀌기 전에 아직 안 보낸 글을 보내고
   * 바뀐 글을 새 기준으로 삼는다. 그 글은 이 길로 보낸 적이 없으니 지우개도 보내지 않는다.
   */
  const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!;
  /** 포커스가 빠지는 중 (아래 onBlur) */
  let blurring = false;
  Object.defineProperty(ta, "value", {
    configurable: true,
    get: () => value.get!.call(ta),
    set: (v: string) => {
      if (blurring) return;
      flush();
      value.set!.call(ta, v);
      last = value.get!.call(ta);
      sinceBreak = 0;
    },
  });
  const mine = (e: Event) => e.target === ta;
  const onInput = (e: Event) => {
    if (!mine(e)) return;
    e.stopImmediatePropagation();
    if (!composing) flush();
  };
  // 조합 이벤트를 쓰는 입력기(일본어 등)는 조합이 끝날 때 한 번에 보낸다
  const onStart = (e: Event) => {
    if (!mine(e)) return;
    e.stopImmediatePropagation();
    composing = true;
  };
  const onUpdate = (e: Event) => mine(e) && e.stopImmediatePropagation();
  const onEnd = (e: Event) => {
    if (!mine(e)) return;
    e.stopImmediatePropagation();
    composing = false;
    window.setTimeout(flush, 0);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!mine(e)) return;
    if (e.key === "Enter" || (e.ctrlKey && (e.key === "u" || e.key === "c"))) sinceBreak = 0;
    else if (e.key === "Backspace" && e.keyCode !== 229) sinceBreak = Math.max(0, sinceBreak - 1);
    if (e.isComposing || e.keyCode === 229) return;
    // xterm이 이 키를 처리한 뒤에 본다 (처리했으면 입력칸을 비운다)
    queueMicrotask(() => {
      if (e.defaultPrevented) ta.value = "";
    });
  };
  /**
   * 포커스가 빠질 때 xterm이 입력칸을 비우는 것(화면 읽기 프로그램을 위한 것)은 받지 않고 글을 그대로 둔다.
   * 한글 입력기는 앞 글자를 그 자리에서 바꿔 끼운다: 이어 치면 앞 글자를 고치고, 새 글자를 시작할 때는 앞 글자를
   * 같은 글자로 한 번 더 바꿔 끼워 확정한다. 입력칸이 비어 있으면 바꿀 글자가 없어서 그 글자가 한 번 더 들어갈 수 있다.
   */
  const onBlur = (e: Event) => {
    if (mine(e)) blurring = true;
  };
  const afterBlur = () => {
    blurring = false;
  };
  // 붙여 넣은 글은 xterm이 paste 이벤트에서 보낸다. 브라우저가 입력칸에도 넣으면 위 비교가 한 번 더 보내서 막는다
  const onPaste = (e: Event) => {
    if (mine(e)) e.preventDefault();
  };
  // 글자를 만드는 키(입력기가 처리하는 키 229, 글자·숫자·기호·빈칸)는 xterm이 손대지 않게 한다.
  // 이런 키는 입력칸에 글자가 들어가면서 input 이벤트가 오고, 위에서 그것만 보낸다. 한글 입력기가 켜져 있으면
  // 빈칸 같은 키는 input 이벤트와 keydown이 둘 다 와서, xterm에도 맡기면 두 번 들어갔다.
  // Enter·지우개·화살표·Ctrl 조합처럼 글자를 만들지 않는 키만 xterm이 처리한다.
  t.attachCustomKeyEventHandler((e) => {
    if (e.type === "keypress") return false;
    if (e.type !== "keydown") return true;
    // 앱 단축키(⌃Tab 탭 넘기기 같은)는 App.tsx가 창에서 먼저 잡아 여기 오지 않는다 (2026-12-11 단축키 바꾸기 전에는 ⌃Tab만
    // 여기서 넘겼다: xterm이 Tab으로 바꿔 에이전트에 보내고 이벤트를 막아서 대화창에 포커스가 있으면 탭이 안 넘어갔다)
    // Shift+Enter는 줄바꿈: xterm은 그냥 Enter(\r)로 보내서 Claude가 바로 보내 버렸다.
    // kitty 키보드 규약의 Shift+Enter를 보낸다 (Claude가 줄바꿈으로 받는다).
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      send("\x1b[13;2u");
      return false;
    }
    if (e.isComposing || e.keyCode === 229) return false;
    const makesText = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
    return !makesText;
  });
  const pairs: [string, EventListener][] = [
    ["input", onInput],
    ["compositionstart", onStart],
    ["compositionupdate", onUpdate],
    ["compositionend", onEnd],
    ["keydown", onKey as EventListener],
    ["blur", onBlur],
    ["paste", onPaste],
  ];
  for (const [name, f] of pairs) host.addEventListener(name, f, true);
  // 입력칸 자체에 xterm보다 늦게 붙여서, xterm이 blur에서 입력칸을 비우려 한 뒤에 불린다
  ta.addEventListener("blur", afterBlur);
  return () => {
    for (const [name, f] of pairs) host.removeEventListener(name, f, true);
    ta.removeEventListener("blur", afterBlur);
    Reflect.deleteProperty(ta, "value");
  };
}

/** 경로를 터미널에 붙여 넣을 모양으로: iTerm에 파일을 떨어뜨렸을 때처럼 빈칸과 특수 문자 앞에 \\ */
export function shellQuote(path: string): string {
  return path.replace(/([\s\\'"()&;|<>$`!*?[\]{}#~])/g, "\\$1");
}

/**
 * 휠·트랙패드 스크롤을 에이전트에 보낸다. xterm은 휠 이벤트 하나에 (얼마나 굴렸든) 휠 한 칸 신호를 하나만 보내고,
 * 에이전트는 한 칸에 몇 줄씩 넘겨서, 트랙패드로 조금만 쓸어도 3줄씩 튀고 세게 쓸면 오히려 덜 움직였다.
 * 쓸어 넘긴 거리를 모아서 3줄 높이가 될 때마다 한 칸씩 보낸다 (손가락과 화면이 같은 거리만큼 움직인다).
 * 프로그램이 마우스를 받지 않을 때(셸 등)는 xterm에 맡긴다.
 */
function smoothWheel(t: Terminal, el: HTMLElement, send: (d: string) => void): () => void {
  let acc = 0;
  t.attachCustomWheelEventHandler((ev) => {
    if (t.modes.mouseTrackingMode === "none") return true;
    ev.preventDefault();
    const cell = el.clientHeight / Math.max(1, t.rows);
    const px = ev.deltaMode === 1 ? ev.deltaY * cell : ev.deltaMode === 2 ? ev.deltaY * el.clientHeight : ev.deltaY;
    // 방향이 바뀌면 모아 둔 것을 버린다
    if (Math.sign(px) !== Math.sign(acc)) acc = 0;
    acc += px;
    // 휠 한 칸에 넘기는 줄 수 (설정, 기본 3)
    const step = cell * getSettings().wheelLines;
    let n = Math.trunc(acc / step);
    if (n === 0) return false;
    acc -= n * step;
    n = Math.max(-8, Math.min(8, n));
    const r = el.getBoundingClientRect();
    const col = Math.max(1, Math.min(t.cols, Math.floor(((ev.clientX - r.left) / r.width) * t.cols) + 1));
    const row = Math.max(1, Math.min(t.rows, Math.floor(((ev.clientY - r.top) / r.height) * t.rows) + 1));
    // SGR 마우스 형식 (에이전트가 켠 1006): 64 = 위로, 65 = 아래로
    const report = `\x1b[<${n < 0 ? 64 : 65};${col};${row}M`;
    send(report.repeat(Math.abs(n)));
    return false;
  });
  return () => t.attachCustomWheelEventHandler(() => true);
}

/**
 * 터미널에 묻는 말(커서 위치, 터미널 종류, 글자·바탕 색)에 답하지 않는다. 키퍼(keep.rs) 자리는 키퍼가 이미 답해서,
 * xterm도 답하면 에이전트 입력칸에 `^[[12;1R` 같은 글자가 한 번 더 들어간다. `on()`이 거짓이면 xterm이 평소처럼 답한다.
 */
function muteQueries(t: Terminal, on: () => boolean): () => void {
  const p = t.parser;
  const offs = [
    p.registerCsiHandler({ final: "c" }, on),
    p.registerCsiHandler({ prefix: ">", final: "c" }, on),
    p.registerCsiHandler({ final: "n" }, on),
    p.registerCsiHandler({ prefix: "?", final: "n" }, on),
    // 색을 바꾸라는 것(`10;#fff`)은 그대로 두고 묻는 것(`10;?`)만
    p.registerOscHandler(10, (data) => on() && data.split(";").includes("?")),
    p.registerOscHandler(11, (data) => on() && data.split(";").includes("?")),
  ];
  return () => offs.forEach((o) => o.dispose());
}

/** 지금 열린 대화창 (자가 시험이 쓴다). paste는 파일을 떨어뜨렸을 때와 같은 길로 경로를 보낸다. */
export const live: { term?: Terminal; paste?: (paths: string[]) => void } = {};

/** 직접 보낸 글자 입력을 듣는 곳 (자가 시험) */
export const typed = new Set<(data: string) => void>();

/** 대화창이 에이전트로 보낸 모든 것을 듣는 곳 (자가 시험) */
export const sentHooks = new Set<(data: string) => void>();

/** 개발 빌드에서만: 키가 xterm을 거쳐 나간 기록, ⌘+클릭으로 연 주소 (화면 밖 WebKit 시험이 읽는다) */
const devKeys: string[] = [];
const devLinks: string[] = [];
if (import.meta.env.DEV) (window as unknown as { __ggl: unknown }).__ggl = { live, keys: devKeys, links: devLinks };

type Props = {
  pane: string;
  dark: boolean;
  /** 주면 키퍼에 붙는 대신 Skein 안에서 이 폴더의 셸을 띄운다 (키퍼를 못 쓸 때의 새 터미널, 빈 값이면 홈) */
  cwd?: string;
  /** 에이전트가 목록에 있다. 닫혔던 키퍼 자리가 같은 번호로 다시 뜨면(깨우기·복구) 대화창을 다시 붙인다 */
  alive?: boolean;
  /** 키퍼의 셸 자리다 (끝나면 "셸이 끝났어요") */
  shell?: boolean;
  /** 바뀌면(그리고 처음 뜰 때 0이 아니면) 입력칸에 포커스: 옆 패널·탭 줄 등에서 이 자리를 연 것 (App.tsx의 `focusTerm`) */
  focusKey?: number;
  /** 화면의 파일 경로를 ⌘+클릭했다: 편집기 탭으로 연다 (`line`이면 그 줄로) */
  onOpenFile?: (f: FileRef) => void;
  /** Skein의 프로젝트들: 그 자리의 폴더에 없는 경로가 이 가운데 한 곳에만 있으면 그 파일로 링크 */
  roots?: string[];
  /** 입력칸에 붙일 글 (`n`이 바뀔 때마다 한 번, 깃 그래프의 「에이전트에게」). 붙이기만 하고 Enter는 사람이 친다 */
  paste?: { text: string; n: number } | null;
};

export default function AgentTerminal({ pane, dark, cwd, alive, shell, focusKey, onOpenFile, roots, paste }: Props) {
  /** 지금 보는 자리 (한 번만 만드는 화면 안에서 쓴다) */
  const paneNow = useRef(pane);
  paneNow.current = pane;
  /** Skein 안 셸의 폴더, 파일을 여는 곳 (한 번만 만드는 화면 안에서 쓴다) */
  const cwdNow = useRef(cwd);
  cwdNow.current = cwd;
  const openFileNow = useRef(onOpenFile);
  openFileNow.current = onOpenFile;
  const rootsNow = useRef(roots);
  rootsNow.current = roots;
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  /** 지금 붙어 있는 attach. 다른 에이전트로 바꾸면 이것만 갈아 끼우고 화면(xterm, GPU)은 그대로 쓴다. */
  const attach = useRef<Attach | null>(null);
  /** 지금 붙은 것이 키퍼 자리다 (터미널 물음에 답하지 않는다) */
  const kept = useRef(false);
  const [state, setState] = useState<"opening" | "open" | "ended">("opening");
  /** 다시 붙인 횟수 (같은 자리 번호로 다시 떴을 때) */
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (alive && state === "ended" && isKeep(pane)) setRound((r) => r + 1);
  }, [alive]);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  /** 파일을 대화창 위로 끌고 있다 */
  const [dropping, setDropping] = useState(false);

  // 화면은 한 번만 만든다
  useEffect(() => {
    const t = new Terminal({
      // iTerm2와 같은 글꼴 (한글은 macOS가 고르는 글꼴로)
      fontFamily: 'Monaco, "SF Mono", ui-monospace, Menlo, monospace',
      fontSize: getSettings().termFontSize,
      lineHeight: 1.1,
      cursorBlink: false,
      scrollback: 2000,
      theme: dark ? DARK : LIGHT,
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(box.current!);
    // GPU로 그린다 (기본인 DOM 그리기는 계속 바뀌는 화면에서 CPU를 많이 쓴다). 안 되면 기본으로.
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      t.loadAddon(gl);
    } catch {
      // WebGL을 못 쓰는 창
    }
    term.current = t;
    live.term = t;
    try {
      fit.fit();
    } catch {
      // 크기가 0일 때 (탭이 막 열리는 중)
    }
    const offs = [
      // 폰이 이 키퍼 자리에서 떨어지면 자리 크기가 폰 크기로 남아 있어서 이 화면 크기를 다시 보낸다 (mobile.rs)
      listenTo<string>("mobile-left", (id) => {
        const a = attach.current;
        if (id === paneNow.current && a?.opened) call("term_resize", { id: a.id, rows: t.rows, cols: t.cols }).catch(() => {});
      }),
    ];
    const send = (d: string) => {
      if (import.meta.env.DEV) devKeys.push(d);
      sentHooks.forEach((f) => f(d));
      const a = attach.current;
      if (a?.opened) call("term_write", { id: a.id, data: d }).catch(() => {});
    };
    const data = t.onData(send);
    const stopWheel = smoothWheel(t, box.current!, send);
    const stopQueries = muteQueries(t, () => kept.current);
    const stopText = handleTextInput(t, (d) => {
      // 자가 시험이 보낸 글자를 셀 수 있게 알린다
      typed.forEach((f) => f(d));
      send(d);
    });
    // 링크: ⌘를 누른 채 올리면 밑줄, ⌘+누르면 주소는 기본 브라우저로, 파일 경로는 Skein 편집기로 연다 (termLinks.ts)
    // 경로는 이 자리의 폴더 기준으로 Rust가 찾는다 (`shown_files`: 키퍼 자리면 그 자리의 폴더, 셸은 cd한 지금 폴더)
    const shown = new Map<string, { at: number; hit: FileRef | null }>();
    const resolve: ResolvePaths = async (cands) => {
      const where = `${paneNow.current}\n${cwdNow.current ?? ""}\n${rootsNow.current?.join("|") ?? ""}\n`;
      const known = (p: string) => {
        const c = shown.get(where + p);
        return c && Date.now() - c.at < SHOWN_FOR ? c : undefined;
      };
      const ask = [...new Set(cands.map((c) => c.path))].filter((p) => !known(p));
      if (ask.length) {
        const got = await call<(FileRef | null)[]>("shown_files", {
          pane: paneNow.current,
          cwd: cwdNow.current ?? null,
          paths: ask,
          roots: rootsNow.current ?? [],
        });
        if (shown.size > 500) shown.clear();
        ask.forEach((p, i) => shown.set(where + p, { at: Date.now(), hit: got[i] ?? null }));
      }
      return cands.map((c) => {
        const hit = known(c.path)?.hit;
        return hit ? FILE_LINK + JSON.stringify({ root: hit.root, path: hit.path, line: c.line }) : null;
      });
    };
    const openFile = (f: FileRef) => openFileNow.current?.(f);
    const stopLinks = linkClicks(
      t,
      box.current!,
      (url) => {
        if (import.meta.env.DEV) devLinks.push(url);
        if (url.startsWith(FILE_LINK)) return openFile(JSON.parse(url.slice(FILE_LINK.length)) as FileRef);
        // 앱이 OSC 8로 단 파일 링크 (`ls --hyperlink` 같은 것)도 편집기로 (open_url은 웹 주소만 연다)
        if (url.startsWith("file://")) {
          resolve([{ path: decodeURIComponent(new URL(url).pathname) }])
            .then(([to]) => to && openFile(JSON.parse(to.slice(FILE_LINK.length)) as FileRef))
            .catch(() => {});
          return;
        }
        call("open_url", { url }).catch(() => {});
      },
      resolve,
    );
    // 끌어다 놓은 파일: 괄호 붙여넣기(bracketed paste)로 보낸다. iTerm이 보내는 것과 같은 모양이라
    // Claude Code가 "붙여 넣음"으로 받고, Claude Code가 그림 경로를 [Image #N]으로 바꾼다.
    const paste = (paths: string[]) => {
      if (!paths.length) return;
      send(`\x1b[200~${paths.map(shellQuote).join(" ")} \x1b[201~`);
      t.focus();
    };
    live.paste = paste;
    // 끌어다 놓은 파일 (drops.ts): 이 대화창 위에 놓은 것만 대화에 붙인다. 그 밖에 놓으면 App이 새 탭으로 연다
    // (2026-12-11 「사진을 끌어오면 새로운 탭에서 사진이 열리게」, 그 전에는 대화창이 열려 있으면 창 어디에 놓아도 붙였다)
    const mine = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      return !!el && !!box.current?.contains(el);
    };
    const stopDrop = onDrop((d) => {
      if (d.type === "leave") return setDropping(false);
      const here = mine(d.x, d.y);
      if (d.type === "drop") {
        setDropping(false);
        if (here) paste(d.paths);
      } else setDropping(here);
    });
    const size = t.onResize(({ rows, cols }) => {
      const a = attach.current;
      if (a?.opened) call("term_resize", { id: a.id, rows, cols }).catch(() => {});
    });
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // 탭이 숨는 중
      }
    });
    ro.observe(box.current!);
    const refit = () => {
      try {
        fit.fit();
      } catch {
        // 탭이 숨는 중
      }
    };
    box.current!.addEventListener("ggl-refit", refit);
    const textarea = t.textarea;
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    textarea?.addEventListener("focus", onFocus);
    textarea?.addEventListener("blur", onBlur);
    return () => {
      stopDrop();
      stopWheel();
      stopQueries();
      if (live.paste === paste) live.paste = undefined;
      ro.disconnect();
      data.dispose();
      stopText();
      stopLinks();
      size.dispose();
      textarea?.removeEventListener("focus", onFocus);
      textarea?.removeEventListener("blur", onBlur);
      offs.forEach((p) => p.then((f) => f()));
      const a = attach.current;
      attach.current = null;
      a?.stop?.();
      if (a) call("term_close", { id: a.id }).catch(() => {});
      // dispose는 그림판(WebGL 하나 + 링크 줄 2D 하나, 둘 다 대화창 크기)을 떼기만 해서 GC가 올 때까지 버퍼를 쥔다: 뗀 뒤 바로 놓는다
      const boards = [...(t.element?.querySelectorAll("canvas") ?? [])];
      t.dispose();
      freeCanvases(boards);
      term.current = null;
      if (live.term === t) live.term = undefined;
    };
  }, []);

  // 에이전트가 바뀌면 attach만 갈아 끼운다
  useEffect(() => {
    const t = term.current;
    if (!t) return;
    const old = attach.current;
    old?.stop?.();
    if (old) call("term_close", { id: old.id }).catch(() => {});
    const a: Attach = { id: ++lastId, opened: false };
    attach.current = a;
    kept.current = cwd === undefined && isKeep(pane);
    t.reset();
    // 앞 에이전트에 쓰던 글을 숨은 입력칸에서 비운다 (포커스가 빠져도 남겨 두므로, 입력기가 그 글자를 고치면 지우개가 새 에이전트로 간다)
    if (t.textarea) t.textarea.value = "";
    setState("opening");
    setError(null);
    (async () => {
      try {
        // 붙자마자 오는 첫 화면부터 Rust가 쌓아 두므로 열고 나서 받기 시작해도 놓치지 않는다
        await call("term_open", { id: a.id, pane, rows: t.rows, cols: t.cols, cwd, dark });
        if (attach.current !== a) {
          call("term_close", { id: a.id }).catch(() => {});
          return;
        }
        a.stop = followTerm(
          a.id,
          (d) => attach.current === a && t.write(d),
          () => attach.current === a && setState("ended"),
        );
        a.opened = true;
        setState("open");
      } catch (e) {
        if (attach.current === a) setError(String(e));
      }
    })();
  }, [pane, round]);

  useEffect(() => {
    if (term.current) term.current.options.theme = dark ? DARK : LIGHT;
  }, [dark]);

  // 설정에서 글자 크기를 바꾸면 바로 (칸 수도 다시 맞춘다)
  const { termFontSize } = useSettings();
  useEffect(() => {
    const t = term.current;
    if (!t || t.options.fontSize === termFontSize) return;
    t.options.fontSize = termFontSize;
    box.current?.dispatchEvent(new Event("ggl-refit"));
  }, [termFontSize]);

  // 옆 패널·탭 줄에서 이 자리를 열었으면 바로 칠 수 있게 입력칸에 포커스 (2026-12-10 「사이드에서 탭을 클릭해서 열었으면
  // 포커싱이 가도록, 탭 클릭하고 터미널 또 클릭해야함」). 탭이 막 그려지는 중이면 숨은 칸이 포커스를 못 받아서 다음 그림에서
  useEffect(() => {
    if (!focusKey) return;
    const id = requestAnimationFrame(() => term.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [focusKey]);

  // 붙일 글: 대화창이 자리에 붙을 때까지 (탭을 막 열었으면) 0.1초마다 5초까지 기다렸다가 괄호 붙여넣기로 보낸다
  useEffect(() => {
    if (!paste?.text) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const t = term.current;
      if (t && attach.current?.opened) {
        window.clearInterval(timer);
        // 괄호 붙여넣기를 안 켠 프로그램이면 줄바꿈이 Enter가 되어 바로 보내진다: 한 줄로 붙인다 (보내기는 늘 사람이)
        t.paste(t.modes.bracketedPasteMode ? paste.text.replace(/\n+$/, "\n") : paste.text.replace(/\s*\n\s*/g, " ").trim() + " ");
        t.focus();
      } else if (++tries > 50) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [paste?.n]);

  return (
    <div className={`agt${focused ? " focused" : ""}`}>
      <div className="agt-screen" ref={box} />
      {state === "opening" && !error && (
        <div className="agt-note">
          <Loading text="대화창 여는 중…" />
        </div>
      )}
      {error && <div className="agt-note bad">대화창을 열지 못했어요: {error}</div>}
      {state === "ended" && (
        <div className="agt-note">
          {cwd !== undefined || shell
            ? "셸이 끝났어요. 탭을 닫아도 돼요"
            : "자리가 닫혔어요. 퇴근했다면 깨우면 여기에 다시 붙어요"}
        </div>
      )}
      {state === "open" && !focused && !dropping && <div className="agt-hint">눌러서 입력</div>}
      {dropping && <div className="agt-drop">놓으면 대화에 붙여요 · 그림은 [Image #]로 들어가요</div>}
    </div>
  );
}
