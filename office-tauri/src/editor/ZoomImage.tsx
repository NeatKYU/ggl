// 그림 확대·축소 (2026-12-11 「사진을 확대하거나 축소하는 기능도 넣어줘」): 편집기 그림 탭과 그림 비교(ImageDiff)가 같이 쓴다.
// 배율은 맞춤(null: 칸보다 크면 줄이고 작으면 그대로) 또는 원래 크기의 배수. 단추·키(⌘= ⌘- ⌘0, 설정 → 단축키)·마우스 휠·
// 트랙패드 두 손가락(위아래로 쓸기, 벌리기·오므리기)·두 번 누르기로 바꾼다 (2026-12-11 「마우스도 마우스패드도, 트랙패드는 두손가락으로」:
// 처음엔 ⌘+휠과 벌리기만 배율이었고 그냥 휠은 스크롤이었다). 칸보다 커지면 끌기·⇧+휠·옆으로 쓸기로 옮긴다.
// 마우스로 바꾸면 그 자리를, 단추·키로 바꾸면 가운데를 붙잡고 커진다.
// 비교의 두 쪽은 같은 배율을 쓰고 스크롤을 같은 비율로 맞춘다 (`ScrollGroup`).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Minus, Plus } from "../icons";
import { hint, hit, keyOf } from "../shortcuts";

export type Zoom = number | null;

const STEPS = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const MIN = STEPS[0];
const MAX = STEPS[STEPS.length - 1];
const clamp = (z: number) => Math.min(MAX, Math.max(MIN, z));
/** 이 배율부터는 픽셀을 뭉개지 않고 네모로 (화면 캡처의 글자·선을 볼 때) */
const PIXEL_FROM = 4;

/** 지금 보이는 배율(`scale`)에서 한 칸 크게·작게 */
export function stepZoom(scale: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > scale * 1.01) ?? MAX;
  return [...STEPS].reverse().find((s) => s < scale / 1.01) ?? MIN;
}

/** 키 → 새 배율. 확대·축소·맞춤 키가 아니면 undefined */
export function zoomByKey(e: KeyboardEvent, zoom: Zoom, scale: number): Zoom | undefined {
  // ⌘= 대신 ⇧를 같이 눌러 ⌘+로 치는 사람이 많다
  const plus = e.code === "Equal" && e.shiftKey && e.metaKey && !e.ctrlKey && !e.altKey && keyOf("imgIn") === "Meta+Equal";
  if (hit(e, "imgIn") || plus) return stepZoom(scale, 1);
  if (hit(e, "imgOut")) return stepZoom(scale, -1);
  if (hit(e, "imgFit")) return zoom === null && Math.abs(scale - 1) > 0.001 ? 1 : null;
  return undefined;
}

/** 같이 스크롤할 그림 칸들 (비교의 두 쪽) */
export type ScrollGroup = { boxes: Set<HTMLDivElement>; leader: HTMLDivElement | null };
export const scrollGroup = (): ScrollGroup => ({ boxes: new Set(), leader: null });
/** 우리가 옮긴 자리 (그 스크롤 알림은 되받아 옮기지 않는다) */
const echo = new WeakMap<HTMLElement, [number, number]>();
const ratio = (b: HTMLElement): [number, number] => [
  b.scrollWidth > b.clientWidth ? b.scrollLeft / (b.scrollWidth - b.clientWidth) : 0.5,
  b.scrollHeight > b.clientHeight ? b.scrollTop / (b.scrollHeight - b.clientHeight) : 0.5,
];
function follow(g: ScrollGroup, from: HTMLDivElement) {
  const [rx, ry] = ratio(from);
  for (const b of g.boxes) {
    if (b === from) continue;
    b.scrollLeft = rx * (b.scrollWidth - b.clientWidth);
    b.scrollTop = ry * (b.scrollHeight - b.clientHeight);
    echo.set(b, [b.scrollLeft, b.scrollTop]);
  }
}

