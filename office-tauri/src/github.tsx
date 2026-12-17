// 프로젝트 추가 창 (2026-12-14 「파일 추가 시 github 레포지토리 연동 하는 기능」, 같은 날 「context menu처럼 말고 모달에서 선택」).
// 아이콘 줄 + 를 누르면 창: 이 맥에서 폴더 고르기 / GitHub에서 가져오기 + 아래에 GitHub 연결 칸(로그인·계정 바꾸기).
// GitHub를 고르면 같은 창이 저장소 목록이 된다: 내 저장소 목록(gh 로그인, Rust github.rs)을 찾거나 주소·owner/이름을 넣어 고르고,
// 받을 곳 아래 저장소 이름 폴더로 git clone 한 뒤 App이 프로젝트로 더한다.
import { useEffect, useMemo, useRef, useState } from "react";
import { ago, Loading } from "./agents";
import { call, listenTo } from "./bridge";
import { GithubMark } from "./brandIcons";
import { fuzzy } from "./fuzzy";
import { ChevronDown, ChevronLeft, Close, Folder, Lock, Spinner } from "./icons";

type Repo = { full: string; desc: string | null; private: boolean; fork: boolean; archived: boolean; pushed: string | null; url: string };
type Repos = { repos: Repo[]; problem: string | null };
type Target = { url: string; name: string };
type Progress = { label: string; pct: number | null };
export type GhAccount = { user: string; active: boolean; ok: boolean; scopes: string[] };
export type GhStatus = { installed: boolean; accounts: GhAccount[]; git: boolean; problem: string | null };
type LoginCode = { code: string; url: string };

/** gh 상태 (설정 → GitHub, 받기 창의 계정 이름). 계정이 바뀌면 `reload` */
export function useGithubStatus() {
  const [st, setSt] = useState<GhStatus | null>(null);
  const reload = () =>
    call<GhStatus>("github_status")
      .then(setSt)
      .catch((e) => setSt({ installed: true, accounts: [], git: false, problem: String(e) }));
  useEffect(() => void reload(), []);
  return { st, reload };
}
type GhState = ReturnType<typeof useGithubStatus>;

/** 계정을 바꾸거나 더하면 지난 저장소 목록은 버린다 (다른 계정의 것이라). 읽던 것도 버린다 */
export function forgetRepos() {
  lastRepos = null;
  reading = null;
  generation++;
}

/** 저장소 목록 읽기. 읽는 동안 또 부르면 같은 것을 기다린다 (고르기 창이 미리 읽어 둔 것을 GitHub 목록이 이어 받는다) */
let reading: Promise<Repos> | null = null;
/** 계정이 바뀐 횟수: 바뀌기 전에 시작한 읽기는 남기지 않는다 */
let generation = 0;
function fetchRepos(): Promise<Repos> {
  if (reading) return reading;
  const gen = generation;
  const p: Promise<Repos> = call<Repos>("github_repos")
    .then((r) => {
      if (gen !== generation) return r;
      // 새로 읽다 실패했으면 (네트워크) 지난 목록을 그대로 둔다
      if (!(r.problem && lastRepos?.repos.length)) lastRepos = r;
      return lastRepos ?? r;
    })
    .finally(() => {
      if (reading === p) reading = null;
    });
  reading = p;
  return p;
}

const clean = (e: unknown) => String(e).replace(/^Error: /, "");

/**
 * GitHub 로그인 칸 (2026-12-14 「3번 추천대로」: Skein은 토큰을 갖지 않고 gh에 맡긴다).
 * 띄우자마자 `gh auth login --web`을 부르고, gh가 받은 일회용 코드를 크게 보인다. 「코드 복사하고 브라우저 열기」를 누르고
 * GitHub 쪽에서 승인하면 gh가 키체인에 로그인을 남기고 끝난다 → `onDone(계정)`. 칸을 닫으면(그만두기·화면을 떠남) 기다리던 gh를 끈다
 */
