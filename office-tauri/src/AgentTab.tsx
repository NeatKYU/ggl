// 에이전트 탭: 키퍼 자리에 붙은 대화창 (실험실 채팅 보기를 켜면 Claude는 말풍선).
// 머리 줄(동그라미 · 이름 · 프로젝트 · 메모리, 파일 · 깃 그래프 · 퇴근 단추)은 2026-12-16 「이부분도 필요없을듯」으로 뺐다:
// 누구인지는 왼쪽 목록의 고른 줄, 깃 그래프는 도크 아래 깃 단추(에이전트 탭이면 그 저장소), 퇴근은 줄의 … 메뉴 · 상태 줄의 퇴근 창.
// 에이전트가 끝난 자리(터미널로 돌아옴)는 무슨 화면인지 알려야 해서 그 안내 머리만 남긴다.
// 예전에는 머리 아래에 상태 그래프(나 ─ 에이전트 ─ 팀원·코드·터미널·웹·도구)가 있었는데, 에이전트 속사정이라
// 보지 않아서 2026-12-10에 뺐다 (hide처럼 사람에게는 나를 기다리는 것만).
import { lazy, Suspense, useEffect } from "react";
import { pushDraft } from "./chatDraft";
import { Bot } from "./icons";
import { setSettings, useSettings } from "./settings";
import type { Agent, FileRef } from "./types";

const AgentTerminal = lazy(() => import("./AgentTerminal"));
// 채팅 보기 (설정 › 실험실, 2026-12-16): 켜 두면 Claude · Codex 탭이 채팅 (Codex는 2026-12-17 화면 점검 P4). 처음 열 때만 불러온다.
// 채팅 | 터미널은 에이전트마다가 아니라 앱 전체에 하나 = 설정 › 실험실 › 채팅 보기(`labChat`). 탭 머리 칸은 「전체적으로」로,
// 그 뒤 잠깐 둔 아래 상태 줄 칸은 「그냥 아래쪽에 채팅 터미널은 없애줘」로 뺐다 (2026-12-16)
const ChatView = lazy(() => import("./ChatView"));

type Props = {
  agent: Agent | null;
  /** 탭을 열 때의 제목. 에이전트가 끝나도 남는다. */
  title: string;
  /** 탭이 붙은 키퍼 자리. 에이전트가 끝나 목록에서 빠져도 그 자리의 셸을 계속 보여 준다. */
  tabPane: string | null;
  dark: boolean;
  /** 이 자리에서 난 오류 (끄기 · 퇴근에 실패) */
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
  const lab = useSettings().labChat;
  const canChat = lab && !!pane && (lead?.kind === "claude" || lead?.kind === "codex");
  const view = canChat ? "chat" : "term";
  // 터미널로 보면 채팅에서 쓰던 글을 Claude 입력칸에 넣는다 (2026-12-16 「입력한 내용이 같으면 좋겠어」, `chatDraft.ts`).
  // 허락 · 고르기 창이 떠 있으면 입력칸이 없어서 넣지 않는다
  useEffect(() => {
    if (view === "term" && pane && lead?.kind === "claude" && lead.status !== "blocked") pushDraft(pane);
  }, [view, pane]);
  return (
    <div className="ag">
      {lead ? (
        props.error && <p className="ag-err err">{props.error}</p>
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

      {pane && lead && view === "chat" ? (
        // 채팅을 보는 동안 대화창(xterm)은 내린다: 붙기를 끊고 WebGL 그림판을 놓는다 (다시 터미널로 오면 키퍼가 지금 화면을 보낸다)
        <Suspense fallback={<div className="cv" />}>
          <ChatView
            key={pane}
            pane={pane}
            lead={lead}
            onTerminal={() => setSettings({ labChat: false })}
            focusKey={props.focusKey}
            onOpenFile={props.onOpenFile}
            roots={props.roots}
            paste={props.paste}
          />
        </Suspense>
      ) : pane ? (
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
