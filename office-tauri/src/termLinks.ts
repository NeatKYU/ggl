// 대화창 링크 (2026-12-08 「에이전트나 터미널에서 링크가 나오면 ⌘+클릭으로 그 페이지가 열리게」): iTerm처럼 ⌘를 누른 채
// 주소 위에 올리면 밑줄과 손가락, ⌘+누르면 기본 브라우저로 연다 (`open_url`). 그 누르기는 에이전트에 보내지 않는다
// (Claude Code는 마우스를 받아서, 안 막으면 화면 그 자리를 누른 것으로도 간다).
// 주소는 화면 글에서 찾는다: 키퍼가 띄운 Claude Code는 터미널 종류를 몰라서 OSC 8 링크를 달지 않는다 (TERM만 xterm-256color).
// 터미널이 넘쳐서 이은 줄(isWrapped)은 한 줄로 읽는다. Claude Code·Codex는 긴 주소를 스스로 오른쪽 끝에서 끊고 다음 줄에
// 이어 쓰므로(진짜 줄바꿈이라 터미널은 모른다), 주소가 줄 끝까지(오른쪽 끝 몇 칸 안) 차 있고 다음 줄이 그 주소보다 깊지 않은
// 들여쓰기에서 주소 글자로 시작하면 이어 붙인다 (`continues`). Claude Code는 글을 오른쪽 끝 1~2칸 안까지 채운다 (2026-12-08 화면에서 잼).
// 앱이 OSC 8로 단 링크도 ⌘+누르기로 연다 (xterm 기본은 "Do you want to navigate" 확인 창을 띄운다).
// 파일 경로 (2026-12-10 「이런 대화내용 나와서 cmd+클릭하면 skein에 파일 열리도록」): Claude Code는 경로를 색(링크면 밑줄)으로만
// 칠하고 OSC 8을 달지 않아서, 화면 글에서 경로처럼 생긴 낱말(`/`가 있거나 확장자가 있는 것, `:줄`까지)을 찾는다 (`findPaths`).
// 있는 파일인지는 그 자리의 폴더를 아는 대화창이 Skein에 묻고(`ResolvePaths`), 있는 파일에만 링크를 단다. 바로 붙은 한글 조사
// (`docs/app-icons.md에`)는 한글 이름 파일이 없을 때 떼어 본다. 끊어 이은 긴 경로도 주소처럼 붙여 읽는다 (`scan`).
// 찾는 부분은 xterm 없이 시험할 수 있게 화면 줄만 받는다.
import type { IBufferCell, ILink, ILinkHandler, Terminal } from "@xterm/xterm";

/** 주소에 들어가는 글자 (RFC 3986, 영문만: 바로 붙은 한글 조사는 주소가 아니다) */
const URL_CHAR = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/;
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;
/** 오른쪽 끝에서 이만큼 안에서 끝난 주소는 앱이 끊은 것일 수 있다 */
const EDGE = 4;
/** 위아래로 이만큼 줄을 읽는다 (끊어 이은 긴 주소) */
const AROUND = 8;
/** 파일 경로에 들어가는 글자: 글자(한글 이름도), 숫자, `_@+-.~/` */
const PATH_CHAR = /[\p{L}\p{N}_@+\-.~/]/u;
/** 경로 낱말과 뒤의 `:줄[:칸]`. 낱말 가운데서는 시작하지 않는다 (주소 `https://a.com/b`의 `a.com/b`는 경로가 아니다) */
const PATH_RE = /(?<![\p{L}\p{N}_@+\-.~/:])[\p{L}\p{N}_@+\-.~/]+(?::\d+(?::\d+)?)?/gu;

