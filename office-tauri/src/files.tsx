// 왼쪽 파일 목록(바뀐 파일 표시)과 ⌘P 빠른 열기. 편집기(CodeMirror)를 불러오기 전에도 쓸 수 있게 따로 둔다.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconButton, Loading, revealIn, useMenuBox } from "./agents";
import { dropFolder, onDrop } from "./drops";
import { FileTypeIcon, FolderIcon } from "./fileIcons";
import { fuzzy } from "./fuzzy";
import { ChevronDown, ChevronRight, FileIcon, Folder, Plus, Refresh, Search, Trash } from "./icons";
import { hint } from "./shortcuts";
import type { Changed, Project } from "./types";

export const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

type Node = { dirs: Map<string, Node>; files: string[] };

function buildTree(paths: string[]): Node {
  const root: Node = { dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      let next = node.dirs.get(dir);
      if (!next) node.dirs.set(dir, (next = { dirs: new Map(), files: [] }));
      node = next;
    }
    node.files.push(p);
  }
  return root;
}

const TreeNode = memo(function TreeNode(props: {
  node: Node;
  prefix: string;
  depth: number;
  expanded: Set<string>;
  active: string | null;
  changed: Map<string, string>;
  changedDirs: Set<string>;
  /** 바깥에서 끄는 파일을 넣을 폴더 (칠한다) */
  dropDir: string | null;
  /** 오른쪽 클릭 메뉴를 연 줄 (칠한다) */
  menuPath: string | null;
  onToggle: (dir: string) => void;
  onOpen: (path: string) => void;
  onMenu: (path: string, dir: boolean, at: DOMRect) => void;
}) {
  const { node, prefix, depth, expanded, active, changed, changedDirs, dropDir, menuPath, onToggle, onOpen, onMenu } = props;
  const menu = (path: string, dir: boolean) => (e: React.MouseEvent) => {
    e.preventDefault();
    onMenu(path, dir, new DOMRect(e.clientX, e.clientY, 0, 0));
  };
  const dirs = [...node.dirs.keys()].sort((a, b) => a.localeCompare(b));
  const pad = { paddingLeft: 6 + depth * 12 };
  // 파일은 폴더의 꺾쇠 자리만큼 더 들여 쓴다
  const filePad = { paddingLeft: 23 + depth * 12 };
  return (
    <>
      {dirs.map((d) => {
        const full = prefix + d;
        const open = expanded.has(full);
        return (
          // 폴더 줄과 펼친 안이 한 덩어리로 끌어 놓을 곳 (`drops.ts`의 dropFolder)
          <div key={full} className={`tr-group${dropDir === full ? " drop-on" : ""}`} data-drop={full}>
            <button
              type="button"
              className={`tr dir${menuPath === full ? " menu-on" : ""}`}
              style={pad}
              onClick={() => onToggle(full)}
              onContextMenu={menu(full, true)}
              aria-expanded={open}
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <FolderIcon open={open} />
              <span className="tr-name">{d}</span>
              {changedDirs.has(full) && <i className="tr-dot" />}
            </button>
            {open && <TreeNode {...props} node={node.dirs.get(d)!} prefix={`${full}/`} depth={depth + 1} />}
          </div>
        );
      })}
      {node.files.map((f) => {
        const st = changed.get(f);
        const letter = st === "?" ? "N" : st;
        return (
          <button
            key={f}
            type="button"
            className={`tr file${active === f ? " on" : ""}${letter ? ` ch-${letter}` : ""}${menuPath === f ? " menu-on" : ""}`}
            style={filePad}
            onClick={() => onOpen(f)}
            onContextMenu={menu(f, false)}
            title={f}
          >
            <FileTypeIcon path={f} />
            <span className="tr-name">{base(f)}</span>
            {letter && <span className="tr-st">{letter}</span>}
          </button>
        );
      })}
    </>
  );
});

