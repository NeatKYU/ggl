// 사무실 탭(⌃⇧A)의 텍스트 아트: 글자 칸으로 그린 빌딩 단면 (2026-12-11, 그 전에는 한 층 평면도).
// 맨 위층 = 자료실(웹)·휴게실(쉼)·대표실(나: 허락·보고, 끝낸 직원), 그 아래 팀마다 한 층, 맨 아래 = 서버실(명령, 세로로 쌓은 콘솔).
// 왼쪽 승강기로 층을 오가고 입구는 서버실 왼쪽 벽 (승강기로 바로 들어선다). 오른쪽에 팀별 안내판 (직원마다 하는 일 · 컨텍스트 · 메모리).
// 화면이 건물보다 넓으면 칸을, 높으면 층 높이를 늘려 꽉 채운다.
// 벽(상자 글자)은 글꼴 대신 선으로 그려서 칸 사이가 끊기지 않는다. 한글은 2칸 자리를 잡고 글은 통째로 그린다.
// 바닥 칸과 정지된 그림은 한 번 그려 두고(paintFloor), 움직이는 것(직원·화면·불빛·안내판)만 장면마다 위에 그린다.

/** 칸 너비는 글꼴로 잰다 (영문 한 글자 폭). 줄 높이는 고정 */
export let CW = 7.8;
export const LH = 16;
const FACE = '"SF Mono", ui-monospace, Menlo, "Apple SD Gothic Neo", monospace';
export const FONT = `13px ${FACE}`;
export const FONT_B = `700 13px ${FACE}`;
/** 작은 글 (방 이름표의 폴더 이름) */
export const FONT_S = `11px ${FACE}`;
/** 글꼴로 칸 너비를 잰다 (큰 평면도와 옆 패널의 작은 사무실이 같이 쓴다) */
export function measure(ctx: CanvasRenderingContext2D) {
  ctx.font = FONT;
  CW = ctx.measureText("0".repeat(10)).width / 10 || 7.8;
}

type Ink =
  | "bg" | "floor" | "wall" | "label" | "muted" | "dim" | "text" | "text2" | "shelf" | "sofa" | "thing" | "wood" | "rack" | "plant"
  | "work" | "ask" | "done" | "idle" | "me" | "screen" | "led1" | "led2" | "pick" | "hl" | "term";
/** team = 팀 색 (`--team-N`, 방 이름표·부서 방), dark = 어두운 테마 */
export type Pal = Record<Ink, string> & { team: string[]; dark: boolean };
const TEAM_FALLBACK = {
  light: ["#1d5fd6", "#2c7a1d", "#b0338a", "#8b5a2b", "#8433e0", "#126da3"],
  dark: ["#89b4fa", "#a6e3a1", "#f5c2e7", "#dfb98f", "#cba6f7", "#89dceb"],
};

/** 글자·상태 색은 앱 토큰을 따르고, 가구 색만 여기서 정한다 */
export function palette(dark: boolean): Pal {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const base = {
    bg: v("--bg", dark ? "#212224" : "#eeebe5"),
    floor: v("--surface", dark ? "#2c2d31" : "#ffffff"),
    text: v("--text", dark ? "#edebe7" : "#24211d"),
    text2: v("--text-2", dark ? "#bdb8b0" : "#5c554d"),
    muted: v("--muted", dark ? "#9c9890" : "#968d82"),
    label: v("--text-2", dark ? "#bdb8b0" : "#5c554d"),
    work: v("--st-work", "#df8e1d"),
    ask: v("--st-ask", "#d20f39"),
    done: v("--st-done", "#179299"),
    idle: v("--st-idle", "#9ca0b0"),
    pick: v("--brand-soft", dark ? "#47342d" : "#fbe8e0"),
    /** 마우스를 올린 작업대 */
    hl: v("--brand", dark ? "#e48a69" : "#d97757"),
    team: TEAM_FALLBACK[dark ? "dark" : "light"].map((c, i) => v(`--team-${i}`, c)),
    dark,
  };
  return dark
    ? { ...base, wall: "#686c75", dim: "#4a4d54", shelf: "#9a8466", sofa: "#7d6f93", thing: "#858a94", wood: "#6e5c49", rack: "#43464d", plant: "#7fb77e", me: "#ffffff", screen: "#89b4fa", led1: "#a6e3a1", led2: "#f9e2af", term: "#17181a" }
    : { ...base, work: "#c27a12", wall: "#a39a8d", dim: "#d3ccc0", shelf: "#a0805c", sofa: "#8f7fae", thing: "#8b8f98", wood: "#c4a98a", rack: "#a7acb4", plant: "#40a02b", me: "#24211d", screen: "#1e66f5", led1: "#40a02b", led2: "#df8e1d", term: "#eef0f4" };
}

