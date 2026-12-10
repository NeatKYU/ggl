// 쓸 에이전트 고르기 (herdr의 integrations 화면처럼): 처음 켤 때 한 번 묻고(AgentSetup), 설정 → 에이전트에서 바꾼다.
// 이 맥에 설치된 것(로그인 셸의 PATH)만 켤 수 있다. 목록에 없는 에이전트는 명령으로 직접 추가한다(CustomAgents).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { agentName, commandWord, loadCatalog, useCatalog } from "./agentKinds";
import { KindMark } from "./agentNode";
import { FIRST_AGENTS, setSettings, useSettings } from "./settings";
import type { AgentEntry } from "./types";

/** 목록 한 줄씩: 아이콘 · 이름 · 명령 · 설치됐나 · 켜기 */
/**
 * 설치된 것(과 켜 둔 것)만 펼쳐 두고, 설치 안 된 것은 맨 아래 한 줄로 접는다 (2026-12-09 「접는거 만들어줘 너무 길어」: 24개가 다 펼쳐져 있었다).
 * expand = 처음부터 펼친다 (설정 찾기 칸에 글이 있을 때)
 * detail = 그 에이전트 줄을 누르면 아래에 펴는 옵션 (설정 → 에이전트의 Claude·Codex: 모델·권한·추가 옵션. 2026-12-10 「그 에이전트에 숨겨줘」),
 * null이면 펼 것이 없는 줄. detailsOpen = 펼 것이 있는 줄을 모두 펴 둔다 (설정 찾기가 그 옵션에 맞을 때)
 */
export function AgentPicker({
  value,
  onChange,
  expand = false,
  detail,
  detailsOpen = false,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  expand?: boolean;
  detail?: (id: string) => ReactNode | null;
  detailsOpen?: boolean;
}) {
  const c = useCatalog();
  const [open, setOpen] = useState(false);
  /** 옵션을 펴 둔 줄 */
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  if (c.agents.length === 0) {
    return <p className="ag-note">{c.loading ? "이 맥에 설치된 에이전트를 찾는 중…" : c.error ? `목록을 받지 못했어요: ${c.error}` : "목록이 비었어요"}</p>;
  }
  // 설치된 것 먼저, 그 안에서는 목록 차례 (많이 쓰는 것부터). 설치 안 됐어도 켜 둔 것은 끌 수 있게 위에 둔다
  const top = c.agents.filter((a) => a.path || value.includes(a.id));
  const rest = c.agents.filter((a) => !a.path && !value.includes(a.id));
  // 설치된 게 하나도 없으면 접을 까닭이 없다
  const shown = open || expand || top.length === 0;
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...value.filter((v) => v !== id), id] : value.filter((v) => v !== id);
    // 목록 차례를 지킨다 (+ 메뉴도 이 차례)
    onChange(c.agents.map((a) => a.id).filter((x) => next.includes(x)));
  };
  const row = (a: AgentEntry) => {
    const more = detail?.(a.id) ?? null;
    return (
      <PickRow
        key={a.id}
        a={a}
        on={value.includes(a.id)}
        onChange={(on) => toggle(a.id, on)}
        slot={!!detail}
        detail={more}
        unfolded={detailsOpen || unfolded.has(a.id)}
        onFold={() =>
          setUnfolded((u) => {
            const next = new Set(u);
            if (next.has(a.id)) next.delete(a.id);
            else next.add(a.id);
            return next;
          })
        }
      />
    );
  };
  return (
    <ul className="ag-list">
      {top.map(row)}
      {rest.length > 0 && top.length > 0 && !expand && (
        <li>
          <button type="button" className="ag-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`set-chev${open ? " open" : ""}`}>
              <path d="m9 6 6 6-6 6" />
            </svg>
            설치 안 된 에이전트 {rest.length}개
            <span>{open ? "접기" : "펼치기"}</span>
          </button>
        </li>
      )}
      {shown && rest.map(row)}
    </ul>
  );
}