type TreeProps = {
  root: string;
  roots: string[];
  onRoot: (root: string) => void;
  files: string[] | null;
  project: Project | null;
  /** 지금 편집기에서 보고 있는 이 저장소 안의 파일 */
  active: string | null;
  onOpen: (path: string) => void;
  onQuick: () => void;
  onRefresh: () => void;
  /** 새로 읽기를 눌러서 읽는 중 */
  refreshing: boolean;
  /** 바깥(바탕화면·Finder)에서 끌어 놓은 파일·폴더를 그 폴더(맨 위면 "")에 넣는다 */
  onDropIn: (paths: string[], dir: string) => void;
  /** 넣을 폴더에 같은 이름이 있어 묻는 중 (폴더 이름은 끝에 `/`) */
  clash: { dir: string; taken: string[] } | null;
  /** 같은 이름 물음의 답: 덮어쓰기 · 둘 다 두기 · 그만두기(null) */
  onClash: (choice: "replace" | "keep" | null) => void;
  /** 오른쪽 클릭 → 삭제 (휴지통으로 옮긴다, 저장소 기준 경로) */
  onTrash: (path: string, dir: boolean) => void;
  /** 새 파일 · 새 폴더 (저장소 기준 경로) */
  onCreate: (path: string, folder: boolean) => void;
  /** git 저장소가 아닌 노트 폴더 (옵시디언 볼트): 확장자 없이 쓴 새 파일 이름에 .md를 붙인다 */
  notes: boolean;
};

/** 펼친 폴더. 패널을 바꿨다 돌아와도(탭을 고르면 자주 바뀐다) 그대로 둔다 (앱을 끄면 잊는다) */
let opened = new Set<string>();

