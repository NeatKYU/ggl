// 창에 끌어 놓은 파일 (2026-12-11 「내가 사진을 끌어오면 새로운 탭에서 사진이 열리게」): Tauri가 창의 끌어 놓기를 먼저 받아
// 경로와 자리가 든 알림으로 준다. 대화창 위에 놓으면 대화에 붙이고 (AgentTerminal, Claude가 그림을 [Image #N]으로),
// 파일 패널 위에 놓으면 그 폴더에 복사하고 (FilesPanel → App, VS Code처럼), 그 밖에 놓으면 새 탭으로 연다 (App).
// 끄는 동안 어느 쪽인지 안내(유령 탭·칠한 폴더)가 떠서 놓기 전에 안다.
// 자리: macOS의 wry는 점(= CSS px) 단위로 웹뷰 왼쪽 위에서 잰 값을 주고, Tauri는 이름만 PhysicalPosition인 채 그대로 넘긴다
// (wry `drag_drop.rs`의 `(dl.x, frame.height - dl.y)`). 그래서 devicePixelRatio로 나누지 않는다.
// 2026-12-08에 놓은 자리를 대화창과 비교했다가 "가운데쯤만 됐다"고 해서 그때는 어디에 놓아도 대화에 붙였다.
export type Drop = { type: "enter" | "over" | "leave" | "drop"; paths: string[]; x: number; y: number };
type Listener = (d: Drop) => void;

const subs = new Set<Listener>();
let started = false;
/** 끄는 동안의 경로 (over 알림에는 경로가 없다) */
let dragging: string[] = [];

function emit(d: Drop) {
  if (d.type === "enter") dragging = d.paths;
  const full = { ...d, paths: d.paths.length ? d.paths : dragging };
  if (d.type === "drop" || d.type === "leave") dragging = [];
  subs.forEach((f) => f(full));
}

async function start() {
  if (started) return;
  started = true;
  if (!("__TAURI_INTERNALS__" in window)) return;
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  await getCurrentWebview().onDragDropEvent(({ payload: p }) => {
    const at = "position" in p ? p.position : { x: -1, y: -1 };
    emit({ type: p.type, paths: "paths" in p ? p.paths : [], x: at.x, y: at.y });
  });
}

/** 끌어 놓기 알림을 받는다. 돌려준 함수를 부르면 그만 받는다 */
export function onDrop(f: Listener): () => void {
  subs.add(f);
  void start();
  return () => {
    subs.delete(f);
  };
}

/** 그 자리가 대화창(보이는 것) 위인가. 채팅 보기(`.cv-screen`, 놓으면 입력칸에 경로를 붙인다)도 */
export function overTerminal(x: number, y: number): boolean {
  return !!document.elementFromPoint(x, y)?.closest(".agt-screen, .cv-screen");
}

/**
 * 그 자리가 파일 패널 위면 넣을 폴더 (저장소 기준, 맨 위는 ""), 아니면 null (2026-12-11 「바탕화면에서 파일을 왼쪽 파일트리에
 * 끌어다 놓으면 파일이 생기도록 vscode 처럼」). VS Code처럼 폴더 줄이나 펼친 폴더 안의 파일 줄이면 그 폴더, 맨 위 파일·빈 곳·머리면 맨 위.
 * 자리 표시는 `files.tsx`가 단다: 패널 = `data-drop=""`, 폴더(줄 + 펼친 안) = `data-drop="<폴더>"`
 */
export function dropFolder(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
}

// 개발 빌드: 미리보기에서 끌어 놓기를 흉내 낸다 (`__gglDrop("drop", ["/a.png"], x, y)`, `__ggl`은 대화창이 덮어쓴다)
if (import.meta.env.DEV) {
  (window as unknown as { __gglDrop: unknown }).__gglDrop = (type: Drop["type"], paths: string[], x: number, y: number) =>
    emit({ type, paths, x, y });
}
