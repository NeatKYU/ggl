// 일 장부 탭 (2026-12-15, 2026-12-17에 기능 보기로): 에이전트로 한 일이 어디까지 나갔는지.
// 기능(같이 나가야 하는 조각들)마다 고리 카드, 곳마다 그 곳까지 온 조각 %. 문제 있는 기능(한쪽만 운영 · 서버 먼저 · 로컬에 묵음 · 개발계에서 기다림)이 위에 크게.
// 처음 열면 배포 규칙 찾기 (B-0 ① 저장소 고르기 → ② 찾은 규칙 확인). 계산은 Rust `ledger.rs`, AI는 쓰지 않는다.
// 단추: Claude에게 맡기기 (그 대화 · 새 Claude 입력칸에 붙여 넣고 그 탭을 연다, 보내기는 사람이), 그 대화 이어서, 올리기, 대화 열기
import { Fragment, useEffect, useMemo, useState } from "react";
import { call, listenTo } from "./bridge";
import { ChevronDown, ChevronRight, Gear, Message, Refresh } from "./icons";
import { Loading } from "./agents";
import { teamColor, teamNames, useTeams } from "./teams";
import type {
  Ledger,
  LedgerAsk,
  LedgerFeature,
  LedgerCandidate,
  LedgerFound,
  LedgerItem,
  LedgerRepoConfig,
  LedgerTalk,
  LedgerTarget,
} from "./types";

const STAGES = ["작업", "커밋", "올림", "개발계", "운영"];
const DAY = 86_400_000;

/** 붙여 넣을 곳: 그 대화(떠 있으면 그 에이전트, 퇴근했으면 깨워서, 닫혔으면 이어서 띄워서) · 새 Claude */
export type AskTo = { talk: LedgerTalk } | { fresh: string };

export type LedgerProps = {
  /** Skein의 프로젝트들 (처음 설정 저장소 후보에 더한다) */
  roots: string[];
  onAsk: (to: AskTo, text: string) => void;
  onOpenTalk: (talk: LedgerTalk, root: string) => void;
  onOpenGit: (root: string) => void;
  onPush: (item: LedgerItem) => Promise<void>;
  onNeed: (n: number) => void;
  /** 처음 설정의 「나중에」: 장부 탭을 닫는다 */
  onLater: () => void;
  say: (text: string) => void;
};

const base = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const hm = (ms: number) => new Date(ms).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
function when(ms: number, now: number) {
  if (!ms) return "";
  const d = new Date(ms);
  const today = new Date(now).toDateString() === d.toDateString();
  return today ? hm(ms) : `${d.getMonth() + 1}-${d.getDate()}`;
}
const days = (ms: number, now: number) => Math.max(1, Math.floor((now - ms) / DAY));
/** 은/는: 받침이 있으면 「은」 (영어로 끝나면 「은」) */
function eun(word: string) {
  const c = word.charCodeAt(word.length - 1);
  return word + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 === 0 ? "는" : "은");
}

export function LedgerView(p: LedgerProps) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** 처음 설정 · 규칙 다시 보기 */
  const [setup, setSetup] = useState<{ found: LedgerFound[] | null; busy: boolean } | null>(null);

  const load = async (force: boolean) => {
    setBusy(true);
    setError("");
    try {
      const l = await call<Ledger>("ledger_get", { force });
      setLedger(l);
      p.onNeed(l.need);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load(false);
    // 다른 곳(설정 저장 · 10분마다 다시 보기)에서 바뀌면 다시 읽는다
    const offs = [listenTo("ledger-changed", () => void load(false)), listenTo<number>("ledger-need", () => void load(false))];
    return () => offs.forEach((o) => o.then((f) => f()));
  }, []);

  if (!ledger)
    return <div className="stage-empty">{error || <Loading text="일 장부를 만드는 중… 처음엔 리모트를 새로 받고 대화 기록을 읽어서 10초쯤 걸려요" />}</div>;
  if (!ledger.done || setup)
    return (
      <div className="lg-page">
        <LedgerSetup
          roots={p.roots}
          again={ledger.done}
          onClose={() => setSetup(null)}
          onLater={p.onLater}
          onSaved={() => {
            // 처음 장부는 리모트를 새로 받고 대화 기록을 처음부터 읽어서 10초쯤 걸린다: 그동안 설정 화면이 남아 있지 않게
            setSetup(null);
            setLedger(null);
            void load(true);
          }}
          onAsk={p.onAsk}
        />
      </div>
    );
  return <LedgerBoard {...p} ledger={ledger} busy={busy} error={error} onReload={() => void load(true)} onRules={() => setSetup({ found: null, busy: false })} />;
}

// ───────────── 장부: 기능마다 고리 카드 (2026-12-17 캔버스 시안 「% 2 고리」) ─────────────
// 기능 = 같이 나가야 하는 조각들(저장소마다 일). 고리 셋(바깥 로컬 · 가운데 개발계 · 안 운영)에 조각마다 한 마디,
// 그 곳까지 온 조각은 저장소 색으로 찬다 (개발계 % = 개발계까지 온 조각 / 조각 수). 카드를 누르면 그 줄 바로 아래에 상세가 펼쳐진다.

