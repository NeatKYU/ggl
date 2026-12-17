// 깃 그래프 (⌃⇧G): 모든 브랜치의 커밋을 레인으로 그린다. 커밋을 누르면 오른쪽에 메시지와 바뀐 파일,
// 파일을 누르면 그 커밋에서 바뀐 부분을 편집기에서 읽기 전용으로 연다.
// 저장소를 바꾸는 작업(egui 앱과 같다): 머리의 리모트 새로고침·풀·푸시, 커밋이나 브랜치 라벨 더블클릭 = 체크아웃,
// 오른쪽 클릭 = 체크아웃·머지·체리픽·풀·푸시·태그·이름 복사. 멈춘 머지·체리픽은 위에 띠로 알리고 취소할 수 있다.
// 보이는 줄 근처만 그린다 (커밋이 수천 개여도 가볍게).
// 2026-12-15: 「커밋 안 한 변경」의 파일 줄에 마우스를 올리면 되돌리기 (한 번 더 묻고, 새 파일은 휴지통으로).
// 비교 칸의 AI 단추는 고른 줄을 그 폴더 에이전트 입력칸에 붙인다 (보내기는 사람이 Enter).
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ago, IconButton, Loading, useShowBusy } from "./agents";
import { ChangedRow } from "./files";
import { call } from "./bridge";
import { ConfirmOp, loadCheckouts, loadMenu, RowMenu, TagDialog, useGitOps } from "./gitOps";
import { Splitter, useStoredSize } from "./split";
import { ArrowDown, ArrowUp, Branch, Close, CloudDown, Folder, GitGraph as GitIcon, Refresh, Reset, Spinner, TagIcon } from "./icons";
import type { Changed, CommitInfo, FileRef, GitMenu, Graph, GraphRow, Project } from "./types";

/** 바뀐 파일을 누르면 아래에 뜨는 비교 칸 (CodeMirror 비교 화면이라 누를 때 불러온다) */
const GitDiff = lazy(() => import("./editor/GitDiff"));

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
  onOpenFile: (f: FileRef) => void;
  /** 바뀌면 다시 읽는다 (저장, 에이전트 상태 변화) */
  stamp: number;
  /** 이 저장소에서 일하는 에이전트 수 (파일을 바꾸는 작업 전에 묻는다) */
  agentsHere: number;
  /** 체크아웃·풀 같은 작업으로 저장소가 바뀌었다 (파일 목록 등도 다시 읽게) */
  onChanged: () => void;
  appDark: boolean;
  /** 지금 보이는 탭. 안 보이는 동안은 다시 읽지 않고, 돌아왔을 때 그사이 바뀐 게 있으면 그때 읽는다. */
  active: boolean;
  /** 이 저장소에서 일하는 에이전트 (비교 칸의 AI 단추로 고른 줄을 붙일 곳, 되돌릴 때 일하는 중이면 알린다) */
  agentsIn: { id: string; title: string; cwd: string; status: string }[];
  /** 그 에이전트 입력칸에 글을 붙인다 */
  onAsk: (id: string, text: string) => void;
};

/** 저장소 맨 위 폴더에서 일하는가 (그 안의 작업 폴더 `.claude/worktrees/…`는 빼고) */
const inRoot = (cwd: string, root: string) =>
  cwd === root || (cwd.startsWith(`${root}/`) && !cwd.slice(root.length).includes("/.claude/worktrees/"));

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const laneX = (l: number) => PAD + l * LANE + LANE / 2;

