// 편집기 하나를 이루는 확장: VS Code 키, 바뀐 줄 표시, 바뀐 부분 펼치기, 자동완성(언어 서버 → 없으면 문서 안 단어).
import {
  Compartment,
  EditorState,
  Facet,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  GutterMarker,
  crosshairCursor,
  drawSelection,
  dropCursor,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  scrollPastEnd,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, selectLine } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completeAnyWord,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { gotoLine, highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search";
import { lintGutter, lintKeymap } from "@codemirror/lint";
import { Chunk, unifiedMergeView } from "@codemirror/merge";
import { call } from "../bridge";
import type { LspItem } from "../types";
import { which } from "../shortcuts";
import { findWidget, openReplace } from "./find";
import { linkNames, noteFiles } from "./notes";

export type FileInfo = { root: string; path: string; abs: string };
export const fileInfo = Facet.define<FileInfo, FileInfo | null>({ combine: (v) => v[0] ?? null });

/** 편집기 밖(Workspace)이 정하는 동작. 키를 누르거나 글이 바뀌면 부른다. */
export const actions = {
  save: () => {},
  quickOpen: () => {},
  closeTab: () => {},
  zoom: (_step: number) => {},
  toggleWrap: () => {},
  changed: (_state: EditorState, _docChanged: boolean) => {},
};

/** 언어 서버가 붙어 있는 파일 (lsp_sync가 true를 준 파일의 절대 경로) */
export const serverFiles = new Set<string>();

export const themeSlot = new Compartment();
export const languageSlot = new Compartment();
export const diffSlot = new Compartment();
export const wrapSlot = new Compartment();
/** 마지막 줄 아래 빈 자리 (설정 › 편집기 › 끝 줄 아래로 더 스크롤) */
export const pastEndSlot = new Compartment();
export const fontSlot = new Compartment();

// ── 바뀐 줄 표시: HEAD와 비교해서 왼쪽에 초록(새 줄), 파랑(고친 줄), 빨강 삼각형(지운 자리) ──

export const setHead = StateEffect.define<Text | null>();

class GitMark extends GutterMarker {
  constructor(readonly kind: "add" | "mod" | "del") {
    super();
  }
  eq(other: GitMark) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-git-${this.kind}`;
    return el;
  }
}
const MARKS = { add: new GitMark("add"), mod: new GitMark("mod"), del: new GitMark("del") };

function marksFor(doc: Text, chunks: readonly Chunk[]): RangeSet<GutterMarker> {
  const b = new RangeSetBuilder<GutterMarker>();
  for (const c of chunks) {
    if (c.fromB === c.toB) {
      const line = doc.lineAt(Math.min(c.fromB, doc.length));
      b.add(line.from, line.from, MARKS.del);
      continue;
    }
    const kind = c.fromA === c.toA ? "add" : "mod";
    const last = doc.lineAt(Math.min(c.toB - 1, doc.length)).number;
    for (let n = doc.lineAt(c.fromB).number; n <= last; n++) {
      const line = doc.line(n);
      b.add(line.from, line.from, MARKS[kind]);
    }
  }
  return b.finish();
}

type GitState = { head: Text | null; chunks: readonly Chunk[]; marks: RangeSet<GutterMarker> };

const gitField = StateField.define<GitState>({
  create: () => ({ head: null, chunks: [], marks: RangeSet.empty }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setHead)) {
        const chunks = e.value ? Chunk.build(e.value, tr.state.doc) : [];
        return { head: e.value, chunks, marks: marksFor(tr.state.doc, chunks) };
      }
    }
    if (!tr.docChanged || !value.head) return value;
    const chunks = Chunk.updateB(value.chunks, value.head, tr.state.doc, tr.changes);
    return { head: value.head, chunks, marks: marksFor(tr.state.doc, chunks) };
  },
});

export function headOf(state: EditorState): Text | null {
  return state.field(gitField, false)?.head ?? null;
}

export function changedChunks(state: EditorState): number {
  return state.field(gitField, false)?.chunks.length ?? 0;
}

/**
 * 바뀐 곳은 밑줄·옆줄 없이 바탕색만 (지운 쪽 빨강, 새 쪽 초록, 바뀐 글자는 진하게). GitHub·VS Code 비교 화면처럼.
 * 깃 그래프 비교 칸(GitDiff.tsx)과 편집기 안 비교(아래 `diffExtension`)가 같이 쓴다: 편집기 안 비교는 CodeMirror 기본 색(8%)이라
 * 바뀐 줄이 거의 안 보였다. 밝기는 편집기 테마의 dark 값(`&dark` · `&light`)을 따라서 테마를 바꿔도 맞는다.
 */
export const diffColors: Extension = (() => {
  const del = { light: "#ffebe9", dark: "rgba(248, 81, 73, 0.16)" };
  const delText = { light: "#ffc2bd", dark: "rgba(248, 81, 73, 0.42)" };
  const add = { light: "#e6ffec", dark: "rgba(46, 160, 67, 0.16)" };
  const addText = { light: "#acf2bd", dark: "rgba(46, 160, 67, 0.45)" };
  const spec: Record<string, Record<string, string>> = {
    ".cm-insertedLine, .cm-deletedLine, .cm-deletedLine del, ins, del": { textDecoration: "none !important" },
  };
  for (const m of ["light", "dark"] as const) {
    spec[`&${m}.cm-merge-a .cm-changedLine, &${m} .cm-deletedChunk`] = { backgroundColor: `${del[m]} !important` };
    spec[`&${m}.cm-merge-b .cm-changedLine, &${m} .cm-inlineChangedLine`] = { backgroundColor: `${add[m]} !important` };
    spec[`&${m}.cm-merge-a .cm-changedText, &${m} .cm-deletedChunk .cm-deletedText`] = {
      background: `${delText[m]} !important`,
      borderRadius: "2px",
    };
    spec[`&${m}.cm-merge-b .cm-changedText, &${m} .cm-inlineChangedLine .cm-changedText`] = {
      background: `${addText[m]} !important`,
      borderRadius: "2px",
    };
  }
  return EditorView.baseTheme(spec);
})();

/** 지운 줄까지 글 사이에 펼쳐 보여 준다 */
export function diffExtension(head: Text | null, on: boolean): Extension {
  if (!on || !head) return [];
  return [unifiedMergeView({ original: head, mergeControls: false, gutter: false, highlightChanges: false }), diffColors];
}

// ── 자동완성: 언어 서버가 붙은 파일은 서버에게, 아니면 문서 안의 단어로 ──

const KIND: Record<number, string> = {
  2: "method", 3: "function", 4: "class", 5: "property", 6: "variable", 7: "class", 8: "interface",
  9: "namespace", 10: "property", 12: "constant", 13: "enum", 14: "keyword", 15: "text", 20: "enum",
  21: "constant", 22: "class", 25: "type",
};

async function serverCompletion(ctx: CompletionContext): Promise<CompletionResult | null> {
  const file = ctx.state.facet(fileInfo);
  const word = ctx.matchBefore(/[\w$]+/);
  const dot = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos) === ".";
  if (!ctx.explicit && !word && !dot) return null;
  if (!file || !serverFiles.has(file.abs)) return completeAnyWord(ctx);
  const line = ctx.state.doc.lineAt(ctx.pos);
  let items: LspItem[];
  try {
    items = await call<LspItem[]>("lsp_complete", {
      root: file.root,
      path: file.path,
      text: ctx.state.doc.toString(),
      line: line.number - 1,
      character: ctx.pos - line.from,
    });
  } catch {
    return completeAnyWord(ctx);
  }
  if (ctx.aborted) return null;
  // 서버가 프로젝트를 분석하는 동안에는 빈 목록이 온다. 그동안은 문서 안의 단어로.
  if (items.length === 0) return completeAnyWord(ctx);
  const n = items.length;
  const options: Completion[] = items.map((it, i) => ({
    label: it.label,
    detail: it.detail ?? undefined,
    type: KIND[it.kind ?? 0],
    // 서버가 정한 순서를 살린다
    boost: n > 1 ? Math.round(99 - (i * 198) / (n - 1)) : 0,
    apply: (view, _c, from, to) => {
      let start = from;
      if (it.range) {
        const l = view.state.doc.line(Math.min(it.range[0] + 1, view.state.doc.lines));
        start = Math.min(l.from + it.range[1], to);
      }
      view.dispatch({
        changes: { from: start, to, insert: it.insert },
        selection: { anchor: start + it.insert.length },
        userEvent: "input.complete",
      });
    },
  }));
  return { from: word ? word.from : ctx.pos, options, validFor: /^[\w$]*$/ };
}

/** 마크다운에서 `[[`(그림은 `![[`)를 치면 프로젝트의 노트·그림 이름 (옵시디언처럼, 2026-12-17 「옵시디언을 여기서 내가 편집」).
 * 고르면 `이름]]`까지 넣는다 (괄호 자동 닫기로 `]]`가 이미 있으면 그 뒤로) */
async function wikiCompletion(ctx: CompletionContext): Promise<CompletionResult | null> {
  const open = ctx.matchBefore(/\[\[[^\][\n|#]*$/);
  const file = ctx.state.facet(fileInfo);
  if (!open || !file) return null;
  const files = await noteFiles(file.root);
  if (ctx.aborted) return null;
  const from = open.from + 2;
  const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]";
  const options: Completion[] = linkNames(files)
    .filter((n) => n.path !== file.path)
    .map((n) => {
      const dir = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : "";
      return {
        label: n.label,
        detail: dir && !n.label.includes("/") ? dir : undefined,
        type: "text",
        apply: (view, _c, f, t) => {
          const insert = closed ? n.label : `${n.label}]]`;
          view.dispatch({
            changes: { from: f, to: t, insert },
            selection: { anchor: f + insert.length + (closed ? 2 : 0) },
            userEvent: "input.complete",
          });
        },
      };
    });
  return { from, options, validFor: /^[^\][\n|#]*$/ };
}

function markdownCompletion(ctx: CompletionContext) {
  return ctx.matchBefore(/\[\[[^\][\n|#]*$/) ? wikiCompletion(ctx) : completeAnyWord(ctx);
}

// ── VS Code 키 (나머지는 CodeMirror 기본 키가 이미 같다: ⌘D, ⌥↑↓, ⇧⌥↑↓, ⌘/, ⌘⇧K, ⌘], ⌘[, ⌘Enter, ⌘G) ──
// 저장·찾기·바꾸기는 설정 → 단축키에서 바꿀 수 있어서 shortcuts.ts의 표로 본다 (찾기 상자 안에서도).
// ⌘P·⌘W 같은 앱 전체 키는 App.tsx가 창에서 먼저 잡는다

const editorShortcuts = keymap.of([
  {
    any: (view, e) => {
      const id = which(e, false);
      if (id === "save") actions.save();
      else if (id === "find") openSearchPanel(view);
      else if (id === "replace") openReplace(view);
      else return false;
      e.preventDefault();
      return true;
    },
    scope: "editor search-panel",
  },
]);

const vscodeKeys = keymap.of([
  { key: "Mod-l", run: selectLine, preventDefault: true },
  { key: "Ctrl-g", run: gotoLine, preventDefault: true },
  { key: "Alt-z", run: () => (actions.toggleWrap(), true), preventDefault: true },
  { key: "Mod-=", run: () => (actions.zoom(1), true), preventDefault: true },
  { key: "Mod--", run: () => (actions.zoom(-1), true), preventDefault: true },
]);

export function fontTheme(size: number): Extension {
  return EditorView.theme({
    ".cm-scroller": { fontSize: `${size}px`, fontFamily: '"SF Mono", ui-monospace, Menlo, monospace', lineHeight: "1.6" },
  });
}

/** 들여쓰기: 탭으로 시작하는 줄이 많으면 탭, 아니면 가장 작은 공백 수 (없으면 2칸) */
export function detectIndent(text: string): string {
  let tabs = 0;
  let smallest = 0;
  for (const line of text.split("\n", 2000)) {
    if (line.startsWith("\t")) tabs++;
    const spaces = /^( +)\S/.exec(line)?.[1].length ?? 0;
    if (spaces > 0 && (smallest === 0 || spaces < smallest)) smallest = spaces;
  }
  if (tabs > 10) return "\t";
  return " ".repeat(smallest >= 2 && smallest <= 8 ? smallest : 2);
}

export type StateOptions = {
  doc: string;
  file: FileInfo;
  language: Extension;
  theme: Extension;
  font: number;
  wrap: boolean;
  pastEnd: boolean;
  readOnly: boolean;
  server: boolean;
  head: Text | null;
  diff: boolean;
};

export function createState(o: StateOptions): EditorState {
  const state = EditorState.create({
    doc: o.doc,
    extensions: [
      fileInfo.of(o.file),
      o.doc.includes("\r\n") ? EditorState.lineSeparator.of("\r\n") : [],
      lintGutter(),
      lineNumbers(),
      gitField,
      gutter({ class: "cm-git-gutter", markers: (v) => v.state.field(gitField).marks }),
      foldGutter(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      o.server
        ? autocompletion({ override: [serverCompletion], maxRenderedOptions: 80 })
        : [
            autocompletion({ maxRenderedOptions: 80 }),
            // 마크다운은 `[[` 안이면 노트 이름만 (문서 안 낱말이 같은 이름으로 한 번 더 뜨지 않게)
            EditorState.languageData.of(() => [
              { autocomplete: /\.(md|markdown)$/i.test(o.file.path) ? markdownCompletion : completeAnyWord },
            ]),
          ],
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      findWidget(),
      indentUnit.of(detectIndent(o.doc)),
      editorShortcuts,
      vscodeKeys,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        // ⌘F는 위의 찾기 단축키가 (바꿨으면 ⌘F는 편집기 키가 아니다)
        ...searchKeymap.filter((k) => k.key !== "Mod-f"),
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
      ]),
      themeSlot.of(o.theme),
      languageSlot.of(o.language),
      diffSlot.of(diffExtension(o.head, o.diff)),
      wrapSlot.of(o.wrap ? EditorView.lineWrapping : []),
      pastEndSlot.of(o.pastEnd ? scrollPastEnd() : []),
      fontSlot.of(fontTheme(o.font)),
      o.readOnly ? EditorState.readOnly.of(true) : [],
      EditorView.updateListener.of((u) => {
        if (u.docChanged || u.selectionSet) actions.changed(u.state, u.docChanged);
      }),
    ],
  });
  return o.head ? state.update({ effects: setHead.of(o.head) }).state : state;
}
