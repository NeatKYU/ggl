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

/** Rust 쪽 알림(office-changed, file-changed, diagnostics, term-output …)을 듣는다. 돌려준 함수를 부르면 그만 듣는다. */
export async function listenTo<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  if (!inTauri) {
    const h = (e: Event) => cb((e as CustomEvent<T>).detail);
    local.addEventListener(event, h);
    return () => local.removeEventListener(event, h);
  }
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => cb(e.payload));
}