/** 브랜치·태그 라벨. `onPick`이 있으면 라벨을 더블클릭해서 그 브랜치로 체크아웃한다. */
function Refs({ row, onPick }: { row: GraphRow; onPick?: (name: string) => void }) {
  return (
    <>
      {row.refs.map((r) => (
        <span
          key={`${r.kind}${r.name}`}
          className={`ref ${r.kind}`}
          onDoubleClick={
            onPick &&
            ((e) => {
              e.stopPropagation();
              onPick(r.name);
            })
          }
          title={
            r.kind === "tag"
              ? `태그 ${r.name}`
              : onPick && (r.kind === "branch" || r.kind === "remote")
                ? "더블클릭하면 이 브랜치로 체크아웃"
                : undefined
          }
        >
          {r.kind === "head" && <Branch size={10} />}
          {r.kind === "tag" && <TagIcon size={10} />}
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
  /** 그래프를 읽는 중. 내가 시킨 것(새로 읽기, 더 보기, 작업 뒤)일 때만 고리와 막대를 보인다
   *  (에이전트 상태가 바뀔 때마다 뒤에서 다시 읽는 것은 조용히) */
  const [loading, setLoading] = useState(false);
  const manual = useRef(true);
  const list = useRef<HTMLDivElement>(null);
  /** 오른쪽 클릭 메뉴 */
  const [ctx, setCtx] = useState<{ x: number; y: number; sha: string | null; menu: GitMenu | null } | null>(null);
  const [tagFor, setTagFor] = useState<{ sha: string; subject: string } | null>(null);
  const [pushOpen, setPushOpen] = useState(false);
  /** 아래 비교 칸에 연 파일 (커밋이면 sha, 커밋 안 한 변경이면 null) */
  const [diff, setDiff] = useState<{ file: Changed; sha: string | null } | null>(null);
  /** 되돌릴지 묻는 중인 파일 */
  const [undoing, setUndoing] = useState<string | null>(null);
  /** 에이전트가 여럿일 때 비교 칸의 AI 단추로 붙일 글 (누구에게 줄지 고르는 중) */
  const [askPick, setAskPick] = useState<string | null>(null);
  /** 커밋 안 한 변경을 다시 읽게 (되돌린 뒤) */
  const [detailAgain, setDetailAgain] = useState(0);
  /** 비교 칸 높이: 열 때마다 커밋 목록과 반반 (null). 끌면 닫을 때까지만 그 높이
   *  (2026-12-11 「반반 차지하게해서 나오게해」: 전에는 끈 높이를 남겨 다음에도 그 높이로 열었다) */
  const [diffPx, setDiffPx] = useState<number | null>(null);
  /** 나란히 볼 때 왼쪽(전) 칸 너비 %: 열 때마다 반반, 끌면 닫을 때까지 그 너비 (파일을 바꿔도) */
  const [pairPct, setPairPct] = useState(50);
  const setDiffH = (v: number) => setDiffPx(Math.min(Math.max(200, window.innerHeight - 240), Math.max(140, v)));
  const diffBox = useRef<HTMLDivElement>(null);
  /** 오른쪽 커밋 내용 칸의 너비 (끌어서 바꾼다) */
  const detailW = useStoredSize("ggl.gitDetailWidth", 360, 260, () => Math.max(300, window.innerWidth - 700));
  const ops = useGitOps(root, props.agentsHere, () => {
    reload();
    props.onChanged();
  });
  const reload = () => {
    manual.current = true;
    setAgain((n) => n + 1);
  };
  const spinning = useShowBusy(loading && manual.current);

  /** 마지막으로 읽은 조건 (같으면 다시 보일 때 또 읽지 않는다) */
  const loaded = useRef("");
  /** 고른 줄 (커밋 번호, 커밋 안 한 변경은 "wip"): 다시 읽어 줄이 밀려도 같은 커밋을 고른 채로 */
  const picked = useRef<string | null>(null);
  useEffect(() => {
    if (!props.active) return;
    const key = `${root}|${limit}|${stamp}|${again}`;
    if (key === loaded.current) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      call<Graph>("git_graph", { root, limit })
        .then((g) => {
          if (!alive) return;
          setGraph(g);
          setError(null);
          if (picked.current) setSel(g.rows.findIndex((r) => (r.sha || "wip") === picked.current));
        })
        .catch((e) => alive && setError(String(e))),
      ops.loadBar(),
    ]).finally(() => {
      if (!alive) return;
      // 끝까지 읽었을 때만 남긴다 (도중에 탭을 옮겨 그만두면 돌아왔을 때 다시 읽는다)
      loaded.current = key;
      setLoading(false);
      manual.current = false;
    });
    return () => {
      alive = false;
    };
  }, [root, limit, stamp, again, props.active]);

  useEffect(() => {
    setSel(-1);
    setLimit(LIMIT);
    manual.current = true;
    list.current?.scrollTo({ top: 0 });
  }, [root]);

  const row = graph && sel >= 0 ? graph.rows[sel] : null;
  const rowKey = row ? row.sha || "wip" : null;
  picked.current = rowKey;
  // 다른 커밋을 고르면 비교 칸을 닫는다 (같은 커밋을 다시 읽은 것이면 그대로)
  useEffect(() => {
    setDiff(null);
    setUndoing(null);
  }, [rowKey, root]);
  // 닫으면 끈 높이·너비를 잊는다: 다음에 열 때 다시 반반
  useEffect(() => {
    if (!diff) {
      setDiffPx(null);
      setPairPct(50);
    }
  }, [diff === null]);
  // 개발 빌드에서만: 미리보기 주소 gdiff=<줄>:<파일 번호>면 그 커밋을 골라 그 파일 비교 칸을 연다 (화면 확인용)
  const gdiff = import.meta.env.DEV ? new URLSearchParams(location.search).get("gdiff") : null;
  useEffect(() => {
    if (gdiff && graph && sel < 0) setSel(Number(gdiff.split(":")[0]));
  }, [graph !== null]);
  useEffect(() => {
    const n = Number(gdiff?.split(":")[1] ?? -1);
    if (!gdiff || !row) return;
    if (row.sha && info?.files[n]) setDiff({ file: info.files[n], sha: info.sha });
    else if (!row.sha && changes?.files[n]) setDiff({ file: changes.files[n], sha: null });
  }, [info, changes]);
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
    // 커밋 안 한 변경은 되돌린 뒤에도 다시 읽는다
  }, [row?.sha, row?.subject, root, detailAgain]);

  // ── 커밋 안 한 변경: 되돌리기 · 비교 칸에서 에이전트에게 ──
  const near = props.agentsIn.filter((a) => inRoot(a.cwd, root));
  const busyHere = near.filter((a) => a.status === "working").length;
  const undo = async (f: Changed) => {
    setUndoing(null);
    try {
      await call<number>("git_discard", { dir: root, paths: [f.path] });
      const fresh = f.untracked || f.status === "A" || f.status === "R";
      ops.setNotice({ title: fresh ? "되돌렸어요 (새 파일은 휴지통으로 옮겼어요)" : "되돌렸어요", body: f.path, error: false });
      if (diff?.file.path === f.path) setDiff(null);
      setDetailAgain((n) => n + 1);
      reload();
      props.onChanged();
    } catch (e) {
      ops.setNotice({ title: "되돌리지 못했어요", body: String(e), error: true });
    }
  };
  /** 붙일 에이전트: 저장소 맨 위에서 일하는 에이전트, 없으면 이 저장소의 모든 에이전트. 하나면 바로, 여럿이면 고르게 */
  const askList = near.length ? near : props.agentsIn;
  const askFor = (text: string) => {
    if (askList.length === 1) props.onAsk(askList[0].id, text);
    else setAskPick(text);
  };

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

  const openMenu = (e: React.MouseEvent, i: number) => {
    e.preventDefault();
    const r = rows[i];
    setSel(i);
    const sha = r.sha || null;
    setCtx({ x: e.clientX, y: e.clientY, sha, menu: null });
    loadMenu(root, sha)
      .then((menu) => setCtx((c) => (c && c.sha === sha ? { ...c, menu } : c)))
      .catch((err) => {
        setCtx(null);
        ops.setNotice({ title: "메뉴를 읽지 못했어요", body: String(err), error: true });
      });
  };

  /** 더블클릭: 라벨 위였으면 그 브랜치로, 아니면 체크아웃할 브랜치가 하나로 정해질 때만 */
  const checkoutAt = async (sha: string, label: string | null) => {
    if (!sha || ops.busy) return;
    const items = await loadCheckouts(root, sha, label).catch(() => []);
    if (items.length > 1) {
      ops.setNotice({
        title: "이 커밋에는 브랜치가 여러 개 있어요",
        body: "체크아웃할 브랜치의 라벨을 더블클릭하거나, 오른쪽 클릭 메뉴에서 골라 주세요.",
        error: false,
      });
    } else if (items.length === 1) ops.request(items[0]);
  };

  const copy = (text: string, what: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => ops.setNotice({ title: `${what}를 복사했어요`, body: text, error: false }))
      .catch(() => ops.setNotice({ title: "복사하지 못했어요", error: true }));

  const bar = ops.bar;
  const busy = ops.busy !== null;
  const push = bar?.pushes ?? [];

  return (
    <div className="gg">
      <header className="gg-head">
        <GitIcon size={16} />
        <label className="gg-root" title="저장소">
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
        {graph && (
          <span className="chip" title="지금 브랜치">
            <Branch size={12} /> {graph.branch}
          </span>
        )}
        <span className="muted small">
          {graph ? `커밋 ${rows.filter((r) => r.sha).length}${graph.more ? "+" : ""}` : "읽는 중…"}
        </span>
        {ops.busy && (
          <span className="gg-busy" role="status">
            <Spinner size={13} /> {ops.busy}
          </span>
        )}
        <span className="grow" />
        {error && (
          <span className="err">
            {/not a git repository/i.test(error) ? "git 저장소가 아니에요 (노트 폴더는 왼쪽 「파일」에서 열어요)" : error}
          </span>
        )}
        <span className="gg-sync">
          <IconButton
            label={bar?.fetch ? "리모트 새로고침 (git fetch): 리모트의 새 커밋과 브랜치를 가져와요. 내 브랜치와 파일은 그대로예요" : "이 저장소에는 리모트가 없어요"}
            disabled={!bar?.fetch || busy}
            busy={ops.running?.op.kind === "fetch"}
            onClick={() => bar?.fetch && ops.request(bar.fetch)}
          >
            <CloudDown size={16} />
          </IconButton>
          <button
            type="button"
            className={`ib gg-count${ops.running?.op.kind === "pull" ? " busy" : ""}`}
            disabled={!bar?.pull || busy}
            onClick={() => bar?.pull && ops.request(bar.pull)}
            title={bar?.pull ? `${bar.pull.text}${bar.behind ? ` (받을 커밋 ${bar.behind}개)` : ""}` : "따라가는 리모트 브랜치가 없어서 풀할 수 없어요"}
            aria-label="풀"
          >
            {ops.running?.op.kind === "pull" ? <Spinner size={15} /> : <ArrowDown size={16} />}
            {!!bar?.behind && <b>{bar.behind}</b>}
          </button>
          <span className="gg-push">
            <button
              type="button"
              className={`ib gg-count${pushOpen ? " open" : ""}${ops.running?.op.kind === "push" ? " busy" : ""}`}
              disabled={push.length === 0 || busy}
              onClick={() => (push.length === 1 ? ops.request(push[0]) : setPushOpen((o) => !o))}
              title={push.length === 1 ? `${push[0].text}${bar?.ahead ? ` (올릴 커밋 ${bar.ahead}개)` : ""}` : push.length ? "푸시: 어디로 올릴지 골라요" : (bar?.push_hint ?? "푸시")}
              aria-label="푸시"
            >
              {ops.running?.op.kind === "push" ? <Spinner size={15} /> : <ArrowUp size={16} />}
              {!!bar?.ahead && <b>{bar.ahead}</b>}
            </button>
            {pushOpen && push.length > 1 && (
              <div className="menu gg-push-menu" role="menu" onMouseLeave={() => setPushOpen(false)}>
                <span className="menu-note">어디로 푸시할까요?</span>
                {push.map((item) => (
                  <button
                    key={item.text}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPushOpen(false);
                      ops.request(item);
                    }}
                  >
                    {item.text}
                  </button>
                ))}
              </div>
            )}
          </span>
        </span>
        <IconButton label={spinning ? "읽는 중…" : "새로 읽기"} busy={spinning} onClick={reload}>
          <Refresh size={16} />
        </IconButton>
      </header>
      <div className={`gg-progress${spinning || busy ? " on" : ""}`} aria-hidden="true" />
      {bar?.stalled && (
        <div className="gg-band warn" role="alert">
          <span>{bar.stalled}</span>
          {bar.abort && (
            <button type="button" className="pill" disabled={busy} onClick={() => ops.request(bar.abort!)}>
              {bar.abort.text}
            </button>
          )}
        </div>
      )}
      {ops.notice && (
        <div className={`gg-band${ops.notice.error ? " bad" : " ok"}`} role={ops.notice.error ? "alert" : "status"}>
          <span className="gg-band-text">
            <b>{ops.notice.title}</b>
            {ops.notice.body && <pre>{ops.notice.body}</pre>}
          </span>
          <button type="button" className="ib" onClick={() => ops.setNotice(null)} aria-label="닫기" title="닫기">
            <Close size={14} />
          </button>
        </div>
      )}

      <div className="gg-body">
        <div className="gg-top">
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
            {!graph && !error && (
              <div className="loading-block">
                <Loading text="커밋을 읽는 중…" />
              </div>
            )}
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
                    // 더블클릭의 두 번째 클릭은 고른 줄을 바꾸지 않는다
                    onClick={(e) => e.detail < 2 && setSel(i === sel ? -1 : i)}
                    onDoubleClick={() => {
                      setSel(i);
                      void checkoutAt(r.sha, null);
                    }}
                    onContextMenu={(e) => openMenu(e, i)}
                  >
                    <span className="gg-subject">
                      <Refs row={r} onPick={r.sha ? (name) => void checkoutAt(r.sha, name) : undefined} />
                      <span className="gg-text">{r.subject}</span>
                    </span>
                    <span className="gg-author">{r.author}</span>
                    <span className="gg-time">{r.time ? ago(r.time * 1000) : ""}</span>
                    <span className="gg-sha">{r.short}</span>
                  </div>
                );
              })}
              {graph?.more && (
                <button
                  type="button"
                  className="pill gg-more"
                  style={{ top: rows.length * ROW + 10 }}
                  disabled={spinning}
                  onClick={() => {
                    manual.current = true;
                    setLimit((l) => l + LIMIT);
                  }}
                >
                  {spinning ? <Loading text="더 읽는 중…" /> : `더 오래된 커밋 ${LIMIT}개 더 보기`}
                </button>
              )}
            </div>
          </div>

          {row && (
            <Splitter
              dir="x"
              reverse
              label="커밋 내용 칸 너비"
              get={() => detailW.size ?? 360}
              onSize={detailW.set}
              onDone={detailW.commit}
              onReset={detailW.reset}
            />
          )}
          {row && (
            <aside className="gg-detail" aria-label="커밋 내용" style={{ width: detailW.size ?? 360 }}>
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
                          on={diff?.sha === info.sha && diff.file.path === f.path}
                          onOpen={() => setDiff({ file: f, sha: info.sha })}
                        />
                      ))}
                    </ul>
                  </>
                ) : (
                  <Loading text="커밋 내용을 읽는 중…" />
                )
              ) : (
                <>
                  <b className="gg-d-subject">커밋 안 한 변경</b>
                  {!changes && <Loading text="바뀐 파일을 읽는 중…" />}
                  <ul className="chg">
                    {(changes?.files ?? []).map((f) => [
                      <ChangedRow
                        key={f.path}
                        file={f}
                        on={diff?.sha === null && diff.file.path === f.path}
                        onOpen={() => setDiff({ file: f, sha: null })}
                        tail={
                          <button
                            type="button"
                            className={`ib gg-undo${undoing === f.path ? " on" : ""}`}
                            onClick={() => setUndoing(undoing === f.path ? null : f.path)}
                            title="이 파일의 변경 되돌리기 (한 번 더 물어요)"
                            aria-label={`${f.path} 되돌리기`}
                          >
                            <Reset size={13} />
                          </button>
                        }
                      />,
                      undoing === f.path && (
                        <li key={`${f.path}:undo`} className="gg-undo-ask" role="alert">
                          <span>
                            {f.untracked || f.status === "A"
                              ? "새 파일이라 휴지통으로 옮겨요."
                              : "마지막 커밋(HEAD) 내용으로 되돌려요. 고친 내용은 사라져요."}
                            {busyHere > 0 && " 이 폴더에서 에이전트가 일하는 중이에요."}
                          </span>
                          <span className="confirm-btns">
                            <button type="button" className="pill danger" onClick={() => void undo(f)} autoFocus>
                              되돌리기
                            </button>
                            <button type="button" className="pill" onClick={() => setUndoing(null)}>
                              그만두기
                            </button>
                          </span>
                        </li>
                      ),
                    ])}
                  </ul>
                </>
              )}
            </aside>
          )}
        </div>
        {diff && (
          <>
            <Splitter
              dir="y"
              reverse
              label="비교 칸 높이"
              get={() => diffPx ?? diffBox.current?.offsetHeight ?? 300}
              onSize={setDiffH}
              onDone={() => {}}
              onReset={() => setDiffPx(null)}
            />
            <div className="gg-diff" ref={diffBox} style={diffPx ? { flex: `0 0 ${diffPx}px` } : undefined}>
              <Suspense
                fallback={
                  <p className="gd-note">
                    <Loading text="비교 화면을 여는 중…" />
                  </p>
                }
              >
                <GitDiff
                  key={`${diff.sha}:${diff.file.path}`}
                  root={root}
                  file={diff.file}
                  sha={diff.sha}
                  appDark={props.appDark}
                  onClose={() => setDiff(null)}
                  pairPct={pairPct}
                  onPairPct={setPairPct}
                  onOpen={() => onOpenFile({ root, path: diff.file.path, rev: diff.sha ?? undefined, diff: true })}
                  onAsk={props.agentsIn.length ? askFor : undefined}
                />
              </Suspense>
              {askPick && (
                <div className="menu gg-ask-menu" role="menu" onKeyDown={(e) => e.key === "Escape" && setAskPick(null)}>
                  <span className="menu-note">어느 에이전트에게 붙일까요?</span>
                  {askList.map((a, i) => (
                    <button
                      key={a.id}
                      type="button"
                      role="menuitem"
                      autoFocus={i === 0}
                      onClick={() => {
                        setAskPick(null);
                        props.onAsk(a.id, askPick);
                      }}
                    >
                      {a.title}
                    </button>
                  ))}
                  <hr />
                  <button type="button" role="menuitem" onClick={() => setAskPick(null)}>
                    그만두기
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {ctx && (
        <RowMenu
          at={ctx}
          menu={ctx.menu}
          sha={ctx.sha}
          busy={busy}
          onPick={ops.request}
          onTag={() => ctx.sha && setTagFor({ sha: ctx.sha, subject: rows.find((r) => r.sha === ctx.sha)?.subject ?? "" })}
          onCopy={copy}
          onClose={() => setCtx(null)}
        />
      )}
      {ops.asking && (
        <ConfirmOp item={ops.asking} agentsHere={props.agentsHere} onRun={() => void ops.exec(ops.asking!)} onClose={() => ops.setAsking(null)} />
      )}
      {tagFor && (
        <TagDialog
          root={root}
          sha={tagFor.sha}
          subject={tagFor.subject}
          onCreate={(item) => {
            setTagFor(null);
            ops.request(item);
          }}
          onClose={() => setTagFor(null)}
        />
      )}
    </div>
  );
}