const isWide = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60);
};
export const cellsOf = (s: string) => {
  let n = 0;
  for (const ch of s) n += isWide(ch) ? 2 : 1;
  return n;
};
let meter: CanvasRenderingContext2D | null = null;
/** 그 글꼴로 그린 폭 (칸). 한글은 2칸 자리보다 좁게 그려진다 */
function drawn(s: string, font: string): number {
  meter ??= document.createElement("canvas").getContext("2d");
  if (!meter) return cellsOf(s);
  meter.font = font;
  return meter.measureText(s).width / CW;
}
/** 그린 폭이 n칸에 들어가게 자르고 넘치면 … */
function fitDrawn(s: string, n: number, font: string): string {
  if (drawn(s, font) <= n) return s;
  const chars = [...s];
  while (chars.length && drawn(`${chars.join("")}…`, font) > n) chars.pop();
  return `${chars.join("")}…`;
}
/** n칸에 맞게 자르고 넘치면 … */
export function fit(s: string, n: number): string {
  if (cellsOf(s) <= n) return s;
  let out = "";
  let w = 0;
  for (const ch of s) {
    const d = isWide(ch) ? 2 : 1;
    if (w + d > n - 1) break;
    out += ch;
    w += d;
  }
  return out + "…";
}

// ── 그리기 ──

/** 대문자 = 굵은 선 */
const BOX: Record<string, string> = {
  "─": "lr", "│": "ud", "┌": "rd", "┐": "ld", "└": "ru", "┘": "lu",
  "━": "LR", "┃": "UD", "┏": "RD", "┓": "LD", "┗": "RU", "┛": "LU",
  "┣": "UDR", "┫": "UDL", "┿": "LRud", "┯": "LRd", "┷": "LRu", "╭": "rd", "╮": "ld", "╰": "ru", "╯": "lu",
};
/** 선이 화면 점에 딱 맞게 (k = 그 캔버스의 배율: 화면 배율 × 줄인 배율) */
function snapLine(v: number, lw: number, k: number) {
  const d = lw * k;
  const half = (d % 2) / 2;
  return (Math.round(v * k - half) + half) / k;
}
export function cell(ctx: CanvasRenderingContext2D, r: number, c: number, ch: string, color: string, bold = false) {
  if (!ch || ch === " ") return;
  const spec = BOX[ch];
  if (spec) {
    const x0 = c * CW;
    const y0 = r * LH;
    const scale = ctx.getTransform().a || 1;
    ctx.strokeStyle = color;
    ctx.lineCap = "square";
    for (const k of spec) {
      const lw = k === k.toUpperCase() ? 2 : 1;
      const d = k.toLowerCase();
      const cx = snapLine(x0 + CW / 2, lw, scale);
      const cy = snapLine(y0 + LH / 2, lw, scale);
      ctx.lineWidth = lw;
      ctx.beginPath();
      if (d === "l") ctx.moveTo(x0, cy), ctx.lineTo(cx, cy);
      if (d === "r") ctx.moveTo(cx, cy), ctx.lineTo(x0 + CW, cy);
      if (d === "u") ctx.moveTo(cx, y0), ctx.lineTo(cx, cy);
      if (d === "d") ctx.moveTo(cx, cy), ctx.lineTo(cx, y0 + LH);
      ctx.stroke();
    }
    return;
  }
  ctx.fillStyle = color;
  ctx.font = bold ? FONT_B : FONT;
  ctx.textAlign = "center";
  ctx.fillText(ch, c * CW + ((isWide(ch) ? 2 : 1) * CW) / 2, r * LH + LH / 2 + 1);
}
/** 글을 가운데 맞춤 (mid = 가운데 칸 좌표, 소수도 된다) */
export function textMid(ctx: CanvasRenderingContext2D, r: number, mid: number, s: string, color: string, bold = false) {
  ctx.fillStyle = color;
  ctx.font = bold ? FONT_B : FONT;
  ctx.textAlign = "center";
  ctx.fillText(s, mid * CW, r * LH + LH / 2 + 1);
}
/** 글은 통째로: 영문은 글꼴 폭이 칸과 같아서 줄이 맞고, 한글은 제 폭으로 붙는다. small = 작은 글 (굵게는 무시) */
export function text(ctx: CanvasRenderingContext2D, r: number, c: number, s: string, color: string, bold = false, small = false) {
  ctx.fillStyle = color;
  ctx.font = small ? FONT_S : bold ? FONT_B : FONT;
  ctx.textAlign = "left";
  ctx.fillText(s, c * CW, r * LH + LH / 2 + 1);
}

/** 색이 다른 글 조각을 이어 쓴다 (한글은 제 폭이라 칸이 아니라 잰 너비로 잇는다). 끝난 자리(칸, 소수)를 돌려준다 */
export function line(ctx: CanvasRenderingContext2D, r: number, c: number, parts: [string, string, boolean?][], small = false): number {
  let x = c * CW;
  ctx.textAlign = "left";
  for (const [s, color, bold] of parts) {
    if (!s) continue;
    ctx.font = small ? FONT_S : bold ? FONT_B : FONT;
    ctx.fillStyle = color;
    ctx.fillText(s, x, r * LH + LH / 2 + 1);
    x += ctx.measureText(s).width;
  }
  return x / CW;
}

