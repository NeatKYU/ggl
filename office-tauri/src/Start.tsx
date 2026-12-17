// 빈 화면(고른 탭이 없을 때 가운데)의 시작 화면: 최근 폴더에서 바로 시작하기 + 쓴 토큰 통계.
// 캔버스 「Skein 시안 모음」 › 빈 화면 통계의 A-3 (2026-12-17 「a-2로 하는데 c처럼 토큰 얼마나 썼는지 크게」 →
// 「8.8억 오른쪽에 잔디도 좀 넣어줘 작게」 → 「적용해줘」). 숫자는 Rust `usage.rs`가 대화 기록에서 센다 (세는 법은 그 파일 맨 위).
import { useEffect, useState } from "react";
import { Loading } from "./agents";
import { menuAgents, useCatalog } from "./agentKinds";
import { call } from "./bridge";
import { Folder } from "./icons";
import { useSettings } from "./settings";
import { keyOf, label } from "./shortcuts";

export type Key = "today" | "week" | "d30" | "all";
export type Period = {
  key: Key;
  tokens: number;
  cost: number;
  agents: number;
  codex: number;
  peak: number;
  record: boolean;
  work_ms: number;
  /** 첫 막대의 날 (로컬 날 번호: 1970-01-01 = 0) */
  start: number;
  bars: number[];
};
export type Usage = {
  today: number;
  hour: number;
  first: number;
  periods: Period[];
  grass_from: number;
  /** grass_from부터 오늘까지 날마다 [토큰, 에이전트] */
  days: [number, number][];
};
export type RecentFolder = { name: string; path: string; short: string };

const TABS: [Key, string][] = [
  ["today", "오늘"],
  ["week", "이번 주"],
  ["d30", "30일"],
  ["all", "전체"],
];
/** 기간을 바꾸면 남긴다 (탭을 열었다 닫아도 그 기간으로) */
const PERIOD_KEY = "ggl.startPeriod";
/** 보이는 동안 이만큼마다 새로 센다 (Rust는 새로 붙은 기록만 읽는다: 2026-12-17 이 맥 기록 2,300개에 0.1~0.2초).
 * 화면이 다시 보이거나 창이 앞으로 오면 1분 지난 것은 바로 */
const EVERY_MS = 5 * 60_000;
const GRASS_WEEKS = 21;

// ── 날짜 · 숫자 글 ──
const WD = "일월화수목금토";
const DAY_MS = 86_400_000;
const utc = (day: number) => new Date(day * DAY_MS);
const md = (day: number) => `${utc(day).getUTCMonth() + 1}월 ${utc(day).getUTCDate()}일`;
const wd = (day: number) => WD[utc(day).getUTCDay()];
const slash = (day: number) => `${utc(day).getUTCMonth() + 1}/${utc(day).getUTCDate()}`;
/** 월요일 = 0 */
const weekday = (day: number) => (utc(day).getUTCDay() + 6) % 7;

/** 토큰 수: 8.8억 · 157억 · 7,811만 */
export function ko(v: number): string {
  if (v >= 1e8) {
    const x = v / 1e8;
    return x < 100 ? `${x.toFixed(1).replace(/\.0$/, "")}억` : `${Math.round(x).toLocaleString()}억`;
  }
  if (v >= 1e4) return `${Math.round(v / 1e4).toLocaleString()}만`;
  return Math.round(v).toLocaleString();
}

function hours(ms: number): string {
  const h = ms / 3_600_000;
  return h < 1 ? `${Math.round(h * 60)}분` : `${Math.round(h).toLocaleString()}시간`;
}

/** 막대 높이의 기준: 가장 큰 값보다 조금 큰 눈금 (시안과 같은 높이) */
function niceTop(max: number): number {
  if (max <= 0) return 1;
  const raw = max / 3;
  const mag = 10 ** (String(Math.floor(raw)).length - 1);
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? 10 * mag;
  return step * (Math.floor(max / step) + 1);
}

/** 잔디 칸 단계: 가장 많은 날의 1/4씩 */
function level(v: number, max: number): number {
  if (v <= 0 || max <= 0) return 0;
  const f = v / max;
  return f < 0.25 ? 1 : f < 0.5 ? 2 : f < 0.75 ? 3 : 4;
}

/** 기간 머리: 제목 · 날짜 범위 · 큰 숫자 아래 글 · 막대 단위 */
function heading(p: Period, u: Usage): { title: string; range: string; label: string; unit: string } {
  const t = u.today;
  switch (p.key) {
    case "today":
      return { title: "오늘", range: `${md(t)} ${wd(t)}요일`, label: "오늘 쓴 토큰", unit: "시간마다" };
    case "week": {
      const mon = p.start;
      const end = mon === t ? "" : utc(mon).getUTCMonth() === utc(t).getUTCMonth() ? ` – ${utc(t).getUTCDate()}일` : ` – ${md(t)}`;
      return { title: "이번 주", range: `${md(mon)}${end}`, label: "이번 주에 쓴 토큰", unit: "날마다" };
    }
    case "d30":
      return { title: "지난 30일", range: `${md(t - 29)} – ${md(t)}`, label: "지난 30일 동안 쓴 토큰", unit: "날마다" };
    case "all":
      return { title: "처음부터", range: `${md(u.first)}부터 ${t - u.first + 1}일`, label: `${md(u.first)}부터 쓴 토큰`, unit: "주마다" };
  }
}

