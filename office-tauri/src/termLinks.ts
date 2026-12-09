// 대화창 링크 (2026-12-08 「에이전트나 터미널에서 링크가 나오면 ⌘+클릭으로 그 페이지가 열리게」): iTerm처럼 ⌘를 누른 채
// 주소 위에 올리면 밑줄과 손가락, ⌘+누르면 기본 브라우저로 연다 (`open_url`). 그 누르기는 에이전트에 보내지 않는다
// (Claude Code는 마우스를 받아서, 안 막으면 화면 그 자리를 누른 것으로도 간다).
// 주소는 화면 글에서 찾는다: 키퍼가 띄운 Claude Code는 터미널 종류를 몰라서 OSC 8 링크를 달지 않는다 (TERM만 xterm-256color).
// 터미널이 넘쳐서 이은 줄(isWrapped)은 한 줄로 읽는다. Claude Code·Codex는 긴 주소를 스스로 오른쪽 끝에서 끊고 다음 줄에
// 이어 쓰므로(진짜 줄바꿈이라 터미널은 모른다), 주소가 줄 끝까지(오른쪽 끝 몇 칸 안) 차 있고 다음 줄이 그 주소보다 깊지 않은
// 들여쓰기에서 주소 글자로 시작하면 이어 붙인다 (`continues`). Claude Code는 글을 오른쪽 끝 1~2칸 안까지 채운다 (2026-12-08 화면에서 잼).
// 앱이 OSC 8로 단 링크도 ⌘+누르기로 연다 (xterm 기본은 "Do you want to navigate" 확인 창을 띄운다).
// 찾는 부분은 xterm 없이 시험할 수 있게 화면 줄만 받는다.
import type { IBufferCell, ILink, ILinkHandler, Terminal } from "@xterm/xterm";

/** 주소에 들어가는 글자 (RFC 3986, 영문만: 바로 붙은 한글 조사는 주소가 아니다) */
const URL_CHAR = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/;
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;
/** 오른쪽 끝에서 이만큼 안에서 끝난 주소는 앱이 끊은 것일 수 있다 */
const EDGE = 4;
/** 위아래로 이만큼 줄을 읽는다 (끊어 이은 긴 주소) */
const AROUND = 8;

/** 화면 한 줄: 글, 글자(UTF-16 단위)마다 칸, 앞 줄이 넘쳐서 이어진 줄인지 */
export type Row = { text: string; x: number[]; wrapped: boolean };
/** 찾은 주소: 첫 글자와 마지막 글자 자리 (x = 칸, y = 버퍼 줄, 둘 다 0부터) */
export type Found = { url: string; start: { x: number; y: number }; end: { x: number; y: number } };

/** 주소 끝의 문장 부호와 짝 없는 닫는 괄호를 뗀다 */
export function trimUrl(s: string): string {
  let u = s;
  const more = (open: string, close: string) => u.split(close).length > u.split(open).length;
  for (;;) {
    const c = u[u.length - 1] ?? "";
    if ((c && ".,;:!?'\"*".includes(c)) || (c === ")" && more("(", ")")) || (c === "]" && more("[", "]"))) u = u.slice(0, -1);
    else return u;
  }
}

/**
 * 다음 줄 첫 낱말 piece가 끊긴 주소 url의 나머지인가. 앱은 한 줄보다 긴 낱말만 중간에서 끊으니 이은 길이가 한 줄(width)보다
 * 길어야 한다: 오른쪽 끝에서 마침 끝난 짧은 주소 다음 줄의 글(`Skein을`)·목록 표시(`-`, `2.`)를 붙이지 않는다.
 * 마지막 조각은 짧아서 /가 없을 수 있다 (`…/pull/4` + `2`).
 */
