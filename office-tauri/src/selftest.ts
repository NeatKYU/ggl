// 자가 시험 (주소 값 `selftest=type|jank&log=<임시 파일>`, 실제 앱은 GGL_OFFICE_OPEN): 사람 손 없이 앱 안에서 잰다.
// - type: 열린 대화창에 글자를 빠르게 넣고 (xterm 입력 → Rust → herdr attach → 에이전트 → 화면), 몇 글자가 언제 화면에 나왔는지
// - jank: 지금 화면에서 그림 사이 간격(끊김)과 할 일 줄이 밀린 시간
// - drop: Tauri가 파일을 떨어뜨렸을 때 보내는 알림을 흉내 내서 (창 왼쪽 위 구석, 값 file=<경로>) 입력창에 무엇이 들어갔는지
// - order: 에이전트 목록에서 첫 줄을 끌어 둘째 줄 뒤에 놓아 보고, 원래 순서로 되돌린다
// - map: 에이전트 지도를 열고 동그라미·이름표·프로젝트 이름끼리 겹치는 곳이 있는지 센다
// - gitops: 깃 그래프에서 더블클릭 체크아웃, 오른쪽 클릭 메뉴 체크아웃, 태그 만들기 창 (임시 저장소에서만)
// - preview: 연 마크다운을 미리보기로 바꿔 블록·코드 색·그림을 세고, ⇧⌘V와 그림 링크(그림 탭)를 눌러 본다
// 결과는 dev_log로 임시 파일에 적는다. 이 파일은 selftest 값을 줄 때만 불러온다.
import type { Terminal } from "@xterm/xterm";
import { live as hooks, sentHooks, typed } from "./AgentTerminal";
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

