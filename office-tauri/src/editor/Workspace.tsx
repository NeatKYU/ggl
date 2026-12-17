// 가운데 편집기: CodeMirror 하나에 파일 탭마다 상태를 갈아 끼운다. 탭 줄과 파일 목록은 App이 그린다.
// 에이전트가 같은 파일을 고칠 수 있다: 디스크가 바뀌면 수정이 없을 때는 조용히 다시 읽고, 있으면 고르게 한다.
// 커밋을 가리키는 탭(rev)은 그 커밋에서 바뀐 부분을 읽기만 한다.
// 그림 파일은 그림으로 보여 주고, 마크다운·SVG는 미리보기(통째로 또는 편집기 옆에)를 켤 수 있다.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorState, Text } from "@codemirror/state";
import { EditorView, scrollPastEnd } from "@codemirror/view";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { Loading } from "../agents";
import { FileTypeIcon } from "../fileIcons";
import { Splitter, useStoredSize } from "../split";
import { call, listenTo } from "../bridge";
import { Columns, Diff, Eye, Minus, Palette, Plus, Wrap } from "../icons";
import { hint, hit } from "../shortcuts";
import type { Diagnostics, FileFlags, FileRef, LspStatus, Opened, OpenRequest, Problem } from "../types";
import {
  actions,
  changedChunks,
  createState,
  diffExtension,
  diffSlot,
  fileInfo,
  fontSlot,
  fontTheme,
  headOf,
  serverFiles,
  setHead,
  pastEndSlot,
  themeSlot,
  wrapSlot,
} from "./extensions";
import { useSettings } from "../settings";
import { openFind } from "./find";
import { languageFor, mayHaveServer } from "./languages";
import ImageDiff, { differsFromHead, pictureAt, type Side } from "./ImageDiff";
import ZoomImage, { ZoomBar, zoomByKey, type Zoom } from "./ZoomImage";
import Preview, { forgetPicture, imageType, picture, previewKind, type PreviewHandle } from "./Preview";
import { palette, palettesFor, PALETTES, savedThemeId, saveThemeId, themeExtension } from "./themes";

type TabData = {
  key: string;
  root: string;
  path: string;
  abs: string;
  /** 커밋을 보는 탭이면 그 커밋 */
  rev?: string;
  state: EditorState;
  /** 마지막으로 저장하거나 디스크에서 읽은 글 */
  saved: Text;
  mtime: number;
  readonly: boolean;
  diff: boolean;
  problems: Problem[];
  lang: string;
  /** 그림 파일이면 Blob 주소와 크기 (편집기 대신 그림을 보여 준다) */
  image?: { url: string; bytes: number; size?: [number, number] };
  /** 그림을 비교할 수 있으면 두 쪽 (HEAD ↔ 지금 파일, 커밋 보기는 그 커밋 전 ↔ 후). `diff`가 켜지면 나란히 보여 준다 */
  picDiff?: { before: Side; after: Side; labels: [string, string] };
  /** 디스크에서 그림을 다시 읽은 횟수 (비교 화면도 다시 읽게) */
  picVer?: number;
  /** 그림 배율 (없으면 맞춤). 탭마다 기억하고 그림 하나·나란히 비교가 같이 쓴다 */
  zoom?: Zoom;
  /** 마크다운·SVG: 글만, 미리보기만, 나란히 */
  mode: ViewMode;
};

type ViewMode = "code" | "preview" | "split";
/** 미리보기가 있는 파일의 마지막 보기 (종류마다 기억한다) */
const MODE_KEY = { markdown: "ggl.mdView", svg: "ggl.svgView" } as const;
const MODE_DEFAULT = { markdown: "code", svg: "preview" } as const;
/** 작업 폴더 그림의 비교: HEAD ↔ 지금 파일 */
const headDiff = (path: string): TabData["picDiff"] => ({
  before: { rev: "HEAD", path },
  after: { rev: "", path },
  labels: ["HEAD (마지막 커밋)", "지금 파일"],
});

export type WorkspaceHandle = {
  /** 탭을 닫는다. 저장 안 한 수정이 있으면 먼저 묻는다. */
  close: (key: string) => void;
  /** 설정 탭에서 테마·글자 크기·줄 접기를 바꿨다 */
  setEditor: (p: { themeId?: string; font?: number; wrap?: boolean }) => void;
  /** 그 탭의 커서 줄 (탭 메뉴의 경로 복사 `경로:줄`, 닫은 탭을 다시 열 때 그 줄로). 그림 탭이나 아직 못 읽은 탭이면 null */
  line: (key: string) => number | null;
};