export function GithubLogin(props: { onDone: (user: string) => void; onClose: () => void }) {
  const [code, setCode] = useState<LoginCode | null>(null);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const done = useRef(props.onDone);
  done.current = props.onDone;
  useEffect(() => {
    let running = true;
    setCode(null);
    setOpened(false);
    setError(null);
    const off = listenTo<LoginCode>("gh-login-code", setCode);
    call<string>("github_login")
      .then((user) => {
        running = false;
        done.current(user);
      })
      .catch((e) => {
        running = false;
        const text = String(e).replace(/^Error: /, "");
        if (text !== "그만뒀어요") setError(text);
      });
    return () => {
      void off.then((f) => f());
      if (running) void call("github_login_cancel");
    };
  }, [round]);
  const open = () => {
    if (!code) return;
    navigator.clipboard.writeText(code.code).catch(() => {});
    void call("open_url", { url: code.url });
    setOpened(true);
  };
  return (
    <div className="gh-login" aria-live="polite">
      {error ? (
        <>
          <p className="gh-err">{error}</p>
          <span className="confirm-btns">
            <button type="button" className="pill dark" onClick={() => setRound((r) => r + 1)}>
              다시 해 보기
            </button>
            <button type="button" className="pill" onClick={props.onClose}>
              닫기
            </button>
          </span>
        </>
      ) : !code ? (
        <Loading text="GitHub에서 일회용 코드를 받는 중…" />
      ) : (
        <>
          <span>브라우저에서 이 코드를 넣고 승인해 주세요</span>
          <code className="gh-code">{code.code}</code>
          <span className="confirm-btns">
            <button type="button" className={`pill${opened ? "" : " dark"}`} onClick={open}>
              {opened ? "다시 열기" : "코드 복사하고 브라우저 열기"}
            </button>
            <button type="button" className="pill" onClick={props.onClose}>
              그만두기
            </button>
          </span>
          {opened && (
            <small className="gh-wait">
              <Spinner size={12} /> 승인하면 저절로 연결돼요 (코드는 복사해 뒀어요)
            </small>
          )}
        </>
      )}
    </div>
  );
}

/**
 * GitHub 연결 칸 (2026-12-14 「바로 연동하는것도 모달에 있으면 좋겠고」): 프로젝트 추가 창 아래, GitHub 목록에서는 계정 이름을 누르거나
 * 연결이 안 돼 있으면 위에. 지금 계정, 다른 계정으로 바꾸기, 로그인(계정 더하기)을 그 자리에서 한다.
 * 설정 → GitHub의 줄임판이다 (「git도 이 계정으로」는 설정에만)
 */