// ── 바닥: 빌딩 단면 ──

export type Cell = { r: number; c: number };
/** team = 팀 층의 팀 색 번호 (바닥에 그 색을 옅게 깐다) */
type Tile = { ch: string; k: Ink; walk: boolean; tint: boolean; team?: number };
/** 바닥에 그리는 글. team = 팀 색 번호 (그 색 굵게), small = 작은 글 */
type Words = { r: number; c: number; s: string; k: Ink; team?: number; small?: boolean };
/** 팀 이름표 자리 (칸): 마우스를 올리면 칠하고, 두 번 누르면 팀 이름을 바꾼다 */
export type Plate = { r: number; c: number; w: number; project: string; team: string };
/** 서버실 콘솔 한 대: r줄의 c0 `[` ~ c1 `]` (화면은 그 사이), 앉는 자리는 그 아래 걷는 줄 */
/** 서버실 콘솔 화면 줄·양 끝, 그 위 명령 글 너비 */
export type Console = { r: number; c0: number; c1: number };
/** 콘솔에 잠깐 남기는 끝난 명령: 번호 · 명령 · 걸린 밀리초 · 이 시각까지 · 실패 */
export type Ran = { no: string; text: string; took: number; until: number; failed: boolean };
/** con = 서버실 콘솔 자리, after = 그 콘솔에 남은 끝난 명령 */
export type Spot = Cell & { by: string | null; con?: Console; after?: Ran };
/** 책상 하나: 책상 `[  ]`은 r줄 c칸부터 4칸, 번호표는 그 위 nameRow줄 (nameCol부터 nameW칸 가운데), 앉는 자리 seat는 아래 걷는 줄 */
export type Desk = { r: number; c: number; seat: Cell; nameRow: number; nameCol: number; nameW: number; dept: number; owner: string | null };
/** 자료실 · 휴게실 · 서버실 · 대표실 앞 줄(허락) · 보고함 · 대표실 안 기다리는 자리(끝내고 보고한 뒤) */
export type Place = "lib" | "lounge" | "srv" | "queue" | "tray" | "wait";
export type Floor = {
  /** 팀(프로젝트) 이름 (층 순서, 위에서부터) */
  depts: string[];
  /** 팀마다 팀 색 번호 (층 순서, 팀이 없으면 undefined) */
  teams: (number | undefined)[];
  cols: number;
  rows: number;
  g: Tile[][];
  texts: Words[];
  /** 팀 이름표 (층 순서) */
  plates: Plate[];
  desks: Desk[];
  spots: Record<Place, Spot[]>;
  /** 자리가 다 찼을 때 그 층 걷는 줄에 더 만든 자리 */
  extra: Record<Place, Spot[]>;
  /** 장소마다 기준 칸 (자리가 다 차면 그 옆에 줄 선다) */
  doors: Record<Place, Cell>;
  leds: Cell[];
  me: Cell;
  trayCount: Cell;
  /** 오른쪽 팀별 안내판의 글 자리 */
  board: { r: number; c: number; w: number; rows: number };
  entry: Cell;
  /** 승강기 가운데 칸 (여기 있는 직원은 승강기 칸 `[ ]` 안에 그린다) */
  shaft: number;
};

/**
 * 팀 층 책상: 한 줄에 PER_ROW자리, 한 자리는 12칸 이상 (책상 4칸 + 사이, 번호표는 책상 위. 넓게 깔면 사이가 벌어진다).
 * 사람이 더 오면 그 층에 책상 줄을 하나 더 놓는다 (층이 4줄 높아진다). 팀원·하청은 맡긴 에이전트 오른쪽에 붙여 앉는다
 * (`OfficeFloor.tsx`의 `seatRows`). 2026-12-11 빌딩 단면으로 바꾸기 전에는 방마다 한 줄에 넷, 한 자리 7칸이었다.
 */
export const PER_ROW = 6;
/** 첫 책상 칸 */
const DESK0 = 12;
/** 승강기는 3~7칸, 가운데 5칸으로 오르내린다 */
const SHAFT = 5;
/**
 * 이보다 좁게 깔지 않는다 (건물 96칸 + 안내판 43칸. 좁은 화면은 줄여 그린다). 더 넓게 깔면 (화면을 꽉 채우려고, 2026-12-11
 * 「화면 꽉차게」) 늘어난 칸의 35%를 안내판에 (70칸까지), 나머지를 건물에 준다: 방·책상 사이·콘솔이 그만큼 넓어진다
 */
export const MIN_COLS = 140;
const BOARD_MIN = 43;
const BOARD_MAX = 70;
/**
 * 서버실 콘솔 (2026-12-11 「서버실 가로로 말고 세로로, 개수가 많아지면 그리드처럼 옆에 늘어나고」): 한 줄에 SRV_ROWS대씩 세로로 쌓고
 * (한 줄 띄워), 모자라면 줄을 하나 더 놓는다. 줄들이 랙 앞까지 너비를 나눠 쓴다 (한 줄이면 꽉 차게, 2026-12-11 「처음에 화면 꽉 채우게,
 * 늘어나면 그때 분할해서」). 콘솔 화면에 번호 · `$ 명령` · 도는 표시 · 시간, 직원은 콘솔
 * 왼쪽 통로에 선다. 오른쪽 벽 앞 SRV_RACKS줄은 랙. 줄을 더 놓을 자리가 없으면 걷는 줄에 줄 선다
 */
