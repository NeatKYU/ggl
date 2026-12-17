// 설정 › 폰 연결: 브리지(src-tauri/src/mobile.rs)를 켜고 끄고, 폰 앱(office-tauri/mobile)을 QR로 등록하고, 등록한 폰을 지운다.
// 밖에서도 연결(중계 서버, src-tauri/src/relay.rs)을 켜고 끄고 서버 주소를 바꾼다. QR 그리기(uqr)는 QR을 띄울 때만 불러온다.
import { useEffect, useRef, useState } from "react";
import { call, listenTo } from "./bridge";

export type Phone = {
  id: string;
  name: string;
  key: string;
  added: number;
  last: number;
  online: boolean;
  /** 중계 서버로 붙어 있다 (밖에서) */
  relayed: boolean;
  viewing: string | null;
};
/** 밖에서도 연결 (중계 서버) */
export type RelayStatus = {
  /** 쓰기로 했다 (끄지 않았다) */
  on: boolean;
  url: string;
  /** 기본 서버가 아니다 */
  custom: boolean;
  /** 지금 붙어 있으려는 중 (폰 연결이 켜져 있고 폰을 등록했거나 QR을 띄웠다) */
  running: boolean;
  up: boolean;
  error: string | null;
};
export type MobileStatus = {
  on: boolean;
  port: number | null;
  addrs: string[];
  mac: string;
  phones: Phone[];
  /** QR이 살아 있으면 남은 초 */
  pairing: number | null;
  error: string | null;
  relay: RelayStatus;
};

/** 브리지 상태. 폰이 붙거나 떨어지거나 등록되면 다시 읽는다 */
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
    /** null = 기본 서버, "" = 끄기, 그 밖 = 그 주소. 주소가 틀리면 거절(오류 글) */
    relay: (url: string | null) => call<MobileStatus>("mobile_relay", { url }).then(setSt),
  };
}

/** 「밖에서도 연결」 줄의 설명 */
export function relayText(st: MobileStatus) {
  const r = st.relay;
  if (!r.on) return "끄면 폰은 맥과 같은 Wi-Fi에서만 붙어요";
  if (!r.running) {
    return st.on
      ? "폰을 등록하면 중계 서버에 붙어요. 그러면 폰이 LTE · 다른 Wi-Fi에 있어도 붙어요"
      : "폰 연결을 켜고 폰을 등록하면 LTE · 다른 Wi-Fi에서도 붙어요";
  }
  if (r.up) return "중계 서버에 붙어 있어요. 폰이 LTE · 다른 Wi-Fi에 있어도 붙어요 (내용은 맥과 폰만 읽을 수 있게 암호화돼요)";
  if (r.error) return `중계 서버에 붙지 못했어요: ${r.error}. 저절로 다시 해 봐요`;
  return "중계 서버에 붙는 중…";
}

/** 중계 서버 주소 (Enter · 다른 곳 누르기 = 저장, Esc = 되돌리기) */
export function RelayAddress({ st, onSave }: { st: MobileStatus; onSave: (url: string | null) => Promise<unknown> }) {
  const [draft, setDraft] = useState(st.relay.url);
  const [err, setErr] = useState<string | null>(null);
  const dropped = useRef(false);
  useEffect(() => setDraft(st.relay.url), [st.relay.url]);
  const save = () => {
    if (dropped.current) {
      dropped.current = false;
      return;
    }
    const url = draft.trim();
    if (url === st.relay.url) return;
    setErr(null);
    onSave(url === "" ? null : url).catch((e) => setErr(String(e)));
  };
  return (
    <>
      <label className="set-launch-row">
        <span>서버 주소</span>
        <input
          className="set-input"
          value={draft}
          spellCheck={false}
          placeholder="wss://…"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            if (e.key === "Escape") {
              dropped.current = true;
              setDraft(st.relay.url);
              e.currentTarget.blur();
            }
          }}
        />
        {st.relay.custom && (
          <button type="button" className="set-btn" onClick={() => void onSave(null).then(() => setErr(null))} title="Skein 기본 중계 서버로">
            기본으로
          </button>
        )}
      </label>
      {err && <small className="err">{err}</small>}
    </>
  );
}

export function ago(sec: number) {
  const d = Math.max(0, Date.now() / 1000 - sec);
  if (d < 60) return "방금";
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  return `${Math.floor(d / 86400)}일 전`;
}

/** 폰을 등록할 QR (맥 주소·포트·공개 열쇠·5분 동안 한 번 쓰는 코드). 등록되면 부모가 닫는다 */
export function PairQR({
  onClose,
  replaces,
  anywhere,
}: {
  onClose: () => void;
  /** 이미 등록된 폰 (새로 등록하면 지워진다) */
  replaces?: string;
  /** 중계를 써서 같은 Wi-Fi가 아니어도 된다 */
  anywhere?: boolean;
}) {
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
        <span>
          {anywhere ? "같은 Wi-Fi가 아니어도 돼요 (밖에서는 중계 서버를 거쳐요)." : "폰과 맥이 같은 Wi-Fi에 있어야 해요."} QR은 한 번만 쓸 수 있어요.
        </span>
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
