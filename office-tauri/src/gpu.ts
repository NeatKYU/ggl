// 다 쓴 그림판(canvas)의 버퍼를 GC를 기다리지 않고 바로 놓는다 (2026-12-14 「1번 일단 해봐」).
// 화면에서 뗀 그림판도 자바스크립트가 놓고 GC가 돌 때까지 그림 버퍼를 쥔다 (창 크기 × 레티나 배율, 대화창 한 장에 11MB쯤).
// 탭을 바꿀 때마다 사무실 · 대화창 그림판을 새로 만들어서, 1시간 50분 켜 둔 앱이 이런 버퍼를 스무 장 넘게(약 380MB) 쥐고 있었다.
// 크기를 0으로 줄이면 2D 그림판은 그 자리에서 버퍼를 놓는다.
// WebGL은 크기를 0으로 줄여 그리기 버퍼를 놓고, 그 일을 GPU 쪽에 다 넘긴 뒤(finish) 문맥을 잃게 한다(WEBGL_lose_context).
// 처음(2026-12-14)에는 문맥을 먼저 잃게 했는데, 잃은 문맥은 크기를 줄여도 버퍼를 다시 만들지 않아서 떠난 대화창마다
// 11MB 버퍼 3장(34MB)이 GC 때까지 남았다 (2026-12-15 「다시 재봐」: 켠 지 24분에 떠난 대화창 4개가 113MB).
// finish 없이 줄이고 바로 잃게 하면 1장이 남았다. 문맥을 잃게 해 두면 한 페이지에 WebGL 16개 한도에도 세지 않는다.

/** 다시 쓰지 않을 그림판들의 버퍼를 놓는다. 화면에서 뗐거나 곧 사라질 것만 (놓은 뒤에는 빈 그림판이다) */
export function freeCanvases(canvases: Iterable<HTMLCanvasElement | null | undefined>) {
  for (const c of canvases) {
    if (!c) continue;
    // 2D 문맥이 없으면 WebGL 그림판이다 (문맥 종류가 다르면 getContext는 null이라 새로 만들지 않는다)
    const gl = c.getContext("2d") ? null : (c.getContext("webgl2") ?? c.getContext("webgl"));
    c.width = 0;
    c.height = 0;
    if (gl && !gl.isContextLost()) {
      gl.finish();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
}
