// 프로젝트 추가 창 (2026-12-14 「파일 추가 시 github 레포지토리 연동 하는 기능」, 같은 날 「context menu처럼 말고 모달에서 선택」).
// 아이콘 줄 + 를 누르면 창: 이 맥에서 폴더 고르기 / GitHub에서 가져오기.
// GitHub를 고르면 같은 창이 저장소 목록이 된다: 내 저장소 목록(gh 로그인, Rust github.rs)을 찾거나 주소·owner/이름을 넣어 고르고,
// 받을 곳 아래 저장소 이름 폴더로 git clone 한 뒤 App이 프로젝트로 더한다.
import { useEffect, useMemo, useRef, useState } from "react";
import { ago, Loading } from "./agents";
import { call, listenTo } from "./bridge";
import { GithubMark } from "./brandIcons";
import { fuzzy } from "./fuzzy";
import { ChevronLeft, Close, Folder, Lock, Spinner } from "./icons";

type Repo = { full: string; desc: string | null; private: boolean; fork: boolean; archived: boolean; pushed: string | null; url: string };
type Repos = { repos: Repo[]; problem: string | null };
type Target = { url: string; name: string };
type Progress = { label: string; pct: number | null };
/** 저장소 목록 읽기. 읽는 동안 또 부르면 같은 것을 기다린다 */
let reading: Promise<Repos> | null = null;
function fetchRepos(): Promise<Repos> {
  if (reading) return reading;
  const p: Promise<Repos> = call<Repos>("github_repos")
    .then((r) => {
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
 * 프로젝트 추가 창 (2026-12-14 「context menu처럼 말고 모달에서 어떤걸로 할지 선택하게」): 아이콘 줄 + 로 뜬다.
 * 처음엔 고르기(이 맥의 폴더 / GitHub), GitHub를 고르면 같은 자리에서 저장소 목록으로 바뀌고 ‹ 로 돌아온다.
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
  if (step === "github")
    return (
      <GithubDialog
        initial={props.initial}
        projects={props.projects}
        onCloned={props.onCloned}
        onBack={() => setStep("choose")}
        onClose={props.onClose}
      />
    );
  return <ChooseSource onFolder={props.onFolder} onGithub={() => setStep("github")} onClose={props.onClose} />;
}

/** 고르기: 이 맥의 폴더 / GitHub 두 칸 (←→로 옮기고 Enter) */
function ChooseSource(props: { onFolder: () => void; onGithub: () => void; onClose: () => void }) {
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
            <span>이미 받아 둔 git 저장소를 골라요. ⌘를 누른 채 여러 개를 골라도 돼요</span>
          </button>
          <button type="button" className="ap-choice" onClick={props.onGithub}>
            <span className="ap-icon">
              <GithubMark size={22} />
            </span>
            <b>GitHub에서 가져오기</b>
            <span>내 저장소 목록이나 주소에서 받아서 프로젝트로 더해요</span>
          </button>
        </div>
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
  projects: string[];
  initial?: string;
  onCloned: (root: string, existed: boolean) => void;
  /** 고르기로 돌아가기 */
  onBack: () => void;
  onClose: () => void;
}) {
  const { onClose } = props;
  const [q, setQ] = useState(props.initial ?? "");
  const [sel, setSel] = useState(0);
  const [repos, setRepos] = useState<Repos | null>(lastRepos);
  const [typed, setTyped] = useState<Target | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ name: string; step: Progress | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const loadRepos = () =>
    fetchRepos()
      .then(setRepos)
      .catch((e) => setRepos({ repos: [], problem: String(e) }));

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
            {repos?.problem && (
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