export const SRV_ROWS = 3;
/** 콘솔은 이보다 좁게 나누지 않는다 (줄을 더 놓을 자리가 없으면 걷는 줄에 줄 선다) */
const SRV_W = 24;
const SRV_RACKS = 4;
const deskRows = (seats: number) => Math.max(1, Math.ceil(seats / PER_ROW));

/** name = 프로젝트(폴더) 이름, team = 팀 이름, color = 팀 색 번호 (팀이 없으면 이름표에 폴더 이름만) */
type DeptSize = { name: string; seats: number; team?: string; color?: number };

/**
 * 층마다 높이 (바닥 줄 포함): 맨 위층 · 팀 층들 · 서버실. 팀 층 = 바닥 + 이름표 + 책상 줄마다 (번호 · 책상 · 받침 · 걷는 줄),
 * 서버실 = 바닥 + 이름 + 콘솔마다 (콘솔 · 띄움, 마지막은 걷는 줄)
 */
const heights = (depts: DeptSize[]) => [6, ...depts.map((d) => 2 + 4 * deskRows(d.seats)), 2 + 2 * SRV_ROWS];
/** 건물 줄 수 (맨 위 이름 줄 + 층들 + 맨 아래 바닥 줄 + 땅) */
const buildingRows = (depts: DeptSize[]) => 1 + heights(depts).reduce((a, b) => a + b, 0) + 2;

/**
 * 바닥 전체 줄 수 (층 높이를 늘리지 않았을 때). 2026-12-11 「아래쪽에 그래프 다 없애자, 빈자리는 높이 늘려서 차지하게」:
 * 그 전에는 건물 아래에 지표 띠 16줄이 있었다
 */
export const floorRows = (depts: DeptSize[]) => buildingRows(depts);

/**
 * 바닥을 만든다 (2026-12-11 캔버스 「ggl 텍스트 아트 사무실 시안」의 J: 시안 B의 빌딩 단면). 맨 위층 = 자료실·휴게실·대표실,
 * 그 아래 팀마다 한 층, 맨 아래 = 서버실. 층 번호(4F·3F…) 대신 팀 이름을 단다: 프로젝트가 끝나 층이 빠져도 다른 팀 이름은 그대로다
 * (「프로젝트가 사라질 수 있으니까 층 대신에 팀으로」). 층마다 맨 아래 줄로만 걷고 왼쪽 승강기로 층을 오간다.
 * 입구는 서버실 왼쪽 벽. 오른쪽에 팀별 안내판.
 * extra = 화면을 채우려고 더 쓸 줄 수: 층마다 똑같이 나눠 (남는 줄은 위층부터 하나씩) 층을 높인다. 이름(방 이름 · 팀 이름표 ·
 * 서버실)은 층 위쪽에 그대로 두고 가구 · 책상 · 콘솔은 걷는 줄과 함께 아래로 내려가서 늘어난 줄은 천장 쪽 여유가 된다.
 * 맨 위층만은 가구가 위쪽까지 채운다 (책장 · 음료 기계 · 화분이 자라고 휴게실 · 대표실 벽에 창)
 */
