// 편집기 찾기·바꾸기 (⌘F, ⌥⌘F): VS Code처럼 편집기 오른쪽 위에 떠 있는 작은 상자.
// 맞는 곳은 모두 칠하고 지금 것은 더 진하게, 입력칸 옆에 "3/12"처럼 몇 번째인지와 모두 몇 개인지.
// 치는 동안 커서 뒤 가장 가까운 곳으로 바로 간다 (VS Code처럼). 찾기와 바꾸기 자체는 @codemirror/search가 한다.
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers, type Command, type Panel, type ViewUpdate } from "@codemirror/view";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  searchPanelOpen,
  setSearchQuery,
} from "@codemirror/search";

/** 이보다 많으면 "2000+"로만 센다 (큰 파일에서 한 글자만 쳐도 멈추지 않게) */
const MAX_COUNT = 2000;
/** 치는 동안 옮긴 선택 (사용자가 옮긴 것과 갈라 보려고) */
const TYPING = "select.search.typing";

/** 보이면 그대로 두고, 화면 밖이면 가운데로 (VS Code처럼: 다음으로 갈 때마다 화면이 출렁이지 않게) */
function reveal(view: EditorView, from: number, to: number) {
  const a = view.coordsAtPos(from);
  const b = view.coordsAtPos(to);
  const box = view.scrollDOM.getBoundingClientRect();
  const shown = a && b && a.top >= box.top + 40 && b.bottom <= box.bottom;
  return EditorView.scrollIntoView(from, { y: shown ? "nearest" : "center" });
}

/** 열린 찾기 상자 (⌥⌘F가 바꾸기 줄을 펴려고 찾는다). 탭을 바꾸면 상태와 함께 새로 만들어진다. */
const panels = new WeakMap<EditorView, FindPanel>();

type Counted = { from: number[]; to: number[]; more: boolean };

function count(state: EditorState, query: SearchQuery): Counted {
  const out: Counted = { from: [], to: [], more: false };
  if (!query.valid) return out;
  const cursor = query.getCursor(state);
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    if (out.from.length === MAX_COUNT) {
      out.more = true;
      break;
    }
    out.from.push(r.value.from);
    out.to.push(r.value.to);
  }
  return out;
}

/** 처음으로 `pos` 이상에서 시작하는 것 (없으면 맨 앞으로 돌아간다) */
function firstFrom(list: number[], pos: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? lo : 0;
}

