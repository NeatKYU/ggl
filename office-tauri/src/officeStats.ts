// 사무실 팀별 안내판이 쓰는 값: 상태 → 색 이름, 컨텍스트가 자동 압축되는 자리.
// 2026-12-11 「아래쪽에 그래프 다 없애자 필요없다」: 아래 지표 띠(한 시간 흐름 · Claude 주간 사용량 · 직원별 숫자)와
// 그 기록(상태가 바뀐 시각, 사용량 `ggl.usageLog`)을 뺐다. 컨텍스트·메모리는 팀별 안내판으로 옮겼다.
import type { Status } from "./types";

export type Tone = "work" | "ask" | "done" | "idle";
export const toneOf = (s: Status): Tone =>
  s === "working" || s === "quiet" ? "work" : s === "blocked" ? "ask" : s === "done" ? "done" : "idle";

// 지표 띠가 남긴 사용량 기록은 이제 아무도 읽지 않는다
try {
  localStorage.removeItem("ggl.usageLog");
} catch {
  // 못 지워도 그만
}

const COMPACT_KEY = "ggl.compactAt";
/** Claude Code 기본 컨텍스트 창. 자동 압축을 한 번도 못 봤을 때 이것에 견준다 */
const DEFAULT_COMPACT = 200_000;
let compact = Number(localStorage.getItem(COMPACT_KEY)) || 0;
/** 대화 기록에서 본 자동 압축 직전 토큰을 기억한다 (마지막 것. 그 대화에서 압축을 못 본 에이전트는 이것에 견준다) */
export function noteCompact(n: number) {
  if (!(n > 0) || n === compact) return;
  compact = n;
  try {
    localStorage.setItem(COMPACT_KEY, String(n));
  } catch {
    // 이번 실행 동안만
  }
}
export const compactAt = () => compact || DEFAULT_COMPACT;
