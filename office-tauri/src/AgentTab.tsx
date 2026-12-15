// 에이전트 탭: 머리 한 줄(상태 점·이름·프로젝트, 파일·깃 그래프·퇴근 단추) 아래에 키퍼 자리에 붙은 대화창.
// 상태는 제목 왼쪽에 옆 목록과 같은 점으로 (일하는 중·안 읽음이면 맥박, 글은 말풍선). 2026-12-10 「쉬는중 일하는중
// 제목 왼쪽에 놔줘, pulse 애니메이션 사이드처럼, 배지로 말고」 전에는 제목 오른쪽에 「쉬는 중」 같은 글자 배지였다.
// 예전에는 머리 아래에 상태 그래프(나 ─ 에이전트 ─ 팀원·코드·터미널·웹·도구)가 있었는데, 에이전트 속사정이라
// 보지 않아서 2026-12-10에 뺐다 (hide처럼 사람에게는 나를 기다리는 것만).
import { lazy, Suspense } from "react";
import { IconButton, kindLabel, mb, StatusIcon } from "./agents";
import { Bot, Files, GitGraph, Leave } from "./icons";
import { hint } from "./shortcuts";
import type { Agent, FileRef } from "./types";

const AgentTerminal = lazy(() => import("./AgentTerminal"));

type Props = {
  agent: Agent | null;
  /** 탭을 열 때의 제목. 에이전트가 끝나도 남는다. */
  title: string;
  /** 탭이 붙은 키퍼 자리. 에이전트가 끝나 목록에서 빠져도 그 자리의 셸을 계속 보여 준다. */
  tabPane: string | null;
  dark: boolean;
  onSleep: (panes: string[]) => void;
  onGit: (cwd: string) => void;
  onFiles: (cwd: string) => void;
  leaving: string[];
  error?: string;
  /** 바뀌면 대화창에 포커스 (옆 패널·탭 줄에서 이 탭을 연 것, App.tsx의 `focusTerm`) */
  focusKey: number;
  /** 대화창의 파일 경로를 ⌘+클릭했다 */
  onOpenFile: (f: FileRef) => void;
  /** Skein의 프로젝트들 (대화창의 파일 경로를 찾을 때) */
  roots: string[];
  /** 대화창 입력칸에 붙일 글 (깃 그래프 비교 칸의 「에이전트에게」). Enter는 사람이 친다 */
  paste?: { text: string; n: number } | null;
};

export default function AgentTab(props: Props) {
  const lead = props.agent?.lead;
  const pane = lead?.pane ?? props.tabPane;
  return (
    <div className="ag">
      {lead ? (
        <header className="ag-head">
          <span className="ag-title">
            <span className="ag-name">
              <StatusIcon status={lead.status} />
              <b>{lead.title}</b>
            </span>
            <span>
              {lead.project} · {kindLabel(lead.kind)}
              {lead.mem_mb != null && ` · ${mb(lead.mem_mb)}`}
            </span>
          </span>
          <span className="grow" />
          {props.error && <span className="err">{props.error}</span>}
          <IconButton label="이 저장소의 파일 목록" onClick={() => props.onFiles(lead.cwd)}>
            <Files size={16} />
          </IconButton>
          <IconButton label={`이 저장소의 깃 그래프${hint("git")}`} onClick={() => props.onGit(lead.cwd)}>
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
              {pane ? "에이전트가 끝나서 그 자리의 터미널이에요. 여기서 다시 claude를 켜면 에이전트로 돌아와요" : "이 에이전트는 끝났거나 퇴근했어요. 탭을 닫아도 돼요."}
            </span>
          </span>
          <span className="state shell">터미널</span>
        </header>
      )}

      {pane ? (
        <div className="ag-term">
          <Suspense fallback={<div className="agt-note">대화창 여는 중…</div>}>
            <AgentTerminal
              pane={pane}
              dark={props.dark}
              alive={!!lead}
              focusKey={props.focusKey}
              onOpenFile={props.onOpenFile}
              roots={props.roots}
              paste={props.paste}
            />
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