/** 곳: 0 로컬 (작업 · 커밋 · 올림) · 1 개발계 · 2 운영 */
const PLACES = ["로컬", "개발계", "운영"];
const PLACE_COLOR = ["var(--muted)", "var(--report)", "var(--work)"];
const placeOf = (i: LedgerItem) => (i.stage >= 4 ? 2 : i.stage === 3 ? 1 : 0);
type ProbKind = NonNullable<LedgerFeature["problem"]>;
const RANK: Record<ProbKind, number> = { split: 0, order: 1, local: 2, wait: 3 };

/** 카드 하나: 기능 하나, 또는 긴 대화에서 한 기능들 */
type Card = { id: string; title: string; parts: LedgerItem[]; feats: { f: LedgerFeature; parts: LedgerItem[] }[]; problem: ProbKind | null; last: number; topic: boolean; why: string[] };

const stay = (ms: number, now: number) => {
  const d = Math.floor((now - ms) / DAY);
  return d < 1 ? "오늘" : `${d}일째`;
};
const names = (list: LedgerItem[], short: (k: string) => string) => [...new Set(list.map((i) => short(i.repo)))].join(" · ");

export type RowProps = {
  now: number;
  color: (key: string) => string;
  short: (key: string) => string;
  repo: (key: string) => Ledger["repos"][number] | undefined;
  open: string | null;
  setOpen: (id: string | null) => void;
  p: LedgerProps;
};

function LedgerBoard(
  p: LedgerProps & { ledger: Ledger; busy: boolean; error: string; onReload: () => void; onRules: () => void },
) {
  const l = p.ledger;
  const now = l.checked_at;
  const q = new URLSearchParams(location.search);
  // 미리보기 주소 값: lopen=<카드 id> 펼침, ask=<카드 id> 맡기기 칸까지
  const [shown, setShown] = useState<string | null>(() => q.get("lopen") ?? q.get("ask"));
  const [open, setOpen] = useState<string | null>(() => q.get("ask"));
  const folders = useMemo(() => l.repos.map((r) => base(r.root)), [l.repos]);
  const teams = useTeams(folders);
  const teamName = teamNames(folders, teams);
  const repo = (key: string) => l.repos.find((r) => r.key === key);
  const color = (key: string) => {
    const r = repo(key);
    return (r && teamColor(teams[base(r.root)])) ?? "var(--muted)";
  };
  const short = (key: string) => {
    const r = repo(key);
    return r ? (teamName.get(base(r.root)) ?? r.name).replace(/팀$/, "") : key;
  };
  // 개발계까지 왔는지: 개발계가 없는 저장소(앱)는 올렸으면 개발계로 친다
  const reach = (i: LedgerItem) => {
    const pl = placeOf(i);
    return pl === 0 && repo(i.repo)?.dev_skip && i.stage >= 2 ? 1 : pl;
  };

  const { bad, rest } = useMemo(() => {
    const byId = new Map(l.items.map((i) => [i.id, i]));
    const feats = l.features.map((f) => ({ f, parts: f.parts.map((id) => byId.get(id)!).filter(Boolean) })).filter((x) => x.parts.length);
    const last = (parts: LedgerItem[]) => Math.max(...parts.map((i) => i.last));
    const cards: Card[] = feats
      .filter((x) => x.f.problem || !x.f.topic)
      .map((x) => ({ id: x.f.id, title: x.f.title, parts: x.parts, feats: [x], problem: x.f.problem, last: last(x.parts), topic: false, why: x.f.why }));
    for (const t of l.topics) {
      const fs = feats.filter((x) => !x.f.problem && x.f.topic === t.id);
      if (fs.length) cards.push({ id: t.id, title: t.title, parts: fs.flatMap((x) => x.parts), feats: fs, problem: null, last: Math.max(...fs.map((x) => last(x.parts))), topic: true, why: [] });
    }
    cards.sort((a, b) => b.last - a.last);
    return {
      bad: cards.filter((c) => c.problem).sort((a, b) => RANK[a.problem!] - RANK[b.problem!] || b.last - a.last),
      rest: cards.filter((c) => !c.problem),
    };
  }, [l]);

  const rowProps: RowProps = { now, color, short, repo, open, setOpen, p };
  const grid = (cards: Card[], big: boolean) => (
    <div className={`rgb-grid${big ? " big" : ""}`}>
      {cards.map((c) => (
        <Fragment key={c.id}>
          <RingCard {...rowProps} c={c} big={big} reach={reach} on={shown === c.id} onClick={() => setShown(shown === c.id ? null : c.id)} />
          {shown === c.id && <CardDetail {...rowProps} c={c} reach={reach} onClose={() => setShown(null)} />}
        </Fragment>
      ))}
    </div>
  );

  return (
    <div className="lg">
      <div className="lg-head">
        <b>일 장부</b>
        <span className="muted">
          기능 {l.features.length} · 저장소 {l.repos.length} · {hm(now)}에 확인
        </span>
        <span className="grow" />
        <button type="button" className={`ib${p.busy ? " busy" : ""}`} title="다시 확인 (리모트까지)" aria-label="다시 확인" disabled={p.busy} onClick={p.onReload}>
          <Refresh size={16} />
        </button>
        <button type="button" className="ib" title="배포 규칙" aria-label="배포 규칙" onClick={p.onRules}>
          <Gear size={16} />
        </button>
      </div>
      <div className="lg-scroll rgb">
        {[...l.errors, ...(p.error ? [p.error] : [])].map((e) => (
          <div key={e} className="notice">
            {e}
          </div>
        ))}
        <div className="rgb-legend muted">바깥 고리 로컬 · 가운데 개발계 · 안쪽 운영 · 마디 하나 = 조각 하나 (저장소 색으로 차면 그 곳까지 옴)</div>
        {bad.length > 0 && (
          <>
            <h3 className="rgb-h bad">
              덜 찬 것부터 <span className="count">{bad.length}</span>
            </h3>
            {grid(bad, true)}
          </>
        )}
        {rest.length > 0 && (
          <>
            <h3 className="rgb-h">
              나머지 <span className="count">{rest.length}</span>
            </h3>
            {grid(rest, false)}
          </>
        )}
        {!l.items.length && <div className="stage-empty">지난 14일 동안 한 일이 없어요</div>}
      </div>
    </div>
  );
}

