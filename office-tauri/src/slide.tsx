// 미끄러지는 고르기 칸 (2026-12-16 「전체 · 나 필요 · 일하는 중처럼 토스 슬라이드마냥」): 고른 칸 밑에 바탕 한 장이 미끄러져 간다.
// 바탕은 고른 단추의 자리 · 너비를 재서 transform으로 옮긴다 (한 번만 0.22초, 움직임을 끄면 바로). 도크 머리의 보기 탭과 목록 거르기가 쓴다.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type SlideItem<T extends string> = { id: T; label: ReactNode; title?: string };

export function Slide<T extends string>(props: {
  items: SlideItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>("button.on");
      if (on) setAt({ x: on.offsetLeft, w: on.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.value, props.items.length]);
  return (
    <div className={`slide${props.className ? ` ${props.className}` : ""}`} role="tablist" aria-label={props.label} ref={box}>
      {at && <i className="sl-thumb" style={{ transform: `translateX(${at.x}px)`, width: at.w }} aria-hidden="true" />}
      {props.items.map((it) => (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={props.value === it.id}
          className={props.value === it.id ? "on" : ""}
          title={it.title}
          onClick={() => props.onChange(it.id)}
        >
          {typeof it.label === "string" ? <span className="sl-txt">{it.label}</span> : it.label}
        </button>
      ))}
    </div>
  );
}
