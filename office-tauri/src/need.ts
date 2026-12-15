// 나를 기다리는 에이전트 (2026-12-15 페르소나 평가: 끊긴 것은 「부르기 → 데려가기」).
// 허락 기다림(blocked) → 안 읽음(done) 차례로 센다. 「다음 나 필요」(⇧⌘U)가 쓴다.
// (같은 날 넣었던 목록 둘째 줄 · 탭 머리 둘째 줄 · 「답 기다림」은 「대화창을 조금만 올리면 보인다」로 뺐다)
import { agentOrder, projectOrder } from "./agents";
import type { Agent, Desk } from "./types";

export type Need = "blocked" | "done";

/** 목록에 보이는 차례: 프로젝트 순서 → 그 안 에이전트 순서 (⌥1–9, 다음 나 필요) */
export function listOrder(agents: Agent[]): Agent[] {
  return projectOrder(agents).flatMap((p) => agentOrder(agents.filter((a) => a.lead.project === p)));
}

/** 나를 기다리는 에이전트: 허락 → 안 읽음, 같으면 목록 차례. `only`면 그 가운데 하나만 */
export function needQueue(agents: Agent[], only?: Need): Agent[] {
  const of = (d: Desk) => (d.status === "blocked" || d.status === "done" ? d.status : null);
  return listOrder(agents)
    .map((a, i) => ({ a, i, need: of(a.lead) }))
    .filter((x) => x.need && (!only || x.need === only))
    .sort((x, y) => Number(x.need === "done") - Number(y.need === "done") || x.i - y.i)
    .map((x) => x.a);
}