/** 조각을 많이 간 것부터: 고리 셋에서 같은 자리가 같은 조각이라 덜 찬 곳이 한눈에 */
const ordered = (parts: LedgerItem[], reach: (i: LedgerItem) => number) => [...parts].sort((a, b) => reach(b) - reach(a) || a.repo.localeCompare(b.repo));
const pctOf = (parts: LedgerItem[], pl: number, reach: (i: LedgerItem) => number) => (parts.length ? Math.round((parts.filter((i) => reach(i) >= pl).length / parts.length) * 100) : 0);
/** 멈춘 조각: 다른 조각보다 덜 갔거나 손댈 까닭이 있는 것 */
const stuckSet = (parts: LedgerItem[], reach: (i: LedgerItem) => number) => {
  const hi = Math.max(...parts.map(reach));
  return new Set(parts.filter((i) => reach(i) < hi || i.need).map((i) => i.id));
};

/** 문제 한 줄 (ledger.rs `problem`의 종류를 말로) */
function problemText(c: Card, props: RowProps) {
  const { now, short } = props;
  const late = c.parts.filter((i) => i.stage < 4 && i.kind !== "wip");
  switch (c.problem) {
    case "split": {
      // 앱이 먼저 운영에 나갔는데 서버 · 웹 조각은 아직
      const ahead = c.parts.filter((i) => i.stage === 4 && props.repo(i.repo)?.app);
      const behind = late.filter((i) => !props.repo(i.repo)?.app);
      return `${eun(names(ahead, short))} 운영에 나갔는데 ${eun(names(behind, short))} 아직 ${PLACES[Math.min(...behind.map(placeOf))]}에 있어요`;
    }
    case "order": {
      const srv = late.filter((i) => !props.repo(i.repo)?.app);
      return `앱을 내기 전에 ${names(srv, short)}부터 운영에 올려야 해요`;
    }
    case "local":
    case "wait": {
      const i = c.parts.find((x) => x.need)!;
      const d = days(i.since || i.last, now);
      if (i.need === "dirty") return `커밋 안 한 파일 ${i.dirty} · ${d}일째`;
      if (i.need === "unpushed") return `안 올린 커밋 ${i.unpushed} · ${d}일째`;
      if (i.need === "waiting") return `올린 지 ${d}일 · 개발계엔 아직`;
      return `개발계에만 ${d}일째 · 운영 배포 후보`;
    }
    default:
      return "";
  }
}

/** 멈춘 곳 한 줄: 덜 간 조각(「웹서버 로컬에 멈춤 · 9일째」), 다 같으면 「모두 개발계 · 2일째」 */
function stuckText(parts: LedgerItem[], reach: (i: LedgerItem) => number, short: (k: string) => string, now: number) {
  const hi = Math.max(...parts.map(reach));
  const lag = parts.filter((i) => reach(i) < hi);
  if (!lag.length) {
    const since = Math.min(...parts.map((i) => i.since || i.last));
    return `${parts.length > 1 ? "모두 " : ""}${PLACES[hi]} · ${hi === 2 ? when(since, now) : stay(since, now)}`;
  }
  const lo = Math.min(...lag.map(reach));
  const who = lag.filter((i) => reach(i) === lo);
  return `${names(who, short)} ${PLACES[lo]}에 멈춤 · ${stay(Math.min(...who.map((i) => i.since || i.last)), now)}`;
}

