// 사무실 (고른 탭이 없을 때의 바탕, ⌃⇧A): 에이전트를 회사 직원처럼 보여 주는 텍스트 아트 빌딩 단면 (그림은 officeArt.ts).
// 프로젝트 = 팀 층, 팀원(하위 에이전트)을 부른 에이전트 = 팀장. 팀원은 입구로 들어와 빈 책상에 앉고, 끝나면 팀장에게 보고하고 나간다.
// 하청(⚙) = 에이전트가 뒤에 돌려 둔 명령·Monitor: 앉아 있다가 그 일이 끝나면 맡긴 에이전트에게 보고하고 나간다
// (앉아 있는 동안은 움직이지 않아서 다시 그리지 않는다).
// 책상 배치 (`seatRows`): 층 한 줄에 여섯. 팀원·하청은 맡긴 에이전트 바로 오른쪽부터 이어 앉고 같은 줄이면 점선으로 잇는다.
// 마우스를 올리거나 탭을 고르면 그 무리(에이전트 + 팀원·하청)를 같이 칠한다.
// 직원은 실제 상태와 지금 쓰는 도구를 따라 승강기로 층을 오간다: 웹 = 자료실, 명령 = 서버실 콘솔(번호 · 명령 · 돈 시간, 비운 책상엔 `>_`),
// 허락 기다림 = 대표실 앞 줄(!), 안 읽음 = 보고함에 보고서(≡)를 넣고 대표실에서 기다림, 쉼 = 휴게실. 누르면 그 에이전트 탭, 두 번 누르면 고정해서 연다.
// 오른쪽 팀별 안내판 = 팀마다 직원의 번호 · 이름 · 하는 일 · 컨텍스트 · 메모리 (2026-12-11 아래 지표 띠를 빼며 옮겼다).
// 화면보다 건물이 작으면 칸(너비)과 층 높이를 늘려 꽉 채운다.
// 걷거나 일하는 직원이 있을 때만 장면을 다시 그리고(일할 때 초당 6번, 걸을 때 14번), 모두 쉬면 그리지 않는다. 움직임을 끄면 걷지 않고 바로 옮긴다.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentOrder, currentTool, projectOrder, STATUS_TEXT, toolText } from "./agents";
import { freeCanvases } from "./gpu";
import {
  CW, FONT, FONT_B, FONT_S, LH, MIN_COLS, PER_ROW, SRV_ROWS, buildFloor, cell, cellsOf, fit, floorRows, line, measure, overflow, paint, paintFloor, paintWords, palette, route, text,
  textMid,
} from "./officeArt";
import type { Cell, Desk as Seat, Floor, Pal, Place, Plate, Spot } from "./officeArt";
import { compactAt, noteCompact, toneOf as tone } from "./officeStats";
import { getSettings, useSettings, WALK } from "./settings";
import { autoTeam, renameTeam, teamNames, useTeams } from "./teams";
import { onFrame, reducedMotion } from "./ticker";
import type { Activity, Agent, Kind, Status, ToolUse } from "./types";

/** 화면에 맞추려고 이보다 더 줄여야 하면 줄이지 않고 스크롤한다. 넓은 화면은 이만큼까지 키운다 */
const MIN_ZOOM = 0.55;
const MAX_ZOOM = 2;
/**
 * 캔버스 해상도 상한 (화면 1점에 몇 픽셀). 레티나는 2배지만 1.5배로 그린다 (2026-12-11 「사무실 캔버스를 1.5배로」):
 * 화면 크기 캔버스가 그리는 것 · 바닥 그림 · WebKit이 화면에 넘기는 사본까지 여러 장이라 GPU 메모리를 가장 많이 썼다.
 * 픽셀 수가 0.56배라 한 장에 약 12MB → 6.6MB. 글자는 조금 덜 또렷하다
 */
const MAX_DPR = 1.5;
/**
 * 걷는 빠르기는 설정의 걷는 속도 밀대 (초당 걸음, `WALK`). 보통 = 초당 30걸음 (2026-12-09 「이동할때는 빠르게」, 전에는 14칸).
 * 한 걸음은 보통 한 칸이고, 길이 MAX_STEPS걸음보다 길면 한 걸음에 여러 칸을 가서 먼 길도 보통 0.8초 안에 닿는다
 */
const MAX_STEPS = WALK.far;
/** 허락받은 뒤 ✓를 보여 주는 초. 걸음으로 세니까 빠르기에 맞춰 걸음 수를 정한다 */
const OK_SECONDS = 0.8;
/** Claude Code의 로딩 글자처럼 돈다 */
const SPIN = ["✢", "✶", "✻", "✽", "✻", "✶"];
const SCREEN = ["▓▒", "▒▓", "▓▓", "▒░", "░▓", "▓░"];
/** 서버실 콘솔에서 도는 명령 (터미널 도는 표시처럼) */
const BRAILLE = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** 끝난 명령을 콘솔에 남겨 두는 시간 (✓·✗와 걸린 시간) */
const AFTER_MS = 5000;
/** 하청 (뒤에서 도는 명령·Monitor) */
const SUB = "⚙";

type Goal = "desk" | Place | "lead" | "exit";
/** 지금 돌리는 명령: 설명(없으면 명령 첫 줄) · 시작한 시각 (밀리초, 그 도구를 찾는 열쇠도 된다) */
type Cmd = { text: string; since: number };

type Actor = {
  id: string;
  /** 팀장 id (팀원이면) 또는 자기 id: 누르면 이 탭을 연다 */
  lead: string;
  kind: Kind;
  name: string;
  /** 사무실에 그리는 번호표: 팀장·혼자 일하는 에이전트는 `3`, 팀원·하청은 팀장 번호를 붙여 `3-1` (제목은 마우스를 올리면) */
  no: string;
  /** 번호표의 내 몫 (`3-1`이면 1). 있는 동안 그대로 둔다 */
  n: number;
  status: Status;
  helper: boolean;
  /** 하청: 에이전트가 뒤에 돌려 둔 일 (helper도 참이라 팀원처럼 앉고 나간다) */
  sub: boolean;
  /** 하청: 그 일을 시작한 시각 (밀리초) */
  since: number;
  /** 팀원을 데리고 있다 */
  team: boolean;
  dept: number;
  project: string;
  act: string;
  seat: Seat | null;
  pos: Cell;
  path: Cell[];
  /** 한 걸음에 가는 칸 수 (먼 길은 여러 칸) */
  stride: number;
  goal: Goal;
  next: Goal[];
  spot: Spot | null;
  /** 보고서를 들고 간다 */
  carry: boolean;
  leaving: boolean;
  /** 안 읽음을 보고했다 (다시 일할 때까지 보고함에 또 가지 않는다) */
  reported: boolean;
  /** 허락받은 뒤 ✓를 보여 줄 남은 걸음 */
  ok: number;
  seed: number;
  /** 지금 돌리는 명령 (서버실 콘솔에 띄운다) */
  cmd: Cmd | null;
};
type Info = Pick<Actor, "lead" | "kind" | "name" | "no" | "n" | "status" | "helper" | "sub" | "since" | "team" | "dept" | "project" | "act" | "cmd"> & {
  want: Goal | "done";
  /** 그 에이전트의 최근 도구 (끝난 명령이 실패했는지 본다) */
  tools?: ToolUse[];
};
const glyph = (a: Pick<Actor, "kind" | "status" | "seed" | "sub">, k: number) => {
  if (a.sub) return SUB;
  if (a.kind === "codex") return a.status === "working" && k % 2 ? "◇" : "◆";
  return a.status === "working" ? SPIN[(k + a.seed) % SPIN.length] : "✻";
};
/** 하청이 돈 시간 */
const ran = (since: number) => {
  const m = Math.floor((Date.now() - since) / 60_000);
  return m < 1 ? "방금 시작" : m < 60 ? `${m}분째` : `${Math.floor(m / 60)}시간째`;
};
const placeOf = (t: ToolUse | null): Goal => (t?.group === "web" ? "lib" : t?.group === "shell" ? "srv" : "desk");
const cmdOf = (t: ToolUse | null): Cmd | null => (t?.group === "shell" ? { text: t.target || "명령", since: t.time } : null);
/** 안내판에 쓸 직원 숫자: 컨텍스트(자동 압축 자리에 견준 %) · 메모리(MB). 모르면 null (팀원 · 하청 · Codex 컨텍스트) */
type Nums = Map<string, { ctx: number | null; mem: number | null }>;
/** 컨텍스트 색: 자동 압축이 가까우면 주황, 곧이면 빨강 */
const contextColor = (P: Pal, pct: number) => (pct >= 85 ? P.ask : pct >= 70 ? P.work : P.done);
const gb = (mb: number) => `${(mb / 1024).toFixed(1)}GB`;
/** 돈 시간: 0:42, 1:05:09 */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = `${Math.floor(s / 60) % 60}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${mm}:${String(s % 60).padStart(2, "0")}`;
};

