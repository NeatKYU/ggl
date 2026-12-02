// 자가 시험 (주소 값 `selftest=type|jank&log=<임시 파일>`, 실제 앱은 GGL_OFFICE_OPEN): 사람 손 없이 앱 안에서 잰다.
// - type: 열린 대화창에 글자를 빠르게 넣고 (xterm 입력 → Rust → herdr attach → 에이전트 → 화면), 몇 글자가 언제 화면에 나왔는지
// - jank: 지금 화면에서 그림 사이 간격(끊김)과 할 일 줄이 밀린 시간
// 결과는 dev_log로 임시 파일에 적는다. 이 파일은 selftest 값을 줄 때만 불러온다.
import type { Terminal } from "@xterm/xterm";
import { live as hooks, typed } from "./AgentTerminal";
import { call, listenTo } from "./bridge";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stats(xs: number[]): string {
  if (xs.length === 0) return "없음";
  const s = [...xs].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(0);
  return `n=${s.length} 중간 ${at(0.5)}ms · 95% ${at(0.95)}ms · 최대 ${s[s.length - 1].toFixed(0)}ms`;
}

/** 그림 간격(requestAnimationFrame)과 20ms 타이머가 늦게 온 시간 */
function monitor() {
  const frames: number[] = [];
  const lags: number[] = [];
  let last = performance.now();
  let alive = true;
  const raf = (t: number) => {
    frames.push(t - last);
    last = t;
    if (alive) requestAnimationFrame(raf);
  };
  requestAnimationFrame(raf);
  let expect = performance.now() + 20;
  const timer = window.setInterval(() => {
    const now = performance.now();
    lags.push(Math.max(0, now - expect));
    expect = now + 20;
  }, 20);
  return () => {
    alive = false;
    window.clearInterval(timer);
    const long = (xs: number[], ms: number) => xs.filter((x) => x > ms).length;
    return `그림 간격 ${stats(frames)} (50ms 넘음 ${long(frames, 50)}번, 100ms 넘음 ${long(frames, 100)}번) / 타이머 밀림 ${stats(lags)}`;
  };
}

function cursorLine(term: Terminal): string {
  const b = term.buffer.active;
  return b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? "";
}

async function typing(term: Terminal, write: (t: string) => Promise<void>, gapMs: number) {
  const text = "abcdefghijklmnopqrstuvwxyz0123456789";
  const sent: number[] = [];
  const got: number[] = [];
  let seen = 0;
  const check = () => {
    const line = cursorLine(term);
    while (seen < sent.length && line.includes(text.slice(0, seen + 1))) {
      got[seen] = performance.now() - sent[seen];
      seen++;
    }
  };
  const sub = term.onWriteParsed(check);
  const stop = monitor();
  for (let i = 0; i < text.length; i++) {
    sent[i] = performance.now();
    term.input(text[i], true);
    await sleep(gapMs);
  }
  const until = performance.now() + 4000;
  while (seen < text.length && performance.now() < until) await sleep(50);
  const frames = stop();
  sub.dispose();
  await write(`  ${gapMs}ms마다 한 글자: 화면에 나온 글자 ${seen}/${text.length}, 지연 ${stats(got.filter((x) => x !== undefined))}`);
  await write(`  그동안 ${frames}`);
  // 친 글자를 지운다 (Enter는 안 누른다)
  term.input("\u0015", true);
  await sleep(800);
}

