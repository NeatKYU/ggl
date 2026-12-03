// 깃 그래프에서 저장소를 바꾸는 작업의 화면: 머리 단추의 상태, 오른쪽 클릭 메뉴, 확인 창, 태그 만들기 창.
// 무엇을 할 수 있는지는 Rust(ops.rs)가 정해서 보내고, 여기서는 보여 주고 고른 것을 git_run으로 돌린다.
// 체크아웃처럼 파일을 바꾸는 작업은, 그 저장소에서 에이전트가 일하고 있으면 바로 하지 않고 한 번 묻는다.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loading } from "./agents";
import { call } from "./bridge";
import type { GitBar, GitItem, GitMenu, GitOp } from "./types";

export type Notice = { title: string; body?: string; error: boolean };

/** 작업 폴더의 파일이 바뀌는 작업 (에이전트가 일하는 중이면 먼저 묻는다) */
const touchesFiles = (op: GitOp) => ["checkout", "checkoutRemote", "pull", "merge", "cherryPick", "abort"].includes(op.kind);

/** 작업을 고르고 돌리는 상태: 하나씩만, 돌리는 동안 다른 작업은 막는다 */
export function useGitOps(root: string, agentsHere: number, onDone: () => void) {
  const [bar, setBar] = useState<GitBar | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** 돌고 있는 작업 (그 단추에 도는 고리) */
  const [running, setRunning] = useState<GitItem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [asking, setAsking] = useState<GitItem | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const loadBar = () =>
    call<GitBar>("git_bar", { root })
      .then(setBar)
      .catch(() => setBar(null));

  // 저장소를 바꾸면 이전 알림과 묻던 창은 버린다 (단추 상태는 그래프를 읽을 때 같이 읽는다)
  useEffect(() => {
    setNotice(null);
    setAsking(null);
  }, [root]);

  // 잘 끝났다는 말은 잠깐만
  useEffect(() => {
    if (!notice || notice.error) return;
    const t = window.setTimeout(() => setNotice((n) => (n === notice ? null : n)), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const exec = async (item: GitItem) => {
    setAsking(null);
    setNotice(null);
    setBusy(item.progress);
    setRunning(item);
    try {
      await call("git_run", { root, op: item.op });
      setNotice({ title: `끝났어요 · ${item.text}`, error: false });
    } catch (e) {
      setNotice({ title: item.failed, body: String(e), error: true });
    } finally {
      setBusy(null);
      setRunning(null);
      void loadBar();
      doneRef.current();
    }
  };

  const request = (item: GitItem) => {
    if (busy) return;
    if (item.confirm || (agentsHere > 0 && touchesFiles(item.op))) setAsking(item);
    else void exec(item);
  };

  return { bar, loadBar, busy, running, notice, setNotice, asking, setAsking, request, exec };
}

/** 커밋 줄의 오른쪽 클릭 메뉴 */
export function RowMenu(props: {
  at: { x: number; y: number };
  menu: GitMenu | null;
  sha: string | null;
  busy: boolean;
  onPick: (item: GitItem) => void;
  onTag: () => void;
  onCopy: (text: string, what: string) => void;
  onClose: () => void;
}) {
  const { menu, sha, busy, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: props.at.x, top: props.at.y });

  // 창 밖으로 나가지 않게
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(props.at.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(props.at.y, window.innerHeight - r.height - 8)),
    });
  }, [menu]);

  useEffect(() => {
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", onClose);
    };
  }, []);

  const pick = (f: () => void) => () => {
    onClose();
    f();
  };
  const groups = menu?.groups ?? [];
  const tags = menu ? (menu.tag ? 1 : 0) + menu.tag_pushes.length : 0;
  const copies = (menu?.names.length ?? 0) + (sha ? 1 : 0);

  return (
    <div className="menu gg-menu" role="menu" ref={box} style={pos} aria-label="커밋 작업">
      {!menu ? (
        <span className="menu-note">
          <Loading text="할 수 있는 작업을 읽는 중…" />
        </span>
      ) : (
        <>
          {groups.map((g, i) => (
            <div key={i} className="gg-menu-group">
              {i > 0 && <hr />}
              {g.map((item) => (
                <button key={item.text} type="button" role="menuitem" disabled={busy} onClick={pick(() => props.onPick(item))} title={item.command}>
                  {item.text}
                </button>
              ))}
            </div>
          ))}
          {tags > 0 && (
            <div className="gg-menu-group">
              {groups.length > 0 && <hr />}
              {menu.tag && (
                <button type="button" role="menuitem" disabled={busy} onClick={pick(props.onTag)}>
                  태그 만들기…
                </button>
              )}
              {menu.tag_pushes.map((item) => (
                <button key={item.text} type="button" role="menuitem" disabled={busy} onClick={pick(() => props.onPick(item))} title={item.command}>
                  {item.text}
                </button>
              ))}
            </div>
          )}
          {copies > 0 && (
            <div className="gg-menu-group">
              {groups.length + tags > 0 && <hr />}
              {menu.names.map((name) => (
                <button key={name} type="button" role="menuitem" onClick={pick(() => props.onCopy(name, "브랜치 이름"))}>
                  브랜치 이름 복사: {name}
                </button>
              ))}
              {sha && (
                <button type="button" role="menuitem" onClick={pick(() => props.onCopy(sha, "커밋 번호"))}>
                  커밋 번호 복사
                </button>
              )}
            </div>
          )}
          {groups.length + tags + copies === 0 && <span className="menu-note">할 수 있는 작업이 없어요</span>}
        </>
      )}
    </div>
  );
}