export function FilesPanel(props: TreeProps) {
  const { root, roots, onRoot, files, project, active, onOpen } = props;
  const [expanded, setExpanded] = useState<Set<string>>(() => opened);
  useEffect(() => void (opened = expanded), [expanded]);
  const changed = useMemo(() => new Map((project?.files ?? []).map((f) => [f.path, f.status])), [project]);
  const changedDirs = useMemo(() => {
    const dirs = new Set<string>();
    for (const p of changed.keys()) {
      const parts = p.split("/").slice(0, -1);
      parts.forEach((_, i) => dirs.add(parts.slice(0, i + 1).join("/")));
    }
    return dirs;
  }, [changed]);
  const tree = useMemo(() => buildTree(files ?? []), [files]);
  const toggle = useMemo(
    () => (dir: string) =>
      setExpanded((e) => {
        const next = new Set(e);
        if (next.has(dir)) next.delete(dir);
        else next.add(dir);
        return next;
      }),
    [],
  );
  const body = useRef<HTMLDivElement>(null);
  /** 지금 보는 파일 줄이 보이게 아직 안 굴렸다 */
  const reveal = useRef(true);
  // 지금 보는 파일이 있는 폴더를 펼친다
  useEffect(() => {
    if (!active) return;
    setExpanded((e) => {
      const next = new Set(e);
      const parts = active.split("/").slice(0, -1);
      parts.forEach((_, i) => next.add(parts.slice(0, i + 1).join("/")));
      return next;
    });
    reveal.current = true;
  }, [active]);
  // 그 줄이 보이게 굴린다: 폴더가 펼쳐지고 (저장소를 바꿨으면) 목록이 읽혀서 그려진 뒤에 한 번
  useEffect(() => {
    const el = reveal.current && active && body.current?.querySelector<HTMLElement>(".tr.file.on");
    if (!el) return;
    revealIn(body.current!, el);
    reveal.current = false;
  });

  // ── 바깥에서 끌어 놓기 (VS Code처럼): 끄는 동안 넣을 폴더를 칠하고, 놓으면 그 폴더에 복사 (App의 copy_in) ──
  const [drag, setDrag] = useState<{ dir: string; paths: string[] } | null>(null);
  const dropIn = useRef(props.onDropIn);
  dropIn.current = props.onDropIn;
  useEffect(
    () =>
      onDrop((d) => {
        const dir = d.type === "leave" ? null : dropFolder(d.x, d.y);
        if (d.type !== "drop") {
          // over 알림은 끄는 내내 오니 폴더가 바뀔 때만 다시 그린다
          return setDrag((g) => (dir === null ? null : g?.dir === dir ? g : { dir, paths: d.paths }));
        }
        setDrag(null);
        if (dir === null || !d.paths.length) return;
        // 넣은 것이 보이게 그 폴더를 펼친다
        if (dir) setExpanded((e) => new Set([...e, ...dir.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"))]));
        dropIn.current(d.paths, dir);
      }),
    [],
  );
  // 닫힌 폴더 위에 잠깐 머물면 펼친다 (VS Code처럼)
  useEffect(() => {
    const dir = drag?.dir;
    if (!dir || expanded.has(dir)) return;
    const t = window.setTimeout(() => setExpanded((e) => new Set([...e, dir])), 600);
    return () => window.clearTimeout(t);
  }, [drag?.dir]);
  // 같은 이름 물음은 Esc로 그만둔다
  const { clash, onClash } = props;
  useEffect(() => {
    if (!clash) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClash(null);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [clash, onClash]);
  const where = (dir: string) => `${dir || base(root)}/`;
  /** 오른쪽 클릭 메뉴를 연 줄과 자리. 머리의 + 로 열면 `start`(바로 이름 칸)이고 맨 위(path "")에 만든다 */
  const [menu, setMenu] = useState<{ path: string; dir: boolean; at: DOMRect; start?: "file" } | null>(null);
  const newFile = (e: React.MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu((m) => (m?.start ? null : { path: "", dir: true, at, start: "file" }));
  };
  const onMenu = useMemo(() => (path: string, dir: boolean, at: DOMRect) => setMenu({ path, dir, at }), []);

  return (
    <section className={`pane files${drag?.dir === "" ? " drop-on" : ""}`} aria-label="파일" data-drop="">
      <header className="pane-head">
        <label className="root-pick" title="저장소">
          <Folder size={13} />
          <select
            value={root}
            onChange={(e) => onRoot(e.target.value)}
            aria-label="저장소"
          >
            {[...new Set([root, ...roots])].map((r) => (
              <option key={r} value={r}>
                {base(r)}
              </option>
            ))}
          </select>
        </label>
        <span className="grow" />
        <button
          type="button"
          className={`ib files-new${menu?.start ? " open" : ""}`}
          onClick={newFile}
          title={props.notes ? "새 노트" : "새 파일"}
          aria-label={props.notes ? "새 노트" : "새 파일"}
        >
          <Plus size={15} />
        </button>
        <IconButton label={`파일 찾기${hint("quickOpen")}`} onClick={props.onQuick}>
          <Search size={15} />
        </IconButton>
        <IconButton label={props.refreshing ? "읽는 중…" : "새로 읽기"} busy={props.refreshing} onClick={props.onRefresh}>
          <Refresh size={15} />
        </IconButton>
      </header>
      {project && project.files.length > 0 && (
        <p className="pane-sub">
          바뀐 파일 <b>{project.files.length}</b> · {project.branch}
        </p>
      )}
      {clash && (
        <div className="confirm" role="group" aria-label="같은 이름 확인">
          <span>
            {where(clash.dir)}에 같은 이름이 있어요:{" "}
            {clash.taken.map((n, i) => (
              <span key={n}>
                {i > 0 && ", "}
                <b>{n}</b>
              </span>
            ))}
            {clash.taken.some((n) => n.endsWith("/")) && <> · 폴더는 안의 같은 이름 파일만 덮어써요</>}
          </span>
          <span className="confirm-btns">
            <button type="button" className="pill dark" onClick={() => onClash("replace")}>
              덮어쓰기
            </button>
            <button type="button" className="pill" onClick={() => onClash("keep")} title="Finder처럼 이름 뒤에 2, 3 … 을 붙여 넣어요">
              둘 다 두기
            </button>
            <button type="button" className="pill" onClick={() => onClash(null)}>
              그만두기
            </button>
          </span>
        </div>
      )}
      <div className="pane-body tree" ref={body} role="tree" aria-label={base(root)}>
        {files === null ? (
          <p className="notice">
            <Loading text="파일 목록을 읽는 중…" />
          </p>
        ) : files.length === 0 ? (
          <p className="notice">파일이 없어요</p>
        ) : (
          <TreeNode
            node={tree}
            prefix=""
            depth={0}
            expanded={expanded}
            active={active}
            changed={changed}
            changedDirs={changedDirs}
            dropDir={drag?.dir ?? null}
            menuPath={menu?.path ?? null}
            onToggle={toggle}
            onOpen={onOpen}
            onMenu={onMenu}
          />
        )}
      </div>
      {menu && (
        <FileMenu
          {...menu}
          inside={menu.dir ? (files ?? []).filter((f) => f.startsWith(`${menu.path}/`)).length : 0}
          onTrash={() => props.onTrash(menu.path, menu.dir)}
          onCreate={(name, folder) => props.onCreate(name, folder)}
          notes={props.notes}
          onClose={() => setMenu(null)}
        />
      )}
      {drag && (
        <p className="drop-note" aria-hidden="true">
          <FileTypeIcon path={drag.paths[0] ?? ""} />
          <span className="drop-note-name">{base(drag.paths[0] ?? "")}</span>
          {drag.paths.length > 1 && <em>외 {drag.paths.length - 1}개</em>}
          <span className="drop-note-where">놓으면 {where(drag.dir)}에 넣어요</span>
        </p>
      )}
    </section>
  );
}

/**
 * 파일 트리의 오른쪽 클릭 메뉴 (2026-12-11 「삭제하는 기능도 만들어줘야지 파일트리에서 마우스 오른쪽 클릭하면 나오게」).
 * 삭제 → 메뉴 안에서 한 번 더 묻는다 (VS Code처럼 바로 지우지 않고 휴지통으로, `files.rs`의 trash).
 * 처음엔 「휴지통으로 옮기기」였는데 「삭제라고 해줘」(2026-12-11)
 * 새 파일 · 새 폴더 (2026-12-17 「옵시디언을 여기서 내가 편집」): 메뉴 안의 이름 칸, 폴더 줄이면 그 안에 · 파일 줄이면 그 옆에.
 * 머리의 + 는 이름 칸부터 (`start`, 맨 위에). 노트 폴더면 확장자 없이 쓴 이름에 .md (`a/b`처럼 쓰면 사이 폴더도 만든다)
 */
function FileMenu(props: {
  path: string;
  dir: boolean;
  at: DOMRect;
  inside: number;
  start?: "file";
  notes: boolean;
  onTrash: () => void;
  onCreate: (path: string, folder: boolean) => void;
  onClose: () => void;
}) {
  const { path, dir, at, inside, notes, onTrash, onCreate, onClose } = props;
  const [asking, setAsking] = useState(false);
  const [naming, setNaming] = useState<"file" | "folder" | null>(props.start ?? null);
  const [text, setText] = useState("");
  const { box, pos } = useMenuBox(at, props.start ? ".files-new" : ".tr.menu-on", onClose, [asking, naming]);
  const name = base(path);
  /** 새로 만들 곳 (맨 위면 "") */
  const folder = dir ? path : path.split("/").slice(0, -1).join("/");
  const make = () => {
    let n = text.trim().replace(/^\/+|\/+$/g, "");
    if (!n) return;
    if (naming === "file" && notes && !/\.[^./]+$/.test(n)) n += ".md";
    onClose();
    onCreate(folder ? `${folder}/${n}` : n, naming === "folder");
  };
  const kind = naming === "folder" ? "폴더" : notes ? "노트" : "파일";
  return (
    <div className="menu" role="menu" ref={box} style={pos} aria-label={`${name || "새 파일"} 메뉴`}>
      {naming ? (
        <div className="menu-ask">
          <span>
            <b>{folder ? `${folder}/` : "맨 위"}</b>에 새 {kind}
          </span>
          <input
            className="set-input menu-input"
            autoFocus
            value={text}
            placeholder={naming === "folder" ? "폴더 이름" : notes ? "노트 이름" : "파일 이름.확장자"}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) make();
            }}
          />
          <span className="confirm-btns">
            <button type="button" className="pill dark" disabled={!text.trim()} onClick={make}>
              만들기
            </button>
            <button type="button" className="pill" onClick={onClose}>
              그만두기
            </button>
          </span>
        </div>
      ) : asking ? (
        <div className="menu-ask">
          <b>{name}{dir ? "/" : ""}</b>
          <span>
            {dir ? (inside ? `안의 파일 ${inside}개까지 ` : "폴더를 ") : ""}삭제할까요? 휴지통으로 옮겨서 다시 꺼낼 수 있어요.
          </span>
          <span className="confirm-btns">
            <button
              type="button"
              className="pill danger"
              onClick={() => {
                onClose();
                onTrash();
              }}
            >
              <Trash size={13} /> 삭제
            </button>
            <button type="button" className="pill" onClick={onClose}>
              그만두기
            </button>
          </span>
        </div>
      ) : (
        <>
          <button type="button" role="menuitem" onClick={() => setNaming("file")}>
            <FileIcon size={14} /> 새 {notes ? "노트" : "파일"}
          </button>
          <button type="button" role="menuitem" onClick={() => setNaming("folder")}>
            <Folder size={14} /> 새 폴더
          </button>
          <hr />
          <button type="button" role="menuitem" className="danger" onClick={() => setAsking(true)}>
            <Trash size={14} /> 삭제
          </button>
        </>
      )}
    </div>
  );
}

/** 검색어에 맞은 글자를 칠한다 (`from` = `text`가 경로에서 시작하는 자리) */
function Marked({ text, from, hits }: { text: string; from: number; hits: Set<number> }) {
  if (hits.size === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hits.has(from + i);
    let j = i + 1;
    while (j < text.length && hits.has(from + j) === on) j++;
    parts.push(on ? <mark key={i}>{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return <>{parts}</>;
}

export function QuickOpen(props: {
  files: string[];
  recent: string[];
  initial?: string;
  onPick: (p: string) => void;
  onClose: () => void;
}) {
  const { files, recent, onPick, onClose } = props;
  const [q, setQ] = useState(props.initial ?? "");
  const [sel, setSel] = useState(0);
  const results = useMemo(() => {
    const query = q.toLowerCase().replace(/\s+/g, "");
    if (!query)
      return [...recent.filter((f) => files.includes(f)), ...files.filter((f) => !recent.includes(f))]
        .slice(0, 50)
        .map((path) => ({ path, hits: new Set<number>() }));
    const found: { path: string; score: number; hits: number[] }[] = [];
    for (const path of files) {
      const m = fuzzy(path, query);
      if (m) found.push({ path, ...m });
    }
    return found
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
      .map((r) => ({ path: r.path, hits: new Set(r.hits) }));
  }, [q, files, recent]);
  useEffect(() => setSel(0), [q]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, results.length - 1));
    else if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
    else if (e.key === "Enter" && results[sel]) onPick(results[sel].path);
    else if (e.key === "Escape") onClose();
    else return;
    e.preventDefault();
  };
  return (
    <div className="qo-back" onMouseDown={onClose}>
      <div className="qo" role="dialog" aria-label="파일 빠르게 열기" onMouseDown={(e) => e.stopPropagation()}>
        <label className="qo-field">
          <Search size={16} />
          <input
            autoFocus
            className="qo-input"
            placeholder="파일 이름으로 찾기"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={key}
          />
        </label>
        <ul className="qo-list" role="listbox">
          {results.map(({ path: f, hits }, i) => {
            const name = f.lastIndexOf("/") + 1;
            return (
              <li key={f} role="option" aria-selected={i === sel}>
                <button type="button" className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => onPick(f)}>
                  <FileTypeIcon path={f} />
                  <b>
                    <Marked text={f.slice(name)} from={name} hits={hits} />
                  </b>
                  <span>
                    <Marked text={f.slice(0, Math.max(0, name - 1))} from={0} hits={hits} />
                  </span>
                </button>
              </li>
            );
          })}
          {results.length === 0 && <li className="qo-none">{files.length ? "맞는 파일이 없어요" : <Loading text="파일 목록을 읽는 중…" />}</li>}
        </ul>
      </div>
    </div>
  );
}

/** 바뀐 파일 한 줄 (깃 그래프의 커밋 내용에서 쓴다) */
export function ChangedRow({
  file,
  onOpen,
  on,
  tail,
}: {
  file: Changed;
  onOpen: () => void;
  on?: boolean;
  /** 줄 끝에 붙일 것 (깃 그래프 「커밋 안 한 변경」의 되돌리기 단추) */
  tail?: React.ReactNode;
}) {
  const slash = file.path.lastIndexOf("/");
  const st = file.untracked ? "N" : file.status;
  return (
    <li className={tail ? "chg-item" : undefined}>
      <button type="button" className={`chg-row${on ? " on" : ""}`} onClick={onOpen} title={`${file.path} · 바뀐 부분 보기`} aria-pressed={on}>
        <span className={`st st-${st}`}>{st}</span>
        <FileTypeIcon path={file.path} />
        <span className="chg-name">{file.path.slice(slash + 1)}</span>
        <span className="chg-dir">{slash >= 0 ? file.path.slice(0, slash) : ""}</span>
        <span className="chg-n">
          {file.added != null && <span className="plus">+{file.added}</span>}
          {file.removed != null && file.removed > 0 && <span className="minus">−{file.removed}</span>}
        </span>
      </button>
      {tail}
    </li>
  );
}