function wantOf(s: Status, t: ToolUse | null): Goal | "done" {
  if (s === "blocked") return "queue";
  if (s === "done") return "done";
  if (s === "working" || s === "quiet") return placeOf(t);
  return "lounge";
}
function actText(s: Status, t: ToolUse | null, act: Activity | undefined): string {
  if (s === "blocked") return t ? `허락: ${toolText(t)}` : "허락을 기다려요";
  if (s === "working" || s === "quiet") return t ? toolText(t) : act?.tools[0] ? toolText(act.tools[0]) : "일하는 중";
  if (s === "done") return "보고서를 냈어요";
  return STATUS_TEXT[s];
}

/** 하청 id: 맡긴 에이전트 id # 일 번호 */
const subIds = (acts: Record<string, Activity>, ag: Agent) => (acts[ag.lead.id]?.background ?? []).map((b) => `${ag.lead.id}#${b.id}`);

/**
 * 팀 층 자리: 줄마다 PER_ROW칸의 직원 id (k번째 줄 = 그 층 책상 PER_ROW·k부터). `list`는 그 팀 에이전트를 목록 순서로.
 * 에이전트와 그 팀원·하청은 한 무리로 붙여 앉힌다: 에이전트 바로 오른쪽부터 데려온 사람 (누구의 하청인지 자리로 보이게).
 * 무리가 지금 채우는 줄의 남은 자리에 다 들어가면 거기에, 아니면 새 줄 왼쪽부터 (한 줄보다 크면 다음 줄로 이어서).
 * 혼자 일하는 에이전트는 한 줄에 PER_ROW씩 채운다.
 */
export function seatRows(list: Agent[], acts: Record<string, Activity>): (string | null)[][] {
  const rows: (string | null)[][] = [];
  let open: (string | null)[] | null = null;
  let used = 0;
  for (const ag of list) {
    const ids = [ag.lead.id, ...ag.helpers.map((h) => h.id), ...subIds(acts, ag)];
    if (open && ids.length <= PER_ROW - used) {
      ids.forEach((id, i) => (open![used + i] = id));
      used += ids.length;
    } else {
      for (let i = 0; i < ids.length; i += PER_ROW) {
        open = Array<string | null>(PER_ROW).fill(null);
        ids.slice(i, i + PER_ROW).forEach((id, j) => (open![j] = id));
        rows.push(open);
        used = Math.min(PER_ROW, ids.length - i);
      }
    }
    if (used >= PER_ROW) open = null;
  }
  return rows;
}

/**
 * 번호 매기기: 있던 직원은 그 번호 그대로 (다른 직원이 나가도 당겨지지 않게), 새 직원은 비어 있는 가장 작은 번호.
 * 탭을 막 열었으면 모두 새 직원이라 바닥 차례(방 차례, 그 안에서는 목록 순서)대로 1, 2, 3…
 */
function numbers(ids: string[], prev: (id: string) => number | undefined): Map<string, number> {
  const out = new Map<string, number>();
  const used = new Set<number>();
  for (const id of ids) {
    const p = prev(id);
    if (p && !used.has(p)) (out.set(id, p), used.add(p));
  }
  let n = 1;
  for (const id of ids) {
    if (out.has(id)) continue;
    while (used.has(n)) n++;
    out.set(id, n);
    used.add(n);
  }
  return out;
}

/** 책상 가운데 (칸, 책상 `[  ]`은 4칸): 번호표·마우스를 올린 칠은 여기에 맞춘다 */
const deskMid = (d: Seat) => d.c + 2;

/** 직원들: 실제 상태에서 갈 곳을 정하고 한 칸씩 걷게 한다 */
class Crew {
  actors = new Map<string, Actor>();
  private seq = 0;
  /** 이번에 앉힐 책상 (`seatRows`대로) */
  private plan = new Map<string, Seat | null>();
  /** 안내판 차례: 팀(층) 차례, 그 안에서 목록 차례로 에이전트 · 팀원 · 하청 */
  order: string[] = [];
  constructor(
    public floor: Floor,
    public instant: boolean,
  ) {}

  /**
   * 데이터에 맞춰 갈 곳을 정한다. `before` = 바닥을 다시 깔기 전의 직원들 (그 직원들은 걷지 않고 새 바닥의 제자리로),
   * `mount` = 탭을 막 열었다 (모두 제자리에서 시작, 출근 알림 없음). 그 밖의 새 직원은 입구에서 걸어 들어온다.
   */
  sync(list: Agent[], acts: Record<string, Activity>, deptOf: Map<string, number>, before: Map<string, Actor> | null, mount: boolean) {
    const seen = new Set<string>();
    const plan = new Map<string, Seat | null>();
    for (const [n, i] of deptOf) {
      const room = this.floor.desks.filter((d) => d.dept === i);
      seatRows(list.filter((a) => a.lead.project === n), acts).forEach((row, k) =>
        row.forEach((id, s) => id && plan.set(id, room[PER_ROW * k + s] ?? null)),
      );
    }
    this.reseat(plan);
    this.order = list.flatMap((ag) => [ag.lead.id, ...ag.helpers.map((h) => h.id), ...subIds(acts, ag)]);
    const prev = (id: string) => (this.actors.get(id) ?? before?.get(id))?.n;
    const leadNo = numbers(list.map((ag) => ag.lead.id), prev);
    // 팀원·하청은 팀장마다 따로 1, 2… (하청 id = `<팀장>#<작업 번호>`)
    const crewNo = new Map<string, string>();
    for (const ag of list) {
      const ids = [...ag.helpers.map((h) => h.id), ...(acts[ag.lead.id]?.background ?? []).map((b) => `${ag.lead.id}#${b.id}`)];
      for (const [id, k] of numbers(ids, prev)) crewNo.set(id, `${leadNo.get(ag.lead.id)}-${k}`);
    }
    const mine = (no: string) => Number(no.split("-").pop());
    for (const ag of list) {
      const d = ag.lead;
      const act = acts[d.id];
      const t = currentTool(d.status, act);
      const no = String(leadNo.get(d.id));
      const info: Info = {
        lead: d.id, kind: d.kind, name: d.title, no, n: mine(no), status: d.status, helper: false, sub: false, since: 0, team: ag.helpers.length > 0,
        dept: deptOf.get(d.project) ?? 0, project: d.project, act: actText(d.status, t, act), want: wantOf(d.status, t),
        cmd: d.status === "blocked" ? null : cmdOf(t), tools: act?.tools,
      };
      this.upsert(d.id, info, before?.get(d.id), mount);
      seen.add(d.id);
    }
    for (const ag of list) {
      const act = acts[ag.lead.id];
      for (const h of ag.helpers) {
        const ha = act?.helpers.find((x) => h.id.endsWith(`/${x.id}`));
        const working = h.status === "working";
        const t = working && ha?.last && !ha.last.done ? ha.last : null;
        const no = crewNo.get(h.id) ?? "";
        const info: Info = {
          lead: ag.lead.id, kind: ag.lead.kind, name: h.title, no, n: mine(no), status: h.status, helper: true, sub: false, since: 0, team: false,
          dept: deptOf.get(ag.lead.project) ?? 0, project: ag.lead.project,
          act: t ? toolText(t) : ha?.last ? toolText(ha.last) : STATUS_TEXT[h.status], want: working ? placeOf(t) : "desk",
          cmd: cmdOf(t), tools: ha?.last ? [ha.last] : undefined,
        };
        this.upsert(h.id, info, before?.get(h.id), mount);
        seen.add(h.id);
      }
    }
    // 하청: 에이전트가 뒤에 돌려 둔 명령·Monitor. 맡긴 에이전트 줄에 앉아 그 일이 끝날 때까지 있는다
    for (const ag of list) {
      for (const b of acts[ag.lead.id]?.background ?? []) {
        const id = `${ag.lead.id}#${b.id}`;
        const no = crewNo.get(id) ?? "";
        const info: Info = {
          lead: ag.lead.id, kind: ag.lead.kind, name: b.label || (b.kind === "watch" ? "모니터" : "명령"), no, n: mine(no), status: "idle",
          helper: true, sub: true, since: b.time, team: false, dept: deptOf.get(ag.lead.project) ?? 0, project: ag.lead.project,
          act: b.kind === "watch" ? "지켜보는 중 (Monitor)" : "뒤에서 명령을 돌리는 중", want: "desk", cmd: null,
        };
        this.upsert(id, info, before?.get(id), mount);
        seen.add(id);
      }
    }
    for (const a of [...this.actors.values()]) if (!seen.has(a.id) && !a.leaving) this.leave(a);
    if (this.instant) for (const a of [...this.actors.values()]) this.settle(a);
  }