/** 고리 셋: 바깥 로컬 · 가운데 개발계 · 안 운영. 조각이 12개를 넘으면 마디 대신 % 만큼 곳 색으로 */
function Rings(props: { parts: LedgerItem[]; reach: (i: LedgerItem) => number; color: (k: string) => string; stuck: Set<string>; size: number }) {
  const S = props.size;
  const c = S / 2;
  const n = props.parts.length;
  const w = S >= 80 ? 7 : S >= 50 ? 5 : 3;
  const ring = (pl: number) => {
    const r = c - w / 2 - 1 - pl * (w + (S >= 50 ? 3 : 2));
    const C = 2 * Math.PI * r;
    if (n > 12) {
      const pct = pctOf(props.parts, pl, props.reach) / 100;
      return (
        <g key={pl}>
          <circle cx={c} cy={c} r={r} className="rg-track" strokeWidth={w} />
          {pct > 0 && <circle cx={c} cy={c} r={r} className="rg-arc" strokeWidth={w} stroke={PLACE_COLOR[pl]} strokeDasharray={`${C * pct} ${C}`} />}
        </g>
      );
    }
    const gap = n > 1 ? (S >= 50 ? 3 : 2) : 0;
    const seg = C / n;
    return (
      <g key={pl}>
        {props.parts.map((i, j) => {
          const on = props.reach(i) >= pl;
          const hold = !on && props.stuck.has(i.id) && props.reach(i) === pl - 1;
          return (
            <circle
              key={i.id}
              cx={c}
              cy={c}
              r={r}
              className={on ? "rg-arc" : hold ? "rg-hold" : "rg-track"}
              strokeWidth={w}
              stroke={on ? props.color(i.repo) : undefined}
              strokeDasharray={`${Math.max(0.5, seg - gap)} ${C}`}
              strokeDashoffset={-j * seg}
            />
          );
        })}
      </g>
    );
  };
  return (
    <svg className="rg" width={S} height={S} viewBox={`0 0 ${S} ${S}`} aria-hidden="true">
      <g transform={`rotate(-90 ${c} ${c})`}>{[0, 1, 2].map(ring)}</g>
      {S >= 80 && (
        <text x={c} y={c + 4} textAnchor="middle" className="rg-num">
          {pctOf(props.parts, 2, props.reach)}%
        </text>
      )}
    </svg>
  );
}

function RingCard(props: RowProps & { c: Card; big: boolean; reach: (i: LedgerItem) => number; on: boolean; onClick: () => void }) {
  const { c, reach, now } = props;
  const parts = ordered(c.parts, reach);
  const stuck = stuckSet(c.parts, reach);
  return (
    <button type="button" className={`rgc${c.problem ? " bad" : ""}${props.big ? " big" : ""}${props.on ? " on" : ""}`} onClick={props.onClick} aria-expanded={props.on}>
      <Rings parts={parts} reach={reach} color={props.color} stuck={stuck} size={props.big ? 96 : 64} />
      <span className="rgc-body">
        <span className="rgc-title">
          {c.topic && <Message size={13} />}
          <span className="row-title">{c.title}</span>
        </span>
        <span className="rgc-pct">
          <span>
            <span className="pl-dot" style={{ background: PLACE_COLOR[1] }} />
            {pctOf(parts, 1, reach)}%
          </span>
          <span>
            <span className="pl-dot" style={{ background: PLACE_COLOR[2] }} />
            {pctOf(parts, 2, reach)}%
          </span>
          <span className="muted">{c.topic ? `기능 ${c.feats.length}` : `조각 ${parts.length}`}</span>
        </span>
        {props.big && (
          <span className="rgc-parts">
            {parts.map((i) => (
              <span key={i.id} className={`rgc-part${stuck.has(i.id) ? " bad" : ""}`}>
                <span className="lg-dot sm" style={{ background: props.color(i.repo) }} />
                {props.short(i.repo)} <span className="muted">{PLACES[reach(i)]}</span>
              </span>
            ))}
          </span>
        )}
        <span className={`rgc-stuck${c.problem ? " bad" : ""}`}>{c.problem ? problemText(c, props) : stuckText(parts, reach, props.short, now)}</span>
      </span>
    </button>
  );
}

