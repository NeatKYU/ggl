// 편집기 색 테마. 팔레트 하나로 편집기 바탕(탭, 상태 줄 포함)과 문법 색을 함께 만든다.
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

export type Palette = {
  id: string;
  name: string;
  dark: boolean;
  bg: string;
  /** 탭 줄과 상태 줄 */
  chrome: string;
  fg: string;
  gutter: string;
  gutterActive: string;
  line: string;
  selection: string;
  cursor: string;
  match: string;
  keyword: string;
  control?: string;
  string: string;
  number: string;
  comment: string;
  fn: string;
  type: string;
  variable: string;
  property: string;
  tag: string;
  attribute: string;
  constant: string;
  operator: string;
  meta?: string;
  italicComments?: boolean;
};

export const PALETTES: Palette[] = [
  {
    id: "ggl-light", name: "Skein 밝게", dark: false,
    bg: "#fffdf9", chrome: "#f7f3ed", fg: "#2b2620", gutter: "#b9afa3", gutterActive: "#5c554d",
    line: "#f7f1e8", selection: "rgba(217, 119, 87, 0.32)", cursor: "#d97757", match: "rgba(217, 160, 60, 0.22)",
    keyword: "#b4533a", string: "#3d7a37", number: "#a15c00", comment: "#a0968a", fn: "#2f62c2", type: "#8a4fbf",
    variable: "#2b2620", property: "#2a6a82", tag: "#b4533a", attribute: "#8a6a00", constant: "#a15c00",
    operator: "#6d655c", meta: "#8a6a00", italicComments: true,
  },
  {
    id: "ggl-dark", name: "Skein 어둡게", dark: true,
    bg: "#2b2c30", chrome: "#26272b", fg: "#e7e4de", gutter: "#6a6660", gutterActive: "#b9b4ab",
    line: "#33343b", selection: "rgba(228, 138, 105, 0.34)", cursor: "#e48a69", match: "rgba(242, 195, 107, 0.18)",
    keyword: "#f0997b", string: "#a8d08d", number: "#f2c36b", comment: "#8a857d", fn: "#8fb8ff", type: "#d2a8ff",
    variable: "#e7e4de", property: "#87c7d9", tag: "#f0997b", attribute: "#e6c07b", constant: "#f2c36b",
    operator: "#b9b4ab", meta: "#e6c07b", italicComments: true,
  },
  {
    id: "vscode-light", name: "VS Code 밝게", dark: false,
    bg: "#ffffff", chrome: "#f3f3f3", fg: "#000000", gutter: "#237893", gutterActive: "#0b216f",
    line: "#f5f5f5", selection: "#add6ff", cursor: "#000000", match: "#ead9a7",
    keyword: "#0000ff", control: "#af00db", string: "#a31515", number: "#098658", comment: "#008000", fn: "#795e26",
    type: "#267f99", variable: "#001080", property: "#001080", tag: "#800000", attribute: "#e50000",
    constant: "#0000ff", operator: "#000000", meta: "#795e26",
  },
  {
    id: "vscode-dark", name: "VS Code 어둡게", dark: true,
    bg: "#1e1e1e", chrome: "#181818", fg: "#d4d4d4", gutter: "#6e7681", gutterActive: "#cccccc",
    line: "#2a2d2e", selection: "#264f78", cursor: "#aeafad", match: "#515c6a",
    keyword: "#569cd6", control: "#c586c0", string: "#ce9178", number: "#b5cea8", comment: "#6a9955", fn: "#dcdcaa",
    type: "#4ec9b0", variable: "#9cdcfe", property: "#9cdcfe", tag: "#569cd6", attribute: "#9cdcfe",
    constant: "#569cd6", operator: "#d4d4d4", meta: "#dcdcaa",
  },
  {
    id: "github-light", name: "GitHub 밝게", dark: false,
    bg: "#ffffff", chrome: "#f6f8fa", fg: "#1f2328", gutter: "#8c959f", gutterActive: "#1f2328",
    line: "#f6f8fa", selection: "rgba(9, 105, 218, 0.24)", cursor: "#0969da", match: "rgba(212, 167, 44, 0.3)",
    keyword: "#cf222e", string: "#0a3069", number: "#0550ae", comment: "#59636e", fn: "#8250df", type: "#953800",
    variable: "#1f2328", property: "#0550ae", tag: "#116329", attribute: "#0550ae", constant: "#0550ae",
    operator: "#cf222e", meta: "#8250df",
  },
  {
    id: "github-dark", name: "GitHub 어둡게", dark: true,
    bg: "#0d1117", chrome: "#010409", fg: "#e6edf3", gutter: "#6e7681", gutterActive: "#e6edf3",
    line: "#161b22", selection: "rgba(56, 139, 253, 0.28)", cursor: "#58a6ff", match: "rgba(187, 128, 9, 0.35)",
    keyword: "#ff7b72", string: "#a5d6ff", number: "#79c0ff", comment: "#8b949e", fn: "#d2a8ff", type: "#ffa657",
    variable: "#e6edf3", property: "#79c0ff", tag: "#7ee787", attribute: "#79c0ff", constant: "#79c0ff",
    operator: "#ff7b72", meta: "#d2a8ff",
  },
  {
    id: "one-dark", name: "One Dark", dark: true,
    bg: "#282c34", chrome: "#21252b", fg: "#abb2bf", gutter: "#636d83", gutterActive: "#d7dae0",
    line: "#2c313c", selection: "#3e4451", cursor: "#528bff", match: "#4a5160",
    keyword: "#c678dd", string: "#98c379", number: "#d19a66", comment: "#7f848e", fn: "#61afef", type: "#e5c07b",
    variable: "#e06c75", property: "#e06c75", tag: "#e06c75", attribute: "#d19a66", constant: "#d19a66",
    operator: "#56b6c2", meta: "#e5c07b", italicComments: true,
  },
  {
    id: "dracula", name: "Dracula", dark: true,
    bg: "#282a36", chrome: "#21222c", fg: "#f8f8f2", gutter: "#6272a4", gutterActive: "#f8f8f2",
    line: "#2f3142", selection: "#44475a", cursor: "#f8f8f0", match: "#565a73",
    keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9", comment: "#6272a4", fn: "#50fa7b", type: "#8be9fd",
    variable: "#f8f8f2", property: "#66d9ef", tag: "#ff79c6", attribute: "#50fa7b", constant: "#bd93f9",
    operator: "#ff79c6", meta: "#50fa7b",
  },
];

