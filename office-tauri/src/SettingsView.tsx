// 설정 탭 (⌘,): 모양, 움직임, 에이전트, 에이전트 세션, 대화창, 편집기. 바꾸면 바로 적용되고 이 컴퓨터에 남는다.
// 에이전트 세션: 켜진 에이전트와 퇴근 명부를 한곳에서 보고 열기·herdr에서 보기·퇴근·종료·깨우기·명부에서 지우기.
import { useState } from "react";
import { ago, KindIcon, mb, STATUS_TEXT, StatusIcon } from "./agents";
import { FOLLOW, PALETTES } from "./editor/themes";
import { Alarm, Folder, FolderPlus, Minus, OpenOut, Plus, Power, Zzz } from "./icons";
import { BYPASS_FLAG, DEFAULTS, launchArgs, setSettings, useSettings } from "./settings";
import type { Agent, Sleeper } from "./types";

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
  /** 사용자가 더한 프로젝트와 에이전트가 일하는 저장소 */
  projects: string[];
  agentRoots: string[];
  onAddProject: () => void;
  onRemoveProject: (root: string) => void;
  /** 에이전트 세션 */
  agents: Agent[];
  sleepers: Sleeper[];
  onOpen: (id: string) => void;
  onFocus: (pane: string) => void;
  onSleep: (panes: string[]) => void;
  onEnd: (pane: string) => void;
  onWake: (s: Sleeper) => void;
  onForget: (session: string) => void;
  leaving: string[];
  ending: string[];
  waking: string | null;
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
          <h2>프로젝트</h2>
          <Row title="프로젝트 추가" desc="폴더를 고르면 깃 그래프와 파일 목록의 저장소 고르기에 들어가요. 에이전트가 일하는 저장소는 저절로 들어가요">
            <button type="button" className="set-btn" onClick={props.onAddProject}>
              <FolderPlus size={14} /> 추가
            </button>
          </Row>
          {props.projects.map((r) => (
            <div key={r} className="set-sess">
              <Folder size={16} />
              <span className="set-sess-text">
                <b>{r.slice(r.lastIndexOf("/") + 1)}</b>
                <small title={r}>{r}</small>
              </span>
              <span className="set-sess-btns">
                {props.agentRoots.includes(r) && <small className="set-tag">에이전트도 일해요</small>}
                <button type="button" className="set-btn" onClick={() => props.onRemoveProject(r)} title="목록에서만 빼요. 폴더는 그대로예요">
                  빼기
                </button>
              </span>
            </div>
          ))}
        </section>

        <section className="set-card">
          <h2>에이전트 켜기</h2>
          <p className="set-note">탭 줄의 + 로 새 Claude·Codex를 켤 때 붙이는 옵션이에요. 깨우기는 처음 켤 때의 옵션을 그대로 써요.</p>
          <Launch kind="claude" />
          <Launch kind="codex" />
        </section>

        <Sessions {...props} />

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