/** 펼친 카드: 그 줄 바로 아래 한 줄 가득 (grid-auto-flow: dense라 같은 줄의 나머지 카드는 위에 남는다) */
function CardDetail(props: RowProps & { c: Card; reach: (i: LedgerItem) => number; onClose: () => void }) {
  const { c, now } = props;
  const [inner, setInner] = useState<string | null>(null);
  const talk = c.parts.flatMap((i) => i.talks)[0];
  return (
    <div className={`rgd${c.problem ? " bad" : ""}`}>
      <div className="rgd-head">
        <b>{c.title}</b>
        {c.problem && <span className="rgd-prob">{problemText(c, props)}</span>}
        <span className="grow" />
        <button type="button" className="ib" title="접기" aria-label="접기" onClick={props.onClose}>
          <ChevronDown size={14} />
        </button>
      </div>
      {c.topic ? (
        c.feats.map((x) => (
          <Fragment key={x.f.id}>
            <button type="button" className={`rgd-feat${inner === x.f.id ? " on" : ""}`} onClick={() => setInner(inner === x.f.id ? null : x.f.id)} aria-expanded={inner === x.f.id}>
              <Rings parts={ordered(x.parts, props.reach)} reach={props.reach} color={props.color} stuck={stuckSet(x.parts, props.reach)} size={26} />
              <span className="row-title">{x.f.title}</span>
              <span className="rgd-pct">
                개발계 {pctOf(x.parts, 1, props.reach)}% · 운영 {pctOf(x.parts, 2, props.reach)}%
              </span>
              <span className="rgd-where">{stuckText(x.parts, props.reach, props.short, now)}</span>
            </button>
            {inner === x.f.id && (
              <div className="rgd-sub">
                <Parts {...props} parts={x.parts} />
                {x.f.why.length > 0 && <Why why={x.f.why} />}
              </div>
            )}
          </Fragment>
        ))
      ) : (
        <>
          <Parts {...props} parts={c.parts} />
          {c.why.length > 0 && <Why why={c.why} />}
        </>
      )}
      <div className="rgd-foot">
        <span className="muted">대화</span>
        <span className="rgd-talk">{talk ? `「${talk.title || talk.prompt}」 ${talk.agent ? "· 에이전트가 열려 있어요" : `· ${when(talk.last, now)}에 끝남`}` : "이어진 대화가 없어요"}</span>
        <span className="grow" />
        {talk && (
          <button type="button" className="pill" onClick={() => props.p.onOpenTalk(talk, c.parts.find((i) => i.talks.includes(talk))?.root ?? c.parts[0].root)}>
            {talk.agent ? "그 대화 보기" : "대화 이어서"}
          </button>
        )}
        <button type="button" className="pill dark" onClick={() => props.setOpen(props.open === c.id ? null : c.id)}>
          Claude에게 맡기기
        </button>
      </div>
      {props.open === c.id && <AskBox {...props} id={c.id} items={c.parts} group={c.parts.length > 1 ? { title: c.title, split: c.problem === "split" } : undefined} />}
    </div>
  );
}

function Why(props: { why: string[] }) {
  return (
    <div className="rgd-why">
      <span className="muted">이은 까닭</span>
      <span>{props.why.join(" · ")}</span>
    </div>
  );
}

/** 조각마다: 저장소 · 브랜치 · 로컬─개발계─운영 어디 · 단추 */
function Parts(props: RowProps & { parts: LedgerItem[]; reach: (i: LedgerItem) => number }) {
  const stuck = stuckSet(props.parts, props.reach);
  return (
    <>
      {ordered(props.parts, props.reach).map((i) => (
        <PartRow key={i.id} {...props} i={i} bad={stuck.has(i.id)} />
      ))}
    </>
  );
}

function PartRow(pp: RowProps & { i: LedgerItem; bad: boolean; reach: (i: LedgerItem) => number }) {
  const { i, now } = pp;
  const r = pp.repo(i.repo);
  const at = pp.reach(i);
  const [pushing, setPushing] = useState<"ask" | "busy" | null>(null);
  const dev = r?.dev ?? "개발계";
  const prod = r?.prod ?? "운영";
  const where =
    i.stage === 0
      ? `커밋 안 한 파일 ${i.dirty}${i.talks[0]?.agent ? " · 에이전트가 열려 있어요" : ""}`
      : i.stage === 1
        ? `안 올린 커밋 ${i.unpushed}`
        : i.stage === 2
          ? `올림 · ${r?.dev_skip ? prod : dev}엔 아직`
          : i.stage === 3
            ? `${dev}에 ${when(i.since || i.last, now)}부터 · ${prod}엔 아직`
            : `${prod} · ${when(i.since || i.last, now)}에 나감`;
  return (
    <div className="rgd-part">
      <span className="rgd-repo">
        <span className="lg-dot" style={{ background: pp.color(i.repo) }} />
        {pp.short(i.repo)}
      </span>
      <span className="rgd-branch mono" title={i.subject}>
        {i.branch}
      </span>
      <span className="rgd-steps" aria-label={PLACES[at]}>
        {[0, 1, 2].map((pl) => (
          <Fragment key={pl}>
            {pl > 0 && <span className={`rgd-link${at >= pl ? " on" : ""}`} />}
            <span
              className={`rgd-step${at >= pl ? " on" : ""}${at === pl ? " here" : ""}${pl === 1 && r?.dev_skip ? " skip" : ""}`}
              style={{ ["--c" as string]: PLACE_COLOR[pl] }}
              title={pl === 1 && r?.dev_skip ? "이 저장소는 개발계가 없어요 (올리면 개발계로 쳐요)" : undefined}
            >
              {PLACES[pl]}
            </span>
          </Fragment>
        ))}
      </span>
      <span className={`rgd-at${pp.bad ? " bad" : ""}`}>{where}</span>
      <span className="grow" />
      {pushing === "ask" ? (
        <>
          <span className="lg-q">커밋 {i.unpushed}개를 올릴까요?</span>
          <button type="button" className="pill" onClick={() => setPushing(null)}>
            그만두기
          </button>
          <button
            type="button"
            className="pill dark"
            onClick={async () => {
              setPushing("busy");
              try {
                await pp.p.onPush(i);
              } finally {
                setPushing(null);
              }
            }}
          >
            올리기
          </button>
        </>
      ) : pushing === "busy" ? (
        <span className="lg-q">올리는 중…</span>
      ) : (
        <>
          {i.stage === 1 && i.unpushed > 0 && i.kind !== "wip" && (
            <button type="button" className="pill" onClick={() => setPushing("ask")}>
              올리기
            </button>
          )}
          {i.talks[0] && (
            <button type="button" className="pill lg-hover" onClick={() => pp.p.onOpenTalk(i.talks[0], i.root)}>
              대화
            </button>
          )}
          <button type="button" className="pill lg-hover" onClick={() => pp.p.onOpenGit(i.root)}>
            깃 그래프
          </button>
        </>
      )}
    </div>
  );
}