/** 아무것도 고르지 않았을 때의 편집기 테마 */
const fallbackId = (dark: boolean) => (dark ? "ggl-dark" : "ggl-light");
const themeKey = (dark: boolean) => `ggl.editorTheme.${dark ? "dark" : "light"}`;

/** 앱 테마와 밝기가 같은 테마만 쓴다 (앱이 어둡게면 어두운 테마). 맞지 않는 id(예전 값, 주소의 ed=)면 Skein 테마 */
export function palette(id: string, appDark: boolean): Palette {
  const p = PALETTES.find((x) => x.id === id);
  return p && p.dark === appDark ? p : PALETTES.find((x) => x.id === fallbackId(appDark))!;
}

/** 앱 테마에서 고를 수 있는 편집기 테마: 어둡게면 어두운 것만, 밝게면 밝은 것만 */
export const palettesFor = (dark: boolean) => PALETTES.filter((p) => p.dark === dark);

/**
 * 밝게·어둡게마다 따로 고른 편집기 테마 (localStorage `ggl.editorTheme.light`·`ggl.editorTheme.dark`).
 * 예전에는 하나(`ggl.editorTheme`)만 남겼다: 그 값이 이 쪽 테마면 이어서 쓰고, 아니면 Skein 테마.
 */
export function savedThemeId(dark: boolean): string {
  const read = (key: string): unknown => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? null : JSON.parse(v);
    } catch {
      return null;
    }
  };
  for (const v of [read(themeKey(dark)), read("ggl.editorTheme")]) {
    if (PALETTES.some((p) => p.id === v && p.dark === dark)) return v as string;
  }
  return fallbackId(dark);
}

export function saveThemeId(dark: boolean, id: string) {
  try {
    localStorage.setItem(themeKey(dark), JSON.stringify(id));
  } catch {
    // 저장할 수 없는 곳
  }
}

/**
 * 현재 줄 배경. 선택 영역은 글자 뒤(아래 층)에 그려지는데 현재 줄 배경이 불투명하면 그 위를 덮어서,
 * 한 줄만 고르면 (그 줄이 곧 현재 줄이라) 선택이 안 보였다. 바탕(bg) 위에 얹으면 원래 색(line)이 되는
 * 가장 옅은 반투명 색을 쓴다. 보이는 색은 같고, 아래의 선택 색이 비친다.
 */
function seeThrough(line: string, bg: string): string {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(line) || !/^#[0-9a-f]{6}$/i.test(bg)) return line;
  const l = rgb(line);
  const b = rgb(bg);
  // 채널마다 0~255 안의 색으로 만들 수 있는 가장 작은 불투명도
  const alpha = Math.max(
    0.02,
    ...l.map((v, i) => (v < b[i] ? (b[i] - v) / b[i] : v > b[i] ? (v - b[i]) / (255 - b[i]) : 0)),
  );
  const c = l.map((v, i) => Math.round(Math.min(255, Math.max(0, (v - (1 - alpha) * b[i]) / alpha))));
  return `rgba(${c.join(", ")}, ${alpha.toFixed(3)})`;
}

const SELECTION = [
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground",
  ".cm-selectionBackground",
  ".cm-content ::selection",
].join(", ");

