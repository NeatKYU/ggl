// 대화창 글자 입력(`src/textDelta.ts`) 시험: 숨은 입력칸의 글이 바뀔 때 에이전트에 무엇을 보내는지 본다.
//   cd office-tauri && node --experimental-strip-types --no-warnings scripts/term-input-test.ts
import { strict as assert } from "node:assert";
import { textDelta } from "../src/textDelta.ts";

const DEL = "\x7f";
let failed = 0;
function check(name: string, last: string, now: string, room: number, want: string) {
  const got = textDelta(last, now, room).data;
  try {
    assert.equal(got, want);
    console.log(`ok   ${name}`);
  } catch {
    failed++;
    console.log(`FAIL ${name}: ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`);
  }
}

/** 입력칸 글을 차례로 바꿔 가며 보낸 것을 모은다 (`handleTextInput`의 flush와 같은 셈). "|"는 줄바꿈 (Shift+Enter: room을 0으로) */
function run(steps: string[]): string[] {
  let last = "";
  let room = 0;
  const sent: string[] = [];
  for (const s of steps) {
    if (s === "|") {
      room = 0;
      continue;
    }
    const d = textDelta(last, s, room);
    if (d.data) sent.push(d.data);
    room = room - d.removed + d.added;
    last = s;
  }
  return sent;
}

// 보통: 끝에 덧붙이기, 끝 글자 바꿔 끼우기 (한글 입력기)
check("끝에 덧붙이기", "ab", "abc", 2, "c");
check("끝 글자 바꿔 끼우기", "아", "안", 1, `${DEL}안`);
check("확정하며 같은 글자로 다시 바꿔 끼우기", "안녕", "안녕", 2, "");
check("줄바꿈 앞 글자는 지우지 않는다", "가", "각", 0, "각");
check("지우개는 보낸 만큼만", "abc", "a", 1, DEL);

// 2026-12-17: Shift+Enter로 아랫줄을 쓰다 윗줄로 올라가 쓰면 아랫줄 글이 한 번 더 들어갔다.
// ⌘↑(xterm이 막지 않는다)나 한글 조합 중 ↑가 숨은 입력칸 커서를 맨 앞으로 옮기고, 그 뒤 친 글자가 맨 앞에 들어갔다.
check("커서가 맨 앞일 때 친 글자", "abcdef", "xabcdef", 3, "x");
check("커서가 맨 앞일 때 한글 바꿔 끼우기", "ㅎabcdef", "하abcdef", 1, `${DEL}하`);
check("가운데에서 바꿔 끼우기 (같은 글자 옆)", "가가", "각가", 1, `${DEL}각`);
assert.deepEqual(run(["a", "ab", "abc", "|", "abcd", "abcde", "abcdef", "xabcdef", "xyabcdef"]), [
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "x",
  "y",
]);
console.log("ok   윗줄에 쓰기 (영문)");
assert.deepEqual(run(["ㅇ", "아", "안", "|", "안ㄴ", "안녀", "안녕", "ㅎ안녕", "하안녕", "한안녕"]), [
  "ㅇ",
  `${DEL}아`,
  `${DEL}안`,
  "ㄴ",
  `${DEL}녀`,
  `${DEL}녕`,
  "ㅎ",
  `${DEL}하`,
  `${DEL}한`,
]);
console.log("ok   윗줄에 쓰기 (한글)");

// 넓은 글자(이모지)는 지우개 하나
check("이모지 뒤에 덧붙이기", "a😀", "a😀b", 2, "b");
check("이모지 지우기", "a😀", "a", 2, DEL);

if (failed) {
  console.log(`${failed}개 실패`);
  process.exit(1);
}
console.log("모두 통과");
