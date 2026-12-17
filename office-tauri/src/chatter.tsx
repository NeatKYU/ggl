// 에이전트 말풍선 (2026-12-16 「왼쪽에 에이전트가 말풍선으로 어떤 일 하고 있다 이런 거 가끔 나오도록 … 너무 오래 일시키면
// 그만 좀 일시켜라 이런 식으로 사람처럼」): 왼쪽의 에이전트(접은 도크의 동그라미 또는 목록 줄)가 가끔 혼잣말을 한다.
// - 가끔: 35~75초에 한 번, 보이는 에이전트 하나. 창이 앞에 있을 때만 (뒤에 있으면 다음 차례로 미룬다)
// - 허락 기다림 · 일 끝남으로 바뀌면 그 에이전트가 바로 한마디
// - 오래 일하면 투덜댄다: 마지막으로 시킨 말(대화 기록의 prompt) 뒤로 계속 일한 시간 기준 30분 · 1시간 · 1시간 반
// 고르는 순간에만 그 에이전트의 활동을 한 번 읽는다 (타이머 하나, 도는 그림 없음).
// 2026-12-16 「말풍선이 내 내용을 좀 방해해」: 화면 위에 띄우던 말풍선을 뺐다. 이제 그 에이전트 줄의 이름 자리에 몇 초 보였다가
// 이름으로 돌아온다 (줄이 움직이지 않는다). 접은 도크의 동그라미는 작은 말풍선 표시만, 올리면 그 말 (`useSpeech`).
// 설정 › 모양 › 에이전트 말풍선으로 끈다. 미리보기 주소 `chatter=<에이전트 id>`(또는 1)면 켜자마자 한 번.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { call } from "./bridge";
import type { Activity, Agent, Status, ToolUse } from "./types";

// ── 지금 하는 말: 에이전트 → 말 (목록 줄 · 동그라미가 읽는다) ──
const said = new Map<string, string>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
/** 그 에이전트가 지금 하는 말 (없으면 null) */
export function useSpeech(id: string): string | null {
  return useSyncExternalStore(subscribe, () => said.get(id) ?? null);
}

/** 한 번 고른 뒤 다음 말까지 (밀리초) */
const GAP = [60_000, 120_000];
/** 말이 보이는 시간: 기본 + 글자 수만큼 조금 더 */
const SHOW = (text: string) => 4500 + Math.min(2500, text.length * 50);

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/** 도구 대상 줄이기: 파일은 이름만, 명령은 앞부분만 */
function short(t: ToolUse): string {
  const raw = (t.target || "").trim();
  if (!raw) return "";
  if (t.group === "read" || t.group === "write") return raw.split("/").filter(Boolean).pop() ?? raw;
  // 목록 줄 이름 자리에 들어가니 짧게 (명령은 앞 낱말 둘까지)
  const cut = raw.split(/\s+/).slice(0, 2).join(" ");
  return cut.length > 16 ? `${cut.slice(0, 15)}…` : cut;
}

const LINES = {
  read: ["{t} 어디 보자…", "{t} 읽는 중. 꽤 길다", "{t} 훑어보는 중", "음, 이렇게 돼 있었구나"],
  write: ["{t} 고치는 중!", "{t} 살짝 손보는 중", "여기만 고치면 될 것 같은데…", "한 줄만 더 고치고요"],
  shell: ["{t} 돌려 놓고 기다리는 중", "제발 한 번에 통과해라…", "도는 동안 잠깐 멍…", "{t} 결과 기다리는 중"],
  web: ["검색 좀 해 볼게요", "인터넷 뒤지는 중…", "이거 어디서 봤는데…"],
  agent: ["팀원한테 맡겨 볼게요", "혼자는 무리, 팀원 부를게요"],
  other: ["도구 좀 써 볼게요", "이것저것 해 보는 중"],
  think: ["음… 어떻게 하지", "생각 좀 하고요", "잠깐만요, 정리 중이에요"],
  team: ["팀원 {n}명이랑 나눠서 하는 중", "팀원들아 힘내자", "팀원들 일 잘하네"],
  tired1: ["벌써 {m}분째…", "이거 생각보다 오래 걸리네", "슬슬 지친다…"],
  tired2: ["한 시간 넘게 쉬지도 못했어요…", "어깨 뻐근하다…", "물 한 잔만 마시고 올게요. 농담이에요"],
  tired3: ["그만 좀 일시켜라…", "저 퇴근은 언제 해요?", "사람이었으면 벌써 쓰러졌어요", "이러다 컨텍스트 다 차겠어요"],
  ask: ["저기요, 이거 해도 돼요?", "허락해 주시면 바로 할게요!", "결재 좀 부탁드려요~", "{t} 해도 될까요?"],
  askLong: ["저 여기 {m}분째 기다려요…", "허락 언제 해 주세요?", "손 놓고 대기 중…"],
  done: ["다 했어요! 봐 주세요", "끝! 확인 부탁해요", "휴, 끝났다", "보고 올렸어요"],
  doneLong: ["보고 아직 안 보셨죠?", "다 했다니까요~"],
  bored: ["심심해요… 일 주세요", "뭐 할 거 없어요?", "할 일 없으면 퇴근시켜 주세요"],
  busy: ["오늘 사무실 왜 이렇게 바빠요", "다들 바쁘네…"],
};