/** Claude에게 맡기기: 붙여 넣을 말을 고치고, 그 대화 · 새 Claude를 골라 그 탭 입력칸에 붙인다 */
/** 같이 나가야 하는 조각이 여럿인 기능: 이름과 한쪽만 운영에 나갔는지 */
type AskGroup = { title: string; split: boolean };

function AskBox(props: RowProps & { id: string; items: LedgerItem[]; group?: AskGroup }) {
  const talks = props.items.flatMap((i) => i.talks);
  // 뒤처진 일의 대화가 먼저 (그 일을 마저 해야 한다)
  const lo = [...props.items].sort((a, b) => a.stage - b.stage)[0];
  const talk = lo.talks[0] ?? talks[0];
  const [to, setTo] = useState<"talk" | "new">(talk ? "talk" : "new");
  const [text, setText] = useState(() => askText(props.items, props.group, props.repo, props.short, props.now));
  const where = props.short(lo.repo);
  return (
    <div className="lg-ask">
      <div className="lg-ask-head">
        <b>{to === "talk" && talk ? `${where} 대화에 붙여 넣을 말` : `새 Claude에 붙여 넣을 말 · ${where}`}</b>
        <span className="grow" />
        {talk && (
          <div className="set-seg sm" role="group" aria-label="붙여 넣을 곳">
            <button type="button" className={to === "talk" ? "on" : ""} onClick={() => setTo("talk")} title={talk.title || talk.prompt}>
              {talk.agent ? "그 대화" : talk.sleeper ? "그 대화 (깨워서)" : "그 대화 (이어서)"}
            </button>
            <button type="button" className={to === "new" ? "on" : ""} onClick={() => setTo("new")}>
              새 Claude
            </button>
          </div>
        )}
      </div>
      <textarea rows={Math.min(8, text.split("\n").length + 1)} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <div className="lg-ask-foot">
        <span className="muted">보내기는 그 탭에서 직접 Enter</span>
        <span className="grow" />
        <button type="button" className="pill" onClick={() => props.setOpen(null)}>
          닫기
        </button>
        <button
          type="button"
          className="pill dark"
          disabled={!text.trim()}
          onClick={() => {
            props.p.onAsk(to === "talk" && talk ? { talk } : { fresh: lo.root }, text.trim());
            props.setOpen(null);
          }}
        >
          붙여 넣고 열기
        </button>
      </div>
    </div>
  );
}

/** 붙여 넣을 말 (사람이 고쳐서 보낸다). 머지 · 배포는 하지 말라고 늘 붙인다 */
function askText(
  items: LedgerItem[],
  bundle: AskGroup | undefined,
  repo: RowProps["repo"],
  short: (k: string) => string,
  now: number,
) {
  const where = (i: LedgerItem) => {
    const r = repo(i.repo);
    const dev = r?.dev ?? "개발계";
    const prod = r?.prod ?? "운영";
    switch (i.stage) {
      case 0:
        return `${i.root}에 커밋 안 한 파일 ${i.dirty}개 (${i.branch || "브랜치 없음"})`;
      case 1:
        return `${i.branch}에 안 올린 커밋 ${i.unpushed}개`;
      case 2:
        return `${i.branch}를 올렸고 ${dev}에는 아직 없음`;
      case 3:
        return `${dev}에 있고 ${prod}에는 없음`;
      default:
        return `${prod}에 나감`;
    }
  };
  if (bundle && items.length > 1) {
    const hi = Math.max(...items.map((i) => i.stage));
    const lines = items.map((i) => `- ${short(i.repo)} · ${i.title}: ${where(i)}`);
    return [
      `「${bundle.title}」 일이 저장소마다 어긋나 있어요.`,
      ...lines,
      bundle.split ? `뒤처진 쪽도 ${STAGES[hi]}까지 맞출 수 있게 남은 일을 해 주세요.` : "남은 일을 마저 해 주세요.",
      "머지 · 배포는 하지 말고 PR까지만 올려 주세요.",
    ].join("\n");
  }
  const i = items[0];
  const r = repo(i.repo);
  const since = i.since || i.last;
  switch (i.need) {
    case "dirty":
      return `${where(i)}이 있어요. 무엇을 하던 중이었는지 보고 마무리해서 커밋해 주세요. 푸시는 하지 마세요.`;
    case "waiting":
      return `${i.branch} 브랜치(${i.title})를 올린 지 ${days(since, now)}일이 지났는데 ${r?.dev ?? "개발계"}에 안 들어갔어요. PR이 있는지 보고 남은 일을 알려 주세요. 머지는 하지 마세요.`;
    case "stale":
      return `「${i.title}」(${i.branch})이 ${r?.dev ?? "개발계"}에만 ${days(since, now)}일째 있고 ${r?.prod ?? "운영"}에 없어요. 운영에 내보낼지 정할 수 있게 바뀐 점과 남은 일을 정리해 주세요. 머지 · 배포는 하지 마세요.`;
    default:
      return `「${i.title}」: ${where(i)}. 남은 일을 알려 주세요.`;
  }
}