export function buildFloor(depts: DeptSize[], cols: number, extra = 0, consoles = SRV_ROWS): Floor {
  const C = Math.max(MIN_COLS, cols);
  /** 오른쪽 팀별 안내판 왼쪽 테두리, 건물 바깥벽 (왼쪽 1, 오른쪽 WALL), 책상 한 자리 칸 수 */
  const BOARD = C - Math.min(BOARD_MAX, BOARD_MIN + Math.floor((C - MIN_COLS) * 0.35));
  const WALL = BOARD - 3;
  const SLOT = Math.max(12, Math.floor((WALL - 30) / (PER_ROW - 1)));
  const base = heights(depts);
  const N = base.length;
  /** 층마다 더한 줄 */
  const pads = base.map((_, i) => Math.floor(extra / N) + (i < extra % N ? 1 : 0));
  const hs = base.map((h, i) => h + pads[i]);
  const R = buildingRows(depts) + extra;
  const g: Tile[][] = Array.from({ length: R }, () => Array.from({ length: C }, () => ({ ch: " ", k: "wall" as Ink, walk: false, tint: false })));
  const texts: Floor["texts"] = [];
  const set = (r: number, c: number, ch: string, k: Ink = "wall", walk = false) => {
    const t = g[r]?.[c];
    if (!t) return;
    t.ch = ch;
    t.k = k;
    t.walk = walk;
  };
  const put = (r: number, c: number, s: string, k: Ink) => [...s].forEach((ch, i) => set(r, c + i, ch, k));
  const words = (r: number, c: number, s: string, k: Ink) => {
    for (let i = 0; i < cellsOf(s); i++) set(r, c + i, "", k, g[r]?.[c + i]?.walk);
    texts.push({ r, c, s, k });
  };
  const plates: Plate[] = [];
  /**
   * 팀 이름표: 팀 이름(팀 색, 굵게) + 폴더 이름(작게, 흐리게). n = 앞뒤 빈칸을 뺀 칸 수.
   * 팀 이름이 먼저 자리를 잡고 남은 자리에 폴더 이름 (모자라면 줄이고, 다섯 칸도 안 남거나 팀 이름에 들어 있으면 뺀다).
   * 칸은 그린 폭으로 센다 (한글 이름 뒤가 휑하게 비지 않게)
   */
  const plate = (r: number, c: number, d: DeptSize, n: number) => {
    const team = fitDrawn(d.team ?? d.name, n, FONT_B);
    const tw = Math.ceil(drawn(team, FONT_B));
    const left = n - tw - 2;
    const folder = d.team && !d.team.includes(d.name) && left >= 5 ? fitDrawn(d.name, left, FONT_S) : "";
    const w = 1 + tw + (folder ? 2 + Math.ceil(drawn(folder, FONT_S)) : 0) + 1;
    for (let i = 0; i < w; i++) set(r, c + i, "", "label");
    texts.push({ r, c: c + 1, s: team, k: "label", team: d.team ? d.color : undefined });
    if (folder) texts.push({ r, c: c + 3 + tw, s: folder, k: "muted", small: true });
    plates.push({ r, c, w, project: d.name, team: d.team ?? d.name });
  };
  const spots: Floor["spots"] = { lib: [], lounge: [], srv: [], queue: [], tray: [], wait: [] };
  const sp = (k: Place, r: number, c: number, con?: Console) => spots[k].push({ r, c, by: null, con });
  const leds: Cell[] = [];

  // 층: 바닥 줄 (slab), 걷는 줄 (맨 위층·서버실은 하나, 팀 층은 책상 줄마다)
  const slabs: number[] = [];
  let y = 1;
  for (const h of hs) (slabs.push(y), (y += h));
  const bottom = y;
  const walks = hs.map((h, i) =>
    i === 0 || i === N - 1 ? [slabs[i] + h - 1] : Array.from({ length: (base[i] - 2) / 4 }, (_, j) => slabs[i] + pads[i] + 5 + 4 * j),
  );
  for (let i = 0; i < N; i++) {
    const d = i >= 1 && i <= depts.length ? depts[i - 1] : undefined;
    const team = d?.team === undefined ? undefined : d.color;
    for (let r = slabs[i] + 1; r < (slabs[i + 1] ?? bottom); r++)
      for (let c = 2; c < WALL; c++) {
        g[r][c].tint = true;
        if (c >= 8) g[r][c].team = team;
      }
    for (const r of walks[i]) for (let c = 6; c < WALL; c++) g[r][c].walk = true;
  }
  for (const r of [...slabs, bottom]) for (let c = 1; c <= WALL; c++) set(r, c, "━");
  for (let r = 1; r <= bottom; r++) (set(r, 1, "┃"), set(r, WALL, "┃"));
  set(1, 1, "┏"), set(1, WALL, "┓"), set(bottom, 1, "┗"), set(bottom, WALL, "┛");
  for (const r of slabs.slice(1)) (set(r, 1, "┣"), set(r, WALL, "┫"));
  words(0, 9, "Skein 사옥", "label");

  // 승강기: 가운데 칸으로 오르내리고, 걷는 줄마다 문(6·7칸)으로 드나든다
  const isSlab = new Set([...slabs, bottom]);
  for (let r = 2; r < bottom; r++) {
    for (let c = SHAFT - 1; c <= SHAFT + 1; c++) {
      g[r][c].tint = false;
      if (isSlab.has(r)) set(r, c, " ");
    }
    set(r, SHAFT - 2, isSlab.has(r) ? "┿" : "│");
    set(r, SHAFT + 2, isSlab.has(r) ? "┿" : "│");
  }
  set(1, SHAFT - 2, "┯"), set(1, SHAFT + 2, "┯"), set(bottom, SHAFT - 2, "┷"), set(bottom, SHAFT + 2, "┷");
  const allWalks = walks.flat();
  for (let r = allWalks[0]; r <= allWalks[allWalks.length - 1]; r++) g[r][SHAFT].walk = true;
  for (const r of allWalks) (set(r, SHAFT + 2, " ", "wall", true), (g[r][SHAFT + 2].tint = true), (g[r][SHAFT + 1].walk = true));

  // 맨 위층: 자료실 · 휴게실 · 대표실 (보고함, 기다리는 자리, 내 책상, 그 앞에 줄 서는 자리). 방 너비는 건물 너비를 28 · 28 · 나머지로
  /** 방 이름 줄 (층 위쪽), s = 가구 기준 (더한 줄만큼 내려간다) */
  const roof = slabs[0];
  let s = slabs[0] + pads[0];
  let a = walks[0][0];
  const span = WALL - 8;
  const L0 = 8;
  const L1 = L0 + Math.round(span * 0.28) - 1;
  const G0 = L1 + 2;
  const G1 = G0 + Math.round(span * 0.28) - 1;
  const B0 = G1 + 2;
  const B1 = WALL - 1;
  words(roof + 1, L0 + 5, "자료실", "muted");
  words(roof + 1, G0 + 3, "휴게실", "muted");
  words(roof + 1, B0 + 3, "대표실", "muted");
  for (let r = roof + 1; r < a; r++) (set(r, L1 + 1, "│"), set(r, G1 + 1, "│"));
  // 층이 높아지면(pads) 가구가 위쪽까지 채운다 (2026-12-14 「자료실, 대표실 … 아래쪽으로 쏠렸어 위쪽까지 전부 사용하도록」:
  // 전에는 방 이름만 천장에 붙고 가구는 걷는 줄 위 두 줄에 몰려 그 사이가 비었다). 방 이름 바로 아랫줄(tall)부터:
  // 책장은 바닥까지, 음료 기계 · 화분은 세 줄까지, 휴게실 소파 위 · 대표실 벽에는 창 (테두리 포함 세 줄이 남을 때만)
  const tall = roof + 2;
  for (let r = tall; r <= s + 4; r++) for (let c = L0 + 3; c <= L1 - 2; c++) set(r, c, "▥", "shelf");
  /** 창: r0~r1 줄, c0~c1 칸. 테두리 + 유리, 넓으면 여섯 칸쯤마다 창살 */
  const pane = (r0: number, r1: number, c0: number, c1: number) => {
    if (r1 - r0 < 2 || c1 - c0 < 4) return;
    const bars = Math.max(1, Math.round((c1 - c0) / 7));
    const bar = (c: number) => Array.from({ length: bars - 1 }, (_, i) => c0 + Math.round(((i + 1) * (c1 - c0)) / bars)).includes(c);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const top = r === r0, low = r === r1, side = c === c0 || c === c1, mid = bar(c);
        const ch = top
          ? c === c0 ? "┌" : c === c1 ? "┐" : mid ? "┬" : "─"
          : low
            ? c === c0 ? "└" : c === c1 ? "┘" : mid ? "┴" : "─"
            : side || mid ? "│" : "░";
        set(r, c, ch, ch === "░" ? "dim" : "wall");
      }
  };
  for (let c = L0 + 3; c <= L1 - 2; c += 3) sp("lib", a, c);
  // 휴게실: 음료 기계는 세 칸 높이까지, 화분도 세 줄까지 자라고, 소파 위 벽에 창
  for (let r = Math.max(tall, s + 1); r <= s + 3; r++) put(r, G0 + 1, "[≡]", "thing");
  for (let c = G0; c <= G0 + 4; c++) set(s + 4, c, "▀", "wood");
  for (let c = G0 + 7; c <= G1 - 3; c++) set(s + 4, c, "▄", "sofa");
  for (let r = Math.max(tall + 1, s + 2); r <= s + 4; r++) set(r, G1 - 1, "♣", "plant");
  pane(tall, s + 2, G0 + 7, G1 - 3);
  sp("lounge", a, G0 + 2);
  for (let c = G0 + 7; c <= G1 - 2; c += 2) sp("lounge", a, c);
  words(s + 2, B0 + 1, "보고함", "muted");
  put(s + 4, B0 + 1, "[▤]", "thing");
  const trayCount = { r: s + 3, c: B0 + 1 };
  sp("tray", a, B0 + 3), sp("tray", a, B0 + 5);
  // 끝내고 보고한 직원이 기다리는 자리 (보고함 옆, 걷는 줄에서 한 칸 올라선다)
  const desk = B1 - 17;
  for (let r = s + 3; r <= s + 4; r++) for (let c = B0 + 6; c <= desk - 3; c++) g[r][c].walk = true;
  for (let c = B0 + 7; c <= desk - 3; c += 2) sp("wait", s + 3, c);
  put(s + 3, desk, "[▓▓▓▓]", "thing");
  for (let c = desk; c <= desk + 5; c++) set(s + 4, c, "▀", "wood");
  words(s + 2, desk + 6, "나", "muted");
  // 대표실 벽: 기다리는 자리와 내 책상 위로 넓은 창 (보고함 위는 비운다)
  pane(tall, s + 1, B0 + 6, B1 - 1);
  const me = { r: a, c: desk + 7 };
  g[a][me.c].walk = false;
  for (let c = B0 + 7; c <= desk - 1; c += 2) sp("queue", a, c);
  const top = a;

  // 팀 층: 팀 이름표, 책상 줄 (번호표 · 책상 · 받침 · 앉는 줄)
  const desks: Desk[] = [];
  depts.forEach((d, di) => {
    s = slabs[di + 1];
    plate(s + 1, 9, d, WALL - 30);
    walks[di + 1].forEach((w) => {
      for (let i = 0; i < PER_ROW; i++) {
        const x = DESK0 + i * SLOT;
        put(w - 2, x, "[  ]", "thing");
        for (let c = x; c <= x + 3; c++) set(w - 1, c, "▀", "wood");
        desks.push({ r: w - 2, c: x, seat: { r: w, c: x + 1 }, nameRow: w - 3, nameCol: x + 2 - Math.floor(SLOT / 2), nameW: SLOT, dept: di, owner: null });
      }
    });
  });
  // 맨 아래: 서버실 = 콘솔을 세로로 SRV_ROWS대씩 쌓은 줄들 (consoles = 지금까지 동시에 가장 많이 온 직원 수, 줄 수는 그만큼만).
  // 위에서부터 채우고 다 차면 다음 줄 (OfficeFloor `target`). 2026-12-11 「서버실 가로로 말고 세로로」: 그 전에는 팀 층 책상 자리에 맞춘
  // 콘솔 여섯을 가로 한 줄로, 그 전에는 건물 너비에 맞춰 늘인 콘솔 셋
  const srvRoof = slabs[N - 1];
  s = slabs[N - 1] + pads[N - 1];
  a = walks[N - 1][0];
  words(srvRoof + 1, 13, "서버실 · 명령", "muted");
  // 입구: 서버실 걷는 줄의 왼쪽 바깥벽과 승강기 왼쪽 벽을 터서 승강기로 바로 들어선다 (2026-12-14 「입구가 코어팀에 있던데 서버실 왼쪽에
  // 입구를 만들어줘」: 전에는 맨 아래 팀 층 오른쪽 벽이라 그 팀 층에 입구가 붙어 보였다). 이름은 승강기 오른쪽, 콘솔 통로 앞
  const er = a;
  for (let c = 1; c <= SHAFT - 2; c++) (set(er, c, " ", "wall", true), (g[er][c].tint = true));
  g[er][SHAFT - 1].walk = true;
  words(er - 2, SHAFT + 3, "입구", "muted");
  const rackFrom = WALL - 3 * SRV_RACKS;
  /** 첫 통로부터 마지막 콘솔 끝까지 쓸 칸 수. 줄마다 통로 1 + 띄움 1 + 콘솔, 줄 사이 띄움 2 */
  const room = rackFrom - 3 - DESK0 + 1;
  const widthOf = (n: number) => Math.floor((room - (n - 1) * 2) / n) - 2;
  let fits = 1;
  while (widthOf(fits + 1) >= SRV_W) fits++;
  const lines = Math.min(fits, Math.max(1, Math.ceil(consoles / SRV_ROWS)));
  const conW = widthOf(lines);
  const pitch = conW + 4;
  let conEnd = 0;
  for (let j = 0; j < lines; j++) {
    const aisle = DESK0 + j * pitch;
    const c0 = aisle + 2;
    const c1 = c0 + conW - 1;
    for (let r = s + 2; r < a; r++) g[r][aisle].walk = true;
    for (let k = 0; k < SRV_ROWS; k++) {
      const r = s + 2 + 2 * k;
      set(r, c0, "[", "thing");
      set(r, c1, "]", "thing");
      for (let c = c0 + 1; c < c1; c++) set(r, c, " ", "thing");
      sp("srv", r, aisle, { r, c0, c1 });
    }
    conEnd = c1;
  }
  // 랙: 오른쪽 벽 앞 SRV_RACKS줄, 세 칸마다 (█ + 깜빡이는 ▪)
  for (let rc = WALL - 3; rc >= rackFrom; rc -= 3)
    for (let r = srvRoof + 1; r < a; r++) (set(r, rc, "█", "rack"), set(r, rc + 1, "▪", "rack"), leds.push({ r, c: rc + 1 }));
  for (let c = 0; c <= WALL + 1; c++) set(R - 1, c, "░", "dim");

  // 오른쪽 팀별 안내판
  for (let r = 2; r < bottom; r++) for (let c = BOARD + 1; c < C - 1; c++) g[r][c].tint = true;
  for (let c = BOARD; c < C; c++) (set(1, c, "─"), set(bottom, c, "─"));
  for (let r = 1; r <= bottom; r++) (set(r, BOARD, "│"), set(r, C - 1, "│"));
  set(1, BOARD, "╭"), set(1, C - 1, "╮"), set(bottom, BOARD, "╰"), set(bottom, C - 1, "╯");
  words(1, BOARD + 2, " 팀별 안내 ", "label");

  const at = (r: number, c: number) => ({ r, c });
  return {
    depts: depts.map((d) => d.name), teams: depts.map((d) => (d.team === undefined ? undefined : d.color)), cols: C,
    rows: R, g, texts, plates, desks, spots, leds,
    extra: { lib: [], lounge: [], srv: [], queue: [], tray: [], wait: [] },
    doors: {
      lib: at(top, Math.floor((L0 + L1) / 2)), lounge: at(top, Math.floor((G0 + G1) / 2)), queue: at(top, desk - 4), tray: at(top, B0 + 4),
      wait: at(top, desk - 4), srv: at(a, conEnd + 2),
    },
    me, trayCount, board: { r: 2, c: BOARD + 2, w: C - 2 - (BOARD + 2), rows: bottom - 2 }, entry: { r: er, c: 1 }, shaft: SHAFT,
  };
}

