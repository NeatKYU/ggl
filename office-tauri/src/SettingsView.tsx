// 설정 탭 (⌘,): 모양, 움직임, 에이전트, 대화창, 편집기. 바꾸면 바로 적용되고 이 컴퓨터에 남는다.
import { useState } from "react";
import { FOLLOW, PALETTES } from "./editor/themes";
import { Minus, Plus } from "./icons";
import { DEFAULTS, setSettings, useSettings } from "./settings";

export type EditorPrefs = { themeId: string; font: number; wrap: boolean };

type Props = {
  theme: "light" | "dark";
  onTheme: (t: "light" | "dark") => void;
  graphOn: boolean;
  onGraph: (on: boolean) => void;
  /** 편집기 설정 (편집기가 열려 있으면 바로 바뀌고, 아니면 다음에 열 때) */
  onEditor: (p: Partial<EditorPrefs>) => void;
  onResetOrder: () => void;
  herdrError: string | null;
};

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-text">
        <b>{title}</b>
        {desc && <small>{desc}</small>}
      </span>
      <span className="set-control">{children}</span>
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`set-switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

function Choice<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="set-seg" role="radiogroup">
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}

function Stepper({ value, min, max, unit, onChange }: { value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <span className="set-step">
      <button type="button" aria-label="줄이기" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus size={14} />
      </button>
      <b>
        {value}
        {unit}
      </b>
      <button type="button" aria-label="늘리기" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus size={14} />
      </button>
    </span>
  );
}

export default function SettingsView(props: Props) {
  const s = useSettings();
  const [editor, setEditor] = useState<EditorPrefs>(() => ({
    themeId: readJSON("ggl.editorTheme", FOLLOW),
    font: readJSON("ggl.fontSize", 13),
    wrap: readJSON("ggl.wrap", false),
  }));
  const [orderReset, setOrderReset] = useState(false);
  const editorSet = (p: Partial<EditorPrefs>) => {
    setEditor((e) => ({ ...e, ...p }));
    try {
      if (p.themeId !== undefined) localStorage.setItem("ggl.editorTheme", JSON.stringify(p.themeId));
      if (p.font !== undefined) localStorage.setItem("ggl.fontSize", JSON.stringify(p.font));
      if (p.wrap !== undefined) localStorage.setItem("ggl.wrap", JSON.stringify(p.wrap));
    } catch {
      // 저장할 수 없는 곳
    }
    props.onEditor(p);
  };

  return (
    <div className="set-view">
      <div className="set-inner">
        <h1>설정</h1>

        <section className="set-card">
          <h2>모양</h2>
          <Row title="테마" desc="앱 전체의 밝기">
            <Choice value={props.theme} options={[["light", "밝게"], ["dark", "어둡게"]]} onChange={props.onTheme} />
          </Row>
        </section>

        <section className="set-card">
          <h2>움직임</h2>
          <Row title="움직임 켜기" desc="그래프의 흐르는 점선, 도는 호, 상태 점 맥박. 끄면 CPU를 가장 덜 써요">
            <Toggle on={s.motion} onChange={(motion) => setSettings({ motion })} label="움직임" />
          </Row>
          <Row title="초당 움직임" desc="높을수록 부드럽고 CPU를 더 써요 (바쁜 대화창 기준 15번 +2.5%, 30번 +7%, 60번 +9%)">
            <Choice value={s.fps} options={[[15, "15번"], [30, "30번"], [60, "60번"]]} onChange={(fps) => setSettings({ fps })} />
          </Row>
        </section>

        <section className="set-card">
          <h2>에이전트</h2>
          <Row title="에이전트 탭에 그래프 보이기" desc="끄면 대화창만 보여요. 탭 머리의 그래프 단추와 같아요">
            <Toggle on={props.graphOn} onChange={props.onGraph} label="그래프 보이기" />
          </Row>
          <Row
            title="끝난 에이전트를 열면 herdr에도 봤다고 알리기"
            desc="herdr의 끝남(안 읽음) 표시가 같이 지워져요. 대신 herdr 화면이 그 창으로 옮겨 가요"
          >
            <Toggle on={s.markSeen} onChange={(markSeen) => setSettings({ markSeen })} label="봤음 알리기" />
          </Row>
          <Row title="목록 순서" desc={orderReset ? "처음 순서(프로젝트 이름, herdr 창 순서)로 되돌렸어요" : "끌어서 바꾼 순서를 지우고 처음 순서로"}>
            <button
              type="button"
              className="set-btn"
              onClick={() => {
                props.onResetOrder();
                setOrderReset(true);
              }}
            >
              처음으로
            </button>
          </Row>
          <Row title="herdr" desc={props.herdrError ?? "연결됨"}>
            <span className={`set-dot ${props.herdrError ? "bad" : "good"}`} />
          </Row>
        </section>

        <section className="set-card">
          <h2>대화창</h2>
          <Row title="글자 크기">
            <Stepper value={s.termFontSize} min={10} max={20} unit="px" onChange={(termFontSize) => setSettings({ termFontSize })} />
          </Row>
          <Row title="휠 한 칸에 넘어가는 줄" desc={`herdr 설정(scroll lines)과 같게 맞춰요. 기본 ${DEFAULTS.wheelLines}줄`}>
            <Stepper value={s.wheelLines} min={1} max={10} unit="줄" onChange={(wheelLines) => setSettings({ wheelLines })} />
          </Row>
        </section>

        <section className="set-card">
          <h2>편집기</h2>
          <Row title="편집기 테마">
            <select className="set-select" value={editor.themeId} onChange={(e) => editorSet({ themeId: e.target.value })}>
              <option value={FOLLOW}>앱 테마 따라가기</option>
              {PALETTES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Row>
          <Row title="글자 크기">
            <Stepper value={editor.font} min={10} max={24} unit="px" onChange={(font) => editorSet({ font })} />
          </Row>
          <Row title="긴 줄 접기" desc="화면보다 긴 줄을 다음 줄로 넘겨 보여요">
            <Toggle on={editor.wrap} onChange={(wrap) => editorSet({ wrap })} label="긴 줄 접기" />
          </Row>
        </section>
      </div>
    </div>
  );
}
