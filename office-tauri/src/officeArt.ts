// 사무실 탭(⌃⇧A)의 텍스트 아트: 글자 칸으로 그린 한 층 평면도. 위쪽 띠 = 자료실(웹)·휴게실(쉼)·대표실(나: 허락·보고, 끝낸 직원)·서버실(명령),
// 그 아래 복도, 복도 아래로 부서 방(프로젝트마다 하나, 넘치면 다음 띠). 왼쪽 세로 복도가 띠들을 잇고 입구는 왼쪽 벽이다.
// 벽(상자 글자)은 글꼴 대신 선으로 그려서 칸 사이가 끊기지 않는다. 한글은 2칸 자리를 잡고 글은 통째로 그린다.
// 바닥 칸과 정지된 그림은 한 번 그려 두고(paintFloor), 움직이는 것(직원·화면·불빛·알림판)만 장면마다 위에 그린다.

/** 칸 너비는 글꼴로 잰다 (영문 한 글자 폭). 줄 높이는 고정 */
export let CW = 7.8;
export const LH = 16;
const FACE = '"SF Mono", ui-monospace, Menlo, "Apple SD Gothic Neo", monospace';
const FONT = `13px ${FACE}`;
const FONT_B = `700 13px ${FACE}`;
/** 작은 글 (방 이름표의 폴더 이름) */
const FONT_S = `11px ${FACE}`;
/** 글꼴로 칸 너비를 잰다 (큰 평면도와 옆 패널의 작은 사무실이 같이 쓴다) */
export function measure(ctx: CanvasRenderingContext2D) {
  ctx.font = FONT;
  CW = ctx.measureText("0".repeat(10)).width / 10 || 7.8;
}

type Ink =
  | "bg" | "floor" | "wall" | "label" | "muted" | "dim" | "text" | "text2" | "shelf" | "sofa" | "thing" | "wood" | "rack" | "plant"
  | "work" | "ask" | "done" | "idle" | "me" | "screen" | "led1" | "led2" | "pick" | "hl";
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
    ? { ...base, wall: "#686c75", dim: "#4a4d54", shelf: "#9a8466", sofa: "#7d6f93", thing: "#858a94", wood: "#6e5c49", rack: "#43464d", plant: "#7fb77e", me: "#ffffff", screen: "#89b4fa", led1: "#a6e3a1", led2: "#f9e2af" }
    : { ...base, work: "#c27a12", wall: "#a39a8d", dim: "#d3ccc0", shelf: "#a0805c", sofa: "#8f7fae", thing: "#8b8f98", wood: "#c4a98a", rack: "#a7acb4", plant: "#40a02b", me: "#24211d", screen: "#1e66f5", led1: "#40a02b", led2: "#df8e1d" };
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

// ── 바닥 ──

export type Cell = { r: number; c: number };
/** team = 부서 방의 팀 색 번호 (방 바닥은 그 색을 옅게 깔고 벽은 그 색으로) */
type Tile = { ch: string; k: Ink; walk: boolean; tint: boolean; team?: number };
/** 바닥에 그리는 글. team = 팀 색 번호 (그 색 굵게), small = 작은 글 */
type Words = { r: number; c: number; s: string; k: Ink; team?: number; small?: boolean };
/** 부서 방 이름표 자리 (칸): 마우스를 올리면 칠하고, 두 번 누르면 팀 이름을 바꾼다 */
export type Plate = { r: number; c: number; w: number; project: string; team: string };
export type Spot = Cell & { by: string | null };
export type Desk = { r: number; c: number; seat: Cell; nameRow: number; nameCol: number; nameW: number; dept: number; owner: string | null };
/** 자료실 · 휴게실 · 서버실 · 대표실 앞 줄(허락) · 결재함 · 대표실 안 기다리는 자리(끝내고 보고한 뒤) */
export type Place = "lib" | "lounge" | "srv" | "queue" | "tray" | "wait";
export type Floor = {
  /** 부서 이름 (방 순서) */
  depts: string[];
  cols: number;
  rows: number;
  g: Tile[][];
  texts: Words[];
  /** 부서 방 이름표 (방 순서) */
  plates: Plate[];
  desks: Desk[];
  spots: Record<Place, Spot[]>;
  /** 자리가 다 찼을 때 문 앞 복도에 더 만든 자리 */
  extra: Record<Place, Spot[]>;
  /** 장소마다 문 (자리가 다 차면 그 앞 복도에 줄 선다) */
  doors: Record<Place, Cell>;
  leds: Cell[];
  me: Cell;
  trayCount: Cell;
  board: { r: number; c: number; w: number; rows: number };
  entry: Cell;
  /** "최근 일" 첫 줄 (안 보이면 -1) */
  logRow: number;
};

