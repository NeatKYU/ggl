/**
 * 대화창 숨은 입력칸의 글이 `last`에서 `now`로 바뀐 것을 에이전트에 보낼 글로 바꾼다 (`AgentTerminal.tsx`의 `handleTextInput`):
 * 바뀐 곳 하나를 지우개(DEL) + 새 글로. 앞에서 같은 만큼과 뒤에서 같은 만큼을 빼고 가운데만 본다 (앞을 먼저 맞춰서 끝에 덧붙이거나
 * 끝 글자를 바꿔 끼우는 보통 경우는 앞만 보던 때와 같다).
 * 앞만 보던 때는 입력칸 커서가 끝이 아니면 (⌘↑ 같은, xterm이 막지 않은 키가 입력칸 커서를 맨 앞으로 옮긴 뒤) 친 글자 뒤의 글을
 * 다 다시 보내서, Shift+Enter로 아랫줄을 쓰다 윗줄에 쓰면 아랫줄까지 쓴 글이 한 번 더 들어갔다 (2026-12-17).
 * 지우개는 `room`(마지막 줄바꿈 뒤로 이 길로 보낸 글자 수)보다 많이 보내지 않는다. 글자 수는 코드 포인트로 센다 (지우개 하나에 한 글자).
 */
export function textDelta(last: string, now: string, room: number): { data: string; removed: number; added: number } {
  const a = [...last];
  const b = [...now];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  let tail = 0;
  const most = Math.min(a.length, b.length) - same;
  while (tail < most && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const removed = Math.max(0, Math.min(a.length - same - tail, room));
  const added = b.slice(same, b.length - tail);
  return { data: "\x7f".repeat(removed) + added.join(""), removed, added: added.length };
}