// ───────────── 처음 설정 (B-0 ① 저장소 고르기 → ② 찾은 규칙) ─────────────

function LedgerSetup(props: {
  roots: string[];
  again: boolean;
  onClose: () => void;
  onLater: () => void;
  onSaved: () => void;
  onAsk: (to: AskTo, text: string) => void;
}) {
  const [list, setList] = useState<LedgerCandidate[] | null>(null);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [found, setFound] = useState<LedgerFound[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folders = useMemo(() => (list ?? []).map((c) => base(c.root)), [list]);
  const teams = useTeams(folders);
  const names = teamNames(folders, teams);
  const color = (root: string) => teamColor(teams[base(root)]) ?? "var(--muted)";
  const short = (root: string) => (names.get(base(root)) ?? base(root)).replace(/팀$/, "");

  useEffect(() => {
    call<LedgerCandidate[]>("ledger_candidates", { roots: props.roots })
      .then((c) => {
        setList(c);
        setOn(new Set(c.filter((x) => x.on).map((x) => x.key)));
        // 미리보기 주소 값 ledger=found: 찾은 규칙 창까지 바로
        if (new URLSearchParams(location.search).get("ledger") === "found") setTimeout(() => document.querySelector<HTMLButtonElement>(".lg-setup .ag-go")?.click(), 50);
      })
      .catch((e) => setError(String(e)));
  }, []);

  const find = async () => {
    setBusy(true);
    setError("");
    try {
      const pick = (list ?? []).filter((c) => on.has(c.key)).map((c) => [c.key, c.root]);
      const f = await call<LedgerFound[]>("ledger_detect", { repos: pick });
      // 고른 차례 그대로 (확인할 것이 있는 저장소가 위로)
      setFound([...f].sort((a, b) => Number(a.sure) - Number(b.sure)));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lg-setup">
      <h2>어디에 올리면 배포되는지 찾을까요?</h2>
      <p className="ag-lead">개발계 · 운영에 나갔는지 보려면 저장소마다 배포 규칙이 있어야 해요. 워크플로 파일, 태그, 앱스토어를 읽어서 찾아요.</p>
      {!list ? (
        error ? (
          <p className="ag-note bad">{error}</p>
        ) : (
          <Loading text="에이전트가 일한 저장소를 찾는 중…" />
        )
      ) : !list.length ? (
        <p className="ag-note">지난 30일 동안 에이전트가 일한 git 저장소가 없어요. 프로젝트를 더하면 여기에 보여요.</p>
      ) : (
        <ul className="ag-list">
          {list.map((c) => (
            <li key={c.key}>
              <label className="ag-row lg-pick">
                <input
                  type="checkbox"
                  checked={on.has(c.key)}
                  onChange={() =>
                    setOn((s) => {
                      const n = new Set(s);
                      if (n.has(c.key)) n.delete(c.key);
                      else n.add(c.key);
                      return n;
                    })
                  }
                />
                <span className="lg-dot" style={{ background: color(c.root) }} />
                <b>{short(c.root)}</b>
                <span className="mono muted">{c.key}</span>
                <span className="grow" />
                <span className="muted">{c.talks ? `대화 ${c.talks}` : "프로젝트"}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="ag-note">지난 30일 동안 에이전트가 일한 저장소와 Skein 프로젝트예요. 나중에 장부 오른쪽 위 톱니에서 바꿀 수 있어요.</p>
      {error && list && <p className="ag-note bad">{error}</p>}
      <div className="ag-foot lg-foot">
        <button type="button" className="set-btn" onClick={props.again ? props.onClose : props.onLater}>
          {props.again ? "그만두기" : "나중에"}
        </button>
        <button type="button" className="ag-go" disabled={busy || !on.size} onClick={() => void find()}>
          {busy ? "찾는 중…" : "찾기"}
        </button>
      </div>
      {found && (
        <FoundDialog
          found={found}
          color={color}
          short={short}
          onAgain={() => void find()}
          busy={busy}
          onClose={() => setFound(null)}
          onSaved={props.onSaved}
          onAsk={props.onAsk}
        />
      )}
    </div>
  );
}

const summary = (f: LedgerFound, picks: Record<string, number>) => {
  const label = (a: LedgerAsk) => a.options[picks[`${f.key}|${a.id}`] ?? a.pick]?.label ?? "모름";
  const dev = f.asks.find((a) => a.id === "dev");
  const prod = f.asks.find((a) => a.id === "prod");
  const parts = [];
  if (dev && label(dev) !== "모름") parts.push(label(dev) === "없음" ? "개발계 없음" : `개발계 ${label(dev)}`);
  if (prod && label(prod) !== "모름") parts.push(`운영 ${label(prod)}`);
  return parts.join(" · ") || "모름";
};

function FoundDialog(props: {
  found: LedgerFound[];
  color: (root: string) => string;
  short: (root: string) => string;
  busy: boolean;
  onAgain: () => void;
  onClose: () => void;
  onSaved: () => void;
  onAsk: (to: AskTo, text: string) => void;
}) {
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [opened, setOpened] = useState<Set<string>>(() => new Set(props.found.filter((f) => !f.sure).map((f) => f.key)));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pick = (f: LedgerFound, a: LedgerAsk) => picks[`${f.key}|${a.id}`] ?? a.pick;
  const target = (f: LedgerFound, id: string): LedgerTarget => {
    const a = f.asks.find((x) => x.id === id);
    return a ? (a.options[pick(f, a)]?.target ?? { kind: "unknown" }) : { kind: "unknown" };
  };
  const save = async () => {
    const repos: LedgerRepoConfig[] = props.found.map((f) => {
      const tags = target(f, "tags");
      return {
        key: f.key,
        root: f.root,
        on: true,
        dev: target(f, "dev"),
        prod: target(f, "prod"),
        android: target(f, "android"),
        more_tags: tags.kind === "tag" ? tags.globs : [],
      };
    });
    setSaving(true);
    try {
      await call("ledger_save", { repos });
      props.onSaved();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="ag-scrim" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="ag-dialog lg-dialog" role="dialog" aria-label="배포 규칙">
        <h2>배포 규칙을 이렇게 찾았어요</h2>
        <p className="ag-lead">틀린 곳만 고치면 돼요. 「모름」으로 둔 칸은 장부에서 비워 둬요.</p>
        <div className="ag-scroll">
          <ul className="ag-list">
            {props.found.map((f) => {
              const isOpen = opened.has(f.key);
              const why = [...f.asks.map((a) => a.why).filter(Boolean), ...f.notes];
              return (
                <li key={f.key}>
                  <button
                    type="button"
                    className="ag-row lg-found"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpened((s) => {
                        const n = new Set(s);
                        if (n.has(f.key)) n.delete(f.key);
                        else n.add(f.key);
                        return n;
                      })
                    }
                  >
                    <span className="fold">{isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
                    <span className="lg-dot" style={{ background: props.color(f.root) }} />
                    <b>{props.short(f.root)}</b>
                    <span className="mono muted">{f.key.split("/")[1]}</span>
                    <span className="grow" />
                    <span className="lg-rule">{summary(f, picks)}</span>
                  </button>
                  {isOpen && (
                    <div className="ag-opts">
                      {f.asks.map((a) => (
                        <div key={a.id} className="lg-opt">
                          <span>{a.label}</span>
                          <div className="set-seg sm" role="group" aria-label={a.label}>
                            {a.options.map((o, i) => (
                              <button
                                key={o.label}
                                type="button"
                                className={pick(f, a) === i ? "on" : ""}
                                onClick={() => setPicks((p) => ({ ...p, [`${f.key}|${a.id}`]: i }))}
                              >
                                {o.label}
                              </button>
                            ))}
                          </div>
                          {a.unsure && (
                            <button
                              type="button"
                              className="set-btn sm"
                              title="새 Claude에게 이 저장소의 배포 방식을 묻는 말을 붙여 넣어요"
                              onClick={() =>
                                props.onAsk(
                                  { fresh: f.root },
                                  `이 저장소(${f.key})는 어디에 올리면 ${a.label}에 배포되나요? 워크플로 · 문서 · 최근 커밋을 보고 브랜치나 태그 이름으로 답해 주세요. 파일은 고치지 마세요.`,
                                )
                              }
                            >
                              Claude에게 묻기
                            </button>
                          )}
                        </div>
                      ))}
                      {why.length > 0 && (
                        <p className="ag-note">
                          {why.map((w, i) => (
                            <Fragment key={w}>
                              {i > 0 && <br />}
                              {i === 0 ? `근거: ${w}` : w}
                            </Fragment>
                          ))}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        {error && <p className="ag-note bad">{error}</p>}
        <div className="ag-foot lg-foot">
          <button type="button" className="set-btn" disabled={props.busy} onClick={props.onAgain}>
            {props.busy ? "찾는 중…" : "다시 찾기"}
          </button>
          <button type="button" className="ag-go" disabled={saving} onClick={() => void save()}>
            이렇게 쓸게요
          </button>
        </div>
      </div>
    </div>
  );
}