/** 화면 한 줄: 글, 글자(UTF-16 단위)마다 칸, 앞 줄이 넘쳐서 이어진 줄인지 */
export type Row = { text: string; x: number[]; wrapped: boolean };
/** 화면 자리 (x = 칸, y = 버퍼 줄, 둘 다 0부터) */
type At = { x: number; y: number };
/** 찾은 주소: 첫 글자와 마지막 글자 자리 */
export type Found = { url: string; start: At; end: At };
/** 경로 후보 하나: 보인 경로, `:줄`, 링크로 칠할 마지막 글자 자리 */
export type PathCand = { path: string; line?: number; end: At };
/** 찾은 경로 낱말 하나: 후보는 앞 것부터 (붙은 조사를 뗀 것이 뒤에) */
export type PathFound = { start: At; cands: PathCand[] };
/** 경로 후보들 → 열 곳 (없는 파일이면 null). 화면 글만 아는 여기 대신 그 자리의 폴더를 아는 쪽이 묻는다 */
export type ResolvePaths = (cands: { path: string; line?: number }[]) => Promise<(string | null)[]>;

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

/** 화면 글 한 토막과 글자(UTF-16 단위)마다 화면 자리 */
type Spot = { text: string; pos: At[] };
/** 찾은 낱말 하나 (앱이 끊어 다음 줄에 이어 쓴 나머지까지), after = 그 뒤의 글 (줄 끝 빈칸을 떼고 다음 줄을 빈칸 하나로 이어서) */
type Hit = Spot & { after: Spot };

/**
 * rows(i) = 버퍼 i번 줄 (없으면 undefined). y번 줄 둘레에서 re에 맞는 낱말을 모두 찾는다. 터미널이 이은 줄은 한 줄로 읽고,
 * 앱이 오른쪽 끝에서 끊은 긴 낱말은 다음 줄들에 이어 쓴 나머지(ch 글자로 된 첫 낱말, joins가 허락할 때)를 붙인다.
 */
function scan(
  rows: (i: number) => Row | undefined,
  y: number,
  cols: number,
  re: RegExp,
  ch: RegExp,
  joins: (head: string, piece: string, width: number) => boolean,
): Hit[] {
  // 터미널이 이은 줄끼리 한 줄로 묶는다 (위쪽은 묶음 처음부터)
  let top = Math.max(0, y - AROUND);
  while (top > 0 && rows(top)?.wrapped) top--;
  const lines: Spot[] = [];
  for (let i = top; i <= y + AROUND; i++) {
    const r = rows(i);
    if (!r) break;
    if (!r.wrapped || !lines.length) lines.push({ text: "", pos: [] });
    const l = lines[lines.length - 1];
    l.text += r.text;
    for (const x of r.x) l.pos.push({ x, y: i });
  }

  const hits: Hit[] = [];
  /** 앞 줄 낱말의 나머지로 쓴 곳: 묶음 번호 → 거기까지 */
  const used = new Map<number, number>();
  lines.forEach((l, k) => {
    for (const m of l.text.matchAll(re)) {
      const at = m.index ?? 0;
      if (at < (used.get(k) ?? 0)) continue;
      let text = m[0];
      const pos = l.pos.slice(at, at + text.length);
      const startX = pos[0].x;
      let tail = l.text.slice(at + text.length);
      let tailPos = l.pos.slice(at + text.length);
      let last = k;
      // 앱이 오른쪽 끝에서 끊은 긴 낱말: 다음 줄들에 이어 쓴 나머지를 붙인다
      for (let j = k; j + 1 < lines.length; j++) {
        if (tail.trim() || pos[pos.length - 1].x < cols - EDGE) break;
        const next = lines[j + 1];
        const ind = next.text.length - next.text.trimStart().length;
        if (ind > startX) break;
        let n = ind;
        while (n < next.text.length && ch.test(next.text[n])) n++;
        const piece = next.text.slice(ind, n);
        if (!joins(text, piece, cols - ind - EDGE)) break;
        text += piece;
        pos.push(...next.pos.slice(ind, n));
        tail = next.text.slice(n);
        tailPos = next.pos.slice(n);
        last = j + 1;
        used.set(j + 1, n);
      }
      // 뒤의 글: 앱은 빈칸에서 줄을 바꾸니 다음 줄을 빈칸 하나로 잇는다 (빈칸이 든 파일 이름이 두 줄에 걸칠 때)
      const kept = tail.trimEnd().length;
      const after: Spot = { text: tail.slice(0, kept), pos: tailPos.slice(0, kept) };
      const next = lines[last + 1];
      if (next) {
        const ind = next.text.length - next.text.trimStart().length;
        after.text += ` ${next.text.slice(ind)}`;
        after.pos.push(after.pos[kept - 1] ?? pos[pos.length - 1], ...next.pos.slice(ind));
      }
      hits.push({ text, pos, after });
    }
  });
  return hits;
}