type Bar = { h: number; now: boolean; future: boolean; tip: string; lab: string };

function barsOf(p: Period, u: Usage): { bars: Bar[]; max: string } {
  const top = niceTop(Math.max(0, ...p.bars));
  const name = (i: number) => {
    const day = p.start + (p.key === "all" ? 7 * i : i);
    if (p.key === "today") return { tip: `${i}시`, lab: i % 3 === 0 ? `${i}시` : "", max: `${i}시` };
    if (p.key === "week") return { tip: `${md(day)} ${wd(day)}`, lab: wd(day), max: `${wd(day)}요일` };
    if (p.key === "d30") return { tip: md(day), lab: i === 0 || i % 5 === 4 ? slash(day) : "", max: md(day) };
    // 주가 많아지면 (반년 넘게) 글이 겹치지 않게 띄엄띄엄
    return { tip: `${md(day)} 주`, lab: i % Math.max(4, Math.ceil(p.bars.length / 6)) === 0 ? slash(day) : "", max: `${md(day)} 주` };
  };
  const nowAt = p.key === "today" ? u.hour : p.key === "week" ? u.today - p.start : p.bars.length - 1;
  const bars = p.bars.map((v, i) => {
    const future = i > nowAt;
    const n = name(i);
    return {
      h: future ? 0 : v > 0 ? Math.max((v / top) * 100, 0.6) : 0,
      now: i === nowAt,
      future,
      tip: `${n.tip} · ${future ? "아직" : ko(v)}`,
      lab: n.lab,
    };
  });
  const best = p.bars.reduce((b, v, i) => (v > p.bars[b] ? i : b), 0);
  return { bars, max: p.bars[best] > 0 ? `가장 많을 때 ${name(best).max} · ${ko(p.bars[best])}` : "" };
}

function Grass({ u }: { u: Usage }) {
  const top = Math.max(0, ...u.days.map((d) => d[0]));
  // 첫 기록 앞 날은 빈칸 (오늘 처음이거나 기록이 없으면 칸만 깐다: 한 칸만 떠 있으면 고장 난 것처럼 보여서)
  const fresh = u.first >= u.today;
  const from = fresh ? u.grass_from : Math.max(u.first, u.grass_from);
  const worked = u.days.filter((d, i) => d[0] > 0 && u.grass_from + i >= from).length;
  const cells = [];
  for (let i = 0; i < GRASS_WEEKS * 7; i++) {
    const day = u.grass_from + i;
    const [tok, agents] = u.days[i] ?? [0, 0];
    const off = day < from || day > u.today;
    const cls = `st-cell l${off ? 0 : level(tok, top)}${off ? " off" : ""}${day === u.today ? " today" : ""}`;
    const title = off ? undefined : `${md(day)} ${wd(day)} · ${tok > 0 ? `${ko(tok)} · 에이전트 ${agents}명` : "쉼"}`;
    cells.push(<i key={day} className={cls} title={title} />);
  }
  return (
    <div className="st-grass">
      <div className="st-cells" role="img" aria-label="날마다 쓴 토큰">
        {cells}
      </div>
      <span className="st-note">{worked ? `${md(fresh ? u.today : from)}부터 · 일한 날 ${worked}일` : "아직 쓴 토큰이 없어요"}</span>
    </div>
  );
}

function Stats({ u, period, onPeriod }: { u: Usage; period: Key; onPeriod: (k: Key) => void }) {
  const p = u.periods.find((x) => x.key === period) ?? u.periods[0];
  const h = heading(p, u);
  const { bars, max } = barsOf(p, u);
  const claudeOnly = "Claude 토큰을 모델 값으로 어림했어요 (Codex는 빼고)";
  return (
    <>
      <div className="st-head">
        <b>{h.title}</b>
        <span className="st-range">{h.range}</span>
        <span className="grow" />
        <span className="set-seg sm" role="radiogroup" aria-label="기간">
          {TABS.map(([k, text]) => (
            <button key={k} type="button" role="radio" aria-checked={k === period} className={k === period ? "on" : ""} onClick={() => onPeriod(k)}>
              {text}
            </button>
          ))}
        </span>
      </div>
      <div className="st-hero">
        <div className="st-big">
          <b>{ko(p.tokens)}</b>
          <span>{h.label}</span>
        </div>
        <Grass u={u} />
      </div>
      <div className="st-kpis">
        <div className="st-kp" title={p.codex ? `Claude ${p.agents - p.codex} · Codex ${p.codex}` : undefined}>
          <span>돌린 에이전트</span>
          <b>{p.agents.toLocaleString()}명</b>
        </div>
        <div className="st-kp" title="여러 에이전트가 한꺼번에 일한 가장 많은 수">
          <span>동시에 최고</span>
          <b>
            {p.peak}명{p.record && <em className="st-new">새 기록</em>}
          </b>
        </div>
        <div className="st-kp" title="에이전트마다 일을 받아 끝낼 때까지 걸린 시간을 더했어요 (여럿이 같이 일하면 그만큼 더해요)">
          <span>일한 시간</span>
          <b>{hours(p.work_ms)}</b>
        </div>
        <div className="st-kp" title={claudeOnly}>
          <span>API로 샀다면</span>
          <b>${Math.round(p.cost).toLocaleString("en-US")}</b>
        </div>
      </div>
      <div className="st-chart">
        <div className="st-chart-head">
          <span>토큰 · {h.unit}</span>
          <span className="grow" />
          <span>{max}</span>
        </div>
        <div className="st-bars">
          {bars.map((b, i) => (
            <div key={i} className={`st-slot${b.now ? " now" : ""}${b.future ? " future" : ""}`} title={b.tip}>
              <i style={{ height: `${b.h}%` }} />
            </div>
          ))}
        </div>
        <div className="st-labels">
          {bars.map((b, i) => (
            <span key={i}>{b.lab}</span>
          ))}
        </div>
      </div>
    </>
  );
}