// ── 아이콘 (16칸, 글자 색) ──
const ICONS = {
  chevron: '<path d="M6 4l4 4-4 4"/>',
  up: '<path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/>',
  down: '<path d="M8 3v10M3.5 8.5 8 13l4.5-4.5"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  replace: '<path d="M3 4.5h6.5a2.5 2.5 0 0 1 0 5H5"/><path d="M7 7.5 5 9.5l2 2"/><path d="M11.5 13H14"/>',
  replaceAll:
    '<path d="M2.5 3.5h5.5a2 2 0 0 1 0 4H4.5"/><path d="M6 6 4.5 7.5 6 9"/><path d="M10 9.5h3.5M10 12.5h3.5"/>',
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICONS[name];
  return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

function button(cls: string, label: string, child: Node | string, run: () => void): HTMLButtonElement {
  const b = el("button", { type: "button", class: cls, title: label, "aria-label": label.replace(/ \(.*\)$/, "") }, child);
  // 누를 때 입력칸 포커스를 뺏지 않는다 (VS Code처럼 계속 칠 수 있게)
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", run);
  return b;
}

class FindPanel implements Panel {
  dom: HTMLElement;
  top = true;
  private query: SearchQuery;
  private counted: Counted = { from: [], to: [], more: false };
  /** 치는 동안 여기서부터 가장 가까운 것으로 간다. 사용자가 커서를 옮기거나 다음·이전으로 가면 바뀐다. */
  private origin: number;
  private field: HTMLInputElement;
  private replaceField: HTMLInputElement;
  private countText: HTMLElement;
  private expander: HTMLButtonElement;
  private toggles: { caseSensitive: HTMLButtonElement; wholeWord: HTMLButtonElement; regexp: HTMLButtonElement };
  private navButtons: HTMLButtonElement[];
  private replaceButtons: HTMLButtonElement[];

  constructor(private view: EditorView) {
    this.query = getSearchQuery(view.state);
    this.origin = view.state.selection.main.from;
    const readOnly = view.state.readOnly;

    this.field = el("input", {
      class: "cm-find-input",
      placeholder: "찾기",
      "aria-label": "찾기",
      "main-field": "true",
      spellcheck: "false",
      autocomplete: "off",
    });
    this.field.value = this.query.search;
    this.field.addEventListener("input", () => this.commit(true));

    this.replaceField = el("input", {
      class: "cm-find-input",
      placeholder: "바꾸기",
      "aria-label": "바꾸기",
      spellcheck: "false",
      autocomplete: "off",
    });
    this.replaceField.value = this.query.replace;
    this.replaceField.addEventListener("input", () => this.commit(false));

    const toggle = (text: string, label: string, key: "caseSensitive" | "wholeWord" | "regexp") =>
      button("cm-find-toggle", label, text, () => this.flip(key));
    this.toggles = {
      caseSensitive: toggle("Aa", "대소문자 구분 (⌥C)", "caseSensitive"),
      wholeWord: toggle("ab", "단어 단위로 (⌥W)", "wholeWord"),
      regexp: toggle(".*", "정규식 (⌥R)", "regexp"),
    };
    this.toggles.wholeWord.classList.add("word");

    this.countText = el("span", { class: "cm-find-count", "aria-live": "polite" });
    this.navButtons = [
      button("cm-find-btn", "이전 (⇧Enter)", icon("up"), () => findPrevious(this.view)),
      button("cm-find-btn", "다음 (Enter)", icon("down"), () => findNext(this.view)),
    ];
    this.replaceButtons = [
      button("cm-find-btn", "바꾸기 (Enter)", icon("replace"), () => replaceNext(this.view)),
      button("cm-find-btn", "모두 바꾸기 (⌘Enter)", icon("replaceAll"), () => replaceAll(this.view)),
    ];
    this.expander = button("cm-find-expand", "바꾸기 펼치기 (⌥⌘F)", icon("chevron"), () => {
      this.expand(!this.dom.classList.contains("open"));
      (this.dom.classList.contains("open") ? this.replaceField : this.field).focus();
    });
    if (readOnly) this.expander.hidden = true;

    const findBox = el(
      "div",
      { class: "cm-find-box" },
      this.field,
      this.toggles.caseSensitive,
      this.toggles.wholeWord,
      this.toggles.regexp,
    );
    const replaceBox = el("div", { class: "cm-find-box" }, this.replaceField);
    const close = button("cm-find-btn", "닫기 (Esc)", icon("close"), () => closeSearchPanel(this.view));
    this.dom = el(
      "div",
      { class: "cm-find", role: "search", "aria-label": "찾기와 바꾸기" },
      this.expander,
      el(
        "div",
        { class: "cm-find-rows" },
        el("div", { class: "cm-find-row" }, findBox, this.countText, ...this.navButtons, close),
        el("div", { class: "cm-find-row cm-find-replace" }, replaceBox, ...this.replaceButtons),
      ),
    );
    this.dom.addEventListener("keydown", (e) => this.keydown(e));
    this.recount();
    this.render();
    panels.set(view, this);
  }

  mount() {
    this.field.focus();
    this.field.select();
  }

  destroy() {
    if (panels.get(this.view) === this) panels.delete(this.view);
  }

  /** 바꾸기 줄 펴기·접기 */
  expand(open: boolean) {
    if (this.view.state.readOnly) open = false;
    this.dom.classList.toggle("open", open);
    this.expander.setAttribute("aria-expanded", String(open));
    this.expander.title = open ? "바꾸기 접기 (⌥⌘F)" : "바꾸기 펼치기 (⌥⌘F)";
  }

  focusReplace() {
    (this.field.value ? this.replaceField : this.field).focus();
    (this.field.value ? this.replaceField : this.field).select();
  }

  flip(key: "caseSensitive" | "wholeWord" | "regexp") {
    const q = this.query;
    this.setQuery(new SearchQuery({ search: q.search, replace: q.replace, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regexp: q.regexp, [key]: !q[key] }));
  }

  /** 입력칸의 글로 찾기를 바꾼다. `jump`면 (찾을 글을 칠 때) 커서 뒤 가장 가까운 것으로 간다. */
  private commit(jump: boolean) {
    const q = this.query;
    const next = new SearchQuery({
      search: this.field.value,
      replace: this.replaceField.value,
      caseSensitive: q.caseSensitive,
      wholeWord: q.wholeWord,
      regexp: q.regexp,
    });
    if (next.eq(q)) return;
    this.setQuery(next, jump);
  }

  private setQuery(query: SearchQuery, jump = true) {
    this.query = query;
    this.recount();
    const { from, to } = this.counted;
    if (jump && from.length) {
      const i = firstFrom(from, this.origin);
      this.view.dispatch({
        effects: [setSearchQuery.of(query), reveal(this.view, from[i], to[i])],
        selection: { anchor: from[i], head: to[i] },
        userEvent: TYPING,
      });
    } else {
      this.view.dispatch({ effects: setSearchQuery.of(query) });
    }
    this.render();
  }

  private keydown(e: KeyboardEvent) {
    // 한글 조합 중 Enter는 글자를 끝내는 것이지 다음으로 가는 게 아니다
    if (e.isComposing || e.keyCode === 229) return;
    if (runScopeHandlers(this.view, e, "search-panel")) {
      e.preventDefault();
    } else if (e.key === "Enter" && e.target === this.field) {
      e.preventDefault();
      (e.shiftKey ? findPrevious : findNext)(this.view);
    } else if (e.key === "Enter" && e.target === this.replaceField) {
      e.preventDefault();
      (e.metaKey || e.ctrlKey ? replaceAll : replaceNext)(this.view);
    }
  }

  update(update: ViewUpdate) {
    const query = getSearchQuery(update.state);
    const changedQuery = !query.eq(this.query);
    if (changedQuery) {
      // 밖에서 바뀌었다 (⌘F를 다시 눌러 고른 글자로 채움 등)
      this.query = query;
      if (this.field.value !== query.search) this.field.value = query.search;
      if (this.replaceField.value !== query.replace) this.replaceField.value = query.replace;
    }
    if (update.selectionSet && !update.transactions.some((tr) => tr.isUserEvent(TYPING))) {
      this.origin = update.state.selection.main.from;
    }
    if (changedQuery || update.docChanged) this.recount();
    if (changedQuery || update.docChanged || update.selectionSet) this.render();
  }

  private recount() {
    this.counted = count(this.view.state, this.query);
  }

  private render() {
    const q = this.query;
    const { from, to, more } = this.counted;
    const total = `${from.length}${more ? "+" : ""}`;
    const sel = this.view.state.selection.main;
    const at = from.length ? firstFrom(from, sel.from) : -1;
    const onMatch = at >= 0 && from[at] === sel.from && to[at] === sel.to;
    const bad = !!q.search && q.regexp && !q.valid;
    this.countText.textContent = !q.search
      ? "결과 없음"
      : bad
        ? "잘못된 정규식"
        : from.length === 0
          ? "결과 없음"
          : onMatch
            ? `${at + 1}/${total}`
            : `${total}개`;
    const missing = !!q.search && from.length === 0;
    this.countText.classList.toggle("none", missing);
    this.countText.classList.toggle("empty", !q.search);
    this.dom.classList.toggle("missing", missing);
    for (const b of this.navButtons) b.disabled = from.length === 0;
    for (const b of this.replaceButtons) b.disabled = from.length === 0 || this.view.state.readOnly;
    for (const key of ["caseSensitive", "wholeWord", "regexp"] as const) {
      this.toggles[key].classList.toggle("on", q[key]);
      this.toggles[key].setAttribute("aria-pressed", String(q[key]));
    }
  }
}

/** 바꾸기 줄을 편 채로 연다 (⌥⌘F) */
export const openReplace: Command = (view) => {
  openSearchPanel(view);
  const panel = panels.get(view);
  if (!panel) return false;
  panel.expand(true);
  panel.focusReplace();
  return true;
};

const flip =
  (key: "caseSensitive" | "wholeWord" | "regexp"): Command =>
  (view) => {
    const panel = panels.get(view);
    if (!panel || !searchPanelOpen(view.state)) return false;
    panel.flip(key);
    return true;
  };

/**
 * 개발 빌드 미리보기용: 찾기 상자를 열고 `text`로 찾는다. `replace`를 주면 바꾸기 줄을 펴고 채운다.
 */
export function openFind(view: EditorView, text: string, replace?: string) {
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: text, replace: replace ?? "" })) });
  openSearchPanel(view);
  const panel = panels.get(view);
  if (!panel) return;
  if (replace !== undefined) panel.expand(true);
  findNext(view);
}

