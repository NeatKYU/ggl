// 왼쪽 파일 목록(바뀐 파일 표시)과 ⌘P 빠른 열기. 편집기(CodeMirror)를 불러오기 전에도 쓸 수 있게 따로 둔다.
import { memo, useEffect, useMemo, useState } from "react";
import { IconButton, Loading } from "./agents";
import { FileTypeIcon, FolderIcon } from "./fileIcons";
import { ChevronDown, ChevronRight, Folder, FolderPlus, Refresh, Search } from "./icons";
import type { Changed, Project } from "./types";

export const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** 저장소 고르기 목록 끝의 "프로젝트 추가" 항목 값 */
export const ADD_PROJECT = "\u0000add";

/** 빠른 열기 점수: 글자가 차례로 들어 있어야 하고, 이어지거나 파일 이름·단어 앞에서 맞으면 더 높다 */
function score(path: string, q: string): number {
  const p = path.toLowerCase();
  const name = path.lastIndexOf("/") + 1;
  let at = 0;
  let run = 0;
  let s = 0;
  for (const ch of q) {
    const i = p.indexOf(ch, at);
    if (i < 0) return -1;
    run = i === at ? run + 1 : 0;
    const wordStart = i === 0 || "/_.-".includes(p[i - 1]);
    s += 1 + run * 2 + (i >= name ? 2 : 0) + (wordStart ? 3 : 0);
    at = i + 1;
  }
  return s - path.length * 0.01;
}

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
  onToggle: (dir: string) => void;
  onOpen: (path: string) => void;
}) {
  const { node, prefix, depth, expanded, active, changed, changedDirs, onToggle, onOpen } = props;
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
          <div key={full}>
            <button type="button" className="tr dir" style={pad} onClick={() => onToggle(full)} aria-expanded={open}>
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
            className={`tr file${active === f ? " on" : ""}${letter ? ` ch-${letter}` : ""}`}
            style={filePad}
            onClick={() => onOpen(f)}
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
  /** 프로젝트 추가 (폴더 고르기 창) */
  onAdd: () => void;
  files: string[] | null;
  project: Project | null;
  /** 지금 편집기에서 보고 있는 이 저장소 안의 파일 */
  active: string | null;
  onOpen: (path: string) => void;
  onQuick: () => void;
  onRefresh: () => void;
  /** 새로 읽기를 눌러서 읽는 중 */
  refreshing: boolean;
};

export function FilesPanel(props: TreeProps) {
  const { root, roots, onRoot, files, project, active, onOpen } = props;
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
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
  // 지금 보는 파일이 있는 폴더를 펼친다
  useEffect(() => {
    if (!active) return;
    setExpanded((e) => {
      const next = new Set(e);
      const parts = active.split("/").slice(0, -1);
      parts.forEach((_, i) => next.add(parts.slice(0, i + 1).join("/")));
      return next;
    });
  }, [active]);

  return (
    <section className="pane files" aria-label="파일">
      <header className="pane-head">
        <label className="root-pick" title="저장소">
          <Folder size={13} />
          <select
            value={root}
            onChange={(e) => (e.target.value === ADD_PROJECT ? props.onAdd() : onRoot(e.target.value))}
            aria-label="저장소"
          >
            {[...new Set([root, ...roots])].map((r) => (
              <option key={r} value={r}>
                {base(r)}
              </option>
            ))}
            <option value={ADD_PROJECT}>＋ 프로젝트 추가…</option>
          </select>
        </label>
        <IconButton label="프로젝트 추가 (폴더를 골라 이 목록에 더해요)" onClick={props.onAdd}>
          <FolderPlus size={14} />
        </IconButton>
        <span className="grow" />
        <IconButton label="파일 찾기 (⌘P)" onClick={props.onQuick}>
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
      <div className="pane-body tree" role="tree" aria-label={base(root)}>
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
            onToggle={toggle}
            onOpen={onOpen}
          />
        )}
      </div>
    </section>
  );
}

export function QuickOpen(props: { files: string[]; recent: string[]; onPick: (p: string) => void; onClose: () => void }) {
  const { files, recent, onPick, onClose } = props;
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const results = useMemo(() => {
    const query = q.toLowerCase().replace(/\s+/g, "");
    if (!query) return [...recent.filter((f) => files.includes(f)), ...files.filter((f) => !recent.includes(f))].slice(0, 50);
    return files
      .map((f) => [f, score(f, query)] as const)
      .filter(([, s]) => s >= 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 50)
      .map(([f]) => f);
  }, [q, files, recent]);
  useEffect(() => setSel(0), [q]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, results.length - 1));
    else if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
    else if (e.key === "Enter" && results[sel]) onPick(results[sel]);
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
          {results.map((f, i) => (
            <li key={f} role="option" aria-selected={i === sel}>
              <button type="button" className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => onPick(f)}>
                <FileTypeIcon path={f} />
                <b>{base(f)}</b>
                <span>{f.slice(0, f.length - base(f).length).replace(/\/$/, "")}</span>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="qo-none">{files.length ? "맞는 파일이 없어요" : <Loading text="파일 목록을 읽는 중…" />}</li>}
        </ul>
      </div>
    </div>
  );
}

/** 바뀐 파일 한 줄 (깃 그래프의 커밋 내용에서 쓴다) */
export function ChangedRow({ file, onOpen, on }: { file: Changed; onOpen: () => void; on?: boolean }) {
  const slash = file.path.lastIndexOf("/");
  const st = file.untracked ? "N" : file.status;
  return (
    <li>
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
    </li>
  );
}
