// 채팅 입력칸과 터미널(Claude 입력칸)이 같은 쓰던 글을 쓰게 (2026-12-16 「채팅모드로 on/off 하는데 입력한 내용이 같으면 좋겠어」).
// 채팅에서 쓰던 글은 자리마다 앱이 켜져 있는 동안 기억하고(`drafts`), 터미널로 바꾸면 Claude 입력칸에 넣는다 (`agent_type`: 있던 글은 바꾸고 Enter는 안 친다).
// 채팅으로 바꾸면 Claude 입력칸에 쓰던 글을 화면에서 읽어(`agent_draft`, `prompt.rs`) 채팅 입력칸에 옮긴다.
// 어느 쪽이 새것인지는 마지막으로 맞춘 글(`synced`)과 견준다: 채팅 글이 그것과 다르면 채팅에서 고친 것, 터미널 글이 다르면 터미널에서 고친 것.
// 화면에서 읽은 글은 접힌 줄을 다시 붙인 것이라 빈칸이 조금 다를 수 있어서, 빈칸을 하나로 줄여 견준다.
import { call } from "./bridge";

/** 채팅 입력칸에 쓰던 글 (자리마다) */
export const drafts = new Map<string, string>();
/** 마지막으로 채팅과 터미널이 같았던 글 */
const synced = new Map<string, string>();
/** 터미널에 넣는 중 (곧바로 채팅으로 돌아오면 넣기가 끝난 뒤에 읽는다) */
const pushing = new Map<string, Promise<void>>();

type Input = { text: string; rows: number; pasted: boolean };

const norm = (t: string) => t.replace(/\s+/g, " ").trim();

/** 터미널로 바꿨다: 채팅에서 고친 글이 있으면 Claude 입력칸에 넣는다 */
export function pushDraft(pane: string) {
  const text = drafts.get(pane) ?? "";
  if (norm(text) === norm(synced.get(pane) ?? "")) return;
  const before = pushing.get(pane) ?? Promise.resolve();
  const p: Promise<void> = before
    .then(() => call("agent_type", { pane, text }))
    .then(() => void synced.set(pane, text))
    .catch(() => {})
    .finally(() => {
      if (pushing.get(pane) === p) pushing.delete(pane);
    });
  pushing.set(pane, p);
}

/** 채팅으로 바꿨다: 터미널에서 고친 글이면 그 글을 돌려준다 (null = 채팅 입력칸을 그대로 둔다) */
export async function pullDraft(pane: string): Promise<string | null> {
  await pushing.get(pane);
  const input = await call<Input | null>("agent_draft", { pane }).catch(() => null);
  // 입력칸이 안 보이거나(허락 · 고르기 창) 붙여 넣은 글 · 그림이 접혀 있으면 글로 옮길 수 없다
  if (!input || input.pasted) return null;
  const last = synced.get(pane);
  const chat = drafts.get(pane) ?? "";
  if (last === undefined) {
    // 처음 맞춰 본다: 채팅에 쓰던 글이 있으면 그것을 두고 (터미널로 바꿀 때 넣는다), 없으면 터미널 글을 가져온다
    if (chat.trim()) return null;
    synced.set(pane, input.text);
    return input.text || null;
  }
  if (norm(input.text) === norm(last)) return null;
  synced.set(pane, input.text);
  return input.text;
}

/** 채팅에서 보냈다: 두 입력칸 다 비었다 */
export function sentDraft(pane: string) {
  drafts.delete(pane);
  synced.set(pane, "");
}