  /** 바닥을 다시 깔 때 목록에서 빠진 직원: 자기 부서 방(팀원이면 팀장 옆)에서 입구로 걸어 나간다 */
  adopt(old: Actor) {
    const dept = this.floor.depts.indexOf(old.project);
    const lead = old.helper ? this.actors.get(old.lead) : undefined;
    const desk = this.floor.desks.find((d) => d.dept === dept && !d.owner);
    const pos = lead?.seat ? { r: lead.seat.seat.r, c: lead.seat.seat.c + 2 } : desk ? { ...desk.seat } : { ...this.floor.entry };
    const a: Actor = { ...old, dept, pos, path: [], next: [], spot: null, seat: null, goal: "desk", leaving: true, carry: old.helper };
    this.actors.set(a.id, a);
    this.go(a, "exit");
  }

  /** 나가서 사라진 직원 수 (빈 방을 치울 때를 안다) */
  gone = 0;

  /** 한 칸씩 걷는다. 누가 움직였으면 true */
  step(): boolean {
    let moved = false;
    for (const a of [...this.actors.values()]) {
      if (a.ok > 0) (a.ok--, (moved = true));
      if (!a.path.length) continue;
      a.pos = a.path.splice(0, a.stride).pop()!;
      moved = true;
      if (!a.path.length) this.arrive(a);
    }
    return moved;
  }

  /** 다시 그릴 것이 있다: 걷거나, 일하거나(화면·로딩 글자), 허락을 기다리거나(!) */
  animating(): boolean {
    for (const a of this.actors.values()) if (a.path.length || a.ok > 0 || a.status === "working" || a.status === "blocked") return true;
    // 콘솔에 남긴 끝난 명령이 사라질 때까지
    const now = Date.now();
    return this.floor.spots.srv.some((s) => s.after && s.after.until > now);
  }

  /** 그 칸에 있는 직원 (책상·이름표·알림판 줄도) */
  hit(r: number, c: number, board: Map<number, string>): Actor | null {
    let best: Actor | null = null;
    for (const a of this.actors.values()) {
      if (a.pos.r !== r || Math.abs(a.pos.c - c) > 1) continue;
      if (!best || Math.abs(a.pos.c - c) < Math.abs(best.pos.c - c)) best = a;
    }
    if (best) return best;
    // 서버실 콘솔 줄: 그 콘솔에 앉은(앉으러 가는) 직원
    for (const s of this.floor.spots.srv) {
      if (s.con && s.by && r === s.con.r && c >= s.con.c0 && c <= s.con.c1) return this.actors.get(s.by) ?? null;
    }
    // 작업대 칸(번호표부터 앉는 줄까지, 칠하는 사각형과 같은 범위) 안 어디든
    for (const d of this.floor.desks) {
      if (!d.owner) continue;
      if (r >= d.nameRow && r <= d.seat.r && c >= d.nameCol && c < d.nameCol + d.nameW) return this.actors.get(d.owner) ?? null;
    }
    const b = this.floor.board;
    const id = board.get(r);
    return id && c >= b.c && c < b.c + b.w ? this.actors.get(id) ?? null : null;
  }

  /** 책상을 계획대로 비운다: 옮길 직원의 책상, 계획한 책상에 앉아 있던 나가는 직원(그 직원은 자리를 내준다) */
  private reseat(plan: Map<string, Seat | null>) {
    const taken = new Set([...plan.values()].filter((d): d is Seat => !!d));
    for (const d of this.floor.desks) {
      if (!d.owner || (!plan.has(d.owner) && !taken.has(d))) continue;
      const o = this.actors.get(d.owner);
      if (o && !plan.has(o.id)) o.seat = null;
      d.owner = null;
    }
    this.plan = plan;
  }

  private upsert(id: string, info: Info, before: Actor | undefined, mount: boolean) {
    const { want, tools, ...rest } = info;
    let a = this.actors.get(id);
    const fresh = !a;
    if (!a) {
      a = {
        id, ...rest, status: before?.status ?? info.status, seat: null, pos: { ...this.floor.entry }, path: [], stride: 1, goal: "exit", next: [],
        spot: null, carry: false, leaving: false, reported: before?.reported ?? false, ok: 0, seed: before?.seed ?? this.seq,
      };
      this.seq = Math.max(this.seq, a.seed) + 1;
      this.actors.set(id, a);
    }
    if (!mount) this.changed(a, info);
    // 콘솔에서 돌리던 명령이 끝났으면(다른 명령으로 바뀌었어도) 그 콘솔에 잠깐 남긴다. 자리를 내주기(go) 전에
    if (!fresh && a.cmd && a.cmd.since !== info.cmd?.since) this.ran(a, tools);
    // 자리: 무리가 생기거나 흩어지면 옆 사람이 한 자리 옮겨 간다
    const desk = this.plan.get(id) ?? null;
    const moved = !fresh && a.seat !== desk;
    a.seat = desk;
    if (desk) desk.owner = id;
    Object.assign(a, rest);
    a.leaving = false;
    /** 걷지 않고 바로 제자리로 */
    const now = fresh && (mount || !!before);
    /**
     * 걷는 도중에 갈 곳이 바뀌면 돌아서지 않고 가던 곳에 닿은 뒤에 간다 (2026-12-09 「이동하다가 다시 돌아가고 이러는데 별로다」:
     * 명령 → 읽기 → 명령처럼 도구가 금방 바뀌면 서버실로 가다 책상으로 돌아오기를 되풀이했다). 나가는 길은 바로 바꾼다
     */
    const onTheWay = (g: Goal) => !fresh && a.path.length > 0 && a.goal !== g && a.goal !== "exit" && a.goal !== "lead";
    if (want === "done") {
      // 끝냈으면 보고함에 보고서를 넣고 대표실에서 기다린다 (내가 볼 때까지. 보고 나면 쉼이라 휴게실로)
      if (a.reported && !fresh) return;
      const had = a.reported;
      a.reported = true;
      const plan: Goal[] = now || had ? ["wait"] : ["tray", "wait"];
      if (plan[0] === "tray") a.carry = true;
      if (onTheWay(plan[0])) a.next = plan;
      else this.go(a, plan[0], plan.slice(1));
    } else {
      a.reported = false;
      if (fresh || a.goal !== want || a.next.length || (moved && want === "desk")) {
        if (onTheWay(want)) {
          a.next = [want];
          // 보고함에 가는 길이 아니면 들고 있던 보고서는 내려놓는다 (보고함에 안 들르니 계속 들고 다니게 된다)
          if (a.goal !== "tray") a.carry = false;
        } else {
          a.carry = false;
          this.go(a, want);
        }
      }
    }
    if (now) this.settle(a);
  }

