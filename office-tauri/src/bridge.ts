// Rust 쪽과 말하는 곳. Tauri 안에서는 진짜 명령을, `npm run dev`로 브라우저에서 열면 가짜 데이터(mock.ts)를 쓴다.
// 가짜 데이터는 개발 빌드에만 들어간다.
const inTauri = "__TAURI_INTERNALS__" in window;

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  }
  if (import.meta.env.DEV) {
    const { mockCall } = await import("./mock");
    return mockCall<T>(cmd, args);
  }
  throw new Error("Tauri 밖에서는 npm run dev 미리보기로만 열 수 있어요");
}

/** 미리보기에서 가짜 알림을 보내는 곳 (mock.ts가 쓴다) */
const local = new EventTarget();

export function mockEmit(event: string, payload: unknown) {
  local.dispatchEvent(new CustomEvent(event, { detail: payload }));
}

/** Rust 쪽 알림(office-changed, file-changed, diagnostics …)을 듣는다. 돌려준 함수를 부르면 그만 듣는다. */
export async function listenTo<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  if (!inTauri) {
    const h = (e: Event) => cb((e as CustomEvent<T>).detail);
    local.addEventListener(event, h);
    return () => local.removeEventListener(event, h);
  }
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => cb(e.payload));
}

/**
 * 대화창 글자를 받는다. Tauri 안에서는 `term_next`를 거듭 불러 쌓인 글자를 가져온다 (글자가 생길 때까지 Rust가 답을 미룬다).
 * 전에는 Tauri 알림(term-output)으로 받았는데, Tauri는 알림마다 내용을 박은 새 스크립트를 웹뷰에서 돌려서 (eval) WebKit이 조각마다
 * 새로 컴파일한 찌꺼기가 쌓였다: 일하는 Claude(초당 약 10조각)의 탭을 보는 동안 웹뷰 메모리가 분당 2~4MB씩 늘었다 (2026-12-15).
 * 명령의 답은 요청 통로(fetch)로 와서 그런 찌꺼기가 없다. 미리보기에서는 가짜 알림(mock.ts의 term-output·term-exit)으로 받는다.
 * 돌려준 함수를 부르면 그만 받는다 (Rust에서 기다리던 것은 `term_close`가 깨운다).
 */
export function followTerm(id: number, onText: (data: Uint8Array | string) => void, onEnd: () => void): () => void {
  let on = true;
  if (!inTauri) {
    const offs = [
      listenTo<{ id: number; data: string }>("term-output", (o) => on && o.id === id && onText(o.data)),
      listenTo<number>("term-exit", (x) => on && x === id && onEnd()),
    ];
    return () => {
      on = false;
      offs.forEach((p) => p.then((f) => f()));
    };
  }
  (async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    while (on) {
      let got: ArrayBuffer;
      try {
        got = await invoke<ArrayBuffer>("term_next", { id });
      } catch {
        // 요청 통로가 잠깐 안 될 때: 조금 뒤 다시
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      if (!on) return;
      // 첫 바이트 0 = 뒤가 글자 (기다리다 시간이 다 되면 비어 있다), 1 = 끝남, 2 = 닫힌 대화창
      const b = new Uint8Array(got);
      if (b[0] !== 0) {
        if (b[0] === 1) onEnd();
        return;
      }
      if (b.length > 1) onText(b.subarray(1));
    }
  })();
  return () => {
    on = false;
  };
}
