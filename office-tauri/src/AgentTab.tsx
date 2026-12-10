// 에이전트 탭: 머리 한 줄(이름·프로젝트·상태, 파일·깃 그래프·퇴근 단추) 아래에 키퍼 창에 붙은 대화창.
// 예전에는 머리 아래에 상태 그래프(나 ─ 에이전트 ─ 도우미·코드·터미널·웹·도구)가 있었는데, 에이전트 속사정이라
// 보지 않아서 2026-12-10에 뺐다 (hide처럼 사람에게는 나를 기다리는 것만).
import { lazy, Suspense } from "react";
import { IconButton, kindLabel, mb, STATUS_TEXT } from "./agents";
import { Bot, Files, GitGraph, Leave } from "./icons";
import type { Agent } from "./types";

const AgentTerminal = lazy(() => import("./AgentTerminal"));

type Props = {
  agent: Agent | null;
  /** 탭을 열 때의 제목. 에이전트가 끝나도 남는다. */
  title: string;
  /** 탭이 붙은 키퍼 창. 에이전트가 끝나 목록에서 빠져도 그 창의 셸을 계속 보여 준다. */
  tabPane: string | null;
  dark: boolean;
  onSleep: (panes: string[]) => void;
  onGit: (cwd: string) => void;
  onFiles: (cwd: string) => void;
  leaving: string[];
  error?: string;
  /** 바뀌면 대화창에 포커스 (옆 패널·탭 줄에서 이 탭을 연 것, App.tsx의 `focusTerm`) */
  focusKey: number;
};

export default function AgentTab(props: Props) {
  const lead = props.agent?.lead;
  const pane = lead?.pane ?? props.tabPane;
  return (
    <div className="ag">
      {lead ? (
        <header className="ag-head">
          <span className="ag-title">
            <b>{lead.title}</b>
            <span>
              {lead.project} · {kindLabel(lead.kind)}
              {lead.mem_mb != null && ` · ${mb(lead.mem_mb)}`}
            </span>
          </span>
          <span className={`state ${lead.status}`}>{STATUS_TEXT[lead.status]}</span>
          <span className="grow" />
          {props.error && <span className="err">{props.error}</span>}
          <IconButton label="이 저장소의 파일 목록" onClick={() => props.onFiles(lead.cwd)}>
            <Files size={16} />
          </IconButton>
          <IconButton label="이 저장소의 깃 그래프 (⌃⇧G)" onClick={() => props.onGit(lead.cwd)}>
            <GitGraph size={16} />
          </IconButton>
          {lead.can_sleep && pane && (
            <IconButton
              label={props.leaving.includes(pane) ? "퇴근시키는 중…" : "퇴근시키기 (Ctrl+C로 닫고, 나중에 같은 대화로 깨워요)"}
              onClick={() => props.onSleep([pane])}
              disabled={props.leaving.length > 0}
            >
              <Leave size={16} />
            </IconButton>
          )}
        </header>
      ) : (
        <header className="ag-head">
          <span className="ag-title">
            <b>{props.title}</b>
            <span>
              {pane ? "에이전트가 끝나서 그 창의 터미널이에요. 여기서 다시 claude를 켜면 에이전트로 돌아와요" : "이 에이전트는 끝났거나 퇴근했어요. 탭을 닫아도 돼요."}
            </span>
          </span>
          <span className="state shell">터미널</span>
        </header>
      )}

      {pane ? (
        <div className="ag-term">
          <Suspense fallback={<div className="agt-note">대화창 여는 중…</div>}>
            <AgentTerminal pane={pane} dark={props.dark} alive={!!lead} focusKey={props.focusKey} />
          </Suspense>
        </div>
      ) : (
        <div className="ag-gone">
          <Bot size={28} />
        </div>
      )}
    </div>
  );
}
