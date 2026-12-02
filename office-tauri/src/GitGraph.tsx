// 깃 그래프 (⌃⇧G): 모든 브랜치의 커밋을 레인으로 그린다. 커밋을 누르면 오른쪽에 메시지와 바뀐 파일,
// 파일을 누르면 그 커밋에서 바뀐 부분을 편집기에서 읽기 전용으로 연다.
// 보이는 줄 근처만 그린다 (커밋이 수천 개여도 가볍게).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ago, IconButton } from "./agents";
import { ADD_PROJECT, ChangedRow } from "./files";
import { call } from "./bridge";
import { Branch, Folder, FolderPlus, GitGraph as GitIcon, Refresh } from "./icons";
import type { CommitInfo, FileRef, Graph, GraphRow, Project } from "./types";

const ROW = 30;
const LANE = 14;
const PAD = 12;
const LIMIT = 600;
/** 화면 밖으로 이만큼 줄을 더 그려 둔다 */
const OVERSCAN = 10;
const MAX_LANES_SHOWN = 18;

type Props = {
  root: string;
  roots: string[];
  onRoot: (root: string) => void;
  /** 프로젝트 추가 (폴더 고르기 창) */
  onAdd: () => void;
  onOpenFile: (f: FileRef) => void;
  /** 바뀌면 다시 읽는다 (저장, 에이전트 상태 변화) */
  stamp: number;
};

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const laneX = (l: number) => PAD + l * LANE + LANE / 2;

function Refs({ row }: { row: GraphRow }) {
  return (
    <>
      {row.refs.map((r) => (
        <span key={`${r.kind}${r.name}`} className={`ref ${r.kind}`}>
          {r.kind === "head" && <Branch size={10} />}
          {r.name}
        </span>
      ))}
    </>
  );
}