  /** 콘솔 앞에 앉아 돌리던 명령이 끝났다: 번호 · 명령 · 걸린 시간 · ✓·✗를 그 콘솔에 AFTER_MS 동안 */
  private ran(a: Actor, tools: ToolUse[] | undefined) {
    const s = a.spot;
    const cmd = a.cmd;
    if (!cmd || !s?.con || a.goal !== "srv" || a.path.length || a.pos.r !== s.r || a.pos.c !== s.c) return;
    const now = Date.now();
    const failed = !!tools?.find((t) => t.time === cmd.since)?.failed;
    s.after = { no: a.no, text: cmd.text, took: now - cmd.since, until: now + AFTER_MS, failed };
  }

  /** 허락받아 다시 일하면 머리 위에 ✓를 잠깐 */
  private changed(a: Actor, info: Info) {
    if (a.status === "blocked" && info.status === "working") a.ok = Math.max(1, Math.round(OK_SECONDS * getSettings().walk));
  }

  private leave(a: Actor) {
    a.leaving = true;
    if (a.helper) {
      a.status = "done";
      a.carry = true;
      this.go(a, "lead", ["exit"]);
    } else {
      a.status = "idle";
      this.go(a, "exit");
    }
  }

  private remove(a: Actor) {
    this.gone++;
    this.release(a);
    if (a.seat?.owner === a.id) a.seat.owner = null;
    this.actors.delete(a.id);
  }

  private release(a: Actor) {
    if (a.spot?.by === a.id) a.spot.by = null;
    a.spot = null;
  }

  private target(a: Actor, g: Goal): Cell {
    const f = this.floor;
    if (g === "desk") return a.seat ? { ...a.seat.seat } : this.target(a, "lounge");
    if (g === "exit") return { ...f.entry };
    if (g === "lead") {
      const l = this.actors.get(a.lead);
      return l?.seat ? { r: l.seat.seat.r, c: l.seat.seat.c + 2 } : { ...f.entry };
    }
    const list = f.spots[g];
    let s = a.spot && (list.includes(a.spot) || f.extra[g].includes(a.spot)) ? a.spot : undefined;
    // 서버실은 위에서부터 차례로 (한 줄이 다 차면 오른쪽 줄), 나머지 방은 직원마다 흩어서
    for (let i = 0; !s && i < list.length; i++) {
      const x = list[g === "srv" ? i : (a.seed * 7 + i) % list.length];
      if (!x.by) s = x;
    }
    // 자리가 다 찼으면 그 방 문 앞 복도에 줄 선다
    s ??= f.extra[g].find((x) => !x.by) ?? overflow(f, g);
    s.by = a.id;
    a.spot = s;
    return { r: s.r, c: s.c };
  }

  private go(a: Actor, g: Goal, next: Goal[] = []) {
    if (g !== a.goal) this.release(a);
    a.goal = g;
    a.next = next;
    a.path = route(this.floor, a.pos, this.target(a, g));
    a.stride = Math.max(1, Math.ceil(a.path.length / MAX_STEPS));
    if (!a.path.length) this.arrive(a);
  }

  /** 도착: 들고 온 것을 내려놓고 다음 갈 곳으로 (나가는 길이면 사라진다) */
  private arrive(a: Actor) {
    if (a.goal === "tray" || a.goal === "lead") a.carry = false;
    if (a.goal === "exit" && a.leaving) return this.remove(a);
    const n = a.next.shift();
    if (n) this.go(a, n, a.next);
  }

  /** 걷지 않고 바로 도착 (처음 열 때, 움직임을 껐을 때) */
  private settle(a: Actor) {
    for (let guard = 0; guard < 8 && this.actors.has(a.id) && a.path.length; guard++) {
      a.pos = a.path[a.path.length - 1];
      a.path = [];
      this.arrive(a);
    }
  }
}

/** 말풍선: r줄에, c칸이 가운데가 되게 (바닥 밖으로 나가지 않게) */
function bubble(ctx: CanvasRenderingContext2D, f: Floor, P: Pal, r: number, c: number, s: string) {
  const w = cellsOf(s) + 2;
  const tc = Math.max(0, Math.min(f.cols - w, c - Math.floor(w / 2)));
  ctx.fillStyle = P.floor;
  ctx.strokeStyle = P.wall;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(tc * CW + 0.5, r * LH - 1.5, w * CW, LH + 3, 5);
  ctx.fill();
  ctx.stroke();
  text(ctx, r, tc + 1, s, P.text);
}

/**
 * 서버실 콘솔 (한 줄 화면): 앉은 직원의 번호(팀 색) · `$ 명령` · 도는 표시 · 돈 시간. 끝나면 ✓(실패면 ✗)와 걸린 시간을 잠깐 남기고,
 * 비면 `$_`. 명령 글은 Claude가 붙인 설명(없으면 명령 첫 줄)이다. 2026-12-11 세로로 쌓기 전에는 명령을 화면 위 줄에 작게 썼다
 */
function drawConsoles(ctx: CanvasRenderingContext2D, crew: Crew, P: Pal, k: number) {
  const f = crew.floor;
  const now = Date.now();
  for (const s of f.spots.srv) {
    const con = s.con;
    if (!con) continue;
    const { r, c0, c1 } = con;
    ctx.fillStyle = P.term;
    ctx.fillRect((c0 + 1) * CW, r * LH + 1, (c1 - c0 - 1) * CW, LH - 2);
    const a = s.by ? crew.actors.get(s.by) : undefined;
    // 번호는 왼쪽, 시간은 오른쪽 끝, 도는 표시(끝나면 ✓·✗)는 그 앞, 명령은 그 사이에 남는 만큼
    const screen = (no: string, noColor: string, what: string, whatColor: string, mark: string, markColor: string, tm: string) => {
      text(ctx, r, c0 + 1, no, noColor, true);
      const tx = c1 - tm.length;
      text(ctx, r, tx, tm, P.muted);
      cell(ctx, r, tx - 2, mark, markColor, true);
      const x = c0 + 1 + no.length + 1;
      if (tx - 3 - x >= 3) text(ctx, r, x, fit(`$ ${what}`, tx - 3 - x), whatColor);
    };
    if (a?.cmd && a.goal === "srv" && !a.path.length && a.pos.r === s.r && a.pos.c === s.c) {
      const team = a.dept >= 0 ? f.teams[a.dept] : undefined;
      const col = team === undefined ? P.text2 : P.team[team % P.team.length];
      paint(ctx, f, P, r, c0, "[", col, true);
      paint(ctx, f, P, r, c1, "]", col, true);
      screen(a.no, col, a.cmd.text, P.text2, BRAILLE[k % BRAILLE.length], P.work, clock(now - a.cmd.since));
    } else if (s.after && s.after.until > now) {
      const { no, text: what, took, failed } = s.after;
      screen(no, P.muted, what, P.muted, failed ? "✗" : "✓", failed ? P.ask : P.done, clock(took));
    } else text(ctx, r, c0 + 1, "$_", P.dim);
  }
}

/**
 * 오른쪽 팀별 안내판: 대표실(보고함 · 허락 기다림, 허락을 기다리는 일) · 팀마다 직원(번호 · 이름 · 하는 일 · 컨텍스트 · 메모리) · 서버실.
 * 2026-12-11 「팀별안내에 메모리랑 컨텍스트 넣어주고 아래쪽에 그래프 다 없애자」: 컨텍스트는 자동 압축 자리에 견준 %
 * (70%부터 노랑, 85%부터 빨강), 메모리는 키퍼가 잰 값 (1GB부터 노랑), 팀 줄 끝에 팀 합. 팀원 · 하청은 대화 기록을 안 읽어서 `·`.
 * 팀원 · 하청 줄은 맡긴 에이전트 밑으로 두 칸 들여 쓴다.
 * 줄을 누르면 그 직원
 */