type Props = {
  url: string;
  alt: string;
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  /** 지금 보이는 배율 (맞춤이면 계산한 값). 바뀔 때만 */
  onScale?: (s: number) => void;
  /** 그림을 읽으면 원래 크기 */
  onNatural?: (w: number, h: number) => void;
  group?: ScrollGroup;
  className?: string;
  /** 맞춤일 때 칸보다 작아도 칸에 꽉 차게 키운다 (SVG: 벡터라 커져도 안 뭉개진다) */
  grow?: boolean;
  /** 원래 크기를 바깥에서 준다 (SVG: 글에서 읽은 width·height·viewBox. 크기 없는 SVG는 브라우저마다 300×150이나 0이라) */
  natural?: [number, number] | null;
};

export default function ZoomImage({ url, alt, zoom, onZoom, onScale, onNatural, group, className, grow, natural }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  /** 원래 크기 (읽기 전엔 null: 그동안은 맞춤으로 그린다). 어느 주소의 크기인지 같이 둔다:
   *  처음엔 주소가 바뀔 때 effect로 비웠는데, 앱의 WebKit은 이미 읽어 둔 Blob 그림의 load가 그 effect보다 먼저 와서
   *  크기를 읽자마자 지워 버렸다 (2026-12-11 「- + 눌렀는데 안됨」: 배율 글자만 바뀌고 그림은 맞춤 그대로) */
  const [natOf, setNatOf] = useState<{ url: string; w: number; h: number } | null>(null);
  // 주소가 바뀌어도 새 그림이 읽힐 때까지는 앞 크기로 그린다 (SVG를 고치는 동안 글자마다 주소가 바뀐다)
  const nat: [number, number] | null = natural ?? (natOf ? [natOf.w, natOf.h] : null);
  const natRef = useRef(nat);
  natRef.current = nat;
  // load 알림을 놓쳐도 (이미 다 읽힌 그림) 크기를 읽는다
  useLayoutEffect(() => {
    const i = img.current;
    if (natOf?.url !== url && i?.complete && i.naturalWidth) setNatOf({ url, w: i.naturalWidth, h: i.naturalHeight });
  });
  /** 칸 안쪽 크기 (여백 뺀 것). 그릴 때마다 바로 재고(나란히 보기로 바뀐 것처럼 부모가 다시 그린 때), 창 크기는 ResizeObserver로
   *  (알림만 기다리면 늦게 와서 앞 칸 크기로 맞춘 그림이 잠깐 비뚤어졌다) */
  const [room, setRoom] = useState<[number, number] | null>(null);
  const measure = () => {
    const b = box.current;
    if (!b) return;
    const cs = getComputedStyle(b);
    const w = Math.max(0, Math.floor(b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
    const h = Math.max(0, Math.floor(b.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)));
    setRoom((r) => (r && r[0] === w && r[1] === h ? r : [w, h]));
  };
  useLayoutEffect(measure);
  /** 맞춤 배율: 칸보다 크면 줄이고, 작으면 그대로 (`grow`면 키운다) */
  const fit = nat && room && room[0] > 0 && room[1] > 0 && nat[0] > 0 && nat[1] > 0 ? Math.min(room[0] / nat[0], room[1] / nat[1], grow ? MAX : 1) : null;
  /** 지금 그리는 배율 (모르면 null: 크기를 알 때까지 CSS로 맞춤) */
  const shown = zoom ?? fit;
  /** 마우스로 바꿀 때 붙잡을 자리: 그림 안 비율과 화면 좌표 */
  const pending = useRef<{ fx: number; fy: number; cx: number; cy: number } | null>(null);
  /** 칸 가운데에 있는 그림 자리 (단추·키로 바꿀 때 붙잡는다) */
  const center = useRef({ fx: 0.5, fy: 0.5 });
  const lastScale = useRef(0);
  const cb = useRef({ onZoom, onScale });
  cb.current = { onZoom, onScale };
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  const live = () => {
    const i = img.current;
    const n = natRef.current;
    return i && n && n[0] ? i.getBoundingClientRect().width / n[0] : 0;
  };
  const report = () => {
    const s = live();
    if (s && Math.abs(s - lastScale.current) > 0.0005) {
      lastScale.current = s;
      cb.current.onScale?.(s);
    }
  };
  const remember = () => {
    const b = box.current;
    const i = img.current;
    if (!b || !i) return;
    const r = i.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    if (!r.width || !r.height) return;
    center.current = { fx: (br.left + b.clientWidth / 2 - r.left) / r.width, fy: (br.top + b.clientHeight / 2 - r.top) / r.height };
  };
  /** 화면 (cx, cy) 자리를 붙잡고 z로 */
  const zoomAt = (z: Zoom, cx: number, cy: number) => {
    const i = img.current;
    if (!i) return;
    const r = i.getBoundingClientRect();
    pending.current = r.width ? { fx: (cx - r.left) / r.width, fy: (cy - r.top) / r.height, cx, cy } : null;
    if (group && box.current) group.leader = box.current;
    cb.current.onZoom(z);
  };

  // 배율이 바뀐 뒤: 붙잡은 자리가 그대로 있게 스크롤을 옮긴다
  useLayoutEffect(() => {
    const b = box.current;
    const i = img.current;
    if (!b || !i) return;
    const r = i.getBoundingClientRect();
    const p = pending.current;
    pending.current = null;
    if (p) {
      b.scrollLeft += r.left + p.fx * r.width - p.cx;
      b.scrollTop += r.top + p.fy * r.height - p.cy;
      if (group) follow(group, b);
    } else if (!group?.leader || group.leader === b) {
      const br = b.getBoundingClientRect();
      b.scrollLeft += r.left + center.current.fx * r.width - (br.left + b.clientWidth / 2);
      b.scrollTop += r.top + center.current.fy * r.height - (br.top + b.clientHeight / 2);
    }
    if (group?.leader === b) requestAnimationFrame(() => group.leader === b && (group.leader = null));
    remember();
    report();
  }, [zoom, shown, nat?.[0], nat?.[1]]);

  useEffect(() => {
    const b = box.current;
    if (!b) return;
    group?.boxes.add(b);
    // 칸 크기가 바뀌면 맞춤 배율도 바뀐다
    const ro = new ResizeObserver(() => {
      measure();
      report();
      remember();
    });
    ro.observe(b);
    const onScroll = () => {
      remember();
      const want = echo.get(b);
      echo.delete(b);
      if (want && Math.abs(b.scrollLeft - want[0]) < 1.5 && Math.abs(b.scrollTop - want[1]) < 1.5) return;
      if (group && (!group.leader || group.leader === b)) follow(group, b);
    };
    // 휠 = 배율 (마우스 휠, 트랙패드 두 손가락 위아래 쓸기). ⇧+휠과 옆으로 쓸기는 그대로 스크롤해서 커진 그림을 옮긴다.
    // 트랙패드 벌리기는 Chrome이면 ⌃+휠로, 앱의 WebKit이면 gesture 알림으로 온다 (둘 다 오면 gesture만)
    let pinching = false;
    let base = 1;
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (pinching || !e.deltaY) return;
      const s = live();
      if (!s) return;
      const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      // 벌리기(⌃)는 작은 값이 자주 온다. 마우스 휠 한 칸(40~100px)은 1.2배쯤, 트랙패드 쓸기는 조금씩 이어서
      const f = e.ctrlKey ? Math.exp(-Math.max(-25, Math.min(25, d)) * 0.01) : Math.exp(-Math.max(-40, Math.min(40, d)) * 0.0045);
      zoomAt(clamp(s * f), e.clientX, e.clientY);
    };
    type Gesture = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinching = true;
      base = live() || 1;
    };
    const onGesture = (e: Event) => {
      e.preventDefault();
      const g = e as Gesture;
      zoomAt(clamp(base * g.scale), g.clientX, g.clientY);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      pinching = false;
    };
    b.addEventListener("scroll", onScroll, { passive: true });
    b.addEventListener("wheel", onWheel, { passive: false });
    b.addEventListener("gesturestart", onGestureStart);
    b.addEventListener("gesturechange", onGesture);
    b.addEventListener("gestureend", onGestureEnd);
    return () => {
      group?.boxes.delete(b);
      ro.disconnect();
      b.removeEventListener("scroll", onScroll);
      b.removeEventListener("wheel", onWheel);
      b.removeEventListener("gesturestart", onGestureStart);
      b.removeEventListener("gesturechange", onGesture);
      b.removeEventListener("gestureend", onGestureEnd);
    };
  }, [group]);

  // 끌어서 옮기기 (칸보다 클 때만)
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const big = () => {
    const b = box.current;
    return !!b && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1);
  };

  const sized = shown !== null && !!nat;
  return (
    <div
      ref={box}
      className={`zoom-box${zoom === null ? " fit" : ""}${className ? ` ${className}` : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || !big()) return;
        drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add("grabbing");
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        e.currentTarget.scrollLeft -= e.clientX - d.x;
        e.currentTarget.scrollTop -= e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
      }}
      onPointerUp={(e) => {
        drag.current = null;
        e.currentTarget.classList.remove("grabbing");
      }}
      onPointerCancel={(e) => {
        drag.current = null;
        e.currentTarget.classList.remove("grabbing");
      }}
      onDoubleClick={(e) => {
        // 맞춤 ↔ 실제 크기 (누른 자리를 붙잡고)
        const s = live();
        zoomAt(zoomNow.current === null && Math.abs(s - 1) > 0.001 ? 1 : zoomNow.current === null ? 2 : null, e.clientX, e.clientY);
      }}
    >
      <img
        ref={img}
        src={url}
        alt={alt}
        draggable={false}
        className={[!sized && "auto", !grow && shown !== null && shown >= PIXEL_FROM && "pixel"].filter(Boolean).join(" ") || undefined}
        style={sized ? { width: nat![0] * shown!, height: nat![1] * shown! } : undefined}
        onLoad={(e) => {
          const el = e.currentTarget;
          setNatOf({ url, w: el.naturalWidth, h: el.naturalHeight });
          onNatural?.(el.naturalWidth, el.naturalHeight);
          report();
          remember();
        }}
      />
    </div>
  );
}

/** − 배율 + : 배율을 누르면 맞춤 ↔ 실제 크기 */
export function ZoomBar({ zoom, scale, onZoom }: { zoom: Zoom; scale: number; onZoom: (z: Zoom) => void }) {
  const pct = scale ? `${Math.round(scale * 100)}%` : "";
  return (
    <span className="zoom-bar" role="group" aria-label="그림 배율">
      <button type="button" onClick={() => onZoom(stepZoom(scale || 1, -1))} disabled={!!scale && scale <= MIN} title={`축소${hint("imgOut")}`} aria-label="축소">
        <Minus size={13} />
      </button>
      <button
        type="button"
        className="zoom-pct"
        onClick={() => onZoom(zoom === null && Math.abs(scale - 1) > 0.001 ? 1 : null)}
        title={`${zoom === null ? "실제 크기로" : "칸에 맞추기"}${hint("imgFit")} · 휠·트랙패드 두 손가락(쓸기·벌리기)으로 확대·축소, 두 번 누르면 맞춤 ↔ 실제 크기, 옮기기는 끌기·⇧+휠`}
        aria-label={zoom === null ? `맞춤 ${pct}, 실제 크기로` : `${pct}, 칸에 맞추기`}
      >
        {zoom === null ? <em>맞춤</em> : null}
        {pct}
      </button>
      <button type="button" onClick={() => onZoom(stepZoom(scale || 1, 1))} disabled={scale >= MAX} title={`확대${hint("imgIn")}`} aria-label="확대">
        <Plus size={13} />
      </button>
    </span>
  );
}