export async function run(kind: string, log: string, q?: URLSearchParams) {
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
  if (kind === "count") {
    // 밖에서 CPU를 재는 30초 동안 점이 실제로 움직였는지 센다 (켠 뒤 14초부터)
    const { movedFrames } = await import("./graphParts");
    await sleep(14_000);
    movedFrames.n = 0;
    await sleep(30_000);
    await write(`  점선을 민 장면 ${movedFrames.n}번 (30초) · 창 앞=${document.hasFocus()} 보임=${!document.hidden}`);
    return;
  }
  if (kind === "drop") {
    const until = performance.now() + 15_000;
    while (!(hooks.term && hooks.paste) && performance.now() < until) await sleep(100);
    const term = hooks.term;
    if (!term) return write("  대화창이 안 열렸어요");
    await sleep(3000);
    const file = q?.get("file");
    if (!file) return write("  file 값이 없어요");
    // 대화창 밖, 창 왼쪽 위 구석에 떨어뜨린다 (어디에 놓아도 붙어야 한다)
    const position = { x: 12, y: 12 };
    let how = "Tauri 알림";
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      const w = getCurrentWebview();
      const target = { kind: "Webview" as const, label: w.label };
      await w.emitTo(target, "tauri://drag-enter", { paths: [file], position });
      await sleep(400);
      const shown = !!document.querySelector(".agt-drop");
      await w.emitTo(target, "tauri://drag-drop", { paths: [file], position });
      await sleep(200);
      await write(`  끄는 동안 안내 보임=${shown}, 놓은 뒤 안내 사라짐=${!document.querySelector(".agt-drop")}`);
    } catch (e) {
      how = `직접 (알림 실패: ${e})`;
      hooks.paste?.([file]);
    }
    const t0 = performance.now();
    while (performance.now() - t0 < 6000 && !cursorLine(term).includes("[Image")) await sleep(100);
    await write(`  ${how}: 입력창 ${JSON.stringify(cursorLine(term))} (${Math.round(performance.now() - t0)}ms)`);
    term.input("\u0015", true);
    await sleep(500);
    return;
  }
  if (kind === "order") {
    await sleep(3000);
    const before = localStorage.getItem("ggl.agentOrder");
    const titles = () =>
      [...document.querySelectorAll<HTMLElement>(".group-body")]
        .map((g) => [...g.querySelectorAll<HTMLElement>(":scope > .agent-block .row:not(.helper) .row-title")].map((t) => t.textContent))
        .find((l) => l.length >= 2);
    const list = titles();
    if (!list) return write("  두 줄 이상인 묶음이 없어요");
    const body = [...document.querySelectorAll<HTMLElement>(".group-body")].find((g) => g.querySelectorAll(":scope > .agent-block").length >= 2)!;
    const [a, b] = [...body.querySelectorAll<HTMLElement>(":scope > .agent-block")];
    const from = a.querySelector<HTMLElement>(".row")!.getBoundingClientRect();
    const to = b.getBoundingClientRect();
    const opts = (x: number, y: number) => ({ bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 });
    let opened = 0;
    const count = () => opened++;
    window.addEventListener("click", count, true);
    a.querySelector(".row")!.dispatchEvent(new PointerEvent("pointerdown", opts(from.left + 40, from.top + from.height / 2)));
    for (let i = 1; i <= 6; i++) {
      window.dispatchEvent(new PointerEvent("pointermove", opts(from.left + 40, from.top + ((to.bottom - 4 - from.top) * i) / 6)));
      await sleep(30);
    }
    const line = !!document.querySelector(".drop-after, .drop-before");
    window.dispatchEvent(new PointerEvent("pointerup", opts(from.left + 40, to.bottom - 4)));
    // 실제로는 끌기 뒤에 click이 따라온다: 열리지 않아야 한다
    a.querySelector<HTMLElement>(".row")!.click();
    await sleep(300);
    window.removeEventListener("click", count, true);
    const selectedAfter = document.querySelector(".row.on .row-title")?.textContent ?? null;
    const after = titles();
    await write(`  전: ${JSON.stringify(list.slice(0, 3))}\n  후: ${JSON.stringify(after?.slice(0, 3))}\n  놓을 자리 줄 보임=${line} · 저장됨=${localStorage.getItem("ggl.agentOrder") !== before} · 끈 뒤 고른 줄=${JSON.stringify(selectedAfter)}`);
    // 사용자의 원래 순서로 되돌린다
    if (before === null) localStorage.removeItem("ggl.agentOrder");
    else localStorage.setItem("ggl.agentOrder", before);
    return;
  }
  if (kind === "map") {
    await sleep(2500);
    if (!document.querySelector(".am")) document.querySelector<HTMLElement>('[aria-label^="에이전트 지도"]')?.click();
    await sleep(2500);
    const rect = (el: Element) => el.getBoundingClientRect();
    const overlaps = (sel: string, name: (el: Element) => string) => {
      const els = [...document.querySelectorAll(sel)];
      const out: string[] = [];
      for (let i = 0; i < els.length; i++)
        for (let j = i + 1; j < els.length; j++) {
          const a = rect(els[i]);
          const b = rect(els[j]);
          if (a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2)
            out.push(`${name(els[i])} ↔ ${name(els[j])}`);
        }
      return out;
    };
    const label = (el: Element) => (el.querySelector(".am-region-head, .am-card b")?.textContent ?? el.textContent ?? "").slice(0, 14);
    const regions = overlaps(".am-region", label);
    const nodes = overlaps(".am-node", label);
    const canvas = rect(document.querySelector(".am-canvas")!);
    const hidden = [...document.querySelectorAll(".am-region")].filter((el) => {
      const r = rect(el);
      return r.left < canvas.left || r.right > canvas.right || r.top < canvas.top || r.bottom > canvas.bottom;
    });
    const world = document.querySelector<HTMLElement>(".am-world")!;
    const before = world.style.transform;
    // 끌기: 바탕을 누르고 120px 옮긴다
    const c = document.querySelector(".am-canvas")!;
    const at = (x: number, y: number) => ({ bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 });
    c.dispatchEvent(new PointerEvent("pointerdown", at(canvas.right - 30, canvas.top + 20)));
    for (let i = 1; i <= 6; i++) window.dispatchEvent(new PointerEvent("pointermove", at(canvas.right - 30 - i * 20, canvas.top + 20 + i * 10)));
    window.dispatchEvent(new PointerEvent("pointerup", at(canvas.right - 150, canvas.top + 80)));
    await sleep(200);
    const panned = world.style.transform;
    // 확대: ⌘ + 휠
    c.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -60, metaKey: true, clientX: canvas.left + 600, clientY: canvas.top + 300 }));
    await sleep(200);
    const zoomed = world.style.transform;
    const pct = document.querySelector(".am-fit")?.textContent;
    document.querySelector<HTMLElement>(".am-fit")?.click();
    await sleep(200);
    await write(
      `  에이전트 ${document.querySelectorAll(".am-node").length} · 칸 겹침 ${regions.length} ${JSON.stringify(regions)} · 이름표 겹침 ${nodes.length} ${JSON.stringify(nodes.slice(0, 5))}` +
        ` · 처음에 가려지거나 밖으로 나간 칸 ${hidden.length}\n  처음 ${before}\n  끈 뒤 ${panned}\n  확대 뒤 ${zoomed} (${pct})\n  맞춤 뒤 ${world.style.transform}` +
        `\n  말풍선 ${document.querySelectorAll(".am-bubble").length} · 선 ${document.querySelectorAll(".am-world .ge").length} · 프로젝트 동그라미 ${document.querySelectorAll(".am-hub").length}` +
        ` · 말풍선끼리 겹침 ${overlaps(".am-bubble", (el) => el.textContent?.slice(0, 12) ?? "").length}`,
    );
    return;
  }
  if (kind === "shiftenter") {
    // 글자 · Shift+Enter · 숫자를 차례로 넣고 (키를 친 것과 같은 길), 대화창이 그린 입력칸과 커서 줄을 적는다
    const until = performance.now() + 15_000;
    while (!hooks.term && performance.now() < until) await sleep(100);
    const term = hooks.term;
    if (!term) return write("  대화창이 안 열렸어요");
    await sleep(3000);
    const shot = () => {
      const b = term.buffer.active;
      const rows: string[] = [];
      for (let y = Math.max(0, b.cursorY - 3); y <= Math.min(term.rows - 1, b.cursorY + 2); y++)
        rows.push(`${y === b.cursorY ? ">" : " "}${(b.getLine(b.baseY + y)?.translateToString(true) ?? "").slice(0, 60)}`);
      return `커서 ${b.cursorY},${b.cursorX} 버퍼=${b.type}\n      ${rows.join("\n      ")}`;
    };
    for (const [label, data] of [["abc", "abc"], ["Shift+Enter", "\x1b[13;2u"], ["1", "1"], ["2", "2"]] as const) {
      term.input(data, true);
      await sleep(900);
      await write(`  ${label} 뒤: ${shot()}`);
    }
    term.input("\u0015\u0015\u0015", true);
    await sleep(500);
    return;
  }
  if (kind === "wheel") {
    // 트랙패드처럼 작은 휠 이벤트를 60번 (위로 4px씩, 모두 240px) 보내고 herdr로 나간 휠 신호 수를 센다
    const until = performance.now() + 15_000;
    while (!hooks.term && performance.now() < until) await sleep(100);
    const term = hooks.term;
    if (!term) return write("  대화창이 안 열렸어요");
    await sleep(3000);
    const screen = document.querySelector(".xterm-screen")!;
    const r = screen.getBoundingClientRect();
    let reports = 0;
    const count = (d: string) => (reports += (d.match(/\x1b\[<6[45];/g) ?? []).length);
    sentHooks.add(count);
    for (let i = 0; i < 60; i++) {
      screen.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -4, deltaMode: 0, clientX: r.left + 200, clientY: r.top + 200 }),
      );
      await sleep(16);
    }
    await sleep(800);
    sentHooks.delete(count);
    const cell = r.height / term.rows;
    await write(`  마우스 모드=${term.modes.mouseTrackingMode} · 한 줄 ${cell.toFixed(1)}px · 240px 쓸어서 휠 신호 ${reports}번 (3줄씩이면 ${reports * 3}줄 ≈ ${(reports * 3 * cell).toFixed(0)}px)`);
    return;
  }
  if (kind === "newtab") {
    // 탭 줄 + → 새 터미널(또는 which=claude|codex)을 눌러 보고, 새 탭의 대화창에 화면이 오는지 본다.
    // bypass=1: 설정의 권한 건너뛰기를 잠깐 켜고 연다 (끝나면 되돌린다). exit=1: 에이전트를 /exit로 끄고 터미널이 남는지 본다.
    await sleep(3000);
    const { getSettings, setSettings } = await import("./settings");
    const before = getSettings();
    if (q?.get("bypass") === "1") setSettings({ claudeBypass: true, codexBypass: true }, { save: false });
    document.querySelector<HTMLElement>(".tab-add")?.click();
    await sleep(300);
    const which = q?.get("which") === "claude" ? "새 Claude" : q?.get("which") === "codex" ? "새 Codex" : "새 터미널";
    const item = [...document.querySelectorAll<HTMLElement>(".add-menu button")].find((b) => b.textContent?.includes(which));
    if (!item) return write("  + 메뉴가 안 열렸어요");
    item.click();
    const until = performance.now() + 30_000;
    while (!document.querySelector(".term-tab .xterm, .ag-term .xterm") && performance.now() < until) await sleep(200);
    await sleep(5000);
    const term = hooks.term;
    const b = term?.buffer.active;
    const lines = b ? Array.from({ length: term!.rows }, (_, y) => b.getLine(b.baseY + y)?.translateToString(true).trim() ?? "").filter(Boolean) : [];
    setSettings({ claudeBypass: before.claudeBypass, codexBypass: before.codexBypass }, { save: false });
    await write(`  ${which} · 탭: ${document.querySelector(".tab.on .tab-name")?.textContent ?? "없음"} · 알림: ${document.querySelector(".toast")?.textContent ?? ""} · 화면 끝 ${JSON.stringify(lines.slice(-3))}`);
    if (q?.get("exit") === "1" && term) {
      term.input("/exit");
      await sleep(800);
      term.input("\r");
      await sleep(12000);
      const after = Array.from({ length: term.rows }, (_, y) => b!.getLine(b!.baseY + y)?.translateToString(true).trim() ?? "").filter(Boolean);
      const head = document.querySelector(".ag-head .state")?.textContent ?? `없음 (화면: ${document.body.innerText.replace(/\s+/g, " ").slice(0, 400)})`;
      await write(`  /exit 뒤 · 머리 상태: ${head} · 화면 끝 ${JSON.stringify(after.slice(-2))}`);
      term.input("echo ggl-after-exit\r");
      await sleep(3000);
      const echo = Array.from({ length: term.rows }, (_, y) => b!.getLine(b!.baseY + y)?.translateToString(true).trim() ?? "").filter(Boolean);
      await write(`  셸에 친 글 · 화면 끝 ${JSON.stringify(echo.slice(-2))}`);
    }
    return;
  }
  if (kind === "preview") {
    // 연 마크다운(root=&edit=)을 미리보기로 바꾸고 블록·코드 색·그림을 센다. ⇧⌘V로 글↔미리보기를 오가고,
    // 미리보기의 첫 그림 링크를 눌러 그림 탭이 뜨는지 본다 (저장소 안 그림을 read_bytes → Blob으로 읽는 길).
    const until = performance.now() + 15_000;
    while (!document.querySelector(".ed-bar") && performance.now() < until) await sleep(200);
    const shift = () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", key: "v", metaKey: true, shiftKey: true, bubbles: true }));
    if (!document.querySelector(".ed-preview")) document.querySelector<HTMLElement>('.ed-bar button[aria-label="미리보기"]')?.click();
    await sleep(2500);
    const body = document.querySelector(".md-body");
    const imgs = [...(body?.querySelectorAll("img") ?? [])].map((i) => `${i.naturalWidth}×${i.naturalHeight}${i.src.startsWith("blob:") ? " blob" : ""}`);
    await write(
      `  미리보기 · 블록 ${body?.querySelectorAll("[data-line]").length ?? "없음"} · 코드 색 조각 ${body?.querySelectorAll("pre code span").length ?? 0}` +
        ` · 그림 ${JSON.stringify(imgs)} · 못 읽은 그림 ${body?.querySelectorAll(".md-missing").length ?? 0}` +
        ` · 스크립트 ${body?.querySelectorAll("script").length ?? 0} · 바탕 ${getComputedStyle(document.body).backgroundColor}`,
    );
    shift();
    await sleep(800);
    const code = !document.querySelector(".ed-preview") && !document.querySelector<HTMLElement>(".ed-view")?.hidden;
    shift();
    await sleep(1500);
    await write(`  ⇧⌘V · 글로 ${code ? "바뀜" : "안 바뀜"} · 다시 미리보기 ${document.querySelector(".md-body") ? "됨" : "안 됨"}`);
    const link = [...document.querySelectorAll<HTMLAnchorElement>(".md-body a")].find((a) => /\.(png|jpe?g|gif|webp)$/i.test(a.getAttribute("href") ?? ""));
    if (!link) return write("  그림 링크 없음");
    link.click();
    await sleep(2500);
    const pic = document.querySelector<HTMLImageElement>(".ed-image img");
    await write(
      `  링크 → 탭: ${document.querySelector(".tab.on .tab-name")?.textContent ?? "없음"} · 그림 ${pic ? `${pic.naturalWidth}×${pic.naturalHeight}` : "없음"}` +
        ` · 상태 줄 ${document.querySelector(".statusbar, .sb")?.textContent?.replace(/\s+/g, " ").slice(-80) ?? ""}`,
    );
    return;
  }
  if (kind === "gitops") {
    // 깃 그래프(root=&git=1)에서 진짜 git으로: feature 라벨 줄을 더블클릭해 체크아웃, 오른쪽 클릭 메뉴로 main에 돌아가기,
    // 태그 만들기 창으로 태그 달기. 버려도 되는 임시 저장소에서만 돌린다.
    const until = performance.now() + 15_000;
    while (!document.querySelector(".gg-row") && performance.now() < until) await sleep(200);
    await sleep(800);
    const rowWith = (name: string) =>
      [...document.querySelectorAll<HTMLElement>(".gg-row")].find((r) => [...r.querySelectorAll(".ref")].some((x) => x.textContent === name));
    const branch = () => document.querySelector(".gg-head .chip")?.textContent?.trim() ?? "없음";
    const band = () => document.querySelector(".gg-band")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const menuAt = async (row: HTMLElement) => {
      const b = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: b.left + 300, clientY: b.top + 10 }));
      await sleep(1200);
      return [...document.querySelectorAll<HTMLButtonElement>(".gg-menu button")];
    };
    await write(`  처음 · 브랜치 ${branch()} · 단추 ${document.querySelector('[aria-label="푸시"]')?.getAttribute("title") ?? ""}`);
    rowWith("feature")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await sleep(2500);
    await write(`  feature 줄 더블클릭 · 브랜치 ${branch()} · ${band()}`);
    const items = await menuAt(rowWith("main")!);
    await write(`  main 줄 메뉴: ${items.map((b) => b.textContent).join(" | ")}`);
    items.find((b) => b.textContent === "체크아웃: main")?.click();
    await sleep(2500);
    await write(`  메뉴로 체크아웃 · 브랜치 ${branch()} · ${band()}`);
    (await menuAt(rowWith("feature")!)).find((b) => b.textContent?.startsWith("태그 만들기"))?.click();
    await sleep(500);
    const input = document.querySelector<HTMLInputElement>(".gg-field input");
    if (!input) return write("  태그 창이 안 열렸어요");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "v9-selftest");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(800);
    document.querySelector<HTMLButtonElement>('.gg-dlg button[type="submit"]')?.click();
    await sleep(2500);
    const tagged = !!rowWith("v9-selftest");
    await write(`  태그 만들기 · ${tagged ? "feature 줄에 v9-selftest 라벨 생김" : "라벨 없음"} · ${band()}`);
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