function drawBoard(
  ctx: CanvasRenderingContext2D, crew: Crew, P: Pal, k: number, board: Map<number, string>, lit: (a: Actor) => boolean, nums: Nums,
) {
  const f = crew.floor;
  const b = f.board;
  // 오른쪽 끝 두 칸: 컨텍스트 %(4칸) · 메모리(5칸). 남는 칸을 이름과 하는 일이 나눈다 (이름은 14칸까지)
  const end_ = b.c + b.w;
  const ctxEnd = end_ - 7;
  const room = ctxEnd - 4 - 1 - (b.c + 8);
  const nameW = Math.min(14, Math.max(8, Math.floor(room * 0.45)));
  const whatC = b.c + 9 + nameW;
  /** 오른쪽 맞춤 글 (e = 끝 칸) */
  const right = (r: number, e: number, s: string, color: string, bold = false, small = false) => {
    ctx.font = small ? FONT_S : bold ? FONT_B : FONT;
    ctx.fillStyle = color;
    ctx.textAlign = "right";
    ctx.fillText(s, e * CW, r * LH + LH / 2 + 1);
    ctx.textAlign = "left";
  };
  /** 직원 한 사람의 컨텍스트 · 메모리 (모르면 ·) */
  const figures = (r: number, id: string) => {
    const n = nums.get(id);
    if (n?.ctx != null) right(r, ctxEnd, `${Math.round(n.ctx)}%`, contextColor(P, n.ctx), true);
    else right(r, ctxEnd, "·", P.dim);
    if (n?.mem != null) right(r, end_, gb(n.mem), n.mem >= 1024 ? P.work : P.text2);
    else right(r, end_, "·", P.dim);
  };
  const end = b.r + b.rows;
  board.clear();
  const people = crew.order.map((id) => crew.actors.get(id)).filter((a): a is Actor => !!a && !a.leaving);
  const asks = people.filter((a) => a.status === "blocked" && !a.helper);
  const reports = people.filter((a) => a.status === "done" && !a.helper && !a.sub);
  /** 직원 한 줄 (마우스를 올린 무리면 칠한다) */
  const row = (r: number, a: Actor, draw: () => void) => {
    if (lit(a)) {
      ctx.fillStyle = P.pick;
      ctx.fillRect((b.c - 1) * CW, r * LH, (b.w + 2) * CW, LH);
    }
    draw();
    board.set(r, a.id);
  };
  let r = b.r;
  line(ctx, r++, b.c, [["대표실", P.text, true], [`   보고함 ${reports.length} · 허락 기다림 ${asks.length}`, P.muted]]);
  for (const a of asks) {
    if (r >= end - 1) break;
    row(r, a, () => {
      cell(ctx, r, b.c + 1, "!", P.ask, true);
      text(ctx, r, b.c + 3, a.no, P.text2, true);
      text(ctx, r, b.c + 8, fit(a.act.replace(/^허락: /, ""), b.w - 8), P.ask);
    });
    r++;
  }
  // 칸 이름 (대표실과 팀 사이 빈 줄에)
  if (r < end - 1) {
    right(r, ctxEnd, "컨텍스트", P.muted, false, true);
    right(r, end_, "메모리", P.muted, false, true);
  }
  r++;
  let hidden = 0;
  f.depts.forEach((_, i) => {
    const mine = people.filter((a) => a.dept === i);
    if (r >= end - 1) return void (hidden += mine.length);
    const staff = mine.filter((a) => !a.sub);
    const busy = staff.filter((a) => a.status === "working" || a.status === "quiet").length;
    const subs = mine.length - staff.length;
    const team = f.teams[i];
    line(ctx, r, b.c, [
      [f.plates[i]?.team ?? f.depts[i], team === undefined ? P.text : P.team[team % P.team.length], true],
      [`   ${busy}/${staff.length} 일함${subs ? ` · 하청 ${subs}` : ""}`, P.muted],
    ]);
    // 팀 메모리 합 (메모리를 아는 직원이 둘 이상일 때만: 한 명이면 아래 줄과 같다)
    const mems = mine.map((a) => nums.get(a.id)?.mem).filter((m): m is number => m != null);
    if (mems.length > 1) right(r, end_, gb(mems.reduce((x, y) => x + y, 0)), P.muted, false, true);
    r++;
    for (const a of mine) {
      if (r >= end - 1) {
        hidden++;
        continue;
      }
      const y = r;
      // 팀원 · 하청은 맡긴 에이전트 밑으로 두 칸 들여 쓴다 (2026-12-11 「하위 하청은 들여쓰기로」, 2026-12-14 「하위에 다른 에이전트가
      // 들어오는것도」). 하는 일 칸은 그대로
      const ind = a.helper ? 2 : 0;
      row(y, a, () => {
        cell(ctx, y, b.c + 1 + ind, glyph(a, k), a.sub ? P.screen : P[tone(a.status)], true);
        text(ctx, y, b.c + 3 + ind, a.no, a.helper ? P.muted : P.text, !a.helper);
        text(ctx, y, b.c + 8 + ind, fit(a.name, nameW - ind), a.helper ? P.muted : P.text2);
        const srv = !!a.cmd && (a.goal === "srv" || a.next.includes("srv"));
        const what = a.sub ? `${a.act} · ${ran(a.since)}` : srv ? `$ ${a.cmd!.text}` : a.act;
        const col = a.sub ? P.muted : srv ? P.work : a.status === "blocked" ? P.ask : a.status === "idle" ? P.muted : P.text;
        text(ctx, y, whatC, fit(what, ctxEnd - 5 - whatC), col);
        if (!a.sub) figures(y, a.id);
      });
      r++;
    }
    r++;
  });
  if (hidden) text(ctx, end - 1, b.c, `… ${hidden}명 더 (안내판이 모자라요)`, P.muted);
  else if (r < end) {
    const down = people.filter((a) => a.goal === "srv" && !a.path.length).length;
    line(ctx, r, b.c, [["서버실", P.text, true], [`   명령 ${down}명`, P.muted]]);
  }
}