/**
 * 부서 방 책상: 한 줄에 PER_ROW자리, 한 자리는 SLOT칸 (책상 4칸 + 사이 3칸, 이름표는 번호라 이 폭이면 된다).
 * 예전에는 한 줄에 둘, 한 자리 19칸이라 에이전트 하나가 너무 넓었다 (2026-12-09 「자리를 좀 좁게」).
 * 한 줄에 넷이라 도우미·하청을 데린 에이전트는 셋까지 같은 줄에 붙여 앉힌다 (`OfficeFloor.tsx`의 `seatRows`).
 */
export const PER_ROW = 4;
const SLOT = 7;
/**
 * 책상 무리 양옆 여백 (벽 안쪽부터). 왼쪽·오른쪽이 같아야 책상이 방 가운데에 온다
 * (2026-12-09 「살짝 왼쪽으로 치우친」: 안쪽 30칸에 책상 무리 25칸이라 여백이 2·3칸으로 갈렸다).
 * 이름표 줄은 못 걸어서 여백의 바깥쪽이 줄 사이를 오가는 통로가 된다
 */
const MARGIN = 3;
/** 방 너비: 벽 둘 + 양옆 여백 + 책상 무리 (책상 사이 SLOT칸, 마지막 책상 4칸) */
const ROOM_W = 2 + 2 * MARGIN + (PER_ROW - 1) * SLOT + 4;
/** 방 하나에 책상 줄 수 */
const deskRows = (seats: number) => Math.max(1, Math.ceil(seats / PER_ROW));
/** 위쪽 띠(자료실·휴게실·대표실·서버실)의 아래쪽 벽 줄. 그 아래가 첫 복도 */
const TOP = 10;
const CORR = TOP + 1;
/** 바닥 아래 "최근 일" 자리 */
const LOG_ROWS = 6;

/** name = 프로젝트(폴더) 이름, team = 팀 이름, color = 팀 색 번호 (팀이 없으면 이름표에 폴더 이름만) */
type DeptSize = { name: string; seats: number; team?: string; color?: number };

/**
 * 방 배치: 세로줄 수와 방 너비, 방마다 자리. 방은 사람 수만큼만 높고, 다음 방은 지금 가장 짧은 세로줄 아래에 쌓는다
 * (벽돌 쌓기: 작은 방 아래 빈자리로 다음 방이 올라온다). 첫 방들은 입구가 있는 복도(3줄) 아래, 쌓은 방 사이는 2줄 복도.
 */
function plan(depts: DeptSize[], cols: number) {
  const C = Math.max(104, cols);
  // 방은 늘 같은 너비 (책상 자리만큼). 한 띠에 들어가는 만큼 놓는다
  const RW = ROOM_W;
  const per = Math.max(1, Math.min(depts.length, Math.floor((C - 3) / (RW + 2))));
  const bottom = Array<number>(per).fill(CORR + 3);
  const rooms = depts.map((d, i) => {
    let j = 0;
    for (let k = 1; k < per; k++) if (bottom[k] < bottom[j]) j = k;
    const room = { ...d, i, x0: 4 + j * (RW + 2), top: bottom[j], h: 5 * deskRows(d.seats) + 3 };
    bottom[j] += room.h + 2;
    return room;
  });
  return { C, RW, rooms, B: rooms.length ? Math.max(...rooms.map((r) => r.top + r.h)) : CORR + 3 };
}

/** 이 폭으로 깔면 몇 줄인지 (화면에 맞출 폭을 고를 때). log = 아래에 "최근 일"을 둔다 */
export const floorRows = (depts: DeptSize[], cols: number, log = true) => plan(depts, cols).B + 1 + (log ? LOG_ROWS : 1);

