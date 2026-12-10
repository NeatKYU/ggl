// 설정 › 폰 연결: 연결 다리(src-tauri/src/mobile.rs)를 켜고 끄고, 폰 앱(office-tauri/mobile)을 QR로 등록하고, 등록한 폰을 지운다.
// QR 그리기(uqr)는 QR을 띄울 때만 불러온다.
import { useEffect, useState } from "react";
import { call, listenTo } from "./bridge";

export type Phone = { id: string; name: string; key: string; added: number; last: number; online: boolean; viewing: string | null };
export type MobileStatus = {
  on: boolean;
  port: number | null;
  addrs: string[];
  mac: string;
  phones: Phone[];
  /** QR이 살아 있으면 남은 초 */
  pairing: number | null;
  error: string | null;
};

/** 연결 다리 상태. 폰이 붙거나 떨어지거나 등록되면 다시 읽는다 */
export function useMobile() {
  const [st, setSt] = useState<MobileStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      call<MobileStatus>("mobile_status")
        .then((s) => alive && setSt(s))
        .catch(() => {});
    };
    load();
    const off = listenTo("mobile-changed", load);
    // "마지막 연결 3분 전"이 흐르게
    const tick = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(tick);
      off.then((f) => f());
    };
  }, []);
  return {
    st,
    set: (on: boolean) => call<MobileStatus>("mobile_set", { on }).then(setSt),
    forget: (id: string) => call("mobile_forget", { id }).then(() => call<MobileStatus>("mobile_status").then(setSt)),
  };
}

export function ago(sec: number) {
  const d = Math.max(0, Date.now() / 1000 - sec);
  if (d < 60) return "방금";
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  return `${Math.floor(d / 86400)}일 전`;
}

/** 폰을 등록할 QR (맥 주소·포트·공개 열쇠·5분 동안 한 번 쓰는 코드). 등록되면 부모가 닫는다 */
export function PairQR({ onClose, replaces }: { onClose: () => void; /** 이미 등록된 폰 (새로 등록하면 지워진다) */ replaces?: string }) {
  const [cells, setCells] = useState<boolean[][] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [left, setLeft] = useState(300);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    setCells(null);
    setErr(null);
    setLeft(300);
    call<string>("mobile_pair")
      .then(async (text) => {
        const { encode } = await import("uqr");
        if (alive) setCells(encode(text, { ecc: "M", border: 2 }).data);
      })
      .catch((e) => alive && setErr(String(e)));
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [round]);
  const n = cells?.length ?? 0;
  const path = cells?.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") ?? "";
  return (
    <div className="set-qr">
      <div className={`set-qr-code${left === 0 ? " old" : ""}`}>
        {cells ? (
          <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label="폰 등록 QR">
            <rect width={n} height={n} fill="#fff" />
            <path d={path} fill="#111" />
          </svg>
        ) : (
          <span>{err ?? "만드는 중…"}</span>
        )}
      </div>
      <div className="set-qr-text">
        <b>폰의 Skein 앱에서 「QR 찍기」를 누르고 이 QR을 찍어 주세요</b>
        <span>폰과 맥이 같은 Wi-Fi에 있어야 해요. QR은 한 번만 쓸 수 있어요.</span>
        {replaces && <span>폰은 한 대만 등록돼요. 새 폰을 등록하면 지금 등록된 「{replaces}」는 지워져요.</span>}
        <span>{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} 뒤에 만료돼요` : "만료됐어요"}</span>
        <span className="set-qr-btns">
          {left === 0 && (
            <button type="button" className="set-btn" onClick={() => setRound((r) => r + 1)}>
              다시 띄우기
            </button>
          )}
          <button type="button" className="set-btn" onClick={onClose}>
            닫기
          </button>
        </span>
      </div>
    </div>
  );
}