/** hover = 마우스를 올린 직원, plate = 마우스를 올린 팀 이름표, nums = 안내판의 컨텍스트 · 메모리 */
function drawScene(
  ctx: CanvasRenderingContext2D, crew: Crew, P: Pal, layer: HTMLCanvasElement, k: number,
  hover: string | null, plate: Plate | null, selected: string | null, board: Map<number, string>, nums: Nums,
) {
  const f = crew.floor;
  ctx.drawImage(layer, 0, 0, f.cols * CW, f.rows * LH);
  ctx.textBaseline = "middle";
  const actors = [...crew.actors.values()];
  const floorAt = (r: number, c: number) => !!f.g[r]?.[c]?.tint;
  // 마우스를 올린 직원의 무리(맡긴 에이전트 + 팀원·하청)는 같이 칠한다
  const hoverLead = hover ? crew.actors.get(hover)?.lead ?? null : null;
  const inHover = (a: Actor) => a.id === hover || (hoverLead !== null && a.lead === hoverLead);

  f.desks.forEach((d, i) => {
    const a = d.owner ? crew.actors.get(d.owner) : null;
    // 마우스를 올린 무리의 작업대(번호표부터 앉는 줄까지): 바탕을 칠하고 책상·화면 틀을 강조색으로
    const lit = !!a && inHover(a);
    if (lit) {
      ctx.fillStyle = P.pick;
      ctx.beginPath();
      ctx.roundRect((deskMid(d) - d.nameW / 2) * CW - 2, d.nameRow * LH - 2, d.nameW * CW + 4, (d.seat.r - d.nameRow + 1) * LH + 4, 6);
      ctx.fill();
      cell(ctx, d.r, d.c, "[", P.hl, true);
      cell(ctx, d.r, d.c + 3, "]", P.hl, true);
      for (let c = d.c; c <= d.c + 3; c++) cell(ctx, d.r + 1, c, "▀", P.hl);
    }
    let s = "  ";
    let col = P.dim;
    if (a) {
      const here = a.pos.r === d.seat.r && a.pos.c === d.seat.c;
      if (here && a.status === "working") (s = SCREEN[(k + i * 2) % SCREEN.length]), (col = P.screen);
      // 하청은 화면이 켜진 채 멈춰 있다 (계속 다시 그리지 않게)
      else if (here && a.sub && !a.leaving) (s = "▓▒"), (col = P.screen);
      else if (here) (s = "▒▒"), (col = P.muted);
      // 서버실에 명령을 돌리러 갔다 (시안 D의 자리 표시, 2026-12-11 「d처럼 자리에 >_ 표시」)
      else if (a.goal === "srv" || a.next.includes("srv")) (s = ">_"), (col = P.work);
      else s = "░░";
      const on = lit || a.lead === selected;
      // 제목은 다 들어가지도 않아서 번호만 (2026-12-09). 이름·하는 일은 오른쪽 안내판과 마우스를 올린 말풍선에
      textMid(ctx, d.nameRow, deskMid(d), a.no, lit ? P.text : a.helper ? P.muted : a.team || on ? P.text : P.text2, a.team || on);
    }
    const bg = lit ? P.pick : undefined;
    paint(ctx, f, P, d.r, d.c + 1, s[0], col, false, bg);
    paint(ctx, f, P, d.r, d.c + 2, s[1], col, false, bg);
  });
  // 같은 무리가 한 줄에 나란히 앉으면 이웃한 책상끼리 점선으로 잇는다 (책상은 층마다 줄마다 왼쪽부터 차례)
  for (let i = 0; i + 1 < f.desks.length; i++) {
    const [L, R] = [f.desks[i], f.desks[i + 1]];
    const a = L.owner ? crew.actors.get(L.owner) : null;
    const b = R.owner ? crew.actors.get(R.owner) : null;
    if (!a || !b || a.lead !== b.lead || L.r !== R.r || L.dept !== R.dept) continue;
    const y = L.r * LH + LH / 2;
    ctx.strokeStyle = inHover(a) || a.lead === selected ? P.hl : P.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    // 책상 사이 빈칸 (책상 오른쪽 끝 ~ 다음 책상 왼쪽 끝)
    ctx.moveTo((L.c + 4) * CW + 2, y);
    ctx.lineTo(R.c * CW - 2, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const l of f.leds) {
    const v = (Math.sin(k * 0.9 + l.r * 2.3 + l.c * 1.1) + 1) / 2;
    paint(ctx, f, P, l.r, l.c, "▪", v > 0.45 ? P.led1 : v > 0.25 ? P.led2 : P.dim);
  }
  drawConsoles(ctx, crew, P, k);

  // 대표실: 나 (허락을 기다리는 직원이 있으면 깜박), 보고함
  const asks = actors.filter((a) => a.status === "blocked" && !a.helper);
  const reports = actors.filter((a) => a.status === "done" && !a.helper && !a.leaving);
  paint(ctx, f, P, f.me.r, f.me.c, "@", asks.length && k % 4 < 2 ? P.ask : P.me, true);
  text(ctx, f.trayCount.r, f.trayCount.c, `×${reports.length}`, P.text2, true);
  drawBoard(ctx, crew, P, k, board, (a) => inHover(a) || a.lead === selected, nums);

  for (const a of actors) {
    const { r: y, c: x } = a.pos;
    const on = inHover(a) || a.lead === selected;
    // 승강기 안: 칸 `[ ]`에 탄 모습
    if (x === f.shaft) (paint(ctx, f, P, y, x - 1, "[", P.thing), paint(ctx, f, P, y, x + 1, "]", P.thing));
    paint(ctx, f, P, y, x, glyph(a, k), a.sub && !a.leaving ? P.screen : P[tone(a.status)], true, on ? P.pick : undefined);
    if (a.status === "blocked" && !a.path.length && k % 2 === 0 && floorAt(y - 1, x)) paint(ctx, f, P, y - 1, x, "!", P.ask, true);
    else if (a.ok > 0 && floorAt(y - 1, x)) paint(ctx, f, P, y - 1, x, "✓", P.done, true);
    if (a.carry && floorAt(y, x + 1)) paint(ctx, f, P, y, x + 1, "≡", P.text2, true);
  }

  // 마우스를 올린 직원: 번호 · 이름 · 상태 · 하는 일 (하청은 맡긴 에이전트 · 하는 일 · 돈 시간)
  const h = hover ? crew.actors.get(hover) : null;
  if (h) {
    const boss = crew.actors.get(h.lead)?.name;
    const s = fit(
      h.sub
        ? `${h.no} 하청 · ${h.name}${boss ? ` · ${boss}의 일` : ""} · ${h.leaving ? "끝남" : `${h.act} · ${ran(h.since)}`}`
        : `${h.no} ${h.helper ? "팀원 · " : ""}${h.name} · ${STATUS_TEXT[h.status]}${h.act !== STATUS_TEXT[h.status] ? ` · ${h.act}` : ""}`,
      72,
    );
    // 자리에 앉아 있으면 번호표 위에, 아니면 머리 위 두 줄에
    const seated = h.seat && h.pos.r === h.seat.seat.r && h.pos.c === h.seat.seat.c;
    bubble(ctx, f, P, seated ? h.seat!.nameRow - 1 : h.pos.r >= 2 ? h.pos.r - 2 : h.pos.r + 2, h.pos.c, s);
  }

  // 마우스를 올린 팀 이름표: 칠하고 팀 이름 · 폴더 · 바꾸는 법
  if (plate) {
    ctx.fillStyle = P.pick;
    ctx.beginPath();
    ctx.roundRect(plate.c * CW, plate.r * LH + 1, plate.w * CW, LH - 2, 4);
    ctx.fill();
    for (const t of f.texts) if (t.r === plate.r && t.c > plate.c && t.c < plate.c + plate.w) paintWords(ctx, P, t);
    bubble(ctx, f, P, plate.r + 1, plate.c + Math.floor(plate.w / 2), fit(`${plate.team} · 폴더 ${plate.project} · 두 번 눌러 이름 바꾸기`, 72));
  }
}

/** 자가 시험용: 지금 직원들의 자리 (캔버스 안 좌표)와 장면을 그린 횟수 */
export const officeLive = {
  draws: 0,
  /** 움직임을 꺼서 걷지 않고 바로 옮긴다 */
  instant: false,
  /** 장면을 받는 중 */
  busy: false,
  actors: [] as { id: string; lead: string; x: number; y: number; goal: string; walking: boolean }[],
  /** 방 이름표 (캔버스 안 좌표: 왼쪽 끝, 줄 가운데, 너비) */
  plates: [] as { project: string; team: string; x: number; y: number; w: number }[],
};

type Props = {
  agents: Agent[];
  /** 일하거나 나를 기다리는 에이전트의 활동 (지금 쓰는 도구 → 갈 곳) */
  activities: Record<string, Activity>;
  onOpen: (id: string, pin: boolean) => void;
  selected: string | null;
  /** 머리의 「나 필요」·「보고」 칩을 눌렀다: 그 에이전트로 (여럿이면 누를 때마다 다음) */
  onNeed?: (only?: "blocked" | "done") => void;
};

export default function OfficeFloor(props: Props) {
  const { agents, activities, onOpen, selected } = props;
  const settings = useSettings();
  const instant = !settings.motion || reducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** 사무실을 그릴 자리 (스크롤 칸의 안쪽 크기) */
  const [box, setBox] = useState({ w: 0, h: 0 });
  /** 화면에 맞춘 배율 (1 = 글자 13px) */
  const zoom = useRef(1);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  /** 누가 나가서 사라졌다: 빈 방을 치우러 배치를 다시 본다 */
  const [gone, setGone] = useState(0);
  const crew = useRef<Crew | null>(null);
  /** 팀마다 한 번 늘린 책상 수 (팀원이 들고 날 때마다 층이 줄었다 늘었다 하지 않게) */
  const caps = useRef(new Map<string, number>());
  /** 서버실 콘솔 수: 동시에 가장 많이 온 직원 수 (줄어들지 않는다, 바닥을 다시 까는 기준) */
  const srvCap = useRef(SRV_ROWS);
  const shape = useRef("");
  const look = useRef<{ dark: boolean; floor: Floor; P: Pal; layer: HTMLCanvasElement } | null>(null);
  const frame = useRef(0);
  const goneSeen = useRef(0);
  const hover = useRef<string | null>(null);
  /** 마우스를 올린 방 이름표 */
  const plateHover = useRef<Plate | null>(null);
  const board = useRef(new Map<number, string>());
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  /** 그 에이전트가 뒤에 돌려 둔 일(하청) 수 */
  const subsOf = (a: Agent) => activities[a.lead.id]?.background?.length ?? 0;
  /** 프로젝트 = 팀: 이름과 색 (teams.ts) */
  const teams = useTeams(projectOrder(agents));
  /** 이름을 바꾸는 중인 팀 (프로젝트 이름). ref는 Enter·Esc 뒤 입력칸이 사라지며 오는 blur를 한 번 더 받지 않게 */
  const [editing, setEditing] = useState<string | null>(null);
  const editingRef = useRef<string | null>(null);

  /** 그리는 때의 목록·활동 (타이머가 부르는 draw도 지금 값을 보게) */
  const latest = useRef({ agents, activities });
  latest.current = { agents, activities };
  /** 안내판 숫자: 컨텍스트 = 그 에이전트 대화 기록의 마지막 답 토큰을 자동 압축 자리에 견준 %, 메모리 = 키퍼가 잰 값. 팀원·하청은 없다 */
  const numsOf = (): Nums => {
    const { agents, activities } = latest.current;
    const out: Nums = new Map();
    for (const { lead } of agents) {
      const c = activities[lead.id]?.context;
      out.set(lead.id, { ctx: c ? (c.tokens / Math.max(c.compact_at || compactAt(), c.tokens)) * 100 : null, mem: lead.mem_mb ?? null });
    }
    return out;
  };

  const draw = () => {
    const c = crew.current;
    const el = canvas.current;
    if (!c || !el) return;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    if (!look.current || look.current.dark !== dark || look.current.floor !== c.floor) {
      const P = palette(dark);
      // 지난 바닥 그림은 바로 놓는다 (팀이 들고 나거나 크기 · 테마가 바뀔 때마다 한 장씩 GC를 기다렸다, gpu.ts)
      freeCanvases([look.current?.layer]);
      look.current = { dark, floor: c.floor, P, layer: paintFloor(c.floor, P, c.floor.cols * CW, c.floor.rows * LH, dpr * zoom.current) };
    }
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr * zoom.current, 0, 0, dpr * zoom.current, 0, 0);
    const P = look.current.P;
    drawScene(
      ctx, c, P, look.current.layer, frame.current, hover.current, plateHover.current, selectedRef.current, board.current, numsOf(),
    );
    officeLive.draws++;
    officeLive.instant = c.instant;
    officeLive.busy = busyRef.current;
    officeLive.actors = [...c.actors.values()].map((a) => ({
      id: a.id, lead: a.lead, x: (a.pos.c + 0.5) * CW * zoom.current, y: (a.pos.r + 0.5) * LH * zoom.current, goal: a.goal, walking: a.path.length > 0,
    }));
    officeLive.plates = c.floor.plates.map((p) => ({
      project: p.project, team: p.team, x: p.c * CW * zoom.current, y: (p.r + 0.5) * LH * zoom.current, w: p.w * CW * zoom.current,
    }));
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 사무실을 내리면(탭을 고르면) 그림판과 바닥 그림의 버퍼를 바로 놓는다 (gpu.ts). 개발 빌드의 StrictMode는 내렸다 다시 올리니
  // 바닥 모양을 잊어서 다음 배치 때 그림판 크기부터 다시 잡게 한다
  useEffect(() => {
    const el = canvas.current;
    return () => {
      freeCanvases([el, look.current?.layer]);
      look.current = null;
      shape.current = "";
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const mo = new MutationObserver(() => setDark(root.dataset.theme === "dark"));
    mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  // 데이터가 바뀌면 갈 곳만 바꾼다. 방 배치가 달라지면(부서가 생기거나, 책상이 모자라거나, 폭이 바뀌면) 바닥을 새로 깔고
  // 있던 직원은 걷지 않고 새 바닥의 제자리로 옮긴다. 에이전트가 끝난 부서의 방은 직원이 다 걸어 나간 뒤에 치운다.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || box.w === 0 || box.h === 0) return;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const ctx = el.getContext("2d")!;
    measure(ctx);
    // 서버실에 갈 직원이 콘솔보다 많으면 콘솔 줄을 늘려 한 번 더 깐다 (줄 선 직원은 새 바닥의 콘솔로 옮긴다)
    for (let pass = 0; pass < 2; pass++) {
      const old = crew.current;
      const staying = new Set(old ? [...old.actors.values()].map((a) => a.project) : []);
      // 에이전트가 다 끝난 팀도 직원이 남아 있으면(나가는 중) 원래 자리에 층을 둔다
      const order = projectOrder(agents);
      old?.floor.depts.forEach((n, i) => !order.includes(n) && staying.has(n) && order.splice(Math.min(i, order.length), 0, n));
      const names = teamNames(order, teams);
      const depts = order.map((name) => {
        // 자리 줄 수만큼 (seatRows). 팀원이나 하청이 와서 모자라면 늘린다 (그때 바닥을 다시 깐다)
        const need = PER_ROW * seatRows(agentOrder(agents.filter((a) => a.lead.project === name)), activities).length;
        const cap = Math.max(caps.current.get(name) ?? 0, PER_ROW, need);
        caps.current.set(name, cap);
        return { name, seats: cap, team: names.get(name), color: teams[name]?.color };
      });
      // 화면을 꽉 채운다 (2026-12-11 「화면 꽉차게」): 가장 좁은 폭으로 높이·너비에 맞는 배율을 고르고 (키우기도 한다),
      // 남는 너비만큼 칸을 늘려 건물·안내판을 넓힌다. 그 전에는 배율 1까지만, 폭은 176칸까지라 넓은 화면에서 가운데만 찼다
      const fitZ = Math.min(MAX_ZOOM, (box.w - 2) / (MIN_COLS * CW), (box.h - 2) / (floorRows(depts) * LH));
      const z = Math.max(MIN_ZOOM, Math.floor(fitZ * 100) / 100);
      const cols = Math.max(MIN_COLS, Math.floor((box.w - 2) / (CW * z)));
      // 남는 높이는 층을 높여 채운다 (2026-12-11 「빈자리 그냥 높이 늘려서 차지하게」: 그 전에는 아래에 지표 띠가 있었다)
      const extra = Math.max(0, Math.floor((box.h - 2) / (LH * z)) - floorRows(depts));
      const srvLines = Math.ceil(srvCap.current / SRV_ROWS);
      const key = `${cols}|${z}|${extra}|${srvLines}|${depts.map((d) => `${d.name}:${d.seats}:${d.team}:${d.color}`).join(",")}`;
      let before: Map<string, Actor> | null = null;
      if (!old || key !== shape.current) {
        shape.current = key;
        const floor = buildFloor(depts, cols, extra, srvLines * SRV_ROWS);
        crew.current = new Crew(floor, instant);
        before = old?.actors ?? null;
        plateHover.current = null;
        zoom.current = z;
        el.width = Math.round(floor.cols * CW * dpr * z);
        el.height = Math.round(floor.rows * LH * dpr * z);
        el.style.width = `${floor.cols * CW * z}px`;
        el.style.height = `${floor.rows * LH * z}px`;
      }
      const c = crew.current!;
      c.instant = instant;
      const deptOf = new Map(order.map((n, i) => [n, i]));
      // 탭을 막 열었으면(아직 아무도 없었으면) 모두 제자리에서 시작한다
      c.sync(order.flatMap((n) => agentOrder(agents.filter((a) => a.lead.project === n))), activities, deptOf, before, !old || !old.actors.size);
      // 대화 기록에서 본 자동 압축 자리는 기억해 두고, 압축을 못 본 대화의 컨텍스트도 그것에 견준다
      for (const a of Object.values(activities)) if (a.context?.compact_at) noteCompact(a.context.compact_at);
      // 바닥을 다시 깔 때 목록에서 빠진 직원은 새 바닥에서 입구로 걸어 나간다
      if (before) for (const a of before.values()) if (!c.actors.has(a.id)) c.adopt(a);
      const down = [...c.actors.values()].filter((a) => !a.leaving && (a.goal === "srv" || a.next.includes("srv"))).length;
      if (down <= srvCap.current) break;
      srvCap.current = down;
    }
    const c = crew.current!;
    draw();
    setBusy(!instant && c.animating());
  }, [agents, activities, box, instant, gone, teams]);

  useEffect(draw, [dark, selected]);
  // 움직이는 동안만 장면을 받는다 (타이머 하나, 창이 가려지면 멈춘다)
  const step = 1 / settings.walk;
  useEffect(() => {
    if (!busy) return;
    let last = 0;
    return onFrame(({ t }) => {
      const c = crew.current;
      if (!c) return;
      let changed = false;
      // 장면이 늦게 와도(창이 뒤면 초당 10번) 지난 시간만큼 걷는다
      if (!last) last = t;
      const n = Math.floor((t - last) / step);
      if (n > 0) {
        last = n > 8 ? t : last + n * step;
        for (let i = 0; i < Math.min(n, 8); i++) changed = c.step() || changed;
      }
      const k = Math.floor(t * 6);
      if (k !== frame.current) (frame.current = k), (changed = true);
      if (changed) draw();
      if (c.gone !== goneSeen.current) {
        goneSeen.current = c.gone;
        setGone((n) => n + 1);
      }
      if (!c.animating()) setBusy(false);
    });
  }, [busy, step]);

  /** 마우스 아래 칸 */
  const cellAt = (e: React.MouseEvent) => {
    const el = canvas.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const z = zoom.current;
    return { r: Math.floor((e.clientY - r.top) / (LH * z)), c: Math.floor((e.clientX - r.left) / (CW * z)) };
  };
  const at = (e: React.MouseEvent) => {
    const p = cellAt(e);
    return p && crew.current ? crew.current.hit(p.r, p.c, board.current) : null;
  };
  const plateAt = (e: React.MouseEvent) => {
    const p = cellAt(e);
    return (p && crew.current?.floor.plates.find((q) => q.r === p.r && p.c >= q.c && p.c < q.c + q.w)) || null;
  };

  // 팀 이름 바꾸기: 그 방 이름표 자리에 입력칸. 그대로면 두고, 비우거나 지어 준 이름으로 돌리면 지어 준 이름으로
  const renaming = editing ? crew.current?.floor.plates.find((p) => p.project === editing) : undefined;
  const startRename = (project: string) => {
    editingRef.current = project;
    setEditing(project);
  };
  /** value = null이면 버린다 (Esc) */
  const finishRename = (value: string | null) => {
    const project = editingRef.current;
    editingRef.current = null;
    setEditing(null);
    if (!project || value === null) return;
    const v = value.trim();
    const shown = crew.current?.floor.plates.find((p) => p.project === project)?.team;
    if (v === shown) return;
    renameTeam(project, v === autoTeam(project) ? "" : v);
  };
  const renameBox = () => {
    const el = canvas.current;
    if (!editing || !renaming || !el) return null;
    const z = zoom.current;
    const size = Math.max(12, 13 * z);
    const height = size + 10;
    return (
      <input
        key={editing}
        className="of-rename"
        autoFocus
        defaultValue={renaming.team}
        placeholder={autoTeam(editing)}
        maxLength={24}
        spellCheck={false}
        aria-label={`${editing} 팀 이름`}
        style={{
          left: el.offsetLeft + renaming.c * CW * z,
          top: el.offsetTop + (renaming.r + 0.5) * LH * z - height / 2,
          width: Math.max(renaming.w * CW * z, 200),
          height,
          fontSize: size,
        }}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          // 사무실·탭 단축키로 새지 않게
          e.stopPropagation();
          const composing = e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
          if (e.key === "Enter" && !composing) finishRename(e.currentTarget.value);
          else if (e.key === "Escape") finishRename(null);
        }}
        onBlur={(e) => finishRename(e.currentTarget.value)}
      />
    );
  };

  const people = agents.reduce((n, a) => n + 1 + a.helpers.length, 0);
  const subs = agents.reduce((n, a) => n + subsOf(a), 0);
  const asking = agents.filter((a) => a.lead.status === "blocked").length;
  const reports = agents.filter((a) => a.lead.status === "done").length;

  return (
    <div className="of">
      <header className="ag-head">
        <span className="ag-title">
          <b>사무실</b>
          <span>
            팀 {new Set(agents.map((a) => a.lead.project)).size} · 직원 {people}
            {subs > 0 && ` · 하청 ${subs}`}
          </span>
        </span>
        {asking > 0 && (
          <button type="button" className="state blocked of-chip" onClick={() => props.onNeed?.("blocked")} title="허락을 기다리는 에이전트로 (누를 때마다 다음)">
            나 필요 {asking}
          </button>
        )}
        {reports > 0 && (
          <button type="button" className="state done of-chip" onClick={() => props.onNeed?.("done")} title="안 읽은 보고로 (누를 때마다 다음)">
            보고 {reports}
          </button>
        )}
        <span className="grow" />
        <span className="of-legend">
          <span>
            <b>✻</b> Claude
          </span>
          <span>
            <b>◆</b> Codex
          </span>
          <span title="에이전트가 뒤에 돌려 둔 명령·Monitor. 에이전트가 쉬어도 돈다">
            <b>{SUB}</b> 하청
          </span>
          <span>
            <b>@</b> 나
          </span>
          <span>웹 = 자료실 · 명령 = 서버실 · 허락·안 읽음 = 대표실</span>
        </span>
      </header>
      <div className="of-scroll" ref={scroller}>
        <canvas
          ref={canvas}
          role="img"
          aria-label="사무실: 팀 층마다 직원이 앉아 일하고, 하는 일에 따라 승강기로 자료실·서버실·대표실·휴게실로 간다. 오른쪽은 팀별 안내 (하는 일 · 컨텍스트 · 메모리)"
          onPointerMove={(e) => {
            const a = at(e);
            const id = a?.id ?? null;
            const p = a ? null : plateAt(e);
            e.currentTarget.style.cursor = a ? "pointer" : p ? "text" : "default";
            if (id !== hover.current || p !== plateHover.current) {
              hover.current = id;
              plateHover.current = p;
              draw();
            }
          }}
          onPointerLeave={() => {
            if (hover.current === null && plateHover.current === null) return;
            hover.current = null;
            plateHover.current = null;
            draw();
          }}
          onClick={(e) => {
            const a = at(e);
            if (a) onOpen(a.lead, false);
          }}
          onDoubleClick={(e) => {
            const a = at(e);
            if (a) return onOpen(a.lead, true);
            const p = plateAt(e);
            if (p) startRename(p.project);
          }}
        />
        {renameBox()}
        {agents.length === 0 && <p className="of-empty">에이전트가 없어요. 탭 줄의 + 로 띄워요</p>}
      </div>
    </div>
  );
}