const theme = EditorView.baseTheme({
  // 위 패널 자리를 차지하지 않고 편집기 오른쪽 위에 뜬다 (스크롤 막대 자리는 비운다)
  ".cm-panels.cm-panels-top:has(> .cm-panel.cm-find)": {
    position: "absolute",
    top: "0",
    left: "auto",
    right: "14px",
    maxWidth: "calc(100% - 28px)",
    background: "transparent",
    border: "none",
    zIndex: "20",
  },
  ".cm-panel.cm-find": {
    display: "flex",
    alignItems: "flex-start",
    gap: "2px",
    padding: "5px 6px 5px 3px",
    background: "var(--find-bg)",
    color: "var(--find-fg)",
    border: "1px solid var(--find-border)",
    borderTop: "none",
    borderRadius: "0 0 8px 8px",
    boxShadow: "0 4px 14px var(--find-shadow)",
    font: '12.5px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif',
  },
  ".cm-find-rows": { display: "flex", flexDirection: "column", gap: "4px", minWidth: "0" },
  ".cm-find-row": { display: "flex", alignItems: "center", gap: "2px", minWidth: "0" },
  ".cm-find-replace": { display: "none" },
  ".cm-find.open .cm-find-replace": { display: "flex" },
  ".cm-find-box": {
    display: "flex",
    alignItems: "center",
    gap: "1px",
    width: "236px",
    minWidth: "0",
    height: "26px",
    padding: "0 3px 0 0",
    boxSizing: "border-box",
    background: "var(--find-input)",
    border: "1px solid var(--find-border)",
    borderRadius: "5px",
  },
  ".cm-find-box:focus-within": { borderColor: "var(--find-accent)", boxShadow: "0 0 0 1px var(--find-accent)" },
  ".cm-find.missing .cm-find-row:first-child .cm-find-box": { borderColor: "var(--find-err)" },
  ".cm-find-input": {
    flex: "1",
    minWidth: "0",
    height: "100%",
    padding: "0 7px",
    margin: "0",
    border: "none",
    outline: "none",
    background: "transparent",
    color: "var(--find-fg)",
    font: "inherit",
  },
  ".cm-find-input::placeholder": { color: "var(--find-muted)" },
  ".cm-find-toggle": {
    flex: "0 0 auto",
    width: "22px",
    height: "20px",
    padding: "0",
    border: "1px solid transparent",
    borderRadius: "4px",
    background: "transparent",
    color: "var(--find-muted)",
    font: '600 11.5px "SF Mono", ui-monospace, Menlo, monospace',
    cursor: "pointer",
  },
  ".cm-find-toggle.word": { textDecoration: "underline", textUnderlineOffset: "2px" },
  ".cm-find-toggle:hover": { background: "var(--find-hover)", color: "var(--find-fg)" },
  ".cm-find-toggle.on": {
    background: "var(--find-accent-soft)",
    borderColor: "var(--find-accent)",
    color: "var(--find-fg)",
  },
  ".cm-find-count": {
    flex: "0 0 auto",
    minWidth: "62px",
    padding: "0 6px",
    color: "var(--find-fg)",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  ".cm-find-count.empty": { color: "var(--find-muted)" },
  ".cm-find-count.none": { color: "var(--find-err)" },
  ".cm-find-btn, .cm-find-expand": {
    flex: "0 0 auto",
    display: "grid",
    placeItems: "center",
    width: "24px",
    height: "24px",
    padding: "0",
    border: "none",
    borderRadius: "5px",
    background: "transparent",
    color: "var(--find-fg)",
    cursor: "pointer",
  },
  ".cm-find-expand": { height: "26px", width: "20px", color: "var(--find-muted)" },
  ".cm-find-expand svg": { transition: "transform 120ms" },
  ".cm-find.open .cm-find-expand svg": { transform: "rotate(90deg)" },
  ".cm-find-btn:hover:not(:disabled), .cm-find-expand:hover": { background: "var(--find-hover)", color: "var(--find-fg)" },
  ".cm-find-btn:disabled": { opacity: "0.35", cursor: "default" },
});

/** 찾기 상자 확장: @codemirror/search에 우리 상자를 끼우고, 상자 안에서 쓰는 키를 더한다 */
export function findWidget(): Extension {
  return [
    search({ top: true, createPanel: (view) => new FindPanel(view), scrollToMatch: (r, view) => reveal(view, r.from, r.to) }),
    theme,
    keymap.of([
      { key: "Alt-c", run: flip("caseSensitive"), scope: "editor search-panel" },
      { key: "Alt-w", run: flip("wholeWord"), scope: "editor search-panel" },
      { key: "Alt-r", run: flip("regexp"), scope: "editor search-panel" },
    ]),
  ];
}