type Props = {
  request: OpenRequest | null;
  /** 지금 보이는 파일 탭 (다른 종류의 탭을 보고 있으면 없음) */
  active: string | null;
  appDark: boolean;
  /** 아래 상태 줄에서 편집기 칸이 들어갈 자리 */
  statusSlot: HTMLElement | null;
  onFlags: (key: string, flags: FileFlags) => void;
  onFailed: (key: string, message: string) => void;
  onClosed: (key: string) => void;
  /** 이 탭을 보여 달라 (저장 안 한 수정을 물을 때) */
  onShow: (key: string) => void;
  onSaved: (root: string) => void;
  onQuickOpen: () => void;
  /** 마크다운 미리보기에서 같은 저장소의 다른 파일 링크를 눌렀다 */
  onOpenFile: (root: string, path: string) => void;
};

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 다음에 열 때 기본값일 뿐
  }
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** 미리보기가 있는 파일을 처음 열 때의 보기. 개발 빌드의 미리보기 주소 `md=preview|split`이 먼저다. */
function firstMode(path: string): ViewMode {
  const kind = previewKind(path);
  if (!kind) return "code";
  const want = import.meta.env.DEV ? new URLSearchParams(location.search).get("md") : null;
  if (want === "preview" || want === "split" || want === "code") return want;
  return load<ViewMode>(MODE_KEY[kind], MODE_DEFAULT[kind]);
}
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);
const lines = (text: string) => Text.of(text.split(/\r\n?|\n/));

/** 앞뒤가 같은 부분은 두고 가운데만 바꾼다 (커서와 스크롤이 덜 튄다) */
function smallestChange(old: string, next: string) {
  let a = 0;
  while (a < old.length && a < next.length && old[a] === next[a]) a++;
  let b = 0;
  while (b < old.length - a && b < next.length - a && old[old.length - 1 - b] === next[next.length - 1 - b]) b++;
  return { from: a, to: old.length - b, insert: next.slice(a, next.length - b) };
}

function toPos(doc: Text, [line, ch]: [number, number]): number {
  if (line >= doc.lines) return doc.length;
  const l = doc.line(line + 1);
  return Math.min(l.from + ch, l.to);
}

// ── 상태 줄의 커서 위치: 글자를 칠 때마다 이것만 다시 그린다 ──

function Cursor(props: {
  sink: React.MutableRefObject<((s: EditorState) => void) | null>;
  view: React.MutableRefObject<EditorView | null>;
}) {
  const { sink, view } = props;
  const [text, setText] = useState("");
  useEffect(() => {
    const show = (s: EditorState) => {
      const head = s.selection.main.head;
      const line = s.doc.lineAt(head);
      const picked = s.selection.ranges.length > 1 ? ` · 커서 ${s.selection.ranges.length}개` : "";
      setText(`줄 ${line.number}, 칸 ${head - line.from + 1}${picked}`);
    };
    sink.current = show;
    // 상태 줄은 탭을 연 뒤에 생긴다: 지금 커서부터 보여 준다
    if (view.current) show(view.current.state);
    return () => {
      sink.current = null;
    };
  }, [sink, view]);
  return <span>{text}</span>;
}

