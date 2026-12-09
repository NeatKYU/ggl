// 대화창 링크 찾기(`src/termLinks.ts`) 시험: xterm 없이 화면 줄을 흉내 내서 어떤 주소를 찾는지 본다.
//   cd office-tauri && node --experimental-strip-types --no-warnings scripts/term-links-test.ts
import { findLinks, trimUrl } from "../src/termLinks.ts";
import type { Row } from "../src/termLinks.ts";

const wide = (ch: string) => /[ᄀ-ᅟ㄰-㆏가-힣]/.test(ch);
/** 화면 줄들: 문자열이면 보통 줄, [글, true]면 앞 줄이 넘쳐 이어진 줄. cols칸으로 채운다 */
function screen(cols: number, lines: (string | [string, boolean])[]) {
  const rows: Row[] = lines.map((l) => {
    const [s, wrapped] = typeof l === "string" ? [l, false] : l;
    let text = "";
    const x: number[] = [];
    let c = 0;
    for (const ch of s) {
      text += ch;
      for (let k = 0; k < ch.length; k++) x.push(c);
      c += wide(ch) ? 2 : 1;
    }
    if (c > cols) throw new Error(`줄이 ${cols}칸을 넘어요 (${c}): ${s}`);
    while (c < cols) (text += " "), x.push(c++);
    return { text, x, wrapped };
  });
  return (i: number) => rows[i];
}
let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}
const urls = (cols: number, lines: (string | [string, boolean])[], y: number) => findLinks(screen(cols, lines), y, cols).map((f) => f.url);
const one = (cols: number, lines: (string | [string, boolean])[], y: number) => findLinks(screen(cols, lines), y, cols)[0];

check("문장 끝 마침표", urls(60, ["see https://example.com/a. ok"], 0), ["https://example.com/a"]);
check("붙은 한글 조사", urls(60, ["링크: https://github.com/x/y를 보세요"], 0), ["https://github.com/x/y"]);
check("한글 뒤 칸 자리", one(60, ["링크: https://github.com/x/y를 보세요"], 0).start, { x: 6, y: 0 });
check("마크다운 링크", urls(60, ["[docs](https://x.com/docs) 참고"], 0), ["https://x.com/docs"]);
check("짝 맞는 괄호는 남김", urls(60, ["(https://en.wikipedia.org/wiki/Foo_(bar))"], 0), ["https://en.wikipedia.org/wiki/Foo_(bar)"]);
check("백틱", urls(60, ["`https://x.com/a` 를 열어"], 0), ["https://x.com/a"]);
check("상자 안", urls(60, ["│ https://x.com │"], 0), ["https://x.com"]);
check("두 개", urls(60, ["a https://a.com/1 b http://localhost:1420/?pick=w1:p1"], 0), ["https://a.com/1", "http://localhost:1420/?pick=w1:p1"]);
check("주소가 없는 줄", urls(60, ["그냥 글 http:// 만"], 0), []);
check("trimUrl 따옴표·별표", trimUrl("https://x.com/a'**"), "https://x.com/a");

// 터미널이 넘쳐 이은 줄 (셸)
const soft: (string | [string, boolean])[] = ["https://example.com/", ["very/long/path end", true]];
check("넘친 줄: 아랫줄에서", urls(20, soft, 1), ["https://example.com/very/long/path"]);
check("넘친 줄: 윗줄에서", urls(20, soft, 0), ["https://example.com/very/long/path"]);
check("넘친 줄: 끝 자리", one(20, soft, 1).end, { x: 13, y: 1 });