export default function GitGraph(props: Props) {
  const { root, roots, onRoot, onOpenFile, stamp } = props;
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(LIMIT);
  const [sel, setSel] = useState(-1);
  const [info, setInfo] = useState<CommitInfo | null>(null);
  const [changes, setChanges] = useState<Project | null>(null);
  const [scroll, setScroll] = useState(0);
  const [viewH, setViewH] = useState(600);
  const [again, setAgain] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    call<Graph>("git_graph", { root, limit })
      .then((g) => {
        if (!alive) return;
        setGraph(g);
        setError(null);
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [root, limit, stamp, again]);

  useEffect(() => {
    setSel(-1);
    setLimit(LIMIT);
    list.current?.scrollTo({ top: 0 });
  }, [root]);

  const row = graph && sel >= 0 ? graph.rows[sel] : null;
  useEffect(() => {
    setInfo(null);
    setChanges(null);
    if (!row) return;
    let alive = true;
    if (row.sha) {
      call<CommitInfo>("commit_detail", { root, sha: row.sha })
        .then((c) => alive && setInfo(c))
        .catch((e) => alive && setError(String(e)));
    } else {
      call<Project>("project", { cwd: root })
        .then((p) => alive && setChanges(p))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [row?.sha, row?.subject, root]);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setViewH(e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [graph !== null]);

  const rows = graph?.rows ?? [];
  const lanes = Math.min(Math.max(graph?.lanes ?? 1, 1), MAX_LANES_SHOWN);
  const gw = PAD * 2 + lanes * LANE;
  const first = Math.max(0, Math.floor(scroll / ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scroll + viewH) / ROW) + OVERSCAN);
  // 위쪽 줄에서 내려오는 선도 그리려고 한 줄 앞부터
  const from = Math.max(0, first - 1);
  const yc = (r: number) => (r - from) * ROW + ROW / 2;
  const headSha = rows.find((r) => r.refs.some((x) => x.kind === "head"))?.sha;

  const move = (to: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, to));
    setSel(next);
    const el = list.current;
    if (!el) return;
    const top = next * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  };

  return (
    <div className="gg">
      <header className="gg-head">
        <GitIcon size={16} />
        <label className="gg-root" title="저장소">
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
          <FolderPlus size={15} />
        </IconButton>
        {graph && (
          <span className="chip" title="지금 브랜치">
            <Branch size={12} /> {graph.branch}
          </span>
        )}
        <span className="muted small">
          {graph ? `커밋 ${rows.filter((r) => r.sha).length}${graph.more ? "+" : ""}` : "읽는 중…"}
        </span>
        <span className="grow" />
        {error && <span className="err">{error}</span>}
        <IconButton label="새로 읽기" onClick={() => setAgain((n) => n + 1)}>
          <Refresh size={16} />
        </IconButton>
      </header>

      <div className="gg-body">
        <div
          className="gg-list"
          ref={list}
          tabIndex={0}
          role="listbox"
          aria-label="커밋"
          onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") move(sel + 1);
            else if (e.key === "ArrowUp") move(sel - 1);
            else if (e.key === "Escape") setSel(-1);
            else return;
            e.preventDefault();
          }}
        >
          <div className="gg-space" style={{ height: rows.length * ROW + (graph?.more ? 48 : 0) }}>
            <svg
              className="gg-lines"
              width={gw}
              height={(last - from + 1) * ROW}
              style={{ top: from * ROW }}
              aria-hidden="true"
            >
              {rows.slice(from, last).flatMap((r, k) => {
                const i = from + k;
                return r.edges.map(([a, b, color, dashed], j) => {
                  const x1 = laneX(a);
                  const x2 = laneX(b);
                  const y1 = yc(i);
                  const y2 = y1 + ROW;
                  const d =
                    a === b ? `M${x1},${y1} V${y2}` : `M${x1},${y1} C${x1},${y1 + ROW * 0.6} ${x2},${y2 - ROW * 0.6} ${x2},${y2}`;
                  return <path key={`${i}-${j}`} d={d} className={`gg-e l${color % 8}${dashed ? " dashed" : ""}`} />;
                });
              })}
              {rows.slice(from, last).map((r, k) => {
                const i = from + k;
                const head = r.sha && r.sha === headSha;
                return (
                  <circle
                    key={i}
                    cx={laneX(r.lane)}
                    cy={yc(i)}
                    r={head ? 5.5 : r.sha ? 4 : 4.5}
                    className={`gg-n l${r.color % 8}${r.sha ? "" : " wip"}${r.merge ? " merge" : ""}${head ? " head" : ""}`}
                  />
                );
              })}
            </svg>
            {rows.slice(first, last).map((r, k) => {
              const i = first + k;
              return (
                <div
                  key={i}
                  role="option"
                  aria-selected={i === sel}
                  className={`gg-row${i === sel ? " on" : ""}${r.sha ? "" : " wip"}${r.sha && r.sha === headSha ? " head" : ""}`}
                  style={{ top: i * ROW, paddingLeft: gw }}
                  onClick={() => setSel(i === sel ? -1 : i)}
                >
                  <span className="gg-subject">
                    <Refs row={r} />
                    <span className="gg-text">{r.subject}</span>
                  </span>
                  <span className="gg-author">{r.author}</span>
                  <span className="gg-time">{r.time ? ago(r.time * 1000) : ""}</span>
                  <span className="gg-sha">{r.short}</span>
                </div>
              );
            })}
            {graph?.more && (
              <button type="button" className="pill gg-more" style={{ top: rows.length * ROW + 10 }} onClick={() => setLimit((l) => l + LIMIT)}>
                더 오래된 커밋 {LIMIT}개 더 보기
              </button>
            )}
          </div>
        </div>

        {row && (
          <aside className="gg-detail" aria-label="커밋 내용">
            {row.sha ? (
              info ? (
                <>
                  <b className="gg-d-subject">{info.subject}</b>
                  {info.body && <p className="gg-d-body">{info.body}</p>}
                  <dl className="gg-d-meta">
                    <dt>만든 사람</dt>
                    <dd title={info.email}>{info.author}</dd>
                    <dt>시각</dt>
                    <dd>{new Date(info.time * 1000).toLocaleString("ko-KR")}</dd>
                    <dt>커밋</dt>
                    <dd className="mono">{info.short}</dd>
                    {info.parents.length > 1 && (
                      <>
                        <dt>합친 커밋</dt>
                        <dd className="mono">{info.parents.map((p) => p.slice(0, 7)).join(" · ")}</dd>
                      </>
                    )}
                  </dl>
                  {row.refs.length > 0 && (
                    <div className="gg-d-refs">
                      <Refs row={row} />
                    </div>
                  )}
                  <h4>
                    바뀐 파일 <span className="count">{info.files.length}</span>
                  </h4>
                  <ul className="chg">
                    {info.files.map((f) => (
                      <ChangedRow
                        key={f.path}
                        file={f}
                        onOpen={() => onOpenFile({ root, path: f.path, rev: info.sha, diff: true })}
                      />
                    ))}
                  </ul>
                </>
              ) : (
                <p className="muted small">읽는 중…</p>
              )
            ) : (
              <>
                <b className="gg-d-subject">커밋 안 한 변경</b>
                <ul className="chg">
                  {(changes?.files ?? []).map((f) => (
                    <ChangedRow key={f.path} file={f} onOpen={() => onOpenFile({ root, path: f.path, diff: true })} />
                  ))}
                </ul>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
