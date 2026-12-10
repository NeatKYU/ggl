// 에이전트 종류 표시: 각 회사의 공식 아이콘, 직접 추가한 것은 이름 첫 글자 (목록, + 메뉴, 처음 켤 때 고르기).
// (예전에 여기 있던 hide식 동그라미 AgentNode는 에이전트 탭 그래프에만 쓰여서 그래프와 함께 2026-12-10에 뺐다)
import { monoColor, monoLetter } from "./agentKinds";
import { AGENT_ICONS } from "./agentIcons";
import { AgentIconMark, ClaudeMark, CodexMark } from "./brandIcons";
import { Bot } from "./icons";
import type { Kind } from "./types";

export function KindMark({ kind, size }: { kind: Kind; size: number }) {
  if (kind === "claude") return <ClaudeMark size={size} />;
  if (kind === "codex") return <CodexMark size={size} />;
  if (kind === "other" || !kind) return <Bot size={size} />;
  const icon = AGENT_ICONS[kind];
  if (icon) return <AgentIconMark icon={icon} size={size} />;
  // 직접 추가한 에이전트: 이름 첫 글자를 종류마다 다른 색 바탕에
  return (
    <svg className="brand mono" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="6.5" fill={monoColor(kind)} />
      <text x="12" y="16.7" textAnchor="middle" fontSize="14" fontWeight="700" fill="#fff" fontFamily="-apple-system, BlinkMacSystemFont, system-ui, sans-serif">
        {monoLetter(kind)}
      </text>
    </svg>
  );
}
