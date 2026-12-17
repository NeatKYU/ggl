// 움직이는 것은 이 타이머 하나가 한꺼번에 옮긴다. 2026-12-17부터 받는 쪽이 없다: 목록의 맥박은 CSS 애니메이션으로 옮겼다
// (agents.tsx의 PulseRing, transform · opacity만이면 Core Animation이 돌려서 초당 30번 옮기던 것보다 훨씬 싸다).
// 움직임 설정(`setMotion`)과 동작 줄이기(`reducedMotion`)는 App.tsx가 `:root.still`로도 알린다.
// 2026-12-02에는 CSS 애니메이션이 이 WebKit에서 초당 60번 스타일과 레이어를 다시 계산해서 CPU를 많이 썼다 (그때 움직이던 것 기준).
// 화면 그리기(requestAnimationFrame)에 맞춰 창을 보고 있으면 초당 30번 옮긴다.
// 다른 앱을 쓰는 중이면 받는 쪽에 한 번만 알리고 (맥박은 고리를 감추고 점만 남긴다) 그림 차례도 잡지 않는다:
// 창이 다시 앞에 오면(focus) 이어 간다. 설정에서 움직임을 꺼도 같이 쉰다. 받는 쪽이 없으면 타이머도 없다.
// 2026-12-17 「성능이슈는 없는지」: 예전에는 뒤에서도 그림 차례를 늘 잡고(초당 60번) 10번째마다만 받는 쪽을 불러서,
// 일하는 에이전트가 하나라도 있으면 아무것도 안 바뀌는데 WebKit이 초당 60번 화면을 다시 계산했다.
// 실제 앱이 다른 앱 뒤에 있을 때 빈 화면 5% · 대화창을 열어 두면 12~20% (앱 + WebContent), 깨움 초당 130번.
// 2026-12-02 잰 값 (계속 바쁜 대화창 + 그 무렵 에이전트 탭 그래프의 점 2개): 초당 8번 +0~1%, 15번 +2.5%, 30번 +7%, 60번 +9%.
// 8번은 끊겨 보인다고 해서 30번으로 올렸다.
export type Frame = { /** 초 */ t: number; /** 창이 앞에 있다 */ focused: boolean };
type Sub = (f: Frame) => void;

let frameMs = 1000 / 30;
const subs = new Set<Sub>();
let raf: number | undefined;
let last = 0;
/** 창이 뒤에 있어 쉬는 중 (받는 쪽에 뒤로 갔다고 이미 알렸다) */
let resting = false;

/** 재기용: 창이 뒤에 있어도 앞에 있는 것처럼 움직인다 (주소 값 `motion=always`) */
let always = false;

export function alwaysMove() {
  always = true;
  // CSS로 도는 맥박 고리도 (app.css의 `:root.away:not(.move-always)`)
  document.documentElement.classList.add("move-always");
  wake();
}

/** 재기용: 받는 쪽에 장면을 보낸 횟수 */
export const frameCount = { n: 0 };

function send(now: number, focused: boolean) {
  last = now;
  const f = { t: now / 1000, focused };
  frameCount.n++;
  for (const s of subs) s(f);
}

function loop(now: number) {
  raf = undefined;
  if (paused || subs.size === 0) return;
  if (!(always || document.hasFocus())) {
    // 뒤에 있으면 한 번만 알리고 다음 그림 차례를 잡지 않는다 (focus가 깨운다)
    if (!resting) send(now, false);
    resting = true;
    return;
  }
  resting = false;
  raf = requestAnimationFrame(loop);
  // 화면 그리기 간격(약 16.7ms)에 맞춰 건너뛴다. 조금 일찍 와도 받아서 박자가 고르게.
  if (now - last < frameMs - 4) return;
  send(now, true);
}

/** 그림 차례가 없으면 다시 잡는다 (받는 쪽이 생길 때, 창이 앞에 올 때, 움직임을 다시 켤 때) */
function wake() {
  if (raf === undefined && subs.size > 0 && !paused) raf = requestAnimationFrame(loop);
}

window.addEventListener("focus", wake);

/** 매 장면마다 부른다. 돌려준 함수를 부르면 그만 받는다. */
export function onFrame(sub: Sub): () => void {
  subs.add(sub);
  wake();
  return () => {
    subs.delete(sub);
    if (subs.size === 0 && raf !== undefined) {
      cancelAnimationFrame(raf);
      raf = undefined;
    }
  };
}

/** 재기용: 초당 몇 번 옮길지 (주소 값 `fps=N`) */
export function setFps(fps: number) {
  frameMs = 1000 / Math.max(1, fps);
}

let still = false;
/** 설정에서 움직임을 껐다: 지금 자리에서 멈춘다 */
let paused = false;

export function setMotion(on: boolean) {
  paused = !on;
  wake();
}

/** 움직임을 모두 끈다 (화면 확인용 주소 값 `motion=off`) */
export function stopMotion() {
  still = true;
  // CSS로 도는 것(맥박 고리 · 읽는 중 고리)도 멈춘다: App의 움직임 설정 effect는 이 주소 값보다 먼저 돈다
  document.documentElement.classList.add("still");
}

/** macOS "동작 줄이기"를 켰으면 움직이지 않는다 */
export function reducedMotion(): boolean {
  return still || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
