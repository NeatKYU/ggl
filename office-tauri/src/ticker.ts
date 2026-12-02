// 움직이는 것(그래프의 오가는 점, 일하는 에이전트의 맥박)은 이 타이머 하나가 한꺼번에 옮긴다.
// CSS 애니메이션은 이 WebKit에서 초당 60번 스타일과 레이어를 다시 계산해서 CPU를 많이 쓴다.
// 창을 보고 있으면 초당 8번, 다른 앱을 쓰는 중이면 세 번에 한 번, 창이 가려지면 멈춘다. 받는 쪽이 없으면 타이머도 없다.
// 한 번 옮길 때마다 WebKit이 창 전체(아래 대화창까지)를 다시 합성해서, 초당 12번이면 대화창과 함께 15% 가까이 썼다.
export type Frame = { /** 초 */ t: number; /** 창이 앞에 있다 */ focused: boolean };
type Sub = (f: Frame) => void;

const FRAME_MS = 125;
const subs = new Set<Sub>();
let timer: number | undefined;
let n = 0;

/** 재기용: 창이 뒤에 있어도 앞에 있는 것처럼 움직인다 (주소 값 `motion=always`) */
let always = false;

export function alwaysMove() {
  always = true;
}

function tick() {
  if (document.hidden) return;
  const focused = always || document.hasFocus();
  if (!focused && n++ % 3 !== 0) return;
  const f = { t: performance.now() / 1000, focused };
  for (const s of subs) s(f);
}

/** 매 장면마다 부른다. 돌려준 함수를 부르면 그만 받는다. */
export function onFrame(sub: Sub): () => void {
  subs.add(sub);
  if (timer === undefined) timer = window.setInterval(tick, FRAME_MS);
  return () => {
    subs.delete(sub);
    if (subs.size === 0 && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

let still = false;

/** 움직임을 모두 끈다 (화면 확인용 주소 값 `motion=off`) */
export function stopMotion() {
  still = true;
}

/** macOS "동작 줄이기"를 켰으면 움직이지 않는다 */
export function reducedMotion(): boolean {
  return still || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
