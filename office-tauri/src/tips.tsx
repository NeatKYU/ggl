// 마우스를 올리면 바로 뜨는 말풍선. title이 있는 요소면 다 된다 (WKWebView의 기본 말풍선은 늦게 뜨거나 안 뜬다).
// 처음 올릴 때 title을 data-tip으로 옮겨서 기본 말풍선이 겹쳐 뜨지 않게 한다.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const DELAY_MS = 300;

type Tip = { text: string; rect: DOMRect };

export function Tips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: "hidden" });

  useEffect(() => {
    let timer: number | undefined;
    let current: Element | null = null;
    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      setTip(null);
    };
    const over = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.("[title],[data-tip]") ?? null;
      if (el === current) return;
      hide();
      if (!el) return;
      const title = el.getAttribute("title");
      if (title) {
        el.setAttribute("data-tip", title);
        el.removeAttribute("title");
      }
      const text = el.getAttribute("data-tip");
      if (!text) return;
      current = el;
      timer = window.setTimeout(() => {
        if (current === el && el.isConnected) setTip({ text: el.getAttribute("data-tip") ?? text, rect: el.getBoundingClientRect() });
      }, DELAY_MS);
    };
    const out = (e: MouseEvent) => {
      if (!e.relatedTarget) hide();
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("mousedown", hide, true);
    document.addEventListener("keydown", hide, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("mousedown", hide, true);
      document.removeEventListener("keydown", hide, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // 요소 아래 가운데에 띄우고, 화면 밖으로 나가면 안쪽으로, 아래가 모자라면 위로
  useLayoutEffect(() => {
    if (!tip || !box.current) return;
    const w = box.current.offsetWidth;
    const h = box.current.offsetHeight;
    const { rect } = tip;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), window.innerWidth - w - 8);
    const below = rect.bottom + 6 + h < window.innerHeight - 8;
    setPos({ left, top: below ? rect.bottom + 6 : rect.top - 6 - h });
  }, [tip]);

  if (!tip) return null;
  return (
    <div className="tip" role="tooltip" ref={box} style={pos}>
      {tip.text}
    </div>
  );
}
