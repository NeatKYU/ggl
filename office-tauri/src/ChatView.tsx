// 채팅 보기 (설정 › 실험실, 2026-12-16 「말풍선이 제일 나아 그걸로 작업해줘」, 캔버스 「Skein 시안 모음」 › 채팅 보기 (실험) › 시안 1):
// Claude · Codex 에이전트 탭을 터미널 대신 말풍선으로 읽는다. 키퍼 · 홀더는 그대로이고, 글은 대화 기록에서 읽는다 (`chat.rs`,
// Codex는 `~/.codex/sessions`의 rollout 기록, 2026-12-17 화면 점검 P4. Codex 입력칸 글은 채팅과 맞추지 않는다: `chatDraft.ts`는 Claude만).
// 내가 시킨 일은 오른쪽 말풍선, Claude의 답은 왼쪽 말풍선(마크다운 그대로), 답 사이의 도구 사용은 가운데 한 줄 + 고친 파일 칩,
// 시킨 일 하나에 답 하나만 (2026-12-16 「주저리 주저리 여러 개의 말풍선 … 중간 출력값은 필요없음, 챗지피티처럼 작업 중 + 대략 어떤 일,
// 마지막에 한 내용만」): 일하는 동안은 「작업 중 · 지금 하는 일」 말풍선 하나, 끝나면 마지막 도구 뒤의 답만. 그 사이의 말 · 도구는
// 「작업 과정 · 도구 N번」 한 줄로 접고 누르면 편다. 허락 · 고르는 창은 카드의 단추로 답한다 (2026-12-17 화면 점검 P1: 화면에서 보기를 읽어
// 그 보기를 고른다 `prompt.rs`의 `choices` · `pick`, 보기를 못 읽으면 터미널에서).
// 보내기는 키퍼의 `write`로 (`agent_send`, 붙지 않고), 이 탭을 보는 동안 대화창(xterm)은 내려서 그림판을 놓는다 (`AgentTab.tsx`).
// 처음 열 때만 불러온다 (marked · DOMPurify는 편집기 미리보기와 같은 꾸러미).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Marked, Renderer, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { call } from "./bridge";
import { ClaudeMark, CodexMark } from "./brandIcons";
import { drafts, pullDraft, sentDraft } from "./chatDraft";
import { onDrop } from "./drops";
import { ArrowUp, ChevronDown, ChevronRight, StopSquare } from "./icons";
import type { Desk, FileRef } from "./types";

type Tool = { name: string; group: string; target: string; add: number; del: number; done: boolean; failed: boolean };
type Item =
  | { kind: "me"; text: string; time: number }
  | { kind: "ai"; text: string; time: number }
  | { kind: "tools"; tools: Tool[]; time: number }
  | { kind: "note"; text: string; time: number };
type Chat = { found: boolean; epoch: number; from: number; items: Item[]; start: number };
/** 허락 · 고르기 창의 보기 하나 (`prompt::Choice`) */
type Choice = { n: number; text: string; on: boolean };
type Older = { items: Item[]; start: number };

type Props = {
  pane: string;
  lead: Desk;
  /** 터미널 보기로 (허락 카드의 「터미널에서 답하기」) */
  onTerminal: () => void;
  /** 바뀌면 입력칸에 포커스 (옆 패널·탭 줄에서 이 탭을 열었다) */
  focusKey: number;
  onOpenFile: (f: FileRef) => void;
  roots: string[];
  /** 입력칸에 붙일 글 (깃 그래프 비교 칸의 「에이전트에게」). 보내기는 사람이 */
  paste?: { text: string; n: number } | null;
};

const WORD: Record<string, string> = { read: "읽음", write: "고침", shell: "명령", web: "웹", agent: "팀원", mcp: "MCP", other: "기타" };
/** 대상이 파일 경로인 도구 (눌러서 편집기로 연다) */
const FILE_TOOLS = new Set(["Read", "Edit", "MultiEdit", "Write", "NotebookEdit", "NotebookRead"]);
/** 일하는 동안 대화 기록을 다시 읽는 간격 (새 줄만 읽어 0.2ms쯤) */
const POLL_MS = 1000;