type Ctx = {
  status: Status;
  tool: ToolUse | null;
  /** 이 상태로 지낸 분 (일하는 중이면 마지막으로 시킨 뒤로) */
  minutes: number;
  helpersWorking: number;
  busyCount: number;
  event: "blocked" | "done" | null;
};

/** 지금 이 에이전트가 할 말 (없으면 null) */
export function lineFor(c: Ctx): string | null {
  const fill = (s: string) =>
    s.replace("{t}", c.tool ? short(c.tool) || "이거" : "이거").replace("{m}", String(Math.floor(c.minutes))).replace("{n}", String(c.helpersWorking));
  const say = (list: string[]) => {
    // 대상이 없으면 {t}가 든 말은 빼고 고른다
    const ok = c.tool && short(c.tool) ? list : list.filter((s) => !s.includes("{t}"));
    return fill(pick(ok.length ? ok : list));
  };
  if (c.event === "blocked") return say(LINES.ask);
  if (c.event === "done") return say(LINES.done);
  if (c.status === "blocked") return say(c.minutes >= 5 ? LINES.askLong : LINES.ask);
  if (c.status === "done") return say(c.minutes >= 10 ? LINES.doneLong : LINES.done);
  if (c.status === "idle") return c.minutes >= 30 ? say(LINES.bored) : null;
  if (c.status !== "working") return null;
  if (c.minutes >= 90) return say(LINES.tired3);
  if (c.minutes >= 60 && Math.random() < 0.7) return say(LINES.tired2);
  if (c.minutes >= 30 && Math.random() < 0.45) return say(LINES.tired1);
  if (c.busyCount >= 6 && Math.random() < 0.12) return say(LINES.busy);
  if (c.helpersWorking >= 2 && Math.random() < 0.3) return say(LINES.team);
  if (!c.tool) return say(LINES.think);
  const byTool: Partial<Record<ToolUse["group"], string[]>> = LINES;
  return say(byTool[c.tool.group] ?? LINES.other);
}

/** 왼쪽에 보이는 그 에이전트의 자리 (동그라미 또는 목록 줄). 굴려서 가려졌으면 없다 */
function spot(id: string): DOMRect | null {
  const el = document.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(id)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const box = el.closest(".ad-dots, .pane-body")?.getBoundingClientRect();
  if (box && (r.top < box.top - 2 || r.bottom > box.bottom + 2)) return null;
  return r;
}