/** 자리가 다 찬 장소: 그 기준 칸 옆 걷는 줄에 두 칸씩 띄워 자리를 하나 더 만든다 */
export function overflow(f: Floor, k: Place): Spot {
  const d = f.doors[k];
  const used = new Set([...Object.values(f.spots).flat(), ...Object.values(f.extra).flat()].map((s) => s.r * f.cols + s.c));
  for (let n = 1; n < f.cols; n++)
    for (const c of [d.c + 2 * n, d.c - 2 * n]) {
      if (c <= SHAFT + 2 || !f.g[d.r]?.[c]?.walk || used.has(d.r * f.cols + c)) continue;
      const s = { r: d.r, c, by: null };
      f.extra[k].push(s);
      return s;
    }
  const s = { ...f.entry, by: null };
  f.extra[k].push(s);
  return s;
}

/** 4방향으로 걷는 가장 짧은 길 (도착 칸은 못 걷는 칸이어도 된다) */
export function route(f: Floor, from: Cell, to: Cell): Cell[] {
  const R = f.g.length;
  const C = f.cols;
  if (from.r === to.r && from.c === to.c) return [];
  const prev = new Int32Array(R * C).fill(-1);
  const start = from.r * C + from.c;
  const goal = to.r * C + to.c;
  const q = [start];
  prev[start] = start;
  for (let i = 0; i < q.length && prev[goal] === -1; i++) {
    const cur = q[i];
    const r = (cur / C) | 0;
    const c = cur % C;
    for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= R || nc >= C) continue;
      const n = nr * C + nc;
      if (prev[n] !== -1 || !(f.g[nr][nc].walk || n === goal)) continue;
      prev[n] = cur;
      q.push(n);
    }
  }
  if (prev[goal] === -1) return [{ ...to }];
  const path: Cell[] = [];
  for (let cur = goal; cur !== start; cur = prev[cur]) path.push({ r: (cur / C) | 0, c: cur % C });
  return path.reverse();
}