export function themeExtension(p: Palette): Extension {
  const view = EditorView.theme(
    {
      "&": {
        color: p.fg,
        backgroundColor: p.bg,
        height: "100%",
        // 찾기 상자(find.ts) 색
        "--find-bg": p.chrome,
        "--find-fg": p.fg,
        "--find-muted": p.gutter,
        "--find-input": p.bg,
        "--find-border": `color-mix(in srgb, ${p.fg} ${p.dark ? 22 : 16}%, transparent)`,
        "--find-hover": `color-mix(in srgb, ${p.fg} 10%, transparent)`,
        "--find-accent": p.dark ? "#4d9cf6" : "#2f72d6",
        "--find-accent-soft": p.dark ? "rgba(77, 156, 246, 0.22)" : "rgba(47, 114, 214, 0.14)",
        "--find-err": p.dark ? "#f38ba8" : "#d20f39",
        "--find-shadow": p.dark ? "rgba(0, 0, 0, 0.5)" : "rgba(0, 0, 0, 0.14)",
      },
      ".cm-content": { caretColor: p.cursor },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: p.cursor, borderLeftWidth: "2px" },
      [SELECTION]: { backgroundColor: p.selection },
      ".cm-activeLine": { backgroundColor: seeThrough(p.line, p.bg) },
      ".cm-gutters": { backgroundColor: p.bg, color: p.gutter, border: "none" },
      ".cm-activeLineGutter": { backgroundColor: p.line, color: p.gutterActive },
      ".cm-selectionMatch": { backgroundColor: p.match },
      "&.cm-focused .cm-matchingBracket": { backgroundColor: p.match, outline: `1px solid ${p.gutter}` },
      // 찾기: 맞는 곳은 모두 옅은 주황, 지금 것은 진한 주황에 테두리 (VS Code처럼, 테마마다 같은 색이라 어디서든 눈에 띈다)
      ".cm-searchMatch": {
        backgroundColor: p.dark ? "rgba(234, 92, 0, 0.3)" : "rgba(234, 92, 0, 0.2)",
        outline: "none",
        borderRadius: "2px",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: p.dark ? "rgba(255, 140, 40, 0.55)" : "rgba(234, 92, 0, 0.42)",
        outline: `1px solid ${p.dark ? "rgba(255, 160, 70, 0.95)" : "rgba(214, 80, 0, 0.9)"}`,
      },
      ".cm-foldPlaceholder": { backgroundColor: p.line, border: "none", color: p.gutter },
      ".cm-tooltip": { backgroundColor: p.chrome, color: p.fg, border: `1px solid ${p.line}` },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: p.selection, color: p.fg },
      ".cm-completionDetail": { color: p.gutter },
      ".cm-completionMatchedText": { color: p.cursor, textDecoration: "none", fontWeight: "700" },
      ".cm-panels": { backgroundColor: p.chrome, color: p.fg },
      ".cm-panels input, .cm-panels button": { color: p.fg },
    },
    { dark: p.dark },
  );
  return [view, syntaxHighlighting(highlightStyle(p))];
}

const styles = new WeakMap<Palette, HighlightStyle>();

/** 문법 색. 마크다운 미리보기의 코드 블록도 이것으로 칠한다. */
export function highlightStyle(p: Palette): HighlightStyle {
  const known = styles.get(p);
  if (known) return known;
  const style = HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.modifier, t.definitionKeyword, t.moduleKeyword, t.self], color: p.keyword },
    { tag: t.controlKeyword, color: p.control ?? p.keyword },
    { tag: [t.string, t.special(t.string), t.character, t.docString], color: p.string },
    { tag: [t.regexp, t.escape], color: p.string },
    { tag: [t.number, t.integer, t.float], color: p.number },
    { tag: [t.bool, t.null, t.atom, t.constant(t.name), t.standard(t.name), t.special(t.variableName)], color: p.constant },
    {
      tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
      color: p.comment,
      fontStyle: p.italicComments ? "italic" : "normal",
    },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName)), t.macroName],
      color: p.fn,
    },
    { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName)], color: p.type },
    { tag: [t.variableName, t.definition(t.variableName)], color: p.variable },
    { tag: [t.propertyName, t.definition(t.propertyName)], color: p.property },
    { tag: t.tagName, color: p.tag },
    { tag: t.attributeName, color: p.attribute },
    { tag: [t.operator, t.derefOperator], color: p.operator },
    { tag: [t.meta, t.annotation, t.processingInstruction], color: p.meta ?? p.type },
    { tag: t.heading, color: p.keyword, fontWeight: "700" },
    { tag: t.strong, fontWeight: "700" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: [t.link, t.url], color: p.fn, textDecoration: "underline" },
    { tag: t.invalid, color: "#f14c4c" },
  ]);
  styles.set(p, style);
  return style;
}
