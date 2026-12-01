import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Desk, LogEntry, Office, Room } from "./types";

const KIND_LABEL = { claude: "Claude", codex: "Codex", other: "기타" } as const;

function now(): string {
  return new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function allDesks(o: Office): Desk[] {
  return [...o.rooms.flatMap((r) => [r.lead, ...r.desks]), ...o.shared];
}

/** 이전 사무실과 비교해서 변화 기록(보고)을 만든다. */
function diff(prev: Office, next: Office): LogEntry[] {
  const time = now();
  const out: LogEntry[] = [];
  const prevRooms = new Map(prev.rooms.map((r) => [r.id, r]));
  const nextRooms = new Map(next.rooms.map((r) => [r.id, r]));
  for (const r of next.rooms) {
    if (!prevRooms.has(r.id)) out.push({ time, text: `방 생김 · ${r.lead.title}`, tone: "plain" });
  }
  for (const r of prev.rooms) {
    if (!nextRooms.has(r.id)) out.push({ time, text: `방 정리 · ${r.lead.title}`, tone: "plain" });
  }
  const prevHelpers = new Map(prev.rooms.flatMap((r) => r.desks.map((d) => [d.id, d] as const)));
  const nextHelpers = new Map(next.rooms.flatMap((r) => r.desks.map((d) => [d.id, d] as const)));
  for (const [id, d] of nextHelpers) {
    if (!prevHelpers.has(id)) out.push({ time, text: `책상 생김 · ${KIND_LABEL[d.kind]} ${d.title}`, tone: "plain" });
  }
  for (const [id, d] of prevHelpers) {
    if (!nextHelpers.has(id)) out.push({ time, text: `보고 · ${d.title} 끝남, 책상 치움`, tone: "report" });
  }
  const before = new Map(allDesks(prev).map((d) => [d.id, d]));
  for (const d of allDesks(next)) {
    const old = before.get(d.id);
    if (!old || old.status === d.status) continue;
    if (d.status === "blocked") out.push({ time, text: `결재 요청 · ${d.title}`, tone: "ask" });
    if (d.status === "done") out.push({ time, text: `보고 · ${d.title} 끝남`, tone: "report" });
  }
  return out;
}

function Sprite({ kind }: { kind: Desk["kind"] }) {
  return <span className={`px ${kind === "claude" ? "px-claude" : "px-codex"}`} aria-hidden="true" />;
}

function Monitor({ status }: { status: Desk["status"] }) {
  const lit = status === "working" ? "on" : status === "blocked" ? "ask" : status === "quiet" ? "dim" : "off";
  return (
    <span className={`mn ${lit}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function Sign({ status }: { status: Desk["status"] }) {
  if (status === "blocked") return <span className="sg ask">!</span>;
  if (status === "quiet") return <span className="sg q">?</span>;
  if (status === "done")
    return (
      <span className="sg ok">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" aria-hidden="true">
          <path d="M5 12l5 5 9-10" />
        </svg>
      </span>
    );
  return null;
}

const STATUS_TEXT: Record<Desk["status"], string> = {
  working: "일하는 중",
  idle: "쉬는 중",
  blocked: "결재 기다림",
  done: "끝남 · 보고서 올림",
  quiet: "몇 분째 새 출력 없음",
  unknown: "상태 모름",
};

function DeskView(props: { desk: Desk; lead?: boolean; selected: boolean; onSelect: (d: Desk) => void }) {
  const { desk, lead, selected, onSelect } = props;
  const resting = desk.status === "idle" || desk.status === "unknown";
  return (
    <button
      type="button"
      className={`dsk${lead ? " lead" : ""}${resting ? " rest" : ""}${selected ? " sel" : ""}`}
      onClick={() => onSelect(desk)}
      aria-label={`${desk.title}, ${KIND_LABEL[desk.kind]}, ${STATUS_TEXT[desk.status]}`}
    >
      <span className="chr" />
      <Sprite kind={desk.kind} />
      <span className="dk" />
      <Monitor status={desk.status} />
      <Sign status={desk.status} />
      <span className="np">
        {lead && <span className="tag ld">팀장</span>}
        <span className={`tag ${desk.kind === "claude" ? "cl" : "cx"}`}>{KIND_LABEL[desk.kind]}</span>
        {desk.title}
      </span>
    </button>
  );
}

function RoomView(props: { room: Room; selected: string | null; onSelect: (d: Desk) => void }) {
  const { room, selected, onSelect } = props;
  return (
    <section className="room" aria-label={`방: ${room.lead.title}`}>
      <div className="rh">
        방 · {room.lead.title}
        <span className="ct">
          {room.lead.project} · 책상 {room.desks.length + 1}
        </span>
      </div>
      <div className="lead-row">
        <DeskView desk={room.lead} lead selected={selected === room.lead.id} onSelect={onSelect} />
      </div>
      <div className="desk-row">
        {room.desks.map((d) => (
          <DeskView key={d.id} desk={d} selected={selected === d.id} onSelect={onSelect} />
        ))}
        {room.desks.length === 0 && (
          <div className="ghost">
            도우미 {room.done_helpers}명이 일을 끝내서
            <br />
            책상을 치웠어요
          </div>
        )}
      </div>
    </section>
  );
}

export default function App() {
  const [office, setOffice] = useState<Office | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const prev = useRef<Office | null>(null);

  useEffect(() => {
    const apply = (next: Office) => {
      if (prev.current) {
        const entries = diff(prev.current, next);
        if (entries.length) setLog((l) => [...entries.reverse(), ...l].slice(0, 40));
      } else {
        setLog([{ time: now(), text: `사무실 문 열었어요 · 에이전트 ${allDesks(next).length}명`, tone: "plain" }]);
      }
      prev.current = next;
      setOffice(next);
    };
    invoke<Office>("office").then(apply);
    const off = listen<Office>("office-changed", (e) => apply(e.payload));
    return () => {
      off.then((f) => f());
    };
  }, []);

  if (!office) return <div className="loading">사무실 여는 중…</div>;

  const desks = allDesks(office);
  const waiting = desks.filter((d) => d.status === "blocked");
  const reports = desks.filter((d) => d.status === "done");
  const resting = office.shared.filter((d) => d.status === "idle");
  const pick = desks.find((d) => d.id === selected) ?? waiting[0] ?? null;
  const select = (d: Desk) => setSelected(d.id);

  return (
    <div className="app">
      <header className="top">
        <span className="brand">ggl</span>
        <nav className="tabs" aria-label="화면">
          <button type="button" className="tab on" aria-pressed="true">
            사무실{waiting.length > 0 && <span className="pill ask">결재 {waiting.length}</span>}
          </button>
          <button type="button" className="tab" disabled title="곧 옮겨 와요">
            코드
          </button>
          <button type="button" className="tab" disabled title="곧 옮겨 와요">
            그래프
          </button>
        </nav>
        <span className="grow" />
        <span className="conn">
          <span className={`dot ${office.error ? "bad" : "good"}`} />
          {office.error ? office.error : "herdr 연결됨"}
        </span>
      </header>

      <div className="strip">
        <b>오늘의 사무실</b>
        <span className="chip">방 {office.rooms.length}</span>
        <span className="chip">책상 {desks.length}</span>
        <span className="chip ask">결재 대기 {waiting.length}</span>
        <span className="chip report">보고서 {reports.length}</span>
        <span className="chip">쉼 {resting.length}</span>
        <span className="grow" />
        <span className="muted">움직임 없음 · 바뀔 때만 다시 그려요</span>
      </div>

      <div className="body">
        <main className="floor">
          <div className="rooms">
            {office.rooms.map((r) => (
              <RoomView key={r.id} room={r} selected={pick?.id ?? null} onSelect={select} />
            ))}
            <section className="room ceo" aria-label="대표실">
              <div className="rh">
                대표실<span className="ct">나</span>
              </div>
              <div className="ceo-desk">
                <span className="chr big" />
                <span className="px px-ceo" aria-hidden="true" />
                <span className="dk big" />
              </div>
              <div className="ceo-list">
                <b className="ask">결재 대기 {waiting.length}</b>
                {waiting.length === 0 && <span className="muted">없어요</span>}
                {waiting.map((d) => (
                  <button key={d.id} type="button" className="line" onClick={() => select(d)}>
                    ! {d.title}
                  </button>
                ))}
                <b className="report">결재함 보고서 {reports.length}</b>
                {reports.length === 0 && <span className="muted">없어요</span>}
                {reports.map((d) => (
                  <button key={d.id} type="button" className="line report" onClick={() => select(d)}>
                    {d.title}
                  </button>
                ))}
              </div>
            </section>
          </div>

          <section className="room open" aria-label="공용 사무실">
            <div className="rh">
              공용 사무실<span className="pj">혼자 일하는 직원 {office.shared.length}</span>
              <span className="ct">쉬는 직원 {resting.length}</span>
            </div>
            <div className="desk-row wide">
              {office.shared.map((d) => (
                <DeskView key={d.id} desk={d} selected={pick?.id === d.id} onSelect={select} />
              ))}
            </div>
          </section>
        </main>

        <aside className="side" aria-label="고른 책상과 변화 기록">
          {pick ? (
            <div className="card">
              <div className="who">
                <span className="avatar">
                  <Sprite kind={pick.kind} />
                </span>
                <span className="names">
                  <b>{pick.title}</b>
                  <span>
                    <span className={`tag ${pick.kind === "claude" ? "cl" : "cx"}`}>{KIND_LABEL[pick.kind]}</span>
                    {pick.project}
                  </span>
                </span>
              </div>
              <div className={`state ${pick.status}`}>{STATUS_TEXT[pick.status]}</div>
              {pick.pane ? (
                <button type="button" className="btn primary" onClick={() => invoke("focus", { pane: pick.pane })}>
                  herdr에서 보기
                </button>
              ) : (
                <span className="muted">도우미는 팀장 창 안에서 일해요. 팀장 책상을 눌러 herdr로 가요.</span>
              )}
            </div>
          ) : (
            <div className="card muted">책상을 누르면 여기에 자세히 나와요</div>
          )}
          <div className="log">
            <b>사무실 변화 기록 · 보고</b>
            {log.map((e, i) => (
              <div key={i} className={`entry ${e.tone}`}>
                <span className="tm">{e.time}</span>
                <span>{e.text}</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