/** slot = 펼치기 표시 자리를 둔다 (펼 것이 있는 줄과 없는 줄의 아이콘을 맞춘다), detail = 펴면 아래에 보일 옵션 */
function PickRow(props: {
  a: AgentEntry;
  on: boolean;
  onChange: (on: boolean) => void;
  slot?: boolean;
  detail?: ReactNode | null;
  unfolded?: boolean;
  onFold?: () => void;
}) {
  const { a, on, onChange, detail } = props;
  const found = !!a.path;
  const name = (
    <>
      {props.slot && (
        <span className="ag-fold" aria-hidden="true">
          {detail && (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={`set-chev${props.unfolded ? " open" : ""}`}>
              <path d="m9 6 6 6-6 6" />
            </svg>
          )}
        </span>
      )}
      <KindMark kind={a.id} size={18} />
      <span className="ag-name">
        <b>{a.name}</b>
        <code>{a.cmd}</code>
      </span>
    </>
  );
  return (
    <li>
      <div className={`ag-row${found ? "" : " missing"}`} title={a.path ?? `${a.cmd} 명령을 찾지 못했어요 (로그인 셸의 PATH)`}>
        {detail ? (
          <button type="button" className="ag-pick" aria-expanded={!!props.unfolded} onClick={props.onFold} title={`${a.name} 모델·옵션 ${props.unfolded ? "접기" : "펴기"}`}>
            {name}
          </button>
        ) : (
          name
        )}
        <span className={`ag-state${found ? " ok" : ""}`}>{found ? (a.rules ? "설치됨" : "설치됨 · 상태는 화면 움직임으로") : "없음"}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${a.name} 쓰기`}
          className={`set-switch${on ? " on" : ""}`}
          // 없는 에이전트는 켤 수 없다 (켜 둔 것을 끄는 것은 된다)
          disabled={!found && !on}
          onClick={() => onChange(!on)}
        >
          <i />
        </button>
      </div>
      {detail && props.unfolded && <div className="ag-opts">{detail}</div>}
    </li>
  );
}

/** 직접 추가한 에이전트 목록과 더하기 칸 */
export function CustomAgents() {
  const s = useSettings();
  const c = useCatalog();
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [rules, setRules] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const add = () => {
    const n = name.trim();
    const cmd = command.trim();
    if (!n || !cmd) return setProblem("이름과 명령을 모두 넣어 주세요");
    if (s.customAgents.some((a) => a.name === n)) return setProblem("같은 이름이 이미 있어요");
    const id = `custom-${Date.now().toString(36)}`;
    setSettings({ customAgents: [...s.customAgents, { id, name: n, command: cmd, rules: rules || null }] });
    setName("");
    setCommand("");
    setRules("");
    setProblem(null);
    // 새 명령이 설치됐는지 다시 찾는다
    void loadCatalog(true);
  };
  const remove = (id: string) => setSettings({ customAgents: s.customAgents.filter((a) => a.id !== id) });
  const withRules = c.agents.filter((a) => a.rules);
  return (
    <div className="ag-custom">
      {s.customAgents.length > 0 && (
        <ul className="ag-list">
          {s.customAgents.map((a) => {
            const found = c.extra[commandWord(a.command)];
            return (
              <li key={a.id} className={`ag-row${found === null ? " missing" : ""}`}>
                <KindMark kind={a.id} size={18} />
                <span className="ag-name">
                  <b>{a.name}</b>
                  <code>{a.command}</code>
                </span>
                <span className={`ag-state${found ? " ok" : ""}`}>
                  {found === undefined ? "" : found ? "설치됨" : "명령을 못 찾았어요"}
                  {a.rules ? ` · ${agentName(a.rules)} 규칙` : ""}
                </span>
                <button type="button" className="set-btn" onClick={() => remove(a.id)} aria-label={`${a.name} 빼기`}>
                  빼기
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="ag-add">
        <input className="set-input ag-in-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="이름 (Aider)" aria-label="에이전트 이름" spellCheck={false} />
        <input
          className="set-input"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && add()}
          placeholder="명령 (aider --model sonnet)"
          aria-label="띄울 명령"
          spellCheck={false}
        />
        <select className="set-select" value={rules} onChange={(e) => setRules(e.target.value)} aria-label="상태를 읽는 방법" title="일함·기다림·쉼을 무엇으로 읽을지">
          <option value="">상태: 화면이 움직이는지로</option>
          {withRules.map((a) => (
            <option key={a.id} value={a.id}>
              상태: {a.name}처럼 읽기
            </option>
          ))}
        </select>
        <button type="button" className="set-btn" onClick={add}>
          더하기
        </button>
      </div>
      {problem && <p className="ag-note bad">{problem}</p>}
    </div>
  );
}

/** 처음 켤 때 한 번: 어떤 에이전트를 쓰는지 묻는다. 설치된 것을 미리 켜 둔다. */
export function AgentSetup({ onDone }: { onDone: () => void }) {
  const c = useCatalog();
  const [ids, setIds] = useState<string[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // 목록을 받으면 설치된 것을 켠 채로 시작한다 (하나도 없으면 Claude·Codex)
  useEffect(() => {
    if (ids === null && c.agents.length > 0) {
      const found = c.agents.filter((a) => a.path).map((a) => a.id);
      setIds(found.length ? found : FIRST_AGENTS);
    }
  }, [c.agents, ids]);
  useEffect(() => box.current?.focus(), []);
  const finish = () => {
    setSettings({ agents: ids ?? FIRST_AGENTS });
    onDone();
  };
  const found = c.agents.filter((a) => a.path).length;
  return (
    <div className="ag-scrim" role="presentation">
      <div className="ag-dialog" role="dialog" aria-modal="true" aria-labelledby="ag-title" tabIndex={-1} ref={box} onKeyDown={(e) => e.key === "Escape" && finish()}>
        <h2 id="ag-title">어떤 에이전트를 쓰세요?</h2>
        <p className="ag-lead">
          탭 줄의 + 로 띄울 에이전트를 골라요.
          {c.agents.length > 0 && ` 이 맥에서 ${found}개를 찾아 켜 두었어요.`} 나중에 설정 → 에이전트에서 바꾸거나 목록에 없는 것을 직접 더할 수 있어요.
        </p>
        <div className="ag-scroll">
          <AgentPicker value={ids ?? []} onChange={setIds} />
        </div>
        <div className="ag-foot">
          <button type="button" className="ag-go" onClick={finish} disabled={ids === null && c.loading}>
            이렇게 쓸게요
          </button>
        </div>
      </div>
    </div>
  );
}