/**
 * 허락 창 보기의 이름: Claude · Codex의 영어 보기를 짧은 우리말로, 모르는 보기는 그 글 그대로 (원래 글은 말풍선에).
 * 2026-12-17 Claude Code 2.1.351의 Bash 허락 창: 「Yes」 · 「Yes, and always allow access to <폴더> from this project」 ·
 * 「Yes, and switch to auto mode · …」 · 「No」. 「No」는 고르지 않고 Esc를 보낸다 (둘 다 「Interrupted · What should Claude do instead?」로
 * 멈추고 입력칸이 돌아오는 것을 확인했다)
 */
function choiceLabel(c: Choice): { label: string; kind: "yes" | "always" | "no" | "other" } {
  const t = c.text;
  if (/^yes(, proceed)?( \(y\))?$/i.test(t)) return { label: "허락", kind: "yes" };
  if (/^no( \(esc\))?$|^no, and tell (claude|codex)/i.test(t)) return { label: "거절하고 말하기", kind: "no" };
  if (/^yes, allow all edits/i.test(t)) return { label: "이번 대화에서 고치기 모두 허락", kind: "always" };
  if (/^yes, and always allow access to/i.test(t)) return { label: "이 폴더는 늘 허락", kind: "always" };
  if (/^yes, and don'?t ask again/i.test(t)) return { label: /command/i.test(t) ? "이 명령은 다시 묻지 않기" : "다시 묻지 않기", kind: "always" };
  if (/^yes, and switch to auto mode/i.test(t)) return { label: "허락하고 자동 모드로", kind: "always" };
  return { label: t, kind: "other" };
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Claude Code 화면처럼 한 줄 바꿈도 줄 바꿈으로 (breaks). 코드 블록은 머리(언어 · 복사)를 달고, 표는 가로로 넘치면 그 칸만 민다
const md = new Marked({ gfm: true, breaks: true });
const base = new Renderer();
md.use({
  renderer: {
    code(t: Tokens.Code) {
      const lang = (t.lang ?? "").split(/\s/)[0];
      return `<div class="cv-code"><div class="cv-code-head"><span>${esc(lang)}</span><button type="button" class="cv-copy" data-copy="1">복사</button></div><pre><code>${esc(t.text)}</code></pre></div>`;
    },
    table(t: Tokens.Table) {
      return `<div class="cv-tbl">${base.table.call(this, t)}</div>`;
    },
  },
});
const purify = DOMPurify(window);

/** 셸이 한 낱말로 읽게 (`AgentTerminal.tsx`의 `shellQuote`와 같다. 그쪽을 불러오면 xterm까지 딸려 와서 따로 둔다) */
function shellQuote(path: string): string {
  return path.replace(/([\s\\'"()&;|<>$`!*?[\]{}#~])/g, "\\$1");
}

const hhmm = (t: number) => (t ? new Date(t).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }) : "");
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1) || p;

const Md = memo(function Md({ text }: { text: string }) {
  const html = useMemo(() => purify.sanitize(md.parse(text) as string), [text]);
  return <div className="cv-md" dangerouslySetInnerHTML={{ __html: html }} />;
});

function Avatar({ kind }: { kind: string }) {
  return (
    <span className="cv-av" aria-hidden="true">
      {kind === "codex" ? <CodexMark size={15} /> : <ClaudeMark size={15} />}
    </span>
  );
}

function result(t: Tool, waiting: boolean) {
  if (t.failed) return <span className="cv-del">실패</span>;
  if (!t.done) return <span className={waiting ? "cv-wait" : "cv-run"}>{waiting ? "허락 기다림" : "도는 중"}</span>;
  if (t.add || t.del)
    return (
      <>
        {t.add > 0 && <span className="cv-add">+{t.add}</span>} {t.del > 0 && <span className="cv-del">−{t.del}</span>}
      </>
    );
  return null;
}

/** 답 사이의 도구 사용: 가운데 한 줄(누르면 펼침) + 고친 파일 칩 */
const ToolsRow = memo(function ToolsRow({
  tools,
  open,
  waiting,
  onToggle,
  onFile,
}: {
  tools: Tool[];
  open: boolean;
  waiting: boolean;
  onToggle: () => void;
  onFile: (path: string) => void;
}) {
  const counts = new Map<string, number>();
  for (const t of tools) counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
  const summary = [...counts].map(([g, n]) => `${WORD[g] ?? "기타"} ${n}`).join(" · ");
  const files = new Map<string, { add: number; del: number }>();
  for (const t of tools)
    if (t.group === "write" && t.target) {
      const f = files.get(t.target) ?? { add: 0, del: 0 };
      files.set(t.target, { add: f.add + t.add, del: f.del + t.del });
    }
  const chips = [...files].slice(0, 4);
  const last = tools.length - 1;
  return (
    <div className="cv-tools">
      <button type="button" className="cv-sys" onClick={onToggle} aria-expanded={open}>
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        도구 {tools.length}번 · {summary}
      </button>
      {chips.length > 0 && !open && (
        <div className="cv-chips">
          {chips.map(([path, f]) => (
            <button key={path} type="button" className="cv-chip" title={path} onClick={() => onFile(path)}>
              {baseName(path)}
              <span className="r">
                {f.add > 0 && <span className="cv-add">+{f.add}</span>} {f.del > 0 && <span className="cv-del">−{f.del}</span>}
              </span>
            </button>
          ))}
          {files.size > chips.length && <span className="cv-chip-more">외 {files.size - chips.length}개</span>}
        </div>
      )}
      {open && (
        <div className="cv-tlist">
          {tools.map((t, i) => (
            <div className="cv-trow" key={i}>
              <span className="k">{WORD[t.group] ?? "기타"}</span>
              {FILE_TOOLS.has(t.name) && t.target ? (
                <button type="button" className="t file" title={t.target} onClick={() => onFile(t.target)}>
                  {t.target}
                </button>
              ) : (
                <span className="t" title={t.target || t.name}>
                  {t.target || t.name}
                </span>
              )}
              <span className="r">{result(t, waiting && i === last)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

// 입력칸에 쓰던 글은 자리마다 앱이 켜져 있는 동안 기억한다 (2026-12-16 「다른 곳 갔다가 오니까 쓰던 거 다 지워져 있네」:
// 다른 에이전트 · 탭에 갔다 오면 채팅을 새로 그려서 입력칸이 비었다). 터미널 입력칸과도 같은 글 (`chatDraft.ts`)

/** 지금 하는 일 한 마디 (작업 중 말풍선) */
function doing(t: Tool): string {
  const target = t.target ? (FILE_TOOLS.has(t.name) ? baseName(t.target) : t.target) : "";
  const verb =
    t.name === "Grep" || t.name === "Glob"
      ? "찾는 중"
      : ({ read: "읽는 중", write: "고치는 중", shell: "명령 실행 중", web: "웹에서 찾는 중", agent: "팀원에게 맡기는 중", mcp: "도구 쓰는 중" } as Record<string, string>)[
          t.group
        ] ?? `${t.name} 쓰는 중`;
  return target ? `${verb} · ${target}` : verb;
}

const span = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}초` : s < 3600 ? `${Math.round(s / 60)}분` : `${Math.floor(s / 3600)}시간 ${Math.round((s % 3600) / 60)}분`;
};

type Row = { it: Item; i: number };
/** 시킨 일 하나와 그 뒤의 말 · 도구 (첫 시킨 일 앞에 잘린 것은 `me`가 없다) */
type Turn = { me: Row | null; body: Row[] };

/** 접은 작업 과정 한 줄: 도구 수 · 고친 파일 수 · 걸린 시간 */
function ProcLine({ rows, start, end, open, onToggle }: { rows: Row[]; start: number; end: number; open: boolean; onToggle: () => void }) {
  const tools = rows.flatMap((r) => (r.it.kind === "tools" ? r.it.tools : []));
  const files = new Set(tools.filter((t) => t.group === "write" && t.target).map((t) => t.target)).size;
  const bits = [tools.length ? `도구 ${tools.length}번` : "", files ? `파일 ${files}개 고침` : "", start && end > start ? span(end - start) : ""];
  return (
    <div className="cv-row">
      <span className="cv-gap" />
      <button type="button" className={`cv-proc${open ? " on" : ""}`} onClick={onToggle} aria-expanded={open} title={open ? "작업 과정 접기" : "작업 과정 보기"}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>작업 과정</span>
        {bits.filter(Boolean).map((b) => (
          <span key={b} className="muted">
            · {b}
          </span>
        ))}
      </button>
    </div>
  );
}

/** 마지막으로 시킨 일부터 지난 시간 (일하는 동안만, 1초마다 이 칸만 다시 그린다) */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => document.hidden || setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  if (!since || s > 2 * 3600) return null;
  return <span className="muted">{s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`}</span>;
}

export default function ChatView({ pane, lead, onTerminal, focusKey, onOpenFile, roots, paste }: Props) {
  // 말풍선 · 입력칸에 쓰는 이름
  const who = lead.kind === "codex" ? "Codex" : "Claude";
  const working = lead.status === "working";
  const blocked = lead.status === "blocked";
  /** 화면이 가진 줄: `items[0]`의 번호(`base`)와 받은 따라 읽기(`epoch`). 「앞 대화」(`older`)는 따로 */
  const got = useRef({ epoch: 0, base: 0 });
  const [items, setItems] = useState<Item[]>([]);
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const [older, setOlder] = useState<Item[]>([]);
  const [start, setStart] = useState(0);
  const [found, setFound] = useState<boolean | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState(() => drafts.get(pane) ?? "");
  useEffect(() => {
    if (draft) drafts.set(pane, draft);
    else drafts.delete(pane);
  }, [pane, draft]);
  // 터미널에서 쓰던 글이 있으면 가져온다 (그새 여기서 치기 시작했으면 두고)
  useEffect(() => {
    let off = false;
    const before = drafts.get(pane) ?? "";
    void pullDraft(pane).then((t) => {
      if (!off && t !== null && (drafts.get(pane) ?? "") === before) setDraft(t);
    });
    return () => void (off = true);
  }, [pane]);
  /** 방금 보낸 말 (대화 기록에 오기 전까지 내 말풍선으로 먼저 보인다) */
  const [sent, setSent] = useState<{ text: string; at: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [dropping, setDropping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** 맨 아래를 보고 있으면 새 줄이 와도 맨 아래에 붙어 있는다 */
  const stick = useRef(true);
  /** 앞 대화를 붙이기 전의 스크롤 (붙인 뒤 보던 자리를 지킨다) */
  const keep = useRef<{ height: number; top: number } | null>(null);
  const loading = useRef(false);
  const alive = useRef(true);
  // 개발 빌드의 StrictMode는 효과를 껐다 다시 켠다: 켤 때마다 참으로
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const g = got.current;
      const have = g.base + itemsNow.current.length;
      const r = await call<Chat>("agent_chat", { pane, have, epoch: g.epoch });
      if (!alive.current) return;
      setFound(r.found);
      if (r.epoch !== g.epoch) {
        got.current = { epoch: r.epoch, base: r.from };
        setItems(r.items);
        setOlder([]);
        setStart(r.start);
        stick.current = true;
        return;
      }
      // 받은 꼬리로 갈아 끼운다. 같은 줄은 예전 것을 그대로 둬서 다시 그리지 않는다
      const cur = itemsNow.current;
      const at = Math.max(0, r.from - g.base);
      const tail = cur.slice(at);
      const next = r.items.map((it, i) => (tail[i] && JSON.stringify(tail[i]) === JSON.stringify(it) ? tail[i] : it));
      if (next.length === tail.length && next.every((it, i) => it === tail[i])) return;
      setItems(cur.slice(0, at).concat(next));
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      loading.current = false;
    }
  }, [pane]);

  // 처음과 상태가 바뀔 때 한 번, 일하거나 허락을 기다리는 동안은 1초마다 (창이 가려지면 건너뛴다)
  useEffect(() => {
    void load();
    if (!working && !blocked) return;
    const t = window.setInterval(() => document.hidden || void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [load, lead.status, lead.session, working, blocked]);

  // 허락 창의 보기 (P1): 허락을 기다리는 동안 화면에서 읽는다 (창이 그려지기 전이면 빈 목록이라 1.5초마다 다시, 창이 가려지면 건너뛴다)
  const [choices, setChoices] = useState<Choice[]>([]);
  const [answering, setAnswering] = useState(false);
  const lookChoices = useCallback(
    () =>
      void call<Choice[]>("agent_choices", { pane })
        .then((c) => alive.current && setChoices((old) => (JSON.stringify(old) === JSON.stringify(c) ? old : c)))
        .catch(() => {}),
    [pane],
  );
  useEffect(() => {
    setChoices([]);
    if (!blocked) return;
    lookChoices();
    const t = window.setInterval(() => document.hidden || lookChoices(), 1500);
    return () => window.clearInterval(t);
  }, [blocked, lookChoices]);
  /** 「거절하고 말하기」 뒤: 허락 기다림이 풀리면 입력칸으로 */
  const talkNext = useRef(false);
  useEffect(() => {
    if (blocked || !talkNext.current) return;
    talkNext.current = false;
    input.current?.focus();
  }, [blocked]);
  const answer = async (c: Choice | null) => {
    if (answering) return;
    setAnswering(true);
    setError("");
    try {
      await call("agent_answer", c ? { pane, n: c.n, text: c.text } : { pane, n: null, text: null });
      if (!c) talkNext.current = true;
      setChoices([]);
      window.setTimeout(() => void load(), 400);
    } catch (e) {
      setError(String(e));
      lookChoices();
    } finally {
      setAnswering(false);
    }
  };

  const more = async () => {
    let before = start;
    const el = feed.current;
    for (let tries = 0; tries < 4 && before > 0; tries++) {
      const o = await call<Older>("agent_chat_older", { pane, before }).catch(() => null);
      if (!o || !alive.current) return;
      before = o.start;
      if (o.items.length) {
        if (el) keep.current = { height: el.scrollHeight, top: el.scrollTop };
        setOlder((old) => o.items.concat(old));
        break;
      }
    }
    setStart(before);
  };

  useLayoutEffect(() => {
    const el = feed.current;
    if (!el) return;
    if (keep.current) {
      el.scrollTop = keep.current.top + (el.scrollHeight - keep.current.height);
      keep.current = null;
    } else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [items, older, working, blocked, found]);

  // 입력칸은 글 길이만큼 (180px까지)
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  useEffect(() => {
    if (focusKey) requestAnimationFrame(() => input.current?.focus());
  }, [focusKey]);

  useEffect(() => {
    if (!paste?.text) return;
    setDraft((v) => (v ? `${v}\n` : "") + paste.text.replace(/\n+$/, ""));
    requestAnimationFrame(() => input.current?.focus());
  }, [paste?.n]);

  // 끌어다 놓은 파일: 이 채팅 위에 놓으면 경로를 입력칸에 붙인다 (그 밖은 App이 새 탭으로)
  useEffect(
    () =>
      onDrop((d) => {
        if (d.type === "leave") return setDropping(false);
        const el = document.elementFromPoint(d.x, d.y);
        const here = !!el && !!box.current?.contains(el);
        if (d.type !== "drop") return setDropping(here);
        setDropping(false);
        if (!here || !d.paths.length) return;
        setDraft((v) => (v && !/\s$/.test(v) ? `${v} ` : v) + d.paths.map(shellQuote).join(" ") + " ");
        input.current?.focus();
      }),
    [],
  );

  const openPath = useCallback(
    async (path: string) => {
      const got = await call<(FileRef | null)[]>("shown_files", { pane, cwd: null, paths: [path], roots }).catch(() => []);
      const hit = got[0];
      if (hit) onOpenFile(hit);
    },
    [pane, roots, onOpenFile],
  );
  const openNow = useRef(openPath);
  openNow.current = openPath;
  const onFile = useCallback((path: string) => void openNow.current(path), []);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending || blocked) return;
    setSending(true);
    setError("");
    try {
      await call("agent_send", { pane, text });
      sentDraft(pane);
      setDraft("");
      setSent({ text, at: Date.now() });
      stick.current = true;
      window.setTimeout(() => void load(), 400);
      window.setTimeout(() => void load(), 1500);
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };
  const stop = () => void call("agent_stop", { pane }).catch((e) => setError(String(e)));

  // 답 속의 링크는 기본 브라우저로, 코드 블록 복사, ⌘+누른 인라인 코드가 파일 경로면 편집기로
  const onClick = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const copy = el.closest<HTMLElement>("[data-copy]");
    if (copy) {
      const text = copy.closest(".cv-code")?.querySelector("pre")?.textContent ?? "";
      void navigator.clipboard.writeText(text).then(() => {
        copy.textContent = "복사함";
        window.setTimeout(() => (copy.textContent = "복사"), 1200);
      });
      return;
    }
    const a = el.closest<HTMLAnchorElement>(".cv-md a[href]");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href") ?? "";
      if (/^https?:\/\//.test(href)) void call("open_url", { url: href }).catch(() => {});
      else if (href && !href.startsWith("#")) onFile(href.replace(/^file:\/\//, ""));
      return;
    }
    const code = el.closest<HTMLElement>(".cv-md code");
    if (code && e.metaKey && !code.closest("pre")) {
      const m = /^(.+?)(?::\d+)*$/.exec(code.textContent?.trim() ?? "");
      if (m && /[/.]/.test(m[1])) onFile(m[1]);
    }
  };

  const all = useMemo(() => older.concat(items), [older, items]);
  // 지금 결과를 기다리는 도구 (마지막 도구 묶음): 일하는 중이면 하는 일, 허락을 기다리면 허락할 일
  const lastTools = useMemo(() => {
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      if (it.kind === "tools") return it.tools;
      if (it.kind === "me") return [];
    }
    return [];
  }, [all]);
  const pending = lastTools.filter((t) => !t.done);
  const current = pending[pending.length - 1];
  const since = useMemo(() => {
    for (let i = all.length - 1; i >= 0; i--) if (all[i].kind === "me") return all[i].time;
    return 0;
  }, [all]);
  const keyOf = (i: number) => (i < older.length ? `o${i}` : `l${got.current.base + i - older.length}`);
  const toggle = useCallback(
    (k: string) =>
      setOpen((s) => {
        const n = new Set(s);
        if (!n.delete(k)) n.add(k);
        return n;
      }),
    [],
  );

  // 보낸 말이 대화 기록에 오면 먼저 보인 말풍선을 내린다 (안 오면 30초 뒤에)
  useEffect(() => {
    if (!sent) return;
    if (all.some((it) => it.kind === "me" && it.time >= sent.at - 3000)) return setSent(null);
    const t = window.setTimeout(() => setSent(null), 30_000);
    return () => window.clearTimeout(t);
  }, [all, sent]);
  const turns = useMemo(() => {
    const out: Turn[] = [];
    let cur: Turn | null = null;
    for (let i = 0; i < all.length; i++) {
      const it = all[i];
      if (it.kind === "me") {
        cur = { me: { it, i }, body: [] };
        out.push(cur);
        continue;
      }
      if (!cur) {
        cur = { me: null, body: [] };
        out.push(cur);
      }
      cur.body.push({ it, i });
    }
    return out;
  }, [all]);

  const renderItem = (r: Row, prevKind: string | null) => {
    const { it, i } = r;
    const k = keyOf(i);
    if (it.kind === "me")
      return (
        <div className="cv-me-wrap" key={k}>
          <div className="cv-me">{it.text}</div>
          {it.time > 0 && <div className="cv-meta">{hhmm(it.time)}</div>}
        </div>
      );
    if (it.kind === "note")
      return (
        <div className="cv-note" key={k}>
          {it.text}
        </div>
      );
    if (it.kind === "tools")
      return (
        <ToolsRow
          key={k}
          tools={it.tools}
          open={open.has(k)}
          waiting={blocked && it.tools === lastTools}
          onToggle={() => toggle(k)}
          onFile={onFile}
        />
      );
    // 답마다 프로필 (2026-12-16 「ai가 대답한거에 프로필 넣어줘」): 바로 앞도 답일 때만 이어 붙인다
    const first = prevKind !== "ai";
    return (
      <div className="cv-row" key={k}>
        {first ? <Avatar kind={lead.kind} /> : <span className="cv-gap" />}
        <div className="cv-ai-col">
          {first && (
            <div className="cv-who">
              <b>{who}</b>
              {it.time > 0 && <span>{hhmm(it.time)}</span>}
            </div>
          )}
          <div className={`cv-ai${first ? "" : " cont"}`}>
            <Md text={it.text} />
          </div>
        </div>
      </div>
    );
  };

  // 시킨 일마다: 끝난 일은 「작업 과정」 한 줄(접힘) + 마지막 도구 뒤의 답, 하는 중인 일(마지막, 일하는 중)은 작업 중 말풍선 하나
  const nodes: React.ReactNode[] = [];
  let prevKind: string | null = null;
  const put = (r: Row) => {
    nodes.push(renderItem(r, prevKind));
    prevKind = r.it.kind;
  };
  let live: { key: string; rows: Row[] } | null = null;
  for (let ti = 0; ti < turns.length; ti++) {
    const t = turns[ti];
    if (t.me) put(t.me);
    const head = t.me ?? t.body[0];
    if (!head) continue;
    const tk = `t${keyOf(head.i)}`;
    const isOpen = open.has(tk);
    if (ti === turns.length - 1 && !sent && working) {
      live = { key: tk, rows: t.body };
      if (isOpen) t.body.forEach(put);
      continue;
    }
    let cut = -1;
    for (let j = t.body.length - 1; j >= 0; j--)
      if (t.body[j].it.kind === "tools") {
        cut = j;
        break;
      }
    const proc = t.body.slice(0, cut + 1);
    if (proc.length) {
      const end = t.body[t.body.length - 1].it.time;
      nodes.push(<ProcLine key={tk} rows={proc} start={t.me?.it.time ?? 0} end={end} open={isOpen} onToggle={() => toggle(tk)} />);
      prevKind = "proc";
      if (isOpen) proc.forEach(put);
    }
    t.body.slice(cut + 1).forEach(put);
  }
  const liveRows: Row[] = live ? live.rows : [];
  const liveKey = live ? live.key : "";
  const liveTools = liveRows.flatMap((r) => (r.it.kind === "tools" ? r.it.tools : []));
  const helpersNow = liveTools.filter((t) => !t.done && t.group === "agent").length;
  const activity = helpersNow > 1 ? `팀원 ${helpersNow}명이 일하는 중` : live && current ? doing(current) : "생각하는 중";
  const liveOpen = !!liveKey && open.has(liveKey);

  return (
    <div className="cv cv-screen" ref={box}>
      <div
        className="cv-feed"
        ref={feed}
        onClick={onClick}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <div className="cv-col">
          {start > 0 && (
            <button type="button" className="pill cv-more" onClick={() => void more()}>
              앞 대화 더 보기
            </button>
          )}
          {found === false && <div className="cv-empty">아직 대화가 없어요. 아래에 시킬 일을 적어 보세요.</div>}
          {nodes}
          {sent && (
            <div className="cv-me-wrap">
              <div className="cv-me">{sent.text}</div>
              <div className="cv-meta">{hhmm(sent.at)}</div>
            </div>
          )}
          {(working || sent) && (
            <div className="cv-row">
              <Avatar kind={lead.kind} />
              <button
                type="button"
                className={`cv-typing cv-live${liveOpen ? " on" : ""}`}
                disabled={!liveRows.length}
                onClick={() => liveKey && toggle(liveKey)}
                title={liveRows.length ? (liveOpen ? "작업 과정 접기" : "작업 과정 보기") : undefined}
              >
                <span className="cv-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <b>작업 중</b>
                <span className="cv-typing-text">{activity}</span>
                {liveTools.length > 0 && <span className="muted">도구 {liveTools.length}번</span>}
                <Elapsed since={sent ? sent.at : since} />
              </button>
            </div>
          )}
        </div>
      </div>
      {blocked && (
        <div className="cv-ask">
          <div className="cv-ask-head">
            <span className="sd blocked" />
            <b>허락을 기다려요</b>
          </div>
          {current && (
            <div className="cv-ask-cmd" title={current.target}>
              {current.name}
              {current.target ? ` · ${current.target}` : ""}
            </div>
          )}
          <div className="cv-ask-foot">
            {choices.length === 0 && <span>터미널에서 답해요</span>}
            {choices.map((c) => {
              const { label, kind } = choiceLabel(c);
              return (
                <button
                  key={c.n}
                  type="button"
                  className={`pill${kind === "yes" ? " cv-yes" : ""}`}
                  disabled={answering}
                  title={c.text}
                  onClick={() => void answer(kind === "no" ? null : c)}
                >
                  <span className="cv-choice">{label}</span>
                </button>
              );
            })}
            <span className="grow" />
            <button type="button" className={choices.length ? "pill ghost" : "pill dark"} onClick={onTerminal}>
              {choices.length ? "터미널에서 보기" : "터미널에서 답하기"}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="cv-error" role="alert">
          {error}
        </div>
      )}
      <div className="cv-comp">
        <textarea
          ref={input}
          className="cv-input"
          rows={1}
          value={draft}
          disabled={blocked}
          spellCheck={false}
          aria-label={`${who}에게 보내기`}
          placeholder={blocked ? "허락하거나 거절하면 이어서 보낼 수 있어요" : `${who}에게 보내기 (⇧Enter 줄바꿈)`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            } else if (e.key === "Escape" && working) {
              e.preventDefault();
              stop();
            }
          }}
        />
        {working && (
          <button type="button" className="cv-stop" onClick={stop} title="멈추기 (Esc)" aria-label="멈추기">
            <StopSquare size={16} />
          </button>
        )}
        <button
          type="button"
          className="cv-send"
          onClick={() => void send()}
          disabled={!draft.trim() || blocked || sending}
          title="보내기 (Enter)"
          aria-label="보내기"
        >
          <ArrowUp size={17} />
        </button>
      </div>
      {dropping && <div className="cv-drop">놓으면 입력칸에 붙여요</div>}
    </div>
  );
}
