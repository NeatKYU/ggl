// 파일 내용 찾기 (⇧⌘F, 2026-12-15 「vscode에서 검색어로 전체파일 검색하는 기능 … cmd+shift+f 로」).
// 옆 패널에 VS Code 검색처럼: 찾을 글 + Aa · ab · .* (편집기 찾기 창과 같은 세 토글), ⋯ 를 누르면 넣을 · 뺄 파일.
// 치면 0.25초 기다렸다 찾는다 (Rust `search.rs`: 파일 목록과 같은 파일들, 새로 찾으면 앞의 찾기는 그만둔다).
// 결과는 파일마다 묶고, 줄을 누르면 그 글자를 골라 둔 채 편집기 탭으로 연다 (마우스로 누르면 편집기에 포커스,
// 키보드 Enter면 목록에 남아 ↑↓로 다음 결과). 패널을 바꿨다 돌아와도 찾은 것이 그대로다 (앱을 끄면 잊는다).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton, Loading } from "./agents";
import { call } from "./bridge";
import { FileTypeIcon } from "./fileIcons";
import { base } from "./files";
import { ChevronDown, ChevronRight, Folder, More, Refresh } from "./icons";
import { hint } from "./shortcuts";
import type { FileRef } from "./types";

type Line = {
  line: number;
  /** 보여 줄 조각 (앞 공백 뺌, 긴 줄은 처음 맞은 곳 근처만) */
  text: string;
  /** `text`가 줄에서 시작하는 자리 (UTF-16) */
  cut: number;
  head: boolean;
  tail: boolean;
  /** 맞은 곳 [시작, 끝), 줄 처음부터 */
  hits: [number, number][];
  count: number;
};
type FileHits = { path: string; lines: Line[] };
type Found = { files: FileHits[]; count: number; truncated: boolean; searched: number; stale: boolean };
export type SearchQuery = { text: string; case: boolean; word: boolean; regex: boolean; include: string; exclude: string };

const EMPTY: SearchQuery = { text: "", case: false, word: false, regex: false, include: "", exclude: "" };
/** Rust의 MAX_HITS */
const MAX_HITS = 2000;

/** 패널을 바꿨다 돌아와도 그대로 둘 것 (앱을 끄면 잊는다). `key` = 지금 보이는 결과를 찾은 글·토글·저장소 */
const kept = {
  q: EMPTY,
  more: false,
  found: null as Found | null,
  error: null as string | null,
  key: "",
  root: "",
  folded: new Set<string>(),
  /** 이미 받은 포커스 부탁 (패널을 다시 열 때 같은 부탁을 또 하지 않게) */
  focusKey: 0,
};

const keyOf = (q: SearchQuery, root: string) => JSON.stringify([root, q.text, q.case, q.word, q.regex, q.include, q.exclude]);

/** 줄 조각에서 맞은 곳을 칠한다 */
function Snippet({ l }: { l: Line }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [s0, e0] of l.hits) {
    const s = Math.max(at, s0 - l.cut);
    const e = Math.min(l.text.length, e0 - l.cut);
    if (e <= s) continue;
    if (s > at) parts.push(l.text.slice(at, s));
    parts.push(<mark key={s}>{l.text.slice(s, e)}</mark>);
    at = e;
  }
  if (at < l.text.length) parts.push(l.text.slice(at));
  return (
    <span className="sr-text">
      {l.head && "…"}
      {parts}
      {l.tail && "…"}
    </span>
  );
}