// Claude Code처럼 오른쪽 끝에서 끊고 들여 써서 이은 긴 주소 (40칸)
const hard = ["⏺ 문서: https://docs.example.com/very/lo", "  ng/path?x=1 을 보세요", "  다음 줄"];
check("앱이 끊은 주소: 윗줄", urls(40, hard, 0), ["https://docs.example.com/very/long/path?x=1"]);
check("앱이 끊은 주소: 아랫줄", urls(40, hard, 1), ["https://docs.example.com/very/long/path?x=1"]);
check("앱이 끊은 주소: 범위", (({ start, end }) => ({ start, end }))(one(40, hard, 1)), { start: { x: 8, y: 0 }, end: { x: 12, y: 1 } });
check("앱이 끊은 주소: 세 줄", urls(30, ["  https://a.example.com/aaaaaa", "  bbbbbbbbbbbbbbbbbb/cccccccc", "  dd/ee 끝"], 2), ["https://a.example.com/aaaaaabbbbbbbbbbbbbbbbbb/ccccccccdd/ee"]);
check("세 줄 가운데 줄은 한 번만", findLinks(screen(30, ["  https://a.example.com/aaaaaa", "  bbbbbbbbbbbbbbbbbb/cccccccc", "  dd/ee 끝"]), 1, 30).length, 1);
check("이은 줄 안의 다른 주소는 따로 세지 않음", urls(40, ["  see https://a.example.com/login?x=1&", "  next=https://b.com/z 끝"], 1), ["https://a.example.com/login?x=1&next=https://b.com/z"]);

// 이으면 안 되는 것
check("다음 줄이 그냥 글", urls(40, ["⏺ 문서는 https://docs.example.com/guide", "  and then run it"], 0), ["https://docs.example.com/guide"]);
check("다음 줄이 번호 목록", urls(40, ["⏺ 문서는 https://docs.example.com/guide", "  1. 설치"], 0), ["https://docs.example.com/guide"]);
check("마침표로 끝난 주소", urls(40, ["⏺ 문서는 https://docs.example.com/guid.", "  /clear 로 지워요"], 0), ["https://docs.example.com/guid"]);
check("오른쪽 끝까지 안 간 주소", urls(40, ["⏺ https://x.com/a", "  /clear 로 지워요"], 0), ["https://x.com/a"]);
check("더 깊이 들여 쓴 다음 줄", urls(40, ["  https://docs.example.com/aaaaaaaaaaaa", "        /usr/bin/thing"], 0), ["https://docs.example.com/aaaaaaaaaaaa"]);
check("주소 뒤에 글이 더 있는 줄", urls(40, ["  https://docs.example.com/aaaa │ 표 칸", "  /usr/bin/thing"], 0), ["https://docs.example.com/aaaa"]);

// 끊긴 자리가 문장 부호 바로 뒤 · 마지막 조각에 /가 없음
const q1 = "https://docs.google.com/document/d/1AbCdEf/edit?";
check("물음표 바로 뒤에서 끊긴 주소", urls(8 + q1.length, ["⏺ 문서: " + q1, "  usp=sharing 끝"], 1), ["https://docs.google.com/document/d/1AbCdEf/edit?usp=sharing"]);
const q2 = "https://example.com/guide/getting-started/install.";
check("점 바로 뒤에서 끊긴 주소", urls(2 + q2.length, ["  " + q2, "  html 을 보세요"], 0), ["https://example.com/guide/getting-started/install.html"]);
const q3 = "https://github.com/NeatKYU/ggl/pull/4";
check("짧은 마지막 조각", urls(2 + q3.length, ["  " + q3, "  2 를 보세요"], 0), ["https://github.com/NeatKYU/ggl/pull/42"]);
// 오른쪽 끝에서 마침 끝난 주소 다음 줄
const l1 = "https://docs.example.com/aaaaaaaaaaaa";
check("목록 표시 - 다음 줄", urls(4 + l1.length, ["  - " + l1, "  - 둘째"], 0), [l1]);
check("번호 목록 다음 줄", urls(5 + l1.length, ["  1. " + l1, "  2. 둘째"], 0), [l1]);
check("다른 주소로 시작하는 줄", urls(2 + l1.length, ["  " + l1, "  https://b.example.com/x"], 0), [l1]);
const p1 = "https://github.com/NeatKYU/ggl/pull/42";
check("넓은 화면에서 짧은 주소 다음 글", urls(12 + p1.length + 1, ["⏺ 자세한 건 " + p1, "  Skein을 다시 켜면 보여요"], 0), [p1]);
check("화면 줄 모음 없이 맨 아래 줄", findLinks(screen(30, ["https://x.com/a"]), 0, 30).length, 1);

console.log(failed ? `\n${failed}개 실패` : "\n모두 통과");
process.exit(failed ? 1 : 0);