/** 바닥 글 하나 (팀 이름은 팀 색 굵게) */
export function paintWords(ctx: CanvasRenderingContext2D, P: Pal, t: Words) {
  const color = t.team === undefined ? P[t.k] : P.team[t.team % P.team.length];
  text(ctx, t.r, t.c, t.s, color, t.k === "label" || t.team !== undefined, t.small);
}

/** 팀 색을 얼마나 깔지: 부서 방 바닥은 옅게, 벽은 진하게 */
const TEAM_FLOOR = { dark: 0.09, light: 0.06 };
const TEAM_WALL = 0.75;
const teamColor = (P: Pal, t: Tile | undefined) => (t?.team === undefined ? null : P.team[t.team % P.team.length]);

/** 칸 바탕: 바닥(방·복도) 또는 바깥, 부서 방 바닥이면 팀 색을 옅게 더한다 */
function fillTile(ctx: CanvasRenderingContext2D, P: Pal, t: Tile | undefined, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = t?.tint ? P.floor : P.bg;
  ctx.fillRect(x, y, w, h);
  const team = t?.tint ? teamColor(P, t) : null;
  if (!team) return;
  ctx.globalAlpha = P.dark ? TEAM_FLOOR.dark : TEAM_FLOOR.light;
  ctx.fillStyle = team;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
}