function continues(url: string, piece: string, width: number): boolean {
  if (!piece || url.length + piece.length <= width) return false;
  // 새 주소, 번호 목록 표시, 글자 없는 기호
  if (/^https?:\/\//.test(piece) || /^\d+[.)]$/.test(piece) || !/[A-Za-z0-9]/.test(piece)) return false;
  // 문장 부호로 끝난 주소 다음 줄이 /로 시작하면 (`/clear`, `/Users/…`) 다른 글로 본다. 글자로 시작하면 `.html`·`?usp=`처럼 이어진 것
  return trimUrl(url) === url || /^[A-Za-z0-9]/.test(piece);
}

/** rows(i) = 버퍼 i번 줄 (없으면 undefined). y번 줄에 걸친 주소를 모두 */
export function findLinks(rows: (i: number) => Row | undefined, y: number, cols: number): Found[] {
  // 터미널이 이은 줄끼리 한 줄로 묶는다 (위쪽은 묶음 처음부터)
  let top = Math.max(0, y - AROUND);
  while (top > 0 && rows(top)?.wrapped) top--;
  const lines: { text: string; pos: { x: number; y: number }[] }[] = [];
  for (let i = top; i <= y + AROUND; i++) {
    const r = rows(i);
    if (!r) break;
    if (!r.wrapped || !lines.length) lines.push({ text: "", pos: [] });
    const l = lines[lines.length - 1];
    l.text += r.text;
    for (const x of r.x) l.pos.push({ x, y: i });
  }

  const found: Found[] = [];
  /** 앞 줄 주소의 나머지로 쓴 곳: 묶음 번호 → 거기까지 */
  const used = new Map<number, number>();
  lines.forEach((l, k) => {
    for (const m of l.text.matchAll(URL_RE)) {
      const at = m.index ?? 0;
      if (at < (used.get(k) ?? 0)) continue;
      let url = m[0];
      const pos = l.pos.slice(at, at + url.length);
      const startX = pos[0].x;
      let tail = l.text.slice(at + url.length);
      // 앱이 오른쪽 끝에서 끊은 긴 주소: 다음 줄들에 이어 쓴 나머지를 붙인다
      for (let j = k; j + 1 < lines.length; j++) {
        if (tail.trim() || pos[pos.length - 1].x < cols - EDGE) break;
        const next = lines[j + 1];
        const ind = next.text.length - next.text.trimStart().length;
        if (ind > startX) break;
        let n = ind;
        while (n < next.text.length && URL_CHAR.test(next.text[n])) n++;
        const piece = next.text.slice(ind, n);
        if (!continues(url, piece, cols - ind - EDGE)) break;
        url += piece;
        pos.push(...next.pos.slice(ind, n));
        tail = next.text.slice(n);
        used.set(j + 1, n);
      }
      const clean = trimUrl(url);
      if (!/^https?:\/\/[^/?#]/.test(clean)) continue;
      found.push({ url: clean, start: pos[0], end: pos[clean.length - 1] });
    }
  });
  return found.filter((f) => f.start.y <= y && f.end.y >= y);
}

/** xterm 버퍼 줄을 Row로 (넓은 글자의 둘째 칸은 건너뛴다) */
function rowsOf(t: Terminal): (i: number) => Row | undefined {
  let cell: IBufferCell | undefined;
  return (i) => {
    const b = t.buffer.active;
    const line = b.getLine(i);
    if (!line) return undefined;
    cell ??= b.getNullCell();
    let text = "";
    const x: number[] = [];
    for (let c = 0; c < line.length; c++) {
      if (!line.getCell(c, cell) || cell.getWidth() === 0) continue;
      const s = cell.getChars() || " ";
      text += s;
      for (let k = 0; k < s.length; k++) x.push(c);
    }
    return { text, x, wrapped: line.isWrapped };
  };
}

/** 대화창에 링크를 단다. open = 주소를 연다. 돌려준 함수를 부르면 뗀다 */
export function linkClicks(t: Terminal, el: HTMLElement, open: (url: string) => void): () => void {
  /** 마우스가 올라가 있는 링크 (OSC 8 링크는 link 없이) */
  let hot: { url: string; link?: ILink } | null = null;
  /** ⌘+누른 링크 (떼었을 때 같은 링크 위면 연다) */
  let pressed: string | null = null;
  /** ⌘를 누르고 있는지 (키·마우스 이벤트마다 맞춘다). 일하는 에이전트가 그 줄을 다시 그리면 xterm이 링크를 새로 만드는데,
   *  그때 받는 마우스 이벤트는 마지막으로 움직였을 때 것이라 ⌘만 누르고 가만히 있으면 밑줄이 꺼졌다 */
  let meta = false;
  /** ⌘를 누르고 있을 때만 밑줄·손가락 (xterm이 올린 뒤의 decorations 값을 바꾸면 바로 반영한다) */
  const show = (on: boolean) => {
    const d = hot?.link?.decorations;
    if (d && (d.underline !== on || d.pointerCursor !== on)) Object.assign(d, { underline: on, pointerCursor: on });
  };
  const read = rowsOf(t);
  const provider = t.registerLinkProvider({
    provideLinks(y, done) {
      const links = findLinks(read, y - 1, t.cols).map((f) => {
        const link: ILink = {
          range: { start: { x: f.start.x + 1, y: f.start.y + 1 }, end: { x: f.end.x + 1, y: f.end.y + 1 } },
          text: f.url,
          decorations: { underline: meta, pointerCursor: meta },
          // 여는 것은 아래 ⌘+누르기가 한다 (xterm은 ⌘ 없이 눌러도 부른다)
          activate: () => {},
          hover: () => {
            hot = { url: f.url, link };
            // xterm은 hover를 부른 뒤에 decorations를 바꿀 수 있게 만든다 (그사이 ⌘를 떼거나 눌렀으면 맞춘다)
            window.setTimeout(() => hot?.link === link && show(meta));
          },
          leave: () => {
            if (hot?.link === link) hot = null;
          },
        };
        return link;
      });
      done(links.length ? links : undefined);
    },
  });
  const before = t.options.linkHandler;
  const osc: ILinkHandler = {
    activate: () => {},
    hover: (_e, url) => void (hot = { url }),
    leave: (_e, url) => void (hot && !hot.link && hot.url === url && (hot = null)),
  };
  t.options.linkHandler = osc;

  const track = (e: KeyboardEvent | MouseEvent) => {
    meta = e.metaKey;
    show(meta);
  };
  const off = () => {
    meta = false;
    show(false);
  };
  // ⌘+누르기는 xterm(선택, 에이전트로 보내는 마우스)까지 가지 않게 잡는다
  const down = (e: MouseEvent) => {
    if (e.button !== 0 || !e.metaKey || !hot) return;
    pressed = hot.url;
    e.preventDefault();
    e.stopPropagation();
  };
  const up = (e: MouseEvent) => {
    const url = pressed;
    if (url === null) return;
    pressed = null;
    if (!el.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    if (hot?.url === url) open(url);
  };
  window.addEventListener("keydown", track, true);
  window.addEventListener("keyup", track, true);
  window.addEventListener("blur", off);
  window.addEventListener("mouseup", up, true);
  el.addEventListener("mousemove", track);
  el.addEventListener("mousedown", down, true);
  return () => {
    provider.dispose();
    if (t.options.linkHandler === osc) t.options.linkHandler = before ?? null;
    window.removeEventListener("keydown", track, true);
    window.removeEventListener("keyup", track, true);
    window.removeEventListener("blur", off);
    window.removeEventListener("mouseup", up, true);
    el.removeEventListener("mousemove", track);
    el.removeEventListener("mousedown", down, true);
  };
}