/** rows(i) = 버퍼 i번 줄 (없으면 undefined). y번 줄에 걸친 주소를 모두 */
export function findLinks(rows: (i: number) => Row | undefined, y: number, cols: number): Found[] {
  const found: Found[] = [];
  for (const h of scan(rows, y, cols, URL_RE, URL_CHAR, continues)) {
    const clean = trimUrl(h.text);
    if (!/^https?:\/\/[^/?#]/.test(clean)) continue;
    found.push({ url: clean, start: h.pos[0], end: h.pos[clean.length - 1] });
  }
  return found.filter((f) => f.start.y <= y && f.end.y >= y);
}

/** 끊긴 경로의 나머지인가: 앱은 한 줄보다 긴 낱말만 끊는다. 번호 목록 표시와 글자 없는 조각은 잇지 않는다 */
function pathContinues(head: string, piece: string, width: number): boolean {
  return !!piece && head.length + piece.length > width && /[\p{L}\p{N}]/u.test(piece) && !/^\d+[.)]$/.test(piece);
}

/** 이름 끝의 확장자: 영문으로 시작한다 (`v1.2`·`1.5초`는 아니다) */
const EXT = /\.[A-Za-z][A-Za-z0-9]{0,9}$/;

/** 경로처럼 생겼나: `/`가 있거나, 이름 끝에 확장자가 있다 (`v1.2`·`e.g`는 있는 파일인지 물어볼 것도 없다) */
function pathLike(p: string): boolean {
  if (p.length < 2 || p.includes("//") || !/[\p{L}\p{N}]/u.test(p)) return false;
  return p.includes("/") || EXT.test(p);
}

/** 이름에 든 빈칸 뒤 낱말 하나 (macOS 스크린숏 `스크린샷 2026-12-10 오후 5.29.43.png`, 영문은 오전·오후 앞이 좁은 빈칸) */
const SPACED_WORD = /^[ \u00a0\u202f]([\p{L}\p{N}_@+\-.~/]+)/u;
/** 빈칸 뒤로 이만큼 낱말까지 이어 본다 */
const MAX_SPACED = 6;

/** 문장 끝 점(`… docs/a.md.`)을 뗀 것과, 바로 붙은 한글 조사(`docs/app-icons.md에`, `README.md를`)까지 뗀 것 */
function variants(path: string): string[] {
  const whole = path.replace(/\.+$/, "");
  const bare = whole.replace(/\p{Script=Hangul}+$/u, "").replace(/\.+$/, "");
  return bare === whole ? [whole] : [whole, bare];
}

/** y번 줄에 걸친 파일 경로 후보. 있는 파일인지는 모른다 (`linkClicks`가 `ResolvePaths`로 묻는다) */
export function findPaths(rows: (i: number) => Row | undefined, y: number, cols: number): PathFound[] {
  const found: PathFound[] = [];
  for (const h of scan(rows, y, cols, PATH_RE, PATH_CHAR, pathContinues)) {
    const m = /:(\d+)(?::\d+)?$/.exec(h.text);
    const cands: PathCand[] = [];
    const add = (path: string, end: At, line?: number) => {
      if (pathLike(path) && !cands.some((c) => c.path === path)) cands.push({ path, line, end });
    };
    // 이름에 빈칸이 든 그림·문서: `/`가 있고 확장자 없이 끝난 경로(`~/Desktop/스크린샷`) 뒤에 낱말이 이어지다
    // 확장자로 끝나면. 긴 것부터 (`docs/a.md 와 b.md`처럼 이미 파일 이름으로 끝난 경로는 잇지 않는다)
    if (!m && h.text.includes("/") && !variants(h.text).some((v) => EXT.test(v))) {
      const spaced: [string, At][] = [];
      let text = h.text;
      let rest = h.after.text;
      let at = 0;
      for (let i = 0; i < MAX_SPACED; i++) {
        const w = SPACED_WORD.exec(rest);
        if (!w) break;
        text += w[0];
        at += w[0].length;
        rest = rest.slice(w[0].length);
        for (const v of variants(text)) {
          if (EXT.test(v)) spaced.push([v, h.after.pos[at - 1 - (text.length - v.length)]]);
        }
      }
      for (const [path, end] of spaced.reverse()) add(path, end);
    }
    // `:줄`이 있으면 거기까지 칠한다
    const [whole, ...rest] = variants(m ? h.text.slice(0, m.index) : h.text);
    add(whole, h.pos[(m ? h.text.length : whole.length) - 1], m ? Number(m[1]) : undefined);
    for (const v of rest) add(v, h.pos[v.length - 1]);
    if (cands.length && h.pos[0].y <= y && cands.some((c) => c.end.y >= y)) found.push({ start: h.pos[0], cands });
  }
  return found;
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

/** a가 b보다 앞이거나 같은 자리 */
const upTo = (a: At, b: At) => a.y < b.y || (a.y === b.y && a.x <= b.x);
/** xterm 링크 자리(1부터) → 0부터 */
const zero = (p: { x: number; y: number }): At => ({ x: p.x - 1, y: p.y - 1 });

/**
 * 대화창에 링크를 단다. open = 주소(또는 resolve가 준 파일의 열 곳)를 연다. resolve가 있으면 파일 경로에도 링크를 단다.
 * 돌려준 함수를 부르면 뗀다
 */
export function linkClicks(t: Terminal, el: HTMLElement, open: (url: string) => void, resolve?: ResolvePaths): () => void {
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
      const make = (url: string, start: At, end: At) => {
        const link: ILink = {
          range: { start: { x: start.x + 1, y: start.y + 1 }, end: { x: end.x + 1, y: end.y + 1 } },
          text: url,
          decorations: { underline: meta, pointerCursor: meta },
          // 여는 것은 아래 ⌘+누르기가 한다 (xterm은 ⌘ 없이 눌러도 부른다)
          activate: () => {},
          hover: () => {
            hot = { url, link };
            // xterm은 hover를 부른 뒤에 decorations를 바꿀 수 있게 만든다 (그사이 ⌘를 떼거나 눌렀으면 맞춘다)
            window.setTimeout(() => hot?.link === link && show(meta));
          },
          leave: () => {
            if (hot?.link === link) hot = null;
          },
        };
        return link;
      };
      const row = y - 1;
      const urls = findLinks(read, row, t.cols);
      const links = urls.map((f) => make(f.url, f.start, f.end));
      const finish = () => done(links.length ? links : undefined);
      // 주소 안(끊어 이은 주소의 다음 줄 조각)은 경로로 보지 않는다
      const paths = resolve
        ? findPaths(read, row, t.cols).filter((p) => !urls.some((u) => upTo(u.start, p.start) && upTo(p.start, u.end)))
        : [];
      if (!resolve || !paths.length) return finish();
      const cands = paths.flatMap((p) => p.cands);
      resolve(cands.map(({ path, line }) => ({ path, line }))).then(
        (targets) => {
          let i = 0;
          for (const p of paths) {
            // 있는 것 가운데 첫 후보 (한글 이름 파일이 있으면 조사를 떼지 않는다)
            let pick: { target: string; end: At } | undefined;
            for (const c of p.cands) {
              const target = targets[i++];
              if (!pick && target) pick = { target, end: c.end };
            }
            // 빈칸이 든 긴 이름을 골랐으면 그 안의 낱말(`…오후 5.29.43.png`의 `5.29.43.png`)은 따로 달지 않는다
            const inside = pick && links.some((l) => upTo(zero(l.range.start), p.start) && upTo(p.start, zero(l.range.end)));
            if (pick && !inside && pick.end.y >= row) links.push(make(pick.target, p.start, pick.end));
          }
          finish();
        },
        finish,
      );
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