export function SearchPanel(props: {
  root: string;
  roots: string[];
  onRoot: (root: string) => void;
  onOpen: (f: FileRef) => void;
  /** 늘면 찾을 글 칸에 포커스 (⇧⌘F, 아이콘 줄). `seed`가 있으면 그 글로 바꾼다 (편집기에서 고른 글) */
  focusKey: number;
  seed: string | null;
}) {
  const { root, roots, onRoot, onOpen } = props;
  const [q, setQ] = useState<SearchQuery>(kept.q);
  const [more, setMore] = useState(kept.more);
  const [found, setFound] = useState<Found | null>(kept.found);
  const [error, setError] = useState<string | null>(kept.error);
  const [folded, setFolded] = useState<Set<string>>(kept.folded);
  const [busy, setBusy] = useState(false);
  /** 마지막으로 연 결과 줄 (`경로:줄`) */
  const [picked, setPicked] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const want = keyOf(q, root);

  useEffect(() => void Object.assign(kept, { q, more, found, error, folded }), [q, more, found, error, folded]);

  const run = (query: SearchQuery, at: string) => {
    const me = ++seq.current;
    const key = keyOf(query, at);
    if (!query.text) {
      // 빈 글이면 Rust의 앞 찾기도 그만두게 부른다
      call("search_files", { root: at, query }).catch(() => {});
      kept.key = key;
      setFound(null);
      setError(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    call<Found>("search_files", { root: at, query })
      .then((f) => {
        if (me !== seq.current || f.stale) return;
        kept.key = key;
        kept.root = at;
        setFound(f);
        setError(null);
        setFolded(new Set());
      })
      .catch((e) => {
        if (me !== seq.current) return;
        kept.key = "";
        setFound(null);
        setError(String(e).replace(/^Error: /, ""));
      })
      .finally(() => me === seq.current && setBusy(false));
  };

  // 치거나 토글·저장소를 바꾸면 잠깐 기다렸다 찾는다. 패널을 다시 열었을 때 보이는 결과가 같은 것이면 다시 찾지 않는다
  useEffect(() => {
    if (want === kept.key) return;
    const t = window.setTimeout(() => run(q, root), q.text ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [want]);

  // ⇧⌘F: 찾을 글 칸에 포커스하고 글을 골라 둔다 (편집기에서 고른 한 줄이 있으면 그 글로)
  useEffect(() => {
    if (!props.focusKey || props.focusKey === kept.focusKey) return;
    kept.focusKey = props.focusKey;
    if (props.seed) setQ((v) => ({ ...v, text: props.seed! }));
    window.requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [props.focusKey]);

  const set = (patch: Partial<SearchQuery>) => setQ((v) => ({ ...v, ...patch }));
  const toggle = (k: "case" | "word" | "regex", label: string, text: string) => (
    <button
      type="button"
      className={`sr-toggle${k === "word" ? " word" : ""}${q[k] ? " on" : ""}`}
      onClick={() => set({ [k]: !q[k] })}
      title={label}
      aria-label={label}
      aria-pressed={q[k]}
    >
      {text}
    </button>
  );

  /** 결과 줄을 연다: 그 줄의 처음 맞은 곳을 골라 둔다. 마우스면 편집기에 포커스, 키보드면 목록에 남는다 */
  const open = (path: string, l: Line, mouse: boolean) => {
    const [s, e] = l.hits[0] ?? [0, 0];
    setPicked(`${path}:${l.line}`);
    onOpen({ root: kept.root || root, path, line: l.line, col: s, len: e - s, focus: mouse });
  };

  /** ↑↓로 결과 사이를 옮긴다 (맨 위에서 ↑면 찾을 글 칸으로). ←면 그 파일 머리로 */
  const arrows = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") items[Math.min(items.length - 1, i + 1)]?.focus();
    else if (e.key === "ArrowUp") (i <= 0 ? input.current : items[i - 1])?.focus();
    else if (e.key === "ArrowLeft") (document.activeElement?.closest(".sr-file")?.querySelector<HTMLButtonElement>(".sr-fhead"))?.focus();
    else return;
    e.preventDefault();
  };

  const fold = (path: string) =>
    setFolded((f) => {
      const next = new Set(f);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const filtered = !!(q.include.trim() || q.exclude.trim());
  /** 글을 바꾼 뒤 새 결과가 오기 전까지는 지난 결과를 그대로 둔다 (깜빡이지 않게) */
  const shown = found;
  return (
    <section className="pane search" aria-label="파일 내용 찾기">
      <header className="pane-head">
        <label className="root-pick" title="찾을 저장소">
          <Folder size={13} />
          <select value={root} onChange={(e) => onRoot(e.target.value)} aria-label="찾을 저장소">
            {[...new Set([root, ...roots])].map((r) => (
              <option key={r} value={r}>
                {base(r)}
              </option>
            ))}
          </select>
        </label>
        <span className="grow" />
        <IconButton label="다시 찾기" busy={busy} disabled={!q.text} onClick={() => run(q, root)}>
          <Refresh size={15} />
        </IconButton>
      </header>
      <div className="sr-form" role="search">
        <div className="sr-row">
          <div className={`sr-box${error ? " bad" : ""}`}>
            <input
              ref={input}
              placeholder={`파일 내용에서 찾기${hint("findFiles")}`}
              aria-label="찾을 글"
              value={q.text}
              spellCheck={false}
              onChange={(e) => set({ text: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") run(q, root);
                else if (e.key === "ArrowDown") list.current?.querySelector<HTMLButtonElement>(".sr-line")?.focus();
                else if (e.key === "Escape" && q.text) set({ text: "" });
                else return;
                e.preventDefault();
              }}
            />
            {toggle("case", "대소문자 구분", "Aa")}
            {toggle("word", "단어 단위로", "ab")}
            {toggle("regex", "정규식", ".*")}
          </div>
          <button
            type="button"
            className={`ib sr-more${more ? " on" : ""}${filtered && !more ? " dot" : ""}`}
            onClick={() => setMore(!more)}
            title={more ? "넣을 · 뺄 파일 접기" : `넣을 · 뺄 파일${filtered ? " (거르는 중)" : ""}`}
            aria-label="넣을 · 뺄 파일"
            aria-expanded={more}
          >
            <More size={15} />
          </button>
        </div>
        {more && (
          <>
            <label className="sr-filter">
              <span>넣을 파일</span>
              <input
                value={q.include}
                placeholder="*.dart, lib/"
                spellCheck={false}
                onChange={(e) => set({ include: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && run(q, root)}
              />
            </label>
            <label className="sr-filter">
              <span>뺄 파일</span>
              <input
                value={q.exclude}
                placeholder="*.g.dart, test"
                spellCheck={false}
                onChange={(e) => set({ exclude: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && run(q, root)}
              />
            </label>
          </>
        )}
      </div>
      {error ? (
        <p className="sr-error" role="alert">
          {error}
        </p>
      ) : !q.text ? (
        <p className="sr-hint">
          {base(root)}의 파일 내용에서 찾아요. .gitignore에 걸린 파일과 바이너리 파일은 빼요
          {more && (
            <>
              <br />
              넣을 · 뺄 파일은 쉼표로 나눠요: <code>*.dart</code>는 어느 폴더에서나, <code>lib/</code>처럼 <code>/</code>가 있으면 저장소 맨 위부터
            </>
          )}
        </p>
      ) : shown ? (
        <p className="pane-sub sr-sum" aria-live="polite">
          <span>
            {shown.count ? (
              <>
                파일 <b>{shown.files.length.toLocaleString()}</b>개에서 <b>{shown.count.toLocaleString()}</b>곳
                {shown.truncated && ` · 처음 ${MAX_HITS.toLocaleString()}곳쯤까지만 보여요`}
              </>
            ) : (
              "맞는 곳이 없어요"
            )}
          </span>
          {busy && <Loading text="" className="sr-busy" />}
        </p>
      ) : (
        <p className="pane-sub sr-sum">
          <Loading text="찾는 중…" />
        </p>
      )}
      <div className="pane-body sr-list" ref={list} role="tree" aria-label="찾은 곳" onKeyDown={arrows}>
        {shown?.files.map((f) => {
          const open_ = !folded.has(f.path);
          const slash = f.path.lastIndexOf("/");
          const n = f.lines.reduce((a, l) => a + l.count, 0);
          return (
            <div key={f.path} className="sr-file" role="treeitem" aria-expanded={open_}>
              <button type="button" className="tr sr-fhead" onClick={() => fold(f.path)} title={f.path}>
                {open_ ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <FileTypeIcon path={f.path} />
                <span className="sr-fname">{f.path.slice(slash + 1)}</span>
                <span className="sr-fdir">{slash > 0 ? f.path.slice(0, slash) : ""}</span>
                <span className="sr-count">{n}</span>
              </button>
              {open_ &&
                f.lines.map((l) => (
                  <button
                    key={l.line}
                    type="button"
                    className={`sr-line${picked === `${f.path}:${l.line}` ? " on" : ""}`}
                    onClick={(e) => open(f.path, l, e.detail > 0)}
                    title={`${f.path}:${l.line}${l.count > 1 ? ` · 이 줄에 ${l.count}곳` : ""}`}
                  >
                    <Snippet l={l} />
                    <span className="sr-no">{l.line}</span>
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