/** 움직이지 않는 것을 한 번 그려 둔다 (장면마다 이 그림 위에 그린다). scale = 화면 배율 × 줄인 배율 */
export function paintFloor(f: Floor, P: Pal, w: number, h: number, scale: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const x = cv.getContext("2d")!;
  x.setTransform(scale, 0, 0, scale, 0, 0);
  x.textBaseline = "middle";
  x.fillStyle = P.bg;
  x.fillRect(0, 0, w, h);
  f.g.forEach((row, r) => row.forEach((t, c) => t.tint && fillTile(x, P, t, c * CW, r * LH, CW + 0.5, LH + 0.5)));
  f.g.forEach((row, r) =>
    row.forEach((t, c) => {
      if (!t.ch || t.ch === " ") return;
      // 부서 방 벽은 팀 색
      const team = t.k === "wall" ? teamColor(P, t) : null;
      if (team) x.globalAlpha = TEAM_WALL;
      cell(x, r, c, t.ch, team ?? P[t.k], t.k === "label");
      x.globalAlpha = 1;
    }),
  );
  for (const t of f.texts) paintWords(x, P, t);
  return cv;
}

/** 한 칸을 바탕색으로 지우고 그린다 */
export function paint(ctx: CanvasRenderingContext2D, f: Floor, P: Pal, r: number, c: number, ch: string, color: string, bold = false, bg?: string) {
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(c * CW, r * LH, CW, LH);
  } else fillTile(ctx, P, f.g[r]?.[c], c * CW, r * LH, CW, LH);
  cell(ctx, r, c, ch, color, bold);
}