/** 바닥을 만든다. depts = 부서마다 책상 수, log = 아래에 "최근 일"을 둔다 */
export function buildFloor(depts: DeptSize[], cols: number, log = true): Floor {
  const { C, RW, rooms, B } = plan(depts, cols);
  const R = B + 1;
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
  const words = (r: number, c: number, s: string, k: Ink, walk = false) => {
    for (let i = 0; i < cellsOf(s); i++) set(r, c + i, "", k, walk);
    texts.push({ r, c, s, k });
  };
  const label = (r: number, c: number, s: string) => words(r, c, ` ${s} `, "label");
  const plates: Plate[] = [];
  /**
   * 부서 방 이름표: 팀 이름(팀 색, 굵게) + 폴더 이름(작게, 흐리게). n = 앞뒤 빈칸을 뺀 칸 수.
   * 팀 이름이 먼저 자리를 잡고 남은 자리에 폴더 이름 (모자라면 줄이고, 다섯 칸도 안 남거나 팀 이름에 들어 있으면 뺀다).
   * 칸은 그린 폭으로 센다 (한글 이름 뒤가 휑하게 비지 않게)
   */
  const plate = (r: number, c: number, d: DeptSize, n: number) => {
    const team = fitDrawn(d.team ?? d.name, n, FONT_B);
    const tw = Math.ceil(drawn(team, FONT_B));
    const left = n - tw - 1;
    const folder = d.team && !d.team.includes(d.name) && left >= 5 ? fitDrawn(d.name, left, FONT_S) : "";
    const w = 1 + tw + (folder ? 1 + Math.ceil(drawn(folder, FONT_S)) : 0) + 1;
    for (let i = 0; i < w; i++) set(r, c + i, "", "label");
    texts.push({ r, c: c + 1, s: team, k: "label", team: d.team ? d.color : undefined });
    if (folder) texts.push({ r, c: c + 2 + tw, s: folder, k: "muted", small: true });
    plates.push({ r, c, w, project: d.name, team: d.team ?? d.name });
  };
  const floorOf = (r0: number, c0: number, r1: number, c1: number) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) Object.assign(g[r][c], { ch: " ", k: "wall", walk: true, tint: true });
  };
  const room = (r0: number, c0: number, r1: number, c1: number, heavy = false, team?: number) => {
    const [h, v, tl, tr, bl, br] = heavy ? ["━", "┃", "┏", "┓", "┗", "┛"] : ["─", "│", "┌", "┐", "└", "┘"];
    floorOf(r0 + 1, c0 + 1, r1 - 1, c1 - 1);
    for (let c = c0; c <= c1; c++) (set(r0, c, h), set(r1, c, h));
    for (let r = r0; r <= r1; r++) (set(r, c0, v), set(r, c1, v));
    set(r0, c0, tl), set(r0, c1, tr), set(r1, c0, bl), set(r1, c1, br);
    // 부서 방: 바닥·벽·문을 팀 색으로 (위쪽 띠의 방처럼 방이 복도와 갈리고, 팀끼리도 갈리게)
    if (team !== undefined) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c].team = team;
  };
  const door = (r: number, c: number) => {
    for (const x of [c, c + 1]) Object.assign(g[r][x], { ch: " ", k: "wall", walk: true, tint: true });
  };

  const spots: Floor["spots"] = { lib: [], lounge: [], srv: [], queue: [], tray: [], wait: [] };
  const sp = (k: Place, r: number, c: number) => spots[k].push({ r, c, by: null });
  const leds: Cell[] = [];

  // 바깥벽. 위쪽 띠 아래는 모두 복도로 깔고 그 위에 부서 방을 놓는다 (방 둘레가 다 복도라 어디로 쌓여도 드나들 수 있다)
  room(0, 0, B, C - 1, true);
  for (let r = 1; r < B; r++) for (let c = 1; c < C - 1; c++) Object.assign(g[r][c], { walk: false, tint: false });
  floorOf(CORR, 1, B - 1, C - 2);
  for (let r = CORR; r <= CORR + 2; r++) Object.assign(g[r][0], { ch: " ", walk: true, tint: true });
  words(CORR + 2, 2, "입구", "muted", true);

  // 위쪽 띠: 너비를 나눠 갖는다
  const avail = C - 4 - 6;
  const ws = [Math.round(avail * 0.2), Math.round(avail * 0.22), Math.round(avail * 0.36)];
  ws.push(avail - ws[0] - ws[1] - ws[2]);
  const xs: [number, number][] = [];
  let x = 2;
  for (const w of ws) {
    xs.push([x, x + w - 1]);
    x += w + 2;
  }
  const mid = ([a, b]: [number, number]) => Math.floor((a + b) / 2);

  // 자료실
  {
    const [a, b] = xs[0];
    room(1, a, TOP, b);
    door(TOP, mid(xs[0]));
    label(1, a + 2, fit("자료실 · 웹 검색", b - a - 5));
    for (const r of [3, 5, 7]) for (let c = a + 3; c <= b - 3; c++) set(r, c, "▥", "shelf");
    for (const r of [4, 6, 8]) for (let c = a + 3; c <= b - 3; c += 2) sp("lib", r, c);
  }
  // 휴게실
  {
    const [a, b] = xs[1];
    room(1, a, TOP, b);
    door(TOP, mid(xs[1]));
    label(1, a + 2, "휴게실");
    put(3, a + 3, "[≡]", "thing");
    words(3, a + 7, "커피", "muted");
    for (let c = a + 8; c <= b - 5; c++) (set(4, c, "▄", "sofa"), set(8, c, "▀", "sofa"));
    const m = Math.floor((a + 8 + b - 5) / 2);
    for (let c = m - 2; c <= m + 2; c++) set(6, c, "▭", "thing");
    for (let c = a + 8; c <= b - 5; c += 2) (sp("lounge", 5, c), sp("lounge", 7, c));
    for (let c = a + 3; c <= b - 3; c += 2) sp("lounge", 9, c);
    set(2, b - 2, "♣", "plant");
    set(9, a + 1, "♣", "plant");
  }
  // 대표실: 내 책상, 결재함, 알림판(기다리는 일), 그 앞에 줄 서는 자리, 일을 끝내고 보고한 직원이 기다리는 자리(결재함 아래)
  let me: Cell, trayCount: Cell, board: Floor["board"];
  {
    const [a, b] = xs[2];
    room(1, a, TOP, b);
    door(TOP, mid(xs[2]));
    label(1, a + 2, "대표실");
    put(3, a + 4, "[▓▓▓▓▓▓▓▓]", "thing");
    for (let c = a + 4; c <= a + 13; c++) set(4, c, "▀", "wood");
    me = { r: 5, c: a + 8 };
    g[5][a + 8].walk = false;
    words(6, a + 5, "대표 (나)", "muted");
    put(7, a + 2, "[▤]", "thing");
    words(8, a + 2, "결재함", "muted");
    trayCount = { r: 6, c: a + 2 };
    for (const c of [a + 6, a + 8, a + 10]) sp("tray", 7, c);
    board = { r: 2, c: a + 18, w: b - 2 - (a + 18) + 1, rows: 6 };
    for (let r = 2; r <= 7; r++) for (let c = board.c; c < board.c + board.w; c++) g[r][c].walk = false;
    for (let c = a + 18; c <= b - 3; c += 2) sp("queue", 9, c);
    for (let c = a + 2; c <= a + 14; c += 2) sp("wait", 9, c);
  }
  // 서버실
  {
    const [a, b] = xs[3];
    room(1, a, TOP, b);
    door(TOP, mid(xs[3]));
    label(1, a + 2, fit("서버실 · 명령", b - a - 5));
    for (let rack = a + 3; rack + 4 <= b - 1; rack += 6) {
      for (let r = 3; r <= 8; r++) (set(r, rack, "█", "rack"), set(r, rack + 1, "▪", "rack"), leds.push({ r, c: rack + 1 }));
      for (let r = 3; r <= 8; r++) sp("srv", r, rack + 3);
    }
  }

  // 부서 방: 책상은 한 줄에 PER_ROW자리, 이름표(번호)는 책상 아래. 양옆 끝 한 칸은 줄 사이를 오가는 통로
  const desks: Desk[] = [];
  for (const d of rooms) {
    const { x0, top } = d;
    room(top, x0, top + d.h - 1, x0 + RW - 1, false, d.team === undefined ? undefined : d.color);
    door(top, x0 + RW - 8);
    plate(top, x0 + 2, d, RW - 13);
    for (let k = 0; k < deskRows(d.seats); k++) {
      const r = top + 2 + 5 * k;
      for (let i = 0; i < PER_ROW; i++) {
        const dc = x0 + 1 + MARGIN + i * SLOT;
        // 이름표 칸 (SLOT칸, 책상이 그 가운데쯤). 그리기·칠하기는 책상 가운데에 맞춘다
        const s0 = dc - Math.floor((SLOT - 4) / 2);
        put(r, dc, "[  ]", "thing");
        for (let c = dc; c <= dc + 3; c++) set(r + 1, c, "▀", "wood");
        for (let c = s0; c < s0 + SLOT; c++) g[r + 3][c].walk = false;
        desks.push({ r, c: dc, seat: { r: r + 2, c: dc + 1 }, nameRow: r + 3, nameCol: s0, nameW: SLOT, dept: d.i, owner: null });
      }
    }
  }
  const at = (x: [number, number]) => ({ r: TOP, c: mid(x) });

  return {
    depts: depts.map((d) => d.name), cols: C, rows: R + (log ? LOG_ROWS : 1), g, texts, plates, desks, spots, leds,
    extra: { lib: [], lounge: [], srv: [], queue: [], tray: [], wait: [] },
    doors: { lib: at(xs[0]), lounge: at(xs[1]), queue: at(xs[2]), tray: at(xs[2]), wait: at(xs[2]), srv: at(xs[3]) },
    me: me!, trayCount: trayCount!, board: board!, entry: { r: CORR + 1, c: 0 }, logRow: log ? R + 1 : -1,
  };
}

/** 자리가 다 찬 장소: 그 방 문 앞 복도에 두 칸씩 띄워 자리를 하나 더 만든다 */
export function overflow(f: Floor, k: Place): Spot {
  const d = f.doors[k];
  const used = new Set(Object.values(f.extra).flat().map((s) => s.r * f.cols + s.c));
  for (let n = 0; n < f.cols; n++)
    for (const c of [d.c + 2 * n, d.c - 2 * n])
      for (const r of [CORR + 1, CORR + 2, CORR]) {
        if (!f.g[r]?.[c]?.walk || used.has(r * f.cols + c)) continue;
        const s = { r, c, by: null };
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
