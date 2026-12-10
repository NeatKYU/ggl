// 움직이는 것(사무실 직원 걷기, 일하는 에이전트의 맥박)은 이 타이머 하나가 한꺼번에 옮긴다.
// CSS 애니메이션은 이 WebKit에서 초당 60번 스타일과 레이어를 다시 계산해서 CPU를 많이 쓴다.
// 화면 그리기(requestAnimationFrame)에 맞춰 창을 보고 있으면 초당 30번, 다른 앱을 쓰는 중이면 10번 옮기고,
// 창이 가려지면 WebKit이 그리기를 멈추니 같이 멈춘다. 받는 쪽이 없으면 타이머도 없다.
// 2026-12-02 잰 값 (계속 바쁜 대화창 + 그 무렵 에이전트 탭 그래프의 점 2개): 초당 8번 +0~1%, 15번 +2.5%, 30번 +7%, 60번 +9%.
// 8번은 끊겨 보인다고 해서 30번으로 올렸다.
export type Frame = { /** 초 */ t: number; /** 창이 앞에 있다 */ focused: boolean };
type Sub = (f: Frame) => void;

let frameMs = 1000 / 30;
const subs = new Set<Sub>();
let raf: number | undefined;
let last = 0;

/** 재기용: 창이 뒤에 있어도 앞에 있는 것처럼 움직인다 (주소 값 `motion=always`) */
let always = false;

export function alwaysMove() {
  always = true;
}

/** 재기용: 받는 쪽에 장면을 보낸 횟수 */
export const frameCount = { n: 0 };

function loop(now: number) {
  raf = requestAnimationFrame(loop);
  if (paused) return;
  const focused = always || document.hasFocus();
  // 화면 그리기 간격(약 16.7ms)에 맞춰 건너뛴다. 조금 일찍 와도 받아서 박자가 고르게.
  const gap = focused ? frameMs : frameMs * 3;
  if (now - last < gap - 4) return;
  last = now;
  const f = { t: now / 1000, focused };
  frameCount.n++;
  for (const s of subs) s(f);
}

/** 매 장면마다 부른다. 돌려준 함수를 부르면 그만 받는다. */
export function onFrame(sub: Sub): () => void {
  subs.add(sub);
  if (raf === undefined) raf = requestAnimationFrame(loop);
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
}

/** 움직임을 모두 끈다 (화면 확인용 주소 값 `motion=off`) */
export function stopMotion() {
  still = true;
}

/** macOS "동작 줄이기"를 켰으면 움직이지 않는다 */
export function reducedMotion(): boolean {
  return still || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