export default forwardRef<WorkspaceHandle, Props>(function Workspace(props, ref) {
  const { request, active, appDark, statusSlot } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const data = useRef(new Map<string, TabData>());
  const activeRef = useRef<string | null>(null);
  /** App이 보여 달라는 탭. 읽기가 끝났을 때 이 탭이면 바로 보여 준다. */
  const wanted = useRef<string | null>(active);
  const flags = useRef(new Map<string, FileFlags>());
  const cursorSink = useRef<((s: EditorState) => void) | null>(null);
  const syncTimer = useRef<number>();
  const changeTimers = useRef(new Map<string, number>());
  /** 읽는 중인 탭: 빠르게 두 번 눌러도 하나만 읽게 */
  const opening = useRef(new Set<string>());
  const propsRef = useRef(props);
  propsRef.current = props;

  const [shown, setShown] = useState<string | null>(null);
  /** 밝게·어둡게마다 고른 편집기 테마. 앱 테마를 바꾸면 그 쪽 것으로 바뀐다 (주소의 ed=는 미리보기용이라 남기지 않는다) */
  const [themeIds, setThemeIds] = useState(() => {
    const ed = new URLSearchParams(location.search).get("ed");
    return { light: ed ?? savedThemeId(false), dark: ed ?? savedThemeId(true) };
  });
  const themeId = appDark ? themeIds.dark : themeIds.light;
  const [font, setFont] = useState<number>(() => load("ggl.fontSize", 13));
  const [wrap, setWrap] = useState<boolean>(() => load("ggl.wrap", false));
  /** 설정 › 편집기 › 끝 줄 아래로 더 스크롤 */
  const { scrollPastEnd: pastEnd } = useSettings();
  const [servers, setServers] = useState<LspStatus[]>([]);
  const [noServer, setNoServer] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Set<string>>(new Set());
  const [, redraw] = useState(0);
  /** 보여 달라는 탭을 아직 읽는 중 (큰 파일, 그림, 커밋 보기) */
  const [pending, setPending] = useState<string | null>(null);
  /** 미리보기에 넘기는 글 (나란히 볼 때 칠 때마다 조금 모아서 바꾼다) */
  const [previewText, setPreviewText] = useState("");
  const previewTimer = useRef<number>();
  const preview = useRef<PreviewHandle>(null);
  /** 나란히 볼 때 미리보기 칸의 너비 (편집기 영역의 몇 %) */
  const previewW = useStoredSize("ggl.previewPercent", 50, 20, 80);
  const body = useRef<HTMLDivElement>(null);

  const pal = palette(themeId, appDark);
  /** 고른 편집기 테마를 그 테마의 밝기 쪽에 둔다. save: 상태 줄에서 고른 것 (설정 탭은 스스로 남긴다) */
  const chooseTheme = (id: string, save: boolean) => {
    const p = PALETTES.find((x) => x.id === id);
    if (!p) return;
    setThemeIds((t) => ({ ...t, [p.dark ? "dark" : "light"]: id }));
    if (save) saveThemeId(p.dark, id);
  };

  const setFlags = (key: string, next: Partial<FileFlags>) => {
    const cur = flags.current.get(key) ?? { dirty: false, conflict: false };
    const merged = { ...cur, ...next };
    if (merged.dirty === cur.dirty && merged.conflict === cur.conflict && flags.current.has(key)) return;
    flags.current.set(key, merged);
    propsRef.current.onFlags(key, merged);
    setConflicts((c) => {
      if (c.has(key) === merged.conflict) return c;
      const n = new Set(c);
      if (merged.conflict) n.add(key);
      else n.delete(key);
      return n;
    });
  };
  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 4000);
  };

  // 편집기 하나를 만들어 두고 탭을 바꿀 때 상태만 갈아 끼운다 (탭마다 되돌리기 기록이 따로 남는다)
  useEffect(() => {
    view.current = new EditorView({ parent: host.current!, state: EditorState.create({ doc: "" }) });
    // 개발 빌드에서만: 화면 밖 WebKit 시험이 선택을 바꿔 볼 수 있게
    if (import.meta.env.DEV) (window as unknown as { __gglEditor: EditorView }).__gglEditor = view.current;
    return () => view.current?.destroy();
  }, []);

  const applySettings = () => {
    view.current?.dispatch({
      effects: [
        themeSlot.reconfigure(themeExtension(pal)),
        fontSlot.reconfigure(fontTheme(font)),
        wrapSlot.reconfigure(wrap ? EditorView.lineWrapping : []),
        pastEndSlot.reconfigure(pastEnd ? scrollPastEnd() : []),
      ],
    });
  };

  const applyProblems = (t: TabData) => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diags: Diagnostic[] = t.problems.map((p) => {
      const from = toPos(doc, p.from);
      return {
        from,
        to: Math.max(from, toPos(doc, p.to)),
        severity: p.severity === 1 ? "error" : p.severity === 2 ? "warning" : "info",
        message: p.message,
      };
    });
    v.dispatch(setDiagnostics(v.state, diags));
  };

  /** 대화창에서 `파일:줄`을 눌러 열었다: 지금 탭이 그 파일이면 그 줄 처음에 커서를 두고 가운데에 보인다.
   *  ⇧⌘F 찾은 곳이면(`col`·`len`) 그 글자를 골라 둔다 (그사이 줄이 바뀌었으면 줄 끝까지만).
   *  막 바꿔 끼운 화면은 줄 높이를 아직 못 재서 굴리기는 다음 그림에서 한다 */
  const goLine = (key: string, req: FileRef) => {
    const v = view.current;
    const n = req.line;
    if (!n || !v || activeRef.current !== key) return;
    const line = v.state.doc.line(Math.min(Math.max(1, n), v.state.doc.lines));
    const from = Math.min(line.to, line.from + (req.col ?? 0));
    const to = Math.min(line.to, from + (req.len ?? 0));
    v.dispatch({ selection: { anchor: from, head: to } });
    if (req.focus) v.focus();
    window.requestAnimationFrame(() => v.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) }));
  };

  const activate = (key: string) => {
    const v = view.current;
    const t = data.current.get(key);
    if (!v || !t) return;
    if (activeRef.current !== key) {
      const cur = activeRef.current && data.current.get(activeRef.current);
      if (cur) cur.state = v.state;
      v.setState(t.state);
      applySettings();
      applyProblems(t);
      t.state = v.state;
      activeRef.current = key;
      setShown(key);
      // 개발 빌드에서만: 미리보기 주소 `sel=<줄>`이면 그 줄 대부분을 골라 둔다 (선택이 보이는지 확인용)
      const sel = import.meta.env.DEV ? new URLSearchParams(location.search).get("sel") : null;
      if (sel && Number(sel) <= v.state.doc.lines) {
        const line = v.state.doc.line(Number(sel));
        v.dispatch({ selection: { anchor: line.from + 2, head: line.to - 1 } });
      }
      // 개발 빌드에서만: 미리보기 주소 `find=<글>`이면 찾기 상자를 열어 둔다 (`find=<글>|<바꿀 글>`이면 바꾸기 줄까지)
      const find = import.meta.env.DEV ? new URLSearchParams(location.search).get("find") : null;
      if (find) window.setTimeout(() => openFind(v, ...(find.split("|") as [string, string?])), 100);
      cursorSink.current?.(v.state);
      if (t.mode !== "code") setPreviewText(v.state.sliceDoc());
    }
    window.requestAnimationFrame(() => {
      v.requestMeasure();
      if (t.mode === "code" || t.mode === "split") v.focus();
    });
  };

  const watch = () =>
    call("watch_files", { paths: [...data.current.values()].filter((t) => !t.rev).map((t) => t.abs) }).catch(() => {});

  const refreshServers = () => call<LspStatus[]>("lsp_status").then(setServers).catch(() => {});

  const toggleDiff = () => {
    const key = activeRef.current;
    const t = key && data.current.get(key);
    const v = view.current;
    if (!t || !v) return;
    // 그림: 그림 하나 ↔ 두 쪽 나란히
    if (t.image) {
      if (!t.picDiff) return;
      t.diff = !t.diff;
      redraw((n) => n + 1);
      return;
    }
    t.diff = !t.diff;
    v.dispatch({ effects: diffSlot.reconfigure(diffExtension(headOf(v.state), t.diff)) });
    redraw((n) => n + 1);
  };

  /** 미리보기 켜고 끄기. 같은 단추를 다시 누르면 글로 돌아간다. */
  const setMode = (want: ViewMode) => {
    const key = activeRef.current;
    const t = key && data.current.get(key);
    const v = view.current;
    const kind = t && previewKind(t.path);
    if (!t || !v || !kind) return;
    t.mode = t.mode === want ? "code" : want;
    store(MODE_KEY[kind], t.mode);
    if (t.mode !== "code") setPreviewText(v.state.sliceDoc());
    redraw((n) => n + 1);
    window.requestAnimationFrame(() => {
      v.requestMeasure();
      if (t.mode !== "preview") v.focus();
    });
  };

  /** 그림 탭: 편집기 대신 그림. 디스크에서 바뀌면 다시 읽는다. HEAD와 다르면 나란히 비교할 수 있고(`diff`면 처음부터),
   *  커밋 보기(`rev`)는 그 커밋 전 ↔ 후를 처음부터 나란히 */
  const openImage = async (key: string, root: string, path: string, abs: string, rev?: string, diff = false) => {
    let pic: { url: string; bytes: number };
    let picDiff: TabData["picDiff"];
    if (rev) {
      // 그 커밋에서 지운 그림이면 지우기 전 것을 보여 준다
      const at = (await pictureAt(root, rev, path)) ?? (await pictureAt(root, `${rev}^`, path));
      if (!at) throw new Error("그 커밋에 이 그림이 없어요");
      pic = at;
      picDiff = { before: { rev: `${rev}^`, path }, after: { rev, path }, labels: ["이 커밋 전", "이 커밋 후"] };
      diff = true;
    } else {
      pic = await picture(root, path);
      picDiff = (await differsFromHead(root, path, pic.url).catch(() => false)) ? headDiff(path) : undefined;
    }
    const state = createState({
      doc: "",
      file: { root, path, abs },
      language: [],
      theme: themeExtension(pal),
      font,
      wrap,
      pastEnd,
      readOnly: true,
      server: false,
      head: null,
      diff: false,
    });
    data.current.set(key, {
      key,
      root,
      path,
      abs,
      state,
      saved: state.doc,
      mtime: 0,
      readonly: true,
      problems: [],
      lang: `그림 ${path.slice(path.lastIndexOf(".") + 1).toUpperCase()}`,
      image: pic,
      picDiff,
      rev,
      diff: !!picDiff && diff,
      mode: "code",
    });
    setFlags(key, { dirty: false, conflict: false });
    if (wanted.current === key) activate(key);
    watch();
  };

  const open = async (req: OpenRequest) => {
    const { key, root, path, rev } = req;
    const diff = req.diff ?? false;
    const existing = data.current.get(key);
    if (existing) {
      if (wanted.current === key) {
        activate(key);
        if (diff && !existing.diff) toggleDiff();
        goLine(key, req);
      }
      return;
    }
    if (opening.current.has(key)) return;
    opening.current.add(key);
    if (wanted.current === key) setPending(key);
    const abs = `${root}/${path}`;
    try {
      if (imageType(path)) return await openImage(key, root, path, abs, rev, diff);
      let opened: Opened;
      let headText: string | null;
      if (rev) {
        // 커밋에서 지운 파일은 글이 없고, 새로 넣은 파일은 부모에 없다
        const [now, before] = await Promise.all([
          call<string | null>("file_at", { root, rev, path }),
          call<string | null>("file_at", { root, rev: `${rev}^`, path }).catch(() => null),
        ]);
        opened = { text: now ?? "", mtime: 0, readonly: true };
        headText = before ?? "";
      } else {
        [opened, headText] = await Promise.all([
          call<Opened>("read_file", { root, path }),
          call<string | null>("head_text", { root, path }).catch(() => null),
        ]);
      }
      const lang = languageFor(path, opened.text);
      const language = lang ? await lang.load().catch(() => []) : [];
      const head = headText === null ? null : lines(headText);
      const server = !rev && mayHaveServer(path);
      const state = createState({
        doc: opened.text,
        file: { root, path, abs: rev ? `${abs}@${rev}` : abs },
        language,
        theme: themeExtension(pal),
        font,
        wrap,
        pastEnd,
        readOnly: opened.readonly,
        server,
        head,
        diff: diff && head !== null,
      });
      data.current.set(key, {
        key,
        root,
        path,
        abs,
        rev,
        state,
        saved: state.doc,
        mtime: opened.mtime,
        readonly: opened.readonly,
        diff: diff && head !== null,
        problems: [],
        lang: lang?.name ?? "글자",
        mode: firstMode(path),
      });
      setFlags(key, { dirty: false, conflict: false });
      if (wanted.current === key) {
        activate(key);
        goLine(key, req);
      }
      if (rev) return;
      watch();
      if (opened.readonly) flash("UTF-8이 아닌 파일이라 읽기만 할 수 있어요");
      if (server) {
        call<boolean>("lsp_sync", { root, path, text: opened.text })
          .then((ok) => {
            if (ok) serverFiles.add(abs);
            else setNoServer((s) => new Set(s).add(abs));
            refreshServers();
            // 분석 시작 알림은 조금 뒤에 온다
            window.setTimeout(refreshServers, 1500);
          })
          .catch((e) => {
            setNoServer((s) => new Set(s).add(abs));
            flash(`자동완성 도우미를 켜지 못했어요: ${e}`);
          });
      }
    } catch (e) {
      propsRef.current.onFailed(key, `${base(path)}: ${e}`);
    } finally {
      opening.current.delete(key);
      setPending((p) => (p === key ? null : p));
    }
  };

  const liveState = (t: TabData) => (activeRef.current === t.key ? view.current!.state : t.state);

  const save = async (force = false) => {
    const key = activeRef.current;
    const t = key && data.current.get(key);
    if (!t || t.readonly) return;
    const state = liveState(t);
    const doc = state.doc;
    try {
      t.mtime = await call<number>("write_file", {
        root: t.root,
        path: t.path,
        text: state.sliceDoc(),
        expected: force ? null : t.mtime,
      });
      t.saved = doc;
      setFlags(t.key, { dirty: !liveState(t).doc.eq(doc), conflict: false });
      propsRef.current.onSaved(t.root);
    } catch (e) {
      if (String(e) === "changed") setFlags(t.key, { conflict: true });
      else flash(String(e));
    }
  };

  /** 디스크에서 다시 읽는다. `force`면 내 수정을 버린다. */
  const reload = async (key: string, force: boolean) => {
    const t = data.current.get(key);
    if (!t || t.rev) return;
    if (t.image) {
      forgetPicture(t.root, t.path);
      t.image = await picture(t.root, t.path).catch(() => t.image);
      // HEAD와 같아졌거나(되돌림) 달라졌을 수 있다
      const changed = !!t.image && (await differsFromHead(t.root, t.path, t.image.url).catch(() => false));
      t.picDiff = changed ? headDiff(t.path) : undefined;
      if (!changed) t.diff = false;
      t.picVer = (t.picVer ?? 0) + 1;
      redraw((n) => n + 1);
      return;
    }
    let opened: Opened;
    try {
      opened = await call<Opened>("read_file", { root: t.root, path: t.path });
    } catch {
      return;
    }
    const headText = await call<string | null>("head_text", { root: t.root, path: t.path }).catch(() => null);
    const head = headText === null ? null : lines(headText);
    const isActive = activeRef.current === key;
    const state = liveState(t);
    const current = state.sliceDoc();
    const clean = state.doc.eq(t.saved);
    const effects = [setHead.of(head), diffSlot.reconfigure(diffExtension(head, t.diff))];
    if (opened.text !== current && !clean && !force) {
      setFlags(key, { conflict: true });
      return;
    }
    const spec = opened.text === current ? { effects } : { changes: smallestChange(current, opened.text), effects };
    if (isActive) view.current!.dispatch(spec);
    else t.state = t.state.update(spec).state;
    t.saved = liveState(t).doc;
    t.mtime = opened.mtime;
    setFlags(key, { dirty: false, conflict: false });
    redraw((n) => n + 1);
  };

  const close = (key: string | null, force = false) => {
    const t = key && data.current.get(key);
    if (!t) {
      if (key) propsRef.current.onClosed(key);
      return;
    }
    if (!force && !liveState(t).doc.eq(t.saved)) {
      setAsking(t.key);
      propsRef.current.onShow(t.key);
      return;
    }
    setAsking(null);
    data.current.delete(t.key);
    // 커밋 보기 그림은 그 탭만 쓰는 Blob 주소
    if (t.image) t.rev ? URL.revokeObjectURL(t.image.url) : forgetPicture(t.root, t.path);
    flags.current.delete(t.key);
    const stillOpen = [...data.current.values()].some((x) => x.abs === t.abs && !x.rev);
    if (!t.rev && !stillOpen) {
      serverFiles.delete(t.abs);
      call("lsp_close", { root: t.root, path: t.path }).catch(() => {});
    }
    if (activeRef.current === t.key) {
      activeRef.current = null;
      setShown(null);
      view.current?.setState(EditorState.create({ doc: "" }));
    }
    if (!t.rev) watch();
    propsRef.current.onClosed(t.key);
  };

  useImperativeHandle(ref, () => ({
    close: (key) => close(key),
    line: (key) => {
      const t = data.current.get(key);
      if (!t || t.image) return null;
      const st = activeRef.current === key && view.current ? view.current.state : t.state;
      return st.doc.lineAt(st.selection.main.head).number;
    },
    setEditor: (p) => {
      if (p.themeId !== undefined) chooseTheme(p.themeId, false);
      if (p.font !== undefined) setFont(p.font);
      if (p.wrap !== undefined) setWrap(p.wrap);
    },
  }));

  // 키와 글 바뀜을 이 편집기 화면으로 잇는다
  useEffect(() => {
    actions.save = () => void save();
    actions.quickOpen = () => propsRef.current.onQuickOpen();
    actions.closeTab = () => close(activeRef.current);
    actions.zoom = (step) => setFont((f) => Math.min(24, Math.max(10, f + step)));
    actions.toggleWrap = () => setWrap((w) => !w);
    actions.changed = (state, docChanged) => {
      const file = state.facet(fileInfo);
      const key = activeRef.current;
      const t = key && data.current.get(key);
      if (!t || !file) return;
      t.state = state;
      cursorSink.current?.(state);
      if (!docChanged) return;
      setFlags(t.key, { dirty: !state.doc.eq(t.saved) });
      if (t.mode !== "code") {
        window.clearTimeout(previewTimer.current);
        previewTimer.current = window.setTimeout(() => setPreviewText(t.state.sliceDoc()), 150);
      }
      if (serverFiles.has(t.abs) && !t.rev) {
        window.clearTimeout(syncTimer.current);
        syncTimer.current = window.setTimeout(() => {
          call("lsp_sync", { root: t.root, path: t.path, text: t.state.doc.toString() }).catch(() => {});
        }, 500);
      }
    };
  });

  useEffect(() => {
    applySettings();
    store("ggl.fontSize", font);
    store("ggl.wrap", wrap);
  }, [themeId, font, wrap, appDark, pastEnd]);

  useEffect(() => {
    wanted.current = active;
    if (active && data.current.has(active)) activate(active);
  }, [active]);

  useEffect(() => {
    if (request) open(request);
  }, [request?.n]);

  // 에이전트가 파일을 고치면 알림이 온다. 한꺼번에 여러 번 오므로 조금 모아서 한 번만 읽는다.
  useEffect(() => {
    const offFile = listenTo<string>("file-changed", (abs) => {
      const timers = changeTimers.current;
      window.clearTimeout(timers.get(abs));
      timers.set(
        abs,
        window.setTimeout(() => {
          for (const t of data.current.values()) if (t.abs === abs && !t.rev) reload(t.key, false);
        }, 200),
      );
    });
    const offProblems = listenTo<Diagnostics>("diagnostics", (d) => {
      for (const t of data.current.values()) {
        if (t.abs !== d.path || t.rev) continue;
        t.problems = d.problems;
        if (activeRef.current === t.key) applyProblems(t);
      }
      redraw((n) => n + 1);
    });
    const timer = window.setInterval(refreshServers, 30_000);
    return () => {
      offFile.then((f) => f());
      offProblems.then((f) => f());
      window.clearInterval(timer);
    };
  }, []);

  // 도우미가 프로젝트를 읽는 동안만 2초마다 다시 본다 (끝나면 "켜짐"으로 바뀐다)
  useEffect(() => {
    if (!servers.some((s) => s.busy)) return;
    const timer = window.setTimeout(refreshServers, 2000);
    return () => window.clearTimeout(timer);
  }, [servers]);

  // 그림 탭·SVG 미리보기만 볼 때 배율 (⌘= ⌘- ⌘0, 설정 → 단축키): 편집기에 포커스가 없어서 창에서 듣는다.
  // SVG를 나란히 볼 때는 편집기의 글자 크기 ⌘= ⌘-가 그대로고 배율은 단추·휠로
  const [picScale, setPicScale] = useState(0);
  const picScaleNow = useRef(0);
  picScaleNow.current = picScale;
  const zoomTab = (t: TabData, z: Zoom) => {
    t.zoom = z;
    redraw((n) => n + 1);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = activeRef.current && active === activeRef.current ? data.current.get(activeRef.current) : undefined;
      if (!t || !(t.image || (previewKind(t.path) === "svg" && t.mode === "preview")) || e.defaultPrevented) return;
      const z = zoomByKey(e, t.zoom ?? null, picScaleNow.current);
      if (z === undefined) return;
      e.preventDefault();
      zoomTab(t, z);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  // ⇧⌘V(설정 → 단축키의 마크다운 미리보기): 미리보기 켜고 끄기 (미리보기만 보일 때는 편집기에 포커스가 없어서 창에서 듣는다)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hit(e, "preview")) return;
      const t = activeRef.current && active === activeRef.current ? data.current.get(activeRef.current) : undefined;
      if (!t || !previewKind(t.path)) return;
      e.preventDefault();
      setMode("preview");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const t = shown && active === shown ? data.current.get(shown) : undefined;
  const kind = t && !t.image ? previewKind(t.path) : null;
  const mode: ViewMode = kind ? t!.mode : "code";

  // 나란히 볼 때 미리보기가 편집기 스크롤을 따라간다
  useEffect(() => {
    const v = view.current;
    if (mode !== "split" || kind !== "markdown" || !v) return;
    const follow = () => {
      const top = v.scrollDOM.scrollTop;
      const block = v.lineBlockAtHeight(top);
      const line = v.state.doc.lineAt(block.from).number - 1 + Math.max(0, Math.min(1, (top - block.top) / Math.max(1, block.height)));
      preview.current?.syncTo(line, top > 0 && top + v.scrollDOM.clientHeight >= v.scrollDOM.scrollHeight - 2);
    };
    v.scrollDOM.addEventListener("scroll", follow, { passive: true });
    follow();
    return () => v.scrollDOM.removeEventListener("scroll", follow);
  }, [mode, kind, shown, previewText]);

  const liveView = t && view.current ? view.current.state : null;
  const chunks = liveView ? changedChunks(liveView) : 0;
  const errors = t?.problems.filter((p) => p.severity === 1).length ?? 0;
  const warnings = t?.problems.filter((p) => p.severity === 2).length ?? 0;
  const server = t ? servers.find((s) => s.root === t.root && t.path.endsWith(s.lang === "dart" ? ".dart" : ".rs")) : null;
  const helper = !t
    ? ""
    : t.image
      ? [t.image.size && `${t.image.size[0]}×${t.image.size[1]}`, kb(t.image.bytes)].filter(Boolean).join(" · ")
    : t.rev
      ? "커밋 보기 · 읽기만"
      : !mayHaveServer(t.path)
        ? "자동완성: 문서 안 단어"
        : serverFiles.has(t.abs)
          ? server?.busy
            ? `${t.lang} 도우미 프로젝트 읽는 중…${server ? ` · ${server.mem_mb}MB` : ""}`
            : `${t.lang} 도우미 켜짐${server ? ` · ${server.mem_mb}MB` : ""} · 10분 쉬면 꺼져요`
          : noServer.has(t.abs)
            ? "도우미 없음 · 문서 안 단어로 자동완성"
            : `${t.lang} 도우미 켜는 중…`;
  const crumbs = t ? [base(t.root), ...t.path.split("/")] : [];

  const vars = {
    "--ed-bg": pal.bg,
    "--ed-chrome": pal.chrome,
    "--ed-fg": pal.fg,
    "--ed-muted": pal.gutter,
    "--ed-line": pal.line,
    "--ed-accent": pal.cursor,
    "--ed-sel": pal.selection,
  } as React.CSSProperties;

  const status = t && statusSlot
    ? createPortal(
        <>
          <span>{t.lang}</span>
          <span className={serverFiles.has(t.abs) && !t.rev ? "ok" : ""}>{helper}</span>
          {(errors > 0 || warnings > 0) && (
            <span className="probs">
              {errors > 0 && <b className="e">오류 {errors}</b>}
              {warnings > 0 && <b className="w">경고 {warnings}</b>}
            </span>
          )}
          {!t.image && <Cursor sink={cursorSink} view={view} />}
          {!t.image && <span>{t.state.lineBreak === "\r\n" ? "CRLF" : "LF"}</span>}
          <label className="sb-theme" title={`편집기 테마 (앱이 ${appDark ? "어둡게라 어두운" : "밝게라 밝은"} 테마만)`}>
            <Palette size={13} />
            <select value={pal.id} onChange={(e) => chooseTheme(e.target.value, true)} aria-label="편집기 테마">
              {palettesFor(appDark).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <span className="sb-font">
            <button type="button" onClick={() => setFont((f) => Math.max(10, f - 1))} title="글자 작게 (⌘-)" aria-label="글자 작게">
              <Minus size={12} />
            </button>
            {font}
            <button type="button" onClick={() => setFont((f) => Math.min(24, f + 1))} title="글자 크게 (⌘=)" aria-label="글자 크게">
              <Plus size={12} />
            </button>
          </span>
        </>,
        statusSlot,
      )
    : null;

  return (
    <section className={`editor${pal.dark ? " ed-dark" : ""}`} style={vars} aria-label="편집기">
      {t && (
        <div className="ed-bar">
          <div className="ed-crumbs">
            {crumbs.map((c, i) => (
              <span key={i}>
                {i === crumbs.length - 1 && <FileTypeIcon path={t.path} size={14} />}
                {c}
              </span>
            ))}
            {t.rev && <em>커밋 {t.rev.slice(0, 7)} · 읽기만</em>}
            {!t.rev && !t.image && t.readonly && <em>읽기만</em>}
          </div>
          {kind && (
            <>
              <button
                type="button"
                className={`ed-btn${mode === "split" ? " on" : ""}`}
                onClick={() => setMode("split")}
                title={mode === "split" ? "미리보기 닫기" : "옆에 미리보기"}
                aria-label="옆에 미리보기"
                aria-pressed={mode === "split"}
              >
                <Columns size={15} />
              </button>
              <button
                type="button"
                className={`ed-btn${mode === "preview" ? " on" : ""}`}
                onClick={() => setMode("preview")}
                title={`${mode === "preview" ? "글로 보기" : "미리보기"}${hint("preview")}`}
                aria-label="미리보기"
                aria-pressed={mode === "preview"}
              >
                <Eye size={15} />
              </button>
            </>
          )}
          {(t.image || (kind === "svg" && mode !== "code")) && <ZoomBar zoom={t.zoom ?? null} scale={picScale} onZoom={(z) => zoomTab(t, z)} />}
          {t.image && t.picDiff && (
            <button
              type="button"
              className={`ed-btn${t.diff ? " on" : ""}`}
              onClick={toggleDiff}
              title={t.diff ? "그림만 보기" : t.rev ? "이 커밋 전과 나란히 비교" : "HEAD(마지막 커밋)와 나란히 비교"}
              aria-label="그림 비교"
              aria-pressed={t.diff}
            >
              <Diff size={15} />
            </button>
          )}
          {mode !== "preview" && !t.image && headOf(view.current!.state) && (chunks > 0 || t.diff) && (
            <button
              type="button"
              className={`ed-btn${t.diff ? " on" : ""}`}
              onClick={toggleDiff}
              title={t.diff ? "바뀐 부분 접기" : "바뀐 부분 펼치기 (지운 줄까지 보기)"}
              aria-label="바뀐 부분 펼치기"
              aria-pressed={t.diff}
            >
              <Diff size={15} />
              {chunks > 0 && <b>{chunks}</b>}
            </button>
          )}
          {mode !== "preview" && !t.image && (
            <button
              type="button"
              className={`ed-btn${wrap ? " on" : ""}`}
              onClick={() => setWrap((w) => !w)}
              title="긴 줄 접기 (⌥Z)"
              aria-label="긴 줄 접기"
              aria-pressed={wrap}
            >
              <Wrap size={15} />
            </button>
          )}
        </div>
      )}

      {t && conflicts.has(t.key) && (
        <div className="ed-banner" role="alert">
          디스크의 이 파일이 바뀌었어요. 에이전트가 고쳤을 수 있어요.
          <button type="button" onClick={() => reload(t.key, true)}>
            디스크 내용 불러오기
          </button>
          <button type="button" onClick={() => save(true)}>
            내 것으로 덮어쓰기
          </button>
        </div>
      )}
      {asking && t?.key === asking && (
        <div className="ed-banner" role="alert">
          {base(t.path)}에 저장하지 않은 수정이 있어요.
          <button
            type="button"
            onClick={async () => {
              await save();
              close(asking);
            }}
          >
            저장하고 닫기
          </button>
          <button type="button" onClick={() => close(asking, true)}>
            버리고 닫기
          </button>
          <button type="button" onClick={() => setAsking(null)}>
            그만두기
          </button>
        </div>
      )}

      {!t && active && pending === active && (
        <div className="ed-loading">
          <Loading text="파일을 여는 중…" />
        </div>
      )}
      <div className={`ed-body ${mode}`} ref={body} style={{ "--preview-w": `${previewW.size ?? 50}%` } as React.CSSProperties}>
        <div className="ed-view" ref={host} hidden={!t || !!t.image || mode === "preview"} />
        {t?.image && t.diff && t.picDiff && (
          <ImageDiff
            key={t.key}
            root={t.root}
            {...t.picDiff}
            version={t.picVer}
            zoom={t.zoom ?? null}
            onZoom={(z) => zoomTab(t, z)}
            onScale={setPicScale}
          />
        )}
        {t?.image && !(t.diff && t.picDiff) && (
          <ZoomImage
            key={t.key}
            className="ed-image"
            url={t.image.url}
            alt={base(t.path)}
            zoom={t.zoom ?? null}
            onZoom={(z) => zoomTab(t, z)}
            onScale={setPicScale}
            onNatural={(w, h) => {
              if (t.image && !t.image.size) {
                t.image.size = [w, h];
                redraw((n) => n + 1);
              }
            }}
          />
        )}
        {t && kind && mode === "split" && (
          <Splitter
            dir="x"
            reverse
            label="미리보기 칸 너비"
            get={() => previewW.size ?? 50}
            per={() => (body.current?.clientWidth ?? 1000) / 100}
            onSize={previewW.set}
            onDone={previewW.commit}
            onReset={previewW.reset}
          />
        )}
        {t && kind && mode !== "code" && (
          <Preview
            ref={preview}
            kind={kind}
            text={previewText}
            root={t.root}
            path={t.path}
            pal={pal}
            onOpen={(path) => propsRef.current.onOpenFile(t.root, path)}
            onError={flash}
            zoom={t.zoom ?? null}
            onZoom={(z) => zoomTab(t, z)}
            onScale={setPicScale}
          />
        )}
      </div>
      {notice && <div className="toast">{notice}</div>}
      {status}
    </section>
  );
});