/** 실행 전에 묻는 창: 무엇을 하는지, 실제로 칠 git 명령, 에이전트가 일하는 중이면 그 말 */
export function ConfirmOp(props: { item: GitItem; agentsHere: number; onRun: () => void; onClose: () => void }) {
  const { item, agentsHere, onRun, onClose } = props;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "Enter") onRun();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [item]);
  return (
    <div className="qo-back" onMouseDown={onClose}>
      <div className="gg-dlg" role="dialog" aria-label={item.text} onMouseDown={(e) => e.stopPropagation()}>
        <b className="gg-dlg-title">{item.text}</b>
        {item.hint && <p>{item.hint}</p>}
        {agentsHere > 0 && touchesFiles(item.op) && (
          <p className="gg-dlg-warn">
            이 저장소에서 에이전트 {agentsHere}개가 일하고 있어요. 파일이 바뀌면 에이전트가 하던 일과 섞일 수 있어요.
          </p>
        )}
        <code className="gg-dlg-cmd">{item.command}</code>
        <span className="confirm-btns">
          <button type="button" className="pill dark" onClick={onRun} autoFocus>
            실행
          </button>
          {/* "머지 취소" 창에서 헷갈리지 않게 '취소' 대신 '닫기' */}
          <button type="button" className="pill" onClick={onClose}>
            닫기
          </button>
        </span>
      </div>
    </div>
  );
}

/** 태그 만들기: 이름(바로바로 검사)과 메시지(있으면 주석 태그) */
export function TagDialog(props: { root: string; sha: string; subject: string; onCreate: (item: GitItem) => void; onClose: () => void }) {
  const { root, sha, onClose } = props;
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>("태그 이름을 넣어 주세요");

  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      call<string | null>("git_tag_problem", { root, name: name.trim() })
        .then((p) => alive && setProblem(p))
        .catch((e) => alive && setProblem(String(e)));
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [name]);

  const create = () => {
    if (problem) return;
    const n = name.trim();
    const m = message.trim() || null;
    props.onCreate({
      text: `태그: ${n}`,
      op: { kind: "tag", name: n, sha, message: m },
      confirm: false,
      command: `git tag ${m ? `-a -m ${m} ` : ""}${n} ${sha.slice(0, 7)}`,
      hint: null,
      progress: "태그 만드는 중…",
      failed: "태그를 만들지 못했어요",
    });
  };

  return (
    <div className="qo-back" onMouseDown={onClose}>
      <form
        className="gg-dlg"
        role="dialog"
        aria-label="태그 만들기"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <b className="gg-dlg-title">태그 만들기</b>
        <p className="gg-dlg-sub">
          <code>{sha.slice(0, 7)}</code> {props.subject}
        </p>
        <label className="gg-field">
          <span>이름</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="예: v1.2.0" spellCheck={false} />
        </label>
        <label className="gg-field">
          <span>메시지 (선택, 쓰면 주석 태그)</span>
          <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="예: 첫 릴리스" />
        </label>
        <p className={problem && name ? "gg-dlg-warn" : ""}>{name && problem ? problem : "커밋에 태그를 달아요. 리모트에는 오른쪽 클릭 메뉴의 \"태그 푸시\"로 올려요."}</p>
        <span className="confirm-btns">
          <button type="submit" className="pill dark" disabled={!!problem}>
            만들기
          </button>
          <button type="button" className="pill" onClick={onClose}>
            닫기
          </button>
        </span>
      </form>
    </div>
  );
}

/** 오른쪽 클릭 메뉴를 열 때 Rust에 묻는다 */
export const loadMenu = (root: string, sha: string | null) => call<GitMenu>("git_menu", { root, sha });
export const loadCheckouts = (root: string, sha: string, label: string | null) => call<GitItem[]>("git_checkouts", { root, sha, label });