/** 에이전트 세션: 켜진 에이전트 (herdr), 퇴근 명부 (ggl이 Ctrl+C로 닫고 대화를 기억해 둔 것) */
function Sessions(props: Props) {
  const { agents, sleepers } = props;
  /** 종료를 한 번 더 묻는 줄 */
  const [asking, setAsking] = useState<string | null>(null);
  const leads = agents.map((a) => a.lead);
  const memory = leads.reduce((n, d) => n + (d.mem_mb ?? 0), 0);
  const saved = sleepers.reduce((n, s) => n + s.saved_mb, 0);
  const idle = leads.filter((d) => d.can_sleep && d.status === "idle" && !d.focused && d.pane);
  return (
    <section className="set-card">
      <h2>에이전트 세션</h2>
      <Row
        title={`켜진 에이전트 ${leads.length}개 · 메모리 ${mb(memory)}`}
        desc={`퇴근 명부 ${sleepers.length}개${sleepers.length ? ` · ${mb(saved)} 아낌` : ""}. 퇴근은 Ctrl+C로 닫고 대화를 기억해 둬서, 나중에 같은 대화로 깨울 수 있어요`}
      >
        <button
          type="button"
          className="set-btn"
          disabled={idle.length === 0 || props.leaving.length > 0}
          onClick={() => props.onSleep(idle.map((d) => d.pane!))}
          title="쉬는 에이전트를 모두 퇴근시켜요 (herdr에서 보고 있는 창은 빼요)"
        >
          쉬는 {idle.length}개 퇴근
        </button>
      </Row>
      {leads.length > 0 && <h3 className="set-sub">켜진 에이전트</h3>}
      {leads.map((d) => (
        <div key={d.id} className="set-sess">
          <StatusIcon status={d.status} />
          <KindIcon kind={d.kind} />
          <span className="set-sess-text">
            <b title={d.title}>{d.title}</b>
            <small>
              {d.project} · {STATUS_TEXT[d.status]}
              {d.mem_mb != null && ` · ${mb(d.mem_mb)}`}
              {d.session && ` · ${d.session.slice(0, 8)}`}
            </small>
          </span>
          {asking === d.id && d.pane ? (
            <span className="set-sess-ask">
              종료할까요?
              <button
                type="button"
                className="set-btn danger"
                onClick={() => {
                  setAsking(null);
                  props.onEnd(d.pane!);
                }}
              >
                종료
              </button>
              <button type="button" className="set-btn" onClick={() => setAsking(null)}>
                그만두기
              </button>
            </span>
          ) : (
            <span className="set-sess-btns">
              <button type="button" className="set-btn" onClick={() => props.onOpen(d.id)}>
                열기
              </button>
              {d.pane && (
                <button type="button" className="set-icon" title="herdr에서 보기" aria-label="herdr에서 보기" onClick={() => props.onFocus(d.pane!)}>
                  <OpenOut size={15} />
                </button>
              )}
              {!(d.can_sleep && d.pane) && <span className="set-icon-gap" aria-hidden="true" />}
              {d.can_sleep && d.pane && (
                <button
                  type="button"
                  className="set-icon"
                  title="퇴근시키기 (나중에 같은 대화로 깨워요)"
                  aria-label="퇴근시키기"
                  disabled={props.leaving.length > 0}
                  onClick={() => props.onSleep([d.pane!])}
                >
                  <Zzz size={15} />
                </button>
              )}
              {d.pane && (
                <button
                  type="button"
                  className="set-icon danger"
                  title={props.ending.includes(d.pane) ? "종료하는 중…" : "에이전트 종료"}
                  aria-label="에이전트 종료"
                  disabled={props.ending.includes(d.pane)}
                  onClick={() => setAsking(d.id)}
                >
                  <Power size={15} />
                </button>
              )}
            </span>
          )}
        </div>
      ))}
      {sleepers.length > 0 && <h3 className="set-sub">퇴근 명부</h3>}
      {sleepers.map((s) => (
        <div key={s.session} className="set-sess">
          <span className="sd sleeping" />
          <KindIcon kind={s.kind} />
          <span className="set-sess-text">
            <b title={s.title}>{s.title}</b>
            <small>
              {s.project} · {ago(s.slept_at * 1000)} 퇴근 · {mb(s.saved_mb)} 아낌 · {s.session.slice(0, 8)}
            </small>
          </span>
          <span className="set-sess-btns">
            <button
              type="button"
              className="set-btn"
              disabled={props.waking !== null}
              onClick={() => props.onWake(s)}
              title="같은 대화로 다시 열어요"
            >
              <Alarm size={13} /> {props.waking === s.pane ? "깨우는 중…" : "깨우기"}
            </button>
            <button
              type="button"
              className="set-btn"
              onClick={() => props.onForget(s.session)}
              title="명부에서만 지워요. 대화 기록은 남아서 claude --resume으로 열 수 있어요"
            >
              명부에서 지우기
            </button>
          </span>
        </div>
      ))}
    </section>
  );
}

/** 새 Claude·Codex 실행 옵션: 권한 건너뛰기 스위치, 더 붙일 옵션, 실제로 칠 명령 미리보기 */
function Launch({ kind }: { kind: "claude" | "codex" }) {
  const s = useSettings();
  const claude = kind === "claude";
  const bypass = claude ? s.claudeBypass : s.codexBypass;
  const extra = claude ? s.claudeArgs : s.codexArgs;
  const [draft, setDraft] = useState(extra);
  const command = [kind, ...launchArgs(kind, s)].join(" ");
  const save = () => {
    if (draft !== extra) setSettings(claude ? { claudeArgs: draft.trim() } : { codexArgs: draft.trim() });
  };
  return (
    <>
      <Row
        title={claude ? "Claude 권한 확인 건너뛰기" : "Codex 승인·샌드박스 건너뛰기"}
        desc={`${BYPASS_FLAG[kind]} · ${claude ? "파일 고치기와 명령을 묻지 않고 해요" : "명령을 묻지 않고 샌드박스 없이 돌려요"}`}
      >
        <Toggle
          on={bypass}
          onChange={(v) => setSettings(claude ? { claudeBypass: v } : { codexBypass: v })}
          label={claude ? "Claude 권한 확인 건너뛰기" : "Codex 승인 건너뛰기"}
        />
      </Row>
      <div className="set-row set-launch">
        <span className="set-text">
          <b>{claude ? "Claude" : "Codex"} 추가 옵션</b>
          <small>빈칸으로 나눠요. 빈칸이 든 값은 따옴표로 묶어요</small>
        </span>
        <input
          className="set-input"
          value={draft}
          spellCheck={false}
          placeholder={claude ? "--model opus --effort high" : "-s workspace-write -a on-request"}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.currentTarget.blur(), save())}
          aria-label={`${claude ? "Claude" : "Codex"} 추가 옵션`}
        />
      </div>
      <code className="set-cmd" title="새로 켤 때 실제로 치는 명령">
        $ {command}
      </code>
    </>
  );
}
