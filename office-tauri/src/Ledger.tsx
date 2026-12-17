// 일 장부 탭 (2026-12-15, 캔버스 「Skein 일 장부 시안」의 B): 에이전트로 한 일이 어디까지 나갔는지.
// 줄마다 작업 › 커밋 › 올림 › 개발계 › 운영 노선 위의 점. 같이 나가야 하는 일(묶음)이 어긋나면 손댈 것 맨 위에.
// 처음 열면 배포 규칙 찾기 (B-0 ① 저장소 고르기 → ② 찾은 규칙 확인). 계산은 Rust `ledger.rs`, AI는 쓰지 않는다.
// 단추: Claude에게 맡기기 (그 대화 · 새 Claude 입력칸에 붙여 넣고 그 탭을 연다, 보내기는 사람이), 그 대화 이어서, 올리기, 대화 열기
import { Fragment, useEffect, useMemo, useState } from "react";
import { call, listenTo } from "./bridge";
import { ChevronDown, ChevronRight, Gear, Refresh } from "./icons";
import { Loading } from "./agents";
import { teamColor, teamNames, useTeams } from "./teams";
import type {
  Ledger,
  LedgerAsk,
  LedgerBundle,
  LedgerCandidate,
  LedgerFound,
  LedgerItem,
  LedgerRepoConfig,
  LedgerTalk,
  LedgerTarget,
} from "./types";

const STAGES = ["작업", "커밋", "올림", "개발계", "운영"];
/** 묶음 줄의 말: 그 단계에 있다 */
const PLACE = ["커밋 전", "이 맥에만 있어요", "올렸어요", "개발계에 있어요", "운영에 나갔어요"];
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

// ───────────── 장부 (B) ─────────────

type Row = { bundle: LedgerBundle; items: LedgerItem[] } | { item: LedgerItem };