/** 고른 탭이 없을 때 가운데. `onStart`는 그 폴더에서 에이전트를 띄운다 */
export function Start(props: {
  onStart: (cwd: string, agent: string) => void;
  onPickFolder: (agent: string) => void;
  onGithub: (agent: string) => void;
}) {
  const settings = useSettings();
  const catalog = useCatalog();
  // + 메뉴의 첫 에이전트 (보통 Claude)
  const first = menuAgents(settings, catalog).find((a) => a.installed !== false) ?? { id: "claude", name: "Claude" };
  const newKey = keyOf("newTab");
  const [folders, setFolders] = useState<RecentFolder[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // 세는 데 3초 넘게 걸리면 (처음 한 번) 까닭을 적는다
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (usage) return;
    const t = window.setTimeout(() => setSlow(true), 3000);
    return () => window.clearTimeout(t);
  }, [usage]);
  const [period, setPeriod] = useState<Key>(() => {
    // 미리보기 주소 값 period=today|week|d30|all이 먼저
    const k = new URLSearchParams(location.search).get("period") ?? localStorage.getItem(PERIOD_KEY);
    return TABS.some(([t]) => t === k) ? (k as Key) : "today";
  });
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      call<RecentFolder[]>("usage_folders")
        .then((f) => alive && setFolders(f))
        .catch(() => alive && setFolders([]));
      call<Usage>("usage_get", { maxAge: 60 })
        .then((u) => {
          if (!alive) return;
          setUsage(u);
          setFailed(null);
        })
        .catch((e) => alive && setFailed(String(e)));
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);
  const pickPeriod = (k: Key) => {
    setPeriod(k);
    localStorage.setItem(PERIOD_KEY, k);
  };
  return (
    <div className="start">
      <div className="st-col">
        <section className="st-folders" aria-label="폴더에서 시작하기">
          <div>
            <b className="st-title">어느 프로젝트에서 시작할까요?</b>
            <span className="st-sub">
              {folders && folders.length === 0
                ? "아직 Claude가 일한 폴더가 없어요. 폴더를 고르면 그 폴더에서 시작해요"
                : "최근 30일 동안 Claude가 일한 폴더예요. 누르면 그 폴더에서 바로 시작해요"}
            </span>
          </div>
          {folders && folders.length > 0 && (
            <ul className="ag-list">
              {folders.map((f) => (
                <li key={f.path}>
                  <div className="ag-row st-row" title={f.path} onClick={() => props.onStart(f.path, first.id)}>
                    <span className="st-ficon">
                      <Folder size={16} />
                    </span>
                    <span className="ag-name">
                      <b>{f.name}</b>
                      <code>{f.short}</code>
                    </span>
                    <button
                      type="button"
                      className="pill"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onStart(f.path, first.id);
                      }}
                    >
                      새 {first.name}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="st-actions">
            <button type="button" className="pill" onClick={() => props.onPickFolder(first.id)}>
              다른 폴더 고르기…
            </button>
            <button type="button" className="pill" onClick={() => props.onGithub(first.id)}>
              GitHub에서 받기…
            </button>
            <span className="grow" />
            {newKey && <span className="st-hint">새 에이전트 {label(newKey)}</span>}
          </div>
        </section>
        <section className="st-stats" aria-label="쓴 토큰과 에이전트 통계">
          {usage && usage.periods.length ? (
            <Stats u={usage} period={period} onPeriod={pickPeriod} />
          ) : failed ? (
            <span className="st-wait">통계를 못 셌어요: {failed}</span>
          ) : (
            <span className="st-wait">
              <Loading text="대화 기록에서 세는 중…" />
              {slow && <small>처음 한 번은 대화 기록을 다 읽어서 조금 걸려요. 그 뒤로는 새로 붙은 것만 읽어요</small>}
            </span>
          )}
        </section>
      </div>
    </div>
  );
}
