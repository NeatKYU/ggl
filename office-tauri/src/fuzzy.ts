// ⌘P 빠른 열기의 찾기 (VS Code·fzf처럼): 친 글자가 경로에 차례대로 들어 있으면 맞은 것이고,
// 파일 이름 안에서, 글자가 이어서, 단어 첫 글자에서 맞을수록 점수가 높다.
// 글자를 앞에서부터 처음 보이는 곳에 맞추면 "login_event.dart"의 l·o가 "lib/presentation"에 먼저 잡혀서,
// 이름이 통째로 맞는 파일이 5등으로 밀렸다. 그래서 맞출 수 있는 자리 가운데 점수가 가장 높은 것을 고른다 (동적 계획법).

export type Match = {
  score: number;
  /** 경로에서 맞은 글자의 위치 (목록에서 칠한다) */
  hits: number[];
};

const MATCH = 16;
/** 건너뛴 글자: 처음 한 글자 -3, 그 뒤로 한 글자마다 -1 */
const GAP_START = -3;
const GAP_EXT = -1;
/** 맨 앞·`/` 뒤 */
const BOUNDARY = 8;
/** `_` `-` `.` 공백 뒤 */
const WORD = 7;
/** 소문자 다음 대문자 (AppState의 S), 글자 다음 숫자 */
const CAMEL = 6;
/** 이어서 맞은 글자. 단어 첫 글자에서 시작한 줄이면 그 점수를 끝까지 이어 받는다 */
const RUN = 4;
/** 경로로 찾을 때 파일 이름 안에서 맞은 글자 */
const IN_NAME = 2;
/** 이름이 통째로 같음 > 이름이 그 글자로 시작 > 이름 안에서 맞음 > 경로에서 맞음 */
const TIER = 100_000;
const NEG = -1e9;

const isLower = (c: string) => c >= "a" && c <= "z";
const isUpper = (c: string) => c >= "A" && c <= "Z";
const isDigit = (c: string) => c >= "0" && c <= "9";

function bonus(text: string, i: number): number {
  if (i === 0) return BOUNDARY;
  const prev = text[i - 1];
  const cur = text[i];
  if (prev === "/") return BOUNDARY;
  if (prev === "_" || prev === "-" || prev === "." || prev === " ") return WORD;
  if ((isLower(prev) && isUpper(cur)) || (!isDigit(prev) && isDigit(cur))) return CAMEL;
  return 0;
}

/** 작은 글자로 (글자 수가 바뀌는 드문 글자는 그대로 둬서 위치가 어긋나지 않게) */
function lower(text: string): string {
  const low = text.toLowerCase();
  if (low.length === text.length) return low;
  return text.replace(/[\s\S]/g, (c) => {
    const l = c.toLowerCase();
    return l.length === 1 ? l : c;
  });
}

// 표를 파일마다 새로 만들지 않고 돌려 쓴다
let H = new Int32Array(0);
let R = new Int8Array(0);
let P = new Int32Array(0);

/** `q`를 `text[from..]`에 맞춘 가장 좋은 점수와 위치. 못 맞추면 null */
function align(text: string, low: string, from: number, q: string, name: number): Match | null {
  const n = text.length;
  const m = q.length;
  if (m === 0 || m > n - from) return null;
  // 글자마다 맞을 수 있는 가장 앞 자리(앞에서부터)와 가장 뒤 자리(뒤에서부터). 표는 그 사이만 채운다
  const first = new Int32Array(m);
  const last = new Int32Array(m);
  let at = from;
  for (let j = 0; j < m; j++) {
    at = low.indexOf(q[j], at);
    if (at < 0) return null;
    first[j] = at++;
  }
  at = n - 1;
  for (let j = m - 1; j >= 0; j--) {
    at = low.lastIndexOf(q[j], at);
    last[j] = at--;
  }

  const size = m * n;
  if (H.length < size) {
    H = new Int32Array(size * 2);
    R = new Int8Array(size * 2);
    P = new Int32Array(size * 2);
  }
  const cell = (j: number, i: number) => (j >= 0 && i >= first[j] && i <= last[j] ? H[j * n + i] : NEG);

  for (let j = 0; j < m; j++) {
    const row = j * n;
    // 건너뛰고 맞추는 경우의 가장 좋은 앞 글자 점수 (건너뛴 만큼 깎은 값)와 그 자리
    let gap = NEG;
    let gapAt = -1;
    const start = j === 0 ? first[0] : first[j - 1] + 1;
    for (let i = start; i <= last[j]; i++) {
      if (j > 0) {
        gap += GAP_EXT;
        const k = i - 2;
        const prev = cell(j - 1, k);
        if (prev > NEG && prev + GAP_START > gap) {
          gap = prev + GAP_START;
          gapAt = k;
        }
      }
      if (i < first[j]) continue;
      if (low[i] !== q[j]) {
        H[row + i] = NEG;
        continue;
      }
      const b = bonus(text, i);
      const own = MATCH + (i >= name ? IN_NAME : 0);
      if (j === 0) {
        H[row + i] = own + b * 2;
        R[row + i] = b;
        P[row + i] = -1;
        continue;
      }
      let best = NEG;
      let from = -1;
      let run = b;
      const joined = cell(j - 1, i - 1);
      if (joined > NEG) {
        const r = R[row - n + i - 1];
        best = joined + own + Math.max(b, r, RUN);
        from = i - 1;
        run = Math.max(b, r);
      }
      if (gap > NEG && gap + own + b > best) {
        best = gap + own + b;
        from = gapAt;
        run = b;
      }
      H[row + i] = best;
      R[row + i] = run;
      P[row + i] = from;
    }
  }

  let best = NEG;
  let end = -1;
  for (let i = first[m - 1]; i <= last[m - 1]; i++) {
    const v = H[(m - 1) * n + i];
    if (v > best) {
      best = v;
      end = i;
    }
  }
  if (end < 0) return null;
  const hits = new Array<number>(m);
  for (let j = m - 1, i = end; j >= 0; j--) {
    hits[j] = i;
    i = P[j * n + i];
  }
  return { score: best, hits };
}

/** 경로가 검색어(작은 글자, 띄어쓰기 없이)에 맞으면 점수와 맞은 위치. `/`가 들어 있으면 경로로 찾는다 */
export function fuzzy(path: string, q: string): Match | null {
  const name = path.lastIndexOf("/") + 1;
  const low = lower(path);
  // 같은 점수면 짧은 경로가 앞에
  const short = path.length / 1000;
  if (!q.includes("/")) {
    const m = align(path, low, name, q, name);
    if (m) {
      const base = low.slice(name);
      const dot = base.lastIndexOf(".");
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const tier = base === q || stem === q ? 3 : base.startsWith(q) ? 2 : 1;
      return { score: tier * TIER + m.score - short, hits: m.hits };
    }
  }
  const m = align(path, low, 0, q, name);
  return m && { score: m.score - short, hits: m.hits };
}
