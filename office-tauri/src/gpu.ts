// 다 쓴 그림판(canvas)의 버퍼를 GC를 기다리지 않고 바로 놓는다 (2026-12-14 「1번 일단 해봐」).
// 화면에서 뗀 그림판도 자바스크립트가 놓고 GC가 돌 때까지 그림 버퍼를 쥔다 (창 크기 × 레티나 배율, 대화창 한 장에 11MB쯤).
// 탭을 바꿀 때마다 사무실 · 대화창 그림판을 새로 만들어서, 1시간 50분 켜 둔 앱이 이런 버퍼를 스무 장 넘게(약 380MB) 쥐고 있었다.
// 크기를 0으로 줄이면 2D 그림판은 그 자리에서 버퍼를 놓는다. WebGL은 문맥을 잃게 해야(WEBGL_lose_context) GPU 버퍼까지 놓는다.

/** 다시 쓰지 않을 그림판들의 버퍼를 놓는다. 화면에서 뗐거나 곧 사라질 것만 (놓은 뒤에는 빈 그림판이다) */
export function freeCanvases(canvases: Iterable<HTMLCanvasElement | null | undefined>) {
  for (const c of canvases) {
    if (!c) continue;
    // 2D 문맥이 없으면 WebGL 그림판이다 (문맥 종류가 다르면 getContext는 null이라 새로 만들지 않는다)
    if (!c.getContext("2d")) (c.getContext("webgl2") ?? c.getContext("webgl"))?.getExtension("WEBGL_lose_context")?.loseContext();
    c.width = 0;
    c.height = 0;
  }
}