/** 밖에서 진짜 키를 보낼 때: 키가 xterm에 들어온 시각과 화면에 나온 시각 (유닉스 밀리초) */
async function realKeys(term: Terminal, write: (t: string) => Promise<void>) {
  const text = "abcdefghijklmnopqrstuvwxyz0123456789";
  const arrived: number[] = [];
  const shown: number[] = [];
  const raw: [number, string][] = [];
  const onSent = (d: string) => {
    raw.push([Date.now(), d]);
    for (const ch of d) if (text.includes(ch)) arrived.push(Date.now());
  };
  const data = term.onData(onSent);
  typed.add(onSent);
  const parsed = term.onWriteParsed(() => {
    const line = cursorLine(term);
    while (shown.length < text.length && line.includes(text.slice(0, shown.length + 1))) shown.push(Date.now());
  });
  // 입력기 이벤트가 어떤 순서로 오는지 기록한다
  const events: string[] = [];
  const ta = term.textarea!;
  const t0 = Date.now();
  const note = (e: Event) => {
    const k = e as KeyboardEvent & CompositionEvent & InputEvent;
    const extra =
      e.type === "keydown" || e.type === "keyup"
        ? `key=${k.key} code=${k.keyCode} composing=${k.isComposing}`
        : e.type.startsWith("composition")
          ? `data=${JSON.stringify(k.data)}`
          : `type=${k.inputType} data=${JSON.stringify(k.data)} composing=${k.isComposing}`;
    events.push(`${Date.now() - t0} ${e.type} ${extra} value=${JSON.stringify(ta.value.slice(-6))}`);
  };
  const names = ["keydown", "keyup", "compositionstart", "compositionupdate", "compositionend", "beforeinput", "input"];
  for (const n of names) ta.addEventListener(n, note, true);
  term.focus();
  const stop = monitor();
  await write(`  준비 ${Date.now()} 포커스=${document.activeElement === term.textarea} 창포커스=${document.hasFocus()}`);
  const until = Date.now() + 25_000;
  while (shown.length < text.length && Date.now() < until) await sleep(100);
  await sleep(500);
  for (const n of names) ta.removeEventListener(n, note, true);
  await write(`  이벤트\n    ${events.slice(0, 80).join("\n    ")}`);
  await write(`  xterm이 보낸 것 ${JSON.stringify(raw.map(([, d]) => d))}`);
  await write(`  입력창 ${JSON.stringify(cursorLine(term))}`);
  await write(`  화면 나옴 ${JSON.stringify(shown)}`);
  await write(`  그동안 ${stop()}`);
  data.dispose();
  typed.delete(onSent);
  parsed.dispose();
  term.input("\u0015", true);
  await sleep(500);
}

export async function run(kind: string, log: string) {
  const write = (text: string) => call<void>("dev_log", { path: log, text }).catch(() => {});
  await write(`== ${new Date().toLocaleTimeString("ko-KR")} ${kind}`);
  if (kind === "jank") {
    await sleep(5000);
    let changes = 0;
    const off = await listenTo("office-changed", () => changes++);
    const stop = monitor();
    await sleep(20_000);
    off();
    await write(`  20초: ${stop()} / 에이전트 목록 바뀜 알림 ${changes}번`);
    return;
  }
  if (kind === "switch") {
    await sleep(4000);
    // 그림 간격을 따로 재는 작은 감시: 잴 때마다 최대 간격을 돌려준다
    let worst = 0;
    let lastT = performance.now();
    let alive = true;
    const raf = (t: number) => {
      worst = Math.max(worst, t - lastT);
      lastT = t;
      if (alive) requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
    const measure = async (label: string, act: () => void, wait = 1500) => {
      worst = 0;
      const t0 = performance.now();
      act();
      let ready = -1;
      while (performance.now() - t0 < wait) {
        await sleep(20);
        const b = hooks.term?.buffer.active;
        if (ready < 0 && b && b.getLine(0)?.translateToString(true).trim()) ready = performance.now() - t0;
      }
      await write(`  ${label}: 가장 긴 멈춤 ${worst.toFixed(0)}ms${ready >= 0 ? `, 대화창 글자 ${ready.toFixed(0)}ms` : ""}`);
    };
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".row-wrap > .row:not(.helper)")].slice(0, 5);
    for (const [i, r] of rows.entries()) await measure(`에이전트 ${i + 1} 누름 (${r.textContent?.trim().slice(0, 12)})`, () => r.click());
    // 에이전트 상태가 바뀐 것처럼 목록 알림을 보낸다 (화면 전체를 다시 그리고 git을 다시 읽는다)
    const { emit } = await import("@tauri-apps/api/event");
    const office = await call<{ shared: { status: string }[] }>("office");
    for (let i = 0; i < 5; i++) {
      const next = structuredClone(office);
      if (next.shared[0]) next.shared[0].status = i % 2 ? "idle" : "working";
      await measure(`상태 바뀜 알림 ${i + 1}`, () => void emit("office-changed", next), 1000);
    }
    alive = false;
    return;
  }
  if (kind === "keys") {
    const until = performance.now() + 15_000;
    while (!hooks.term && performance.now() < until) await sleep(100);
    if (!hooks.term) return write("  대화창이 안 열렸어요");
    await sleep(2000);
    return realKeys(hooks.term, write);
  }
  if (kind === "type") {
    const until = performance.now() + 15_000;
    while (!hooks.term && performance.now() < until) await sleep(100);
    const term = hooks.term;
    if (!term) return write("  대화창이 안 열렸어요");
    await sleep(3000);
    await write(`  입력창 처음: ${JSON.stringify(cursorLine(term))}`);
    await typing(term, write, 120);
    await typing(term, write, 40);
    await write(`  입력창 끝: ${JSON.stringify(cursorLine(term))}`);
  }
}
