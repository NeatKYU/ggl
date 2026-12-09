// 칸 나누기 손잡이: 칸 사이를 끌어서 옆 칸의 너비(높이)를 바꾼다. 두 번 누르면 처음 크기로, 고른 뒤 ←→(↑↓)로도 바꾼다.
// 크기는 이 컴퓨터에 남는다 (localStorage). 끄는 동안에는 글자가 골라지지 않게 하고 커서를 그대로 둔다.
import { useEffect, useRef, useState } from "react";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 끌어서 바꾸는 칸 크기를 남기는 키 (설정의 "칸 크기 처음으로"가 지운다) */
const SIZE_KEYS = ["ggl.sideWidth", "ggl.gitDetailWidth", "ggl.gitDiffHeight", "ggl.agentGraphHeight", "ggl.previewPercent"];
const RESET = "ggl:reset-sizes";

/** 모든 칸 크기를 처음으로: 남긴 값을 지우고, 열려 있는 칸은 바로 되돌린다 */
export function resetSizes() {
  try {
    for (const k of SIZE_KEYS) localStorage.removeItem(k);
  } catch {
    // 저장할 수 없는 곳
  }
  window.dispatchEvent(new Event(RESET));
}

/** 남겨 두는 크기. `fallback`이 null이면 "내용에 맞춤"(끌기 전까지). `max`는 창 크기에 따라 바뀔 수 있어서 함수로도 받는다. */
export function useStoredSize(key: string, fallback: number | null, min: number, max: number | (() => number)) {
  const top = () => (typeof max === "function" ? max() : max);
  const [size, setSize] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem(key);
      return v === null || Number.isNaN(Number(v)) ? fallback : clamp(Number(v), min, top());
    } catch {
      return fallback;
    }
  });
  const last = useRef(size);
  last.current = size;
  useEffect(() => {
    const back = () => setSize(fallback);
    window.addEventListener(RESET, back);
    return () => window.removeEventListener(RESET, back);
  }, []);
  const save = (v: number | null) => {
    try {
      if (v === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(Math.round(v * 10) / 10));
    } catch {
      // 다음에 켤 때 처음 크기일 뿐
    }
  };
  return {
    size,
    set: (v: number) => {
      const c = clamp(v, min, top());
      last.current = c;
      setSize(c);
    },
    /** 끌기를 마쳤다: 그때 크기를 남긴다 */
    commit: () => save(last.current),
    reset: () => {
      setSize(fallback);
      save(null);
    },
  };
}

type Props = {
  dir: "x" | "y";
  label: string;
  /** 끌기 시작할 때의 크기 (단위는 onSize와 같다) */
  get: () => number;
  onSize: (v: number) => void;
  onDone: () => void;
  onReset: () => void;
  /** 손잡이가 바뀌는 칸의 왼쪽(위)에 있으면 끄는 방향과 크기가 반대다 */
  reverse?: boolean;
  /** 크기 한 단위가 몇 px인지 (퍼센트로 남기는 칸) */
  per?: () => number;
  className?: string;
};

export function Splitter(p: Props) {
  const drag = useRef<{ from: number; size: number } | null>(null);
  const [on, setOn] = useState(false);
  const sign = p.reverse ? -1 : 1;
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    setOn(false);
    document.documentElement.classList.remove("resizing", `resizing-${p.dir}`);
    p.onDone();
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={p.dir === "x" ? "vertical" : "horizontal"}
      aria-label={p.label}
      className={`split split-${p.dir}${on ? " on" : ""} ${p.className ?? ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 시험이 보낸 가짜 포인터는 잡을 수 없다: 손잡이 위의 움직임만 받는다
        }
        drag.current = { from: p.dir === "x" ? e.clientX : e.clientY, size: p.get() };
        setOn(true);
        document.documentElement.classList.add("resizing", `resizing-${p.dir}`);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const moved = ((p.dir === "x" ? e.clientX : e.clientY) - d.from) * sign;
        p.onSize(d.size + moved / (p.per?.() || 1));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={p.onReset}
      onKeyDown={(e) => {
        const step = (e.shiftKey ? 64 : 16) / (p.per?.() || 1);
        const back = p.dir === "x" ? "ArrowLeft" : "ArrowUp";
        const fwd = p.dir === "x" ? "ArrowRight" : "ArrowDown";
        if (e.key !== back && e.key !== fwd) return;
        e.preventDefault();
        p.onSize(p.get() + (e.key === fwd ? step : -step) * sign);
        p.onDone();
      }}
    />
  );
}