export function Chatter(props: { agents: Agent[]; activities: Record<string, Activity>; on: boolean }) {
  const now = useRef(props);
  now.current = props;
  /** 상태가 시작된 때 (이 앱이 본 때부터): 에이전트 → [상태, 밀리초] */
  const since = useRef(new Map<string, [Status, number]>());
  const last = useRef<string | null>(null);
  const timers = useRef(new Map<string, number>());

  const show = (id: string, text: string) => {
    if (!spot(id)) return false;
    said.set(id, text);
    tell();
    window.clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      window.setTimeout(() => {
        said.delete(id);
        timers.current.delete(id);
        tell();
      }, SHOW(text)),
    );
    last.current = id;
    return true;
  };

  /** 그 에이전트의 지금 모습으로 한마디 (활동은 받아 둔 게 없으면 한 번 읽는다) */
  const speak = async (a: Agent, event: Ctx["event"]) => {
    let act = now.current.activities[a.lead.id];
    if (!act && (a.lead.status === "working" || a.lead.status === "blocked")) {
      act = await call<Activity>("agent_activity", { pane: a.lead.id }).catch(() => undefined as unknown as Activity);
    }
    const tool = act?.tools?.find((t) => !t.done) ?? (a.lead.status === "working" ? (act?.tools?.[0] ?? null) : null);
    const seen = since.current.get(a.lead.id);
    let start = seen && seen[0] === a.lead.status ? seen[1] : Date.now();
    // 일하는 중이면 마지막으로 시킨 때, 끝냈거나 쉬면 마지막 답한 때가 더 정확하다 (앱을 켜기 전부터 그랬을 수 있다)
    if (a.lead.status === "working" && act?.prompt?.time) start = Math.min(start, act.prompt.time);
    if ((a.lead.status === "idle" || a.lead.status === "done") && act?.reply?.time) start = Math.min(start, act.reply.time);
    const list = now.current.agents;
    const text = lineFor({
      status: a.lead.status,
      tool,
      minutes: (Date.now() - start) / 60_000,
      helpersWorking: a.helpers.filter((h) => h.status === "working").length,
      busyCount: list.filter((x) => x.lead.status === "working").length,
      event,
    });
    if (text) show(a.lead.id, text);
    return !!text;
  };

  // 상태가 바뀐 때를 적고, 허락 기다림 · 일 끝남으로 바뀌면 바로 한마디
  useEffect(() => {
    const m = since.current;
    const t = Date.now();
    const ids = new Set<string>();
    for (const a of props.agents) {
      const d = a.lead;
      ids.add(d.id);
      const was = m.get(d.id);
      if (was?.[0] === d.status) continue;
      m.set(d.id, [d.status, t]);
      if (!was || !props.on || document.hidden || !document.hasFocus()) continue;
      if (d.status === "blocked" || d.status === "done") void speak(a, d.status);
    }
    for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id);
  }, [props.agents, props.on]);

  // 가끔 한마디: 보이는 에이전트 가운데, 오래 일했거나 나를 기다리는 에이전트가 더 자주
  useEffect(() => {
    if (!props.on) {
      said.clear();
      tell();
      return;
    }
    let timer = 0;
    const next = (ms = GAP[0] + Math.random() * (GAP[1] - GAP[0])) => (timer = window.setTimeout(tick, ms));
    const tick = async () => {
      if (document.hidden || !document.hasFocus()) return next(10_000);
      const t = Date.now();
      const weight = (a: Agent) => {
        const s = a.lead.status;
        const min = (t - (since.current.get(a.lead.id)?.[1] ?? t)) / 60_000;
        if (s === "working") return 3 + Math.min(4, min / 20);
        if (s === "blocked") return 3;
        if (s === "done") return 1.5;
        // 뒤에서 명령 · Monitor가 도는 동안은 「심심해요 · 퇴근시켜 주세요」가 맞지 않다 (퇴근도 못 한다)
        if (s === "idle") return min >= 30 && !a.lead.bg ? 0.6 : 0;
        return 0;
      };
      const pool = now.current.agents
        .filter((a) => spot(a.lead.id))
        .map((a) => ({ a, w: weight(a) * (a.lead.id === last.current ? 0.3 : 1) }))
        .filter((x) => x.w > 0);
      let roll = Math.random() * pool.reduce((s, x) => s + x.w, 0);
      const hit = pool.find((x) => (roll -= x.w) <= 0)?.a;
      if (hit) await speak(hit, null);
      next();
    };
    // 미리보기: 켜자마자 한 번 (chatter=<id> 또는 1)
    const ask = new URLSearchParams(location.search).get("chatter");
    if (ask) {
      timer = window.setTimeout(async () => {
        const a = now.current.agents.find((x) => x.lead.id === ask);
        if (a) await speak(a, null);
        else await tick();
        next();
      }, 900);
    } else next(12_000 + Math.random() * 10_000);
    return () => window.clearTimeout(timer);
  }, [props.on]);

  return null;
}