function LedgerBoard(
  p: LedgerProps & { ledger: Ledger; busy: boolean; error: string; onReload: () => void; onRules: () => void },
) {
  const l = p.ledger;
  const now = l.checked_at;
  const [only, setOnly] = useState(false);
  // 미리보기 주소 값 ask=<줄 id>: 그 줄의 「Claude에게 맡기기」를 펴 둔다
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get("ask"));
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const folders = useMemo(() => l.repos.map((r) => base(r.root)), [l.repos]);
  const teams = useTeams(folders);
  const names = teamNames(folders, teams);
  const repo = (key: string) => l.repos.find((r) => r.key === key);
  const color = (key: string) => {
    const r = repo(key);
    return (r && teamColor(teams[base(r.root)])) ?? "var(--muted)";
  };
  const short = (key: string) => {
    const r = repo(key);
    return r ? (names.get(base(r.root)) ?? r.name).replace(/팀$/, "") : key;
  };

  const sections = useMemo(() => {
    const byId = new Map(l.items.map((i) => [i.id, i]));
    const inBundle = new Set(l.bundles.flatMap((b) => b.items));
    const need: Row[] = [];
    const going: Row[] = [];
    const shipped: Row[] = [];
    for (const b of l.bundles) {
      const items = b.items.map((id) => byId.get(id)!).filter(Boolean);
      const row = { bundle: b, items };
      if (b.split || items.some((i) => i.need)) need.push(row);
      else if (items.every((i) => i.stage === 4)) shipped.push(row);
      else going.push(row);
    }
    for (const i of l.items) {
      if (inBundle.has(i.id)) continue;
      (i.need ? need : i.stage === 4 ? shipped : going).push({ item: i });
    }
    return { need, going, shipped };
  }, [l]);

  const fold = (id: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const split = l.bundles.find((b) => b.split);
  const rowProps = { now, color, short, repo, open, setOpen, p };

  return (
    <div className="lg">
      <div className="lg-head">
        <b>일 장부</b>
        <span className="muted">
          저장소 {l.repos.length} · {hm(now)}에 확인
        </span>
        <span className="grow" />
        <div className="set-seg sm" role="group" aria-label="보기">
          <button type="button" className={only ? "on" : ""} onClick={() => setOnly(true)}>
            손댈 것
          </button>
          <button type="button" className={only ? "" : "on"} onClick={() => setOnly(false)}>
            전체
          </button>
        </div>
        <button type="button" className={`ib${p.busy ? " busy" : ""}`} title="다시 확인 (리모트까지)" aria-label="다시 확인" disabled={p.busy} onClick={p.onReload}>
          <Refresh size={16} />
        </button>
        <button type="button" className="ib" title="배포 규칙" aria-label="배포 규칙" onClick={p.onRules}>
          <Gear size={16} />
        </button>
      </div>
      <div className="lg-scroll">
        {split && <div className="notice bad">{splitText(split, l, short)}</div>}
        {[...l.errors, ...(p.error ? [p.error] : [])].map((e) => (
          <div key={e} className="notice">
            {e}
          </div>
        ))}
        <div className="lg-cols lg-th">
          <span />
          <div className="lg-st">
            {STAGES.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
          <span />
        </div>
        <Section title="손댈 것" rows={sections.need} folded={folded} fold={fold} {...rowProps} />
        {!only && <Section title="진행 중" rows={sections.going} folded={folded} fold={fold} {...rowProps} />}
        {!only && <Section title="오늘 운영에 나감" rows={sections.shipped} folded={folded} fold={fold} {...rowProps} />}
        {!l.items.length && <div className="stage-empty">지난 14일 동안 한 일이 없어요</div>}
      </div>
    </div>
  );
}

type RowProps = {
  now: number;
  color: (key: string) => string;
  short: (key: string) => string;
  repo: (key: string) => Ledger["repos"][number] | undefined;
  open: string | null;
  setOpen: (id: string | null) => void;
  p: LedgerProps;
};

function Section(props: RowProps & { title: string; rows: Row[]; folded: Set<string>; fold: (id: string) => void }) {
  if (!props.rows.length) return null;
  return (
    <>
      <div className="lg-sec">
        {props.title} <span className="count">{props.rows.length}</span>
      </div>
      <div className="lg-body">
        {props.rows.map((r) =>
          "bundle" in r ? (
            <Fragment key={r.bundle.id}>
              <BundleRow {...props} bundle={r.bundle} items={r.items} folded={props.folded.has(r.bundle.id)} onFold={() => props.fold(r.bundle.id)} />
              {!props.folded.has(r.bundle.id) && (
                <>
                  {props.open === r.bundle.id && <AskBox {...props} id={r.bundle.id} items={r.items} bundle={r.bundle} />}
                  {r.items.map((i) => (
                    <ItemRow key={i.id} {...props} item={i} inner want={r.bundle.split ? Math.max(...r.items.map((x) => x.stage)) : undefined} />
                  ))}
                </>
              )}
            </Fragment>
          ) : (
            <ItemRow key={r.item.id} {...props} item={r.item} />
          ),
        )}
      </div>
    </>
  );
}

/** 「등급별 프리즈 시간」 앱은 운영에 나갔는데, 서버는 아직 개발계에 있어요. */
function splitText(b: LedgerBundle, l: Ledger, short: (k: string) => string) {
  const items = b.items.map((id) => l.items.find((i) => i.id === id)!).filter(Boolean);
  const hi = Math.max(...items.map((i) => i.stage));
  const ahead = [...new Set(items.filter((i) => i.stage === hi).map((i) => short(i.repo)))];
  const behind = items.filter((i) => i.stage < hi);
  const lo = Math.min(...behind.map((i) => i.stage));
  const late = [...new Set(behind.map((i) => short(i.repo)))];
  return `「${b.title}」 ${eun(ahead.join(" · "))} ${STAGES[hi]}에 나갔는데, ${eun(late.join(" · "))} 아직 ${STAGES[lo]}에 있어요.`;
}

function BundleRow(props: RowProps & { bundle: LedgerBundle; items: LedgerItem[]; folded: boolean; onFold: () => void }) {
  const { bundle: b, items } = props;
  const hi = Math.max(...items.map((i) => i.stage));
  const need = b.split || items.some((i) => i.need);
  const names = (list: LedgerItem[]) => [...new Set(list.map((i) => props.short(i.repo)))].join(" · ");
  const same = items.every((i) => i.stage === items[0].stage);
  const msg = b.split
    ? `${names(items.filter((i) => i.stage === hi))}만 ${STAGES[hi]}에 있어요`
    : same
      ? `${items.length === 2 ? "둘 다" : "모두"} ${PLACE[items[0].stage]}`
      : [...new Set(items.map((i) => i.stage))]
          .sort((a, b) => a - b)
          .map((st) => `${names(items.filter((i) => i.stage === st))} ${STAGES[st]}`)
          .join(" · ");
  // 다 안 올렸으면 한 번에 올린다
  const allUnpushed = items.every((i) => i.stage === 1 && i.unpushed > 0 && i.kind !== "wip");
  const [pushing, setPushing] = useState<"ask" | "busy" | null>(null);
  const repos = [...new Set(items.map((i) => i.repo))];
  return (
    <div className="lg-cols lg-grp" title={b.why.join("\n")}>
      <button type="button" className="lg-name lg-fold" onClick={props.onFold} aria-expanded={!props.folded}>
        <span className="fold">{props.folded ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</span>
        <span className="lg-dots">
          {repos.slice(0, 4).map((r) => (
            <span key={r} className="lg-dot sm" style={{ background: props.color(r) }} />
          ))}
        </span>
        <b>{b.title}</b>
        <span className="count">{items.length}</span>
      </button>
      <span className={`lg-msg${need ? " bad" : ""}`}>{msg}</span>
      <div className="lg-act">
        {pushing === "ask" ? (
          <>
            <button type="button" className="pill" onClick={() => setPushing(null)}>
              그만두기
            </button>
            <button
              type="button"
              className="pill dark"
              onClick={async () => {
                setPushing("busy");
                for (const i of items) await props.p.onPush(i);
                setPushing(null);
              }}
            >
              {items.length}곳 올리기
            </button>
          </>
        ) : pushing === "busy" ? (
          <span className="lg-q">올리는 중…</span>
        ) : allUnpushed ? (
          <button type="button" className="pill" onClick={() => setPushing("ask")} title={items.map((i) => `${props.short(i.repo)} ${i.branch} · 커밋 ${i.unpushed}`).join("\n")}>
            {items.length === 2 ? "두 곳 다 올리기" : "모두 올리기"}
          </button>
        ) : (
          need && (
            <button type="button" className="pill dark" onClick={() => props.setOpen(props.open === b.id ? null : b.id)}>
              Claude에게 맡기기
            </button>
          )
        )}
      </div>
    </div>
  );
}

function ItemRow(props: RowProps & { item: LedgerItem; inner?: boolean; want?: number }) {
  const { item: i, now } = props;
  const r = props.repo(i.repo);
  const talk = i.talks[0];
  const [pushing, setPushing] = useState<"ask" | "busy" | null>(null);
  const sub = [props.short(i.repo), detail(i, r, talk, now)].filter(Boolean).join(" · ");
  const want = props.want !== undefined && props.want > i.stage ? props.want : undefined;
  const act = (() => {
    if (pushing === "ask")
      return (
        <>
          <span className="lg-q">
            {i.branch}의 커밋 {i.unpushed}개를 올릴까요?
          </span>
          <button type="button" className="pill" onClick={() => setPushing(null)}>
            그만두기
          </button>
          <button
            type="button"
            className="pill dark"
            onClick={async () => {
              setPushing("busy");
              try {
                await props.p.onPush(i);
              } finally {
                setPushing(null);
              }
            }}
          >
            올리기
          </button>
        </>
      );
    if (pushing === "busy") return <span className="lg-q">올리는 중…</span>;
    if (i.need === "unpushed" || (i.stage === 1 && i.unpushed > 0))
      return (
        <button type="button" className={`pill${i.need ? "" : " lg-hover"}`} onClick={() => setPushing("ask")}>
          올리기
        </button>
      );
    if (i.need)
      return (
        <>
          {i.need === "dirty" && talk && (
            <button type="button" className="pill lg-hover" onClick={() => props.p.onOpenTalk(talk, i.root)}>
              그 대화 이어서
            </button>
          )}
          <button type="button" className="pill" onClick={() => props.setOpen(props.open === i.id ? null : i.id)}>
            Claude에게 맡기기
          </button>
        </>
      );
    return (
      <>
        {talk && (
          <button type="button" className="pill lg-hover" onClick={() => props.p.onOpenTalk(talk, i.root)}>
            대화 열기
          </button>
        )}
        <button type="button" className="pill lg-hover" onClick={() => props.p.onOpenGit(i.root)}>
          깃 그래프
        </button>
      </>
    );
  })();
  return (
    <>
      <div className="lg-cols lg-row" title={[i.subject, talk?.title && `대화: ${talk.title}`].filter(Boolean).join("\n")}>
        <div className={`lg-name${props.inner ? " in" : ""}`}>
          <span className="lg-dot" style={{ background: props.color(i.repo) }} />
          <div className="row-main">
            <span className="row-title">{i.title}</span>
            <span className="row-sub">{sub}</span>
          </div>
        </div>
        <Rail at={i.stage} want={want} color={props.color(i.repo)} skipDev={!!r?.dev_skip} />
        <div className="lg-act">{act}</div>
      </div>
      {props.open === i.id && <AskBox {...props} id={i.id} items={[i]} />}
    </>
  );
}

/** 줄 아래 한 줄: 어디에 무엇이 남았는지 */
function detail(i: LedgerItem, r: Ledger["repos"][number] | undefined, talk: LedgerTalk | undefined, now: number) {
  const dev = r?.dev ?? "개발계";
  const prod = r?.prod ?? "운영";
  const since = i.since || i.last;
  switch (i.stage) {
    case 0: {
      const t = talk?.agent ? "에이전트가 열려 있어요" : talk ? `대화는 ${when(talk.last, now)}에 끝남` : "";
      return [i.branch, `커밋 안 한 파일 ${i.dirty}`, t].filter(Boolean).join(" · ");
    }
    case 1:
      return `${i.branch} · 안 올린 커밋 ${i.unpushed}`;
    case 2:
      return r?.dev && !r.dev_skip ? `${i.branch} · ${dev} 전 · ${days(since, now)}일째` : `${i.branch} · 커밋 ${i.commits}`;
    case 3:
      return i.missing_prod != null
        ? `${dev}에 커밋 ${i.commits} · ${prod}에 없음 · ${days(since, now)}일째`
        : `${dev}에 있음 · ${when(i.last, now)}`;
    default:
      return `${prod}${i.since ? ` · ${when(i.since, now)}` : ""}`;
  }
}

function Rail(props: { at: number; want?: number; color: string; skipDev: boolean }) {
  const x = (i: number) => `${10 + i * 20}%`;
  return (
    <div className="lg-rail" aria-label={`${STAGES[props.at]}${props.want !== undefined ? ` (${STAGES[props.want]}까지 가야 해요)` : ""}`}>
      <div className="tr" />
      {STAGES.map((s, i) => (
        <span key={s} className={`stn${props.skipDev && i === 3 ? " skip" : ""}`} style={{ left: x(i) }} />
      ))}
      {props.at > 0 && <div className="pg" style={{ width: `${props.at * 20}%`, background: props.color }} />}
      {props.want !== undefined && (
        <>
          <div className="gap" style={{ left: x(props.at), width: `${(props.want - props.at) * 20}%` }} />
          <span className="want" style={{ left: x(props.want) }} />
        </>
      )}
      <span className="nd" style={{ left: x(props.at), background: props.color }} />
    </div>
  );
}

/** Claude에게 맡기기: 붙여 넣을 말을 고치고, 그 대화 · 새 Claude를 골라 그 탭 입력칸에 붙인다 */
function AskBox(props: RowProps & { id: string; items: LedgerItem[]; bundle?: LedgerBundle }) {
  const talks = props.items.flatMap((i) => i.talks);
  // 뒤처진 일의 대화가 먼저 (그 일을 마저 해야 한다)
  const lo = [...props.items].sort((a, b) => a.stage - b.stage)[0];
  const talk = lo.talks[0] ?? talks[0];
  const [to, setTo] = useState<"talk" | "new">(talk ? "talk" : "new");
  const [text, setText] = useState(() => askText(props.items, props.bundle, props.repo, props.short, props.now));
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
  bundle: LedgerBundle | undefined,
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