function GithubConnect(props: { gh: GhState; onChanged: () => void }) {
  const { st, reload } = props.gh;
  const [logging, setLogging] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const changed = (text: string) => {
    forgetRepos();
    setNote({ text });
    void reload();
    props.onChanged();
  };
  const use = (user: string) => {
    setSwitching(user);
    setNote(null);
    call("github_switch", { user })
      .then(() => changed(`${user} 계정으로 바꿨어요`))
      .catch((e) => setNote({ text: clean(e), bad: true }))
      .finally(() => setSwitching(null));
  };
  const login = () => {
    setNote(null);
    setLogging(true);
  };
  if (!st)
    return (
      <section className="ap-gh">
        <Loading text="GitHub 연결을 보는 중…" />
      </section>
    );
  const active = st.accounts.find((a) => a.active) ?? null;
  const others = st.accounts.filter((a) => !a.active);
  let state: React.ReactNode;
  let desc: string | null = null;
  let action: React.ReactNode = null;
  if (!st.installed) {
    state = "GitHub CLI(gh)가 없어요";
    desc = "터미널에서 brew install gh 로 깔면 여기서 바로 연결해요. 주소로 받기는 gh 없이도 돼요";
    action = (
      <>
        <button
          type="button"
          className="pill"
          onClick={() =>
            void navigator.clipboard
              .writeText("brew install gh")
              .then(() => setNote({ text: "brew install gh 를 복사했어요. 터미널에 붙여 넣고, 다 깔리면 「다시 보기」를 눌러 주세요" }))
          }
        >
          명령 복사
        </button>
        <button type="button" className="pill" onClick={() => void reload()}>
          다시 보기
        </button>
      </>
    );
  } else if (!active) {
    state = "GitHub에 연결 안 됨";
    desc = st.problem ?? "연결하면 내 저장소 목록이 보여요. 브라우저에서 코드 하나만 넣으면 돼요";
    action = !logging && (
      <button type="button" className="pill dark" onClick={login}>
        <GithubMark size={13} /> GitHub로 로그인
      </button>
    );
  } else {
    state = (
      <>
        <span className={`set-dot ${active.ok ? "good" : "bad"}`} />
        <b>{active.user}</b>
        {active.ok ? "계정으로 연결됨" : "로그인이 만료됐어요"}
      </>
    );
    desc =
      [
        active.ok && !active.scopes.includes("repo") && "비공개 저장소 권한(repo)이 없어요",
        active.ok && !active.scopes.includes("read:org") && "조직 저장소가 안 보일 수 있어요 (read:org 없음)",
      ]
        .filter(Boolean)
        .join(" · ") || null;
    action = !logging && (
      <button type="button" className={`pill${active.ok ? "" : " dark"}`} onClick={login} title="브라우저에서 다른 GitHub 계정으로 승인하면 더해져요">
        {active.ok ? "계정 추가" : "다시 로그인"}
      </button>
    );
  }
  return (
    <section className="ap-gh" aria-label="GitHub 연결">
      <div className="ap-gh-head">
        <GithubMark size={16} />
        <span className="ap-gh-state">{state}</span>
        <span className="grow" />
        {action}
      </div>
      {desc && !logging && <p className="ap-gh-desc">{desc}</p>}
      {others.length > 0 && (
        <ul className="ap-accts">
          {others.map((a) => (
            <li key={a.user}>
              <b>{a.user}</b>
              <small>{a.ok ? "로그인돼 있는 다른 계정" : "로그인 만료"}</small>
              <span className="grow" />
              {a.ok && (
                <button type="button" className="pill" disabled={!!switching} onClick={() => use(a.user)}>
                  {switching === a.user ? "바꾸는 중…" : "이 계정 쓰기"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {logging && (
        <GithubLogin
          onDone={(user) => {
            setLogging(false);
            changed(`${user} 계정을 연결했어요`);
          }}
          onClose={() => setLogging(false)}
        />
      )}
      {note && <p className={`ap-gh-note${note.bad ? " bad" : ""}`}>{note.text}</p>}
    </section>
  );
}

/**
 * 프로젝트 추가 창 (2026-12-14 「context menu처럼 말고 모달에서 어떤걸로 할지 선택하게」): 아이콘 줄 + 로 뜬다.
 * 처음엔 고르기(이 맥의 폴더 / GitHub) + GitHub 연결 칸, GitHub를 고르면 같은 자리에서 저장소 목록으로 바뀌고 ‹ 로 돌아온다.
 * 설정 → 프로젝트의 「GitHub에서…」는 목록부터 연다 (step = "github")
 */
export function AddProjectDialog(props: {
  step: "choose" | "github";
  /** 처음 찾기 칸에 넣을 글 (미리보기 주소 값 github=) */
  initial?: string;
  projects: string[];
  /** 이 맥에서 폴더 고르기 (창은 App이 닫는다) */
  onFolder: () => void;
  onCloned: (root: string, existed: boolean) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(props.step);
  const gh = useGithubStatus();
  const connected = !!gh.st?.accounts.some((a) => a.active && a.ok);
  // GitHub를 고르면 목록이 바로 보이게, 연결돼 있으면 고르기 동안 미리 읽어 둔다 (gh api 한 번)
  useEffect(() => {
    if (connected) fetchRepos().catch(() => {});
  }, [connected]);
  if (step === "github")
    return (
      <GithubDialog
        gh={gh}
        initial={props.initial}
        projects={props.projects}
        onCloned={props.onCloned}
        onBack={() => setStep("choose")}
        onClose={props.onClose}
      />
    );
  return <ChooseSource gh={gh} onFolder={props.onFolder} onGithub={() => setStep("github")} onClose={props.onClose} />;
}

/** 고르기: 이 맥의 폴더 / GitHub 두 칸 (←→로 옮기고 Enter), 아래에 GitHub 연결 칸 */
function ChooseSource(props: { gh: GhState; onFolder: () => void; onGithub: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const move = (e: React.KeyboardEvent) => {
    const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
    if (!back && e.key !== "ArrowRight" && e.key !== "ArrowDown") return;
    const bs = [...(box.current?.querySelectorAll<HTMLButtonElement>(".ap-choice") ?? [])];
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    bs[(i + (back ? bs.length - 1 : 1)) % bs.length].focus();
  };
  return (
    <div className="qo-back" onMouseDown={props.onClose}>
      <div
        className="qo ap"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && props.onClose()}
      >
        <header className="ap-head">
          <h2 id="ap-title">프로젝트 추가</h2>
          <button type="button" className="ib" aria-label="닫기" title="닫기 (Esc)" onClick={props.onClose}>
            <Close size={16} />
          </button>
        </header>
        <div className="ap-choices" ref={box} onKeyDown={move}>
          <button type="button" className="ap-choice" autoFocus onClick={props.onFolder}>
            <span className="ap-icon">
              <Folder size={22} />
            </span>
            <b>이 맥에서 폴더 고르기</b>
            <span>이미 받아 둔 git 저장소나 노트 폴더(옵시디언 볼트)를 골라요. ⌘를 누른 채 여러 개를 골라도 돼요</span>
          </button>
          <button type="button" className="ap-choice" onClick={props.onGithub}>
            <span className="ap-icon">
              <GithubMark size={22} />
            </span>
            <b>GitHub에서 가져오기</b>
            <span>내 저장소 목록이나 주소에서 받아서 프로젝트로 더해요</span>
          </button>
        </div>
        <GithubConnect gh={props.gh} onChanged={() => {}} />
      </div>
    </div>
  );
}

/** 열 때마다 기다리지 않게, 앱이 켜져 있는 동안 지난 목록을 먼저 보여 주고 뒤에서 새로 읽는다 */
let lastRepos: Repos | null = null;

/** ISO 시각 → "3일 전", 한 달이 넘으면 "2025.03" */
function when(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Date.now() - ms < 30 * 86400_000) return ago(ms);
  const d = new Date(ms);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** 홈 폴더를 ~ 로 줄인다 */
const tilde = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");

/** 찾기에 맞은 글자를 칠한다 */
function marked(text: string, from: number, hits: Set<number>) {
  if (!hits.size) return text;
  const parts: React.ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hits.has(from + i);
    let j = i + 1;
    while (j < text.length && hits.has(from + j) === on) j++;
    parts.push(on ? <mark key={i}>{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return parts;
}

/** 받을 곳의 처음 값: 지난번에 받은 곳, 없으면 더한 프로젝트들이 가장 많이 모인 폴더 (둘 다 없으면 Rust가 ~/dev 또는 홈) */
function firstParent(projects: string[]): string | null {
  const kept = localStorage.getItem("ggl.cloneParent");
  if (kept) return kept;
  const count = new Map<string, number>();
  for (const p of projects) {
    const parent = p.slice(0, p.lastIndexOf("/"));
    if (parent && !/^\/Users\/[^/]+$/.test(parent)) count.set(parent, (count.get(parent) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

type Item = { key: string; input: string; full: string; name: string; repo?: Repo; hits: Set<number> };

/** GitHub 목록 (프로젝트 추가 창에서 GitHub를 고른 뒤) */
function GithubDialog(props: {
  gh: GhState;
  projects: string[];
  initial?: string;
  onCloned: (root: string, existed: boolean) => void;
  /** 고르기로 돌아가기 */
  onBack: () => void;
  onClose: () => void;
}) {
  const { onClose, gh } = props;
  const [q, setQ] = useState(props.initial ?? "");
  const [sel, setSel] = useState(0);
  const [repos, setRepos] = useState<Repos | null>(lastRepos);
  const [typed, setTyped] = useState<Target | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ name: string; step: Progress | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const account = gh.st?.accounts.find((a) => a.active) ?? null;
  /** 계정 이름을 눌러 연결 칸을 폈다 */
  const [acct, setAcct] = useState(false);
  // gh가 없거나 연결된 계정이 없으면 연결 칸을 늘 위에 (목록을 보려면 연결부터)
  const needConnect = !!gh.st && (!gh.st.installed || !gh.st.accounts.some((a) => a.active && a.ok));

  /** 나중에 부른 읽기만 화면에 (계정을 바꾸면 앞 계정의 답이 늦게 올 수 있다) */
  const asked = useRef(0);
  const loadRepos = () => {
    const n = ++asked.current;
    return fetchRepos()
      .then((r) => n === asked.current && setRepos(r))
      .catch((e) => n === asked.current && setRepos({ repos: [], problem: String(e) }));
  };

  useEffect(() => {
    void loadRepos();
    call<string | null>("clone_parent", { start: firstParent(props.projects), pick: false })
      .then(setParent)
      .catch(() => {});
    const off = listenTo<Progress>("clone-progress", (step) => setBusy((b) => (b ? { ...b, step } : b)));
    return () => void off.then((f) => f());
  }, []);

  // 넣은 글이 주소·owner/이름이면 그것도 받을 수 있게 (알아보기는 Rust 한 곳에서)
  useEffect(() => {
    const text = q.trim();
    if (!text.includes("/") && !text.includes(":")) return setTyped(null);
    let alive = true;
    const t = window.setTimeout(() => {
      call<Target | null>("github_target", { input: text })
        .then((r) => alive && setTyped(r))
        .catch(() => alive && setTyped(null));
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const all = repos?.repos ?? [];
    const query = q.toLowerCase().replace(/\s+/g, "");
    const found: (Item & { score: number })[] = [];
    if (!query) all.forEach((r) => found.push({ key: r.full, input: r.url, full: r.full, name: base(r.full), repo: r, hits: new Set(), score: 0 }));
    else
      for (const r of all) {
        const m = fuzzy(r.full, query);
        if (m) found.push({ key: r.full, input: r.url, full: r.full, name: base(r.full), repo: r, hits: new Set(m.hits), score: m.score });
      }
    // 점수가 같으면 최근에 푸시한 차례 그대로 (sort는 안정 정렬)
    found.sort((a, b) => b.score - a.score);
    // 넣은 주소: 목록에 같은 저장소가 없을 때만 맨 위에
    const same = typed && found.find((f) => f.repo && `https://github.com/${f.full}.git`.toLowerCase() === typed.url.toLowerCase());
    const top: Item[] = typed && !same ? [{ key: `typed:${typed.url}`, input: q.trim(), full: typed.url, name: typed.name, hits: new Set() }] : [];
    return [...top, ...found];
  }, [repos, q, typed]);

  useEffect(() => setSel(0), [q, typed]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const chosen = items[sel] ?? null;

  const clone = async (item: Item | null) => {
    if (!item || busy || !parent) return;
    setError(null);
    setBusy({ name: item.name, step: null });
    try {
      const r = await call<{ root: string; existed: boolean }>("github_clone", { input: item.input, parent });
      localStorage.setItem("ggl.cloneParent", parent);
      props.onCloned(r.root, r.existed);
    } catch (e) {
      const text = clean(e);
      setError(text === "그만뒀어요" ? null : text);
      setBusy(null);
      window.setTimeout(() => input.current?.focus());
    }
  };

  const changeParent = async () => {
    const picked = await call<string | null>("clone_parent", { start: parent, pick: true }).catch(() => null);
    if (picked) {
      setParent(picked);
      localStorage.setItem("ggl.cloneParent", picked);
    }
    input.current?.focus();
  };

  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, items.length - 1));
    else if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
    else if (e.key === "Enter") void clone(chosen);
    else return;
    e.preventDefault();
  };

  const pct = busy?.step?.pct ?? null;
  return (
    // 받는 동안은 바깥을 눌러도 닫지 않는다 (그만두기 단추로만)
    <div className="qo-back" onMouseDown={() => !busy && onClose()}>
      <div
        className="qo gh"
        role="dialog"
        aria-label="GitHub에서 가져오기"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
      >
        <label className="qo-field">
          {!busy && (
            <button type="button" className="ib gh-back" onClick={props.onBack} aria-label="뒤로" title="프로젝트 추가로 돌아가기">
              <ChevronLeft size={17} />
            </button>
          )}
          <GithubMark size={17} />
          <input
            ref={input}
            autoFocus
            className="qo-input"
            placeholder="내 저장소 찾기, 또는 주소 · owner/이름 붙여 넣기"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={key}
            disabled={!!busy}
            spellCheck={false}
          />
          {account && !needConnect && (
            <button
              type="button"
              className={`gh-acct${acct ? " on" : ""}`}
              aria-expanded={acct}
              disabled={!!busy}
              onClick={() => setAcct((a) => !a)}
              title="이 계정이 볼 수 있는 저장소예요. 눌러서 계정을 바꾸거나 더해요"
            >
              {account.user} <ChevronDown size={12} />
            </button>
          )}
        </label>
        {busy ? (
          <div className="gh-busy" aria-live="polite">
            <span className="gh-busy-line">
              <Spinner size={15} />
              <b>{busy.name}</b>
              <span>{busy.step?.label ?? "GitHub에 붙는 중"}</span>
              {pct != null && <span className="gh-pct">{pct}%</span>}
            </span>
            <span className="gh-bar" aria-hidden="true">
              <i style={{ width: `${pct ?? 0}%` }} />
            </span>
            <small>{tilde(`${parent}/${busy.name}`)}에 받고 있어요</small>
          </div>
        ) : (
          <>
            {(acct || needConnect) && (
              <div className="gh-connect">
                <GithubConnect
                  gh={gh}
                  onChanged={() => {
                    setRepos(null);
                    void loadRepos();
                  }}
                />
              </div>
            )}
            {/* 연결은 됐는데 목록을 못 읽었을 때 (네트워크 같은). 연결이 안 된 까닭은 위 칸이 말한다 */}
            {repos?.problem && gh.st && !needConnect && (
              <div className="gh-note">
                <p>{repos.problem}</p>
              </div>
            )}
            <ul className="qo-list gh-list" role="listbox" ref={list}>
              {items.map((it, i) => {
                const r = it.repo;
                const slash = it.full.lastIndexOf("/") + 1;
                return (
                  <li key={it.key} role="option" aria-selected={i === sel} data-i={i}>
                    <button type="button" className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => void clone(it)}>
                      <span className="gh-line">
                        {r ? (
                          <span className="gh-name">
                            <span className="gh-owner">{marked(it.full.slice(0, slash), 0, it.hits)}</span>
                            <b>{marked(it.full.slice(slash), slash, it.hits)}</b>
                          </span>
                        ) : (
                          <span className="gh-name">
                            <b>{it.name}</b>
                            <span className="gh-owner"> · 이 주소에서 받기</span>
                          </span>
                        )}
                        {r?.private && (
                          <i className="gh-tag" title="비공개 저장소">
                            <Lock size={11} /> 비공개
                          </i>
                        )}
                        {r?.fork && <i className="gh-tag">포크</i>}
                        {r?.archived && <i className="gh-tag">보관됨</i>}
                        {r && <time className="gh-when">{when(r.pushed)}</time>}
                      </span>
                      {(r ? r.desc : it.full) && <span className="gh-desc">{r ? r.desc : it.full}</span>}
                    </button>
                  </li>
                );
              })}
              {items.length === 0 &&
                // 목록을 못 읽은 까닭은 위 안내에 있으니, 찾는 글이 없으면 빈 줄을 덧붙이지 않는다
                (repos?.problem && !q.trim() ? null : repos ? (
                  <li className="qo-none">
                    {q.trim() ? "맞는 저장소가 없어요. 주소(https://github.com/owner/이름)나 owner/이름을 넣어도 돼요" : "보이는 저장소가 없어요. 주소나 owner/이름을 넣어 주세요"}
                  </li>
                ) : (
                  <li className="qo-none">
                    <Loading text="내 저장소 목록을 읽는 중…" />
                  </li>
                ))}
            </ul>
          </>
        )}
        {error && <p className="gh-note gh-err">{error}</p>}
        <footer className="gh-foot">
          <span className="gh-where" title={parent ? `${parent}/${chosen?.name ?? ""}` : undefined}>
            <Folder size={14} />
            <span>받을 곳</span>
            {/* 길면 앞쪽을 줄인다 (rtl). 경로 글자 차례는 bdi가 지킨다 */}
            <code>
              <bdi dir="ltr">
                {parent ? tilde(parent) : "…"}/{busy ? busy.name : (chosen?.name ?? "")}
              </bdi>
            </code>
          </span>
          {!busy && (
            <button type="button" className="pill" onClick={() => void changeParent()} title="받을 폴더를 바꿔요. 그 안에 저장소 이름으로 폴더가 생겨요">
              바꾸기
            </button>
          )}
          <span className="confirm-btns">
            {busy ? (
              <button type="button" className="pill" onClick={() => void call("github_clone_cancel")}>
                그만두기
              </button>
            ) : (
              <>
                <button type="button" className="pill dark" disabled={!chosen || !parent} onClick={() => void clone(chosen)}>
                  받기
                </button>
                <button type="button" className="pill" onClick={onClose}>
                  닫기
                </button>
              </>
            )}
          </span>
        </footer>
      </div>
    </div>
  );
}

const base = (full: string) => full.slice(full.lastIndexOf("/") + 1);
