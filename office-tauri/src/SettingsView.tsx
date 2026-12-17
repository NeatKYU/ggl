// 설정 탭 (⌘,): 왼쪽 목차(묶음마다 아이콘) + 오른쪽에 고른 묶음. 위쪽 찾기 칸에 치면 모든 묶음에서 맞는 줄만 모아 보여 준다.
// 바꾸면 바로 적용되고 이 컴퓨터에 남는다. 시안: 캔버스 "ggl 설정 화면 시안"의 A.
import { useEffect, useRef, useState, type ReactNode } from "react";
import logoUrl from "./assets/logo-128.png";
import logoDarkUrl from "./assets/logo-dark-128.png";
import wordmarkUrl from "./assets/wordmark.svg";
import wordmarkDarkUrl from "./assets/wordmark-dark.svg";
import { palettesFor, savedThemeId, saveThemeId } from "./editor/themes";
import { Bell, Bot, Files, Flask, Folder, Keyboard, Minus, Palette, Phone, Plus, Reset, Search } from "./icons";
import { loadCatalog, useCatalog } from "./agentKinds";
import { AgentPicker, CustomAgents } from "./AgentSetup";
import { GithubMark } from "./brandIcons";
import { forgetRepos, GithubLogin, useGithubStatus } from "./github";
import { call } from "./bridge";
import { ago, PairQR, RelayAddress, relayText, useMobile } from "./MobileSettings";
import { BYPASS_FLAG, FIRST_AGENTS, launchArgs, NOTIFY_SOUNDS, setSettings, useSettings, type Settings } from "./settings";
import { resetSizes } from "./split";
import {
  chordOf,
  keyOf,
  label,
  problem,
  resetAllKeys,
  resetKey,
  setKey,
  setRecording,
  SHORTCUTS,
  type Shortcut,
  type ShortcutId,
} from "./shortcuts";

export type EditorPrefs = { themeId: string; font: number; wrap: boolean };

type Props = {
  theme: "light" | "dark";
  onTheme: (t: "light" | "dark") => void;
  /** 편집기 설정 (편집기가 열려 있으면 바로 바뀌고, 아니면 다음에 열 때) */
  onEditor: (p: Partial<EditorPrefs>) => void;
  onResetOrder: () => void;
  /** 사용자가 더한 프로젝트와 에이전트가 일하는 저장소 */
  projects: string[];
  agentRoots: string[];
  /** 폴더 고르기 창으로 프로젝트를 더한다 (아이콘 줄의 + 와 같다) */
  onAddProject: () => void;
  /** GitHub에서 가져오기 창 */
  onAddGithub: () => void;
  onRemoveProject: (root: string) => void;
};

/** 묶음 아이콘: 앱에서 같은 것에 쓰는 아이콘 그대로 (2026-12-10 「설정에 있는 아이콘들 앱에서 사용되는 아이콘이랑 다 조금씩 다른데」:
 *  전에는 여기서 따로 그린 그림이라 에이전트 로봇·사무실 건물이 앱 것과 달랐다). 모양 = 편집기 테마의 팔레트, 편집기 = 아이콘 줄의 파일,
 *  프로젝트 = 저장소 고르기의 폴더. 폰 연결·초기화는 앱에 같은 것이 없어서 쓰던 그림을 `icons.tsx`로 옮겼다.
 *  GitHub = 프로젝트 추가 창의 GitHub 마크 */
const ICONS = {
  look: Palette,
  notify: Bell,
  agents: Bot,
  editor: Files,
  projects: Folder,
  github: GithubMark,
  phone: Phone,
  keys: Keyboard,
  lab: Flask,
  reset: Reset,
};
type SectionId = keyof typeof ICONS;

function SectionIcon({ id }: { id: SectionId }) {
  const Icon = ICONS[id];
  return <Icon size={17} />;
}

/** 지금 기본 모델·추론 강도 (각자 설정 파일)와 Codex가 알려 준 모델 목록 (models.rs) */
type AgentModels = {
  /** effort_varies = 모델마다 따로 둔 추론 강도가 있다 (Claude 설정의 modelSettings) */
  claude: { default: string | null; effort: string | null; effort_varies: boolean };
  codex: {
    default: string | null;
    effort: string | null;
    models: { id: string; name: string; desc: string; efforts: string[] }[];
    /** 보이는 모델들의 추론 강도를 모은 것 (목록에 없는 모델을 골랐을 때) */
    efforts: string[];
  };
};

/** Claude 모델 별명: 늘 그 이름의 최신 모델을 가리킨다 (`claude --help`의 --model) */
const CLAUDE_MODELS: [string, string][] = [
  ["fable", "Fable"],
  ["opus", "Opus"],
  ["sonnet", "Sonnet"],
  ["haiku", "Haiku"],
];
const TYPE_MODEL = "\u0000type";
/** Claude 추론 강도 (`claude --help`의 --effort) */
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const EFFORT_NAMES: Record<string, string> = { minimal: "최소", low: "낮음", medium: "보통", high: "높음", xhigh: "아주 높음", max: "최대", ultra: "울트라" };
const effortName = (e: string) => (EFFORT_NAMES[e] ? `${EFFORT_NAMES[e]} (${e})` : e);
const EFFORT_KEY = { claude: "claudeEffort", codex: "codexEffort" } as const;

/** 새 Claude·Codex의 추론 강도. Codex는 고른 모델이 받는 것만 (모르는 모델이면 보이는 모델들이 받는 것) */
function EffortSelect({ kind, info }: { kind: "claude" | "codex"; info: AgentModels | null }) {
  const s = useSettings();
  const value = s[EFFORT_KEY[kind]];
  let levels = CLAUDE_EFFORTS;
  if (kind === "codex") {
    const model = s.codexModel || info?.codex.default || "";
    const known = info?.codex.models.find((m) => m.id === model)?.efforts;
    levels = known?.length ? known : info?.codex.efforts.length ? info.codex.efforts : ["low", "medium", "high"];
  }
  if (value && !levels.includes(value)) levels = [...levels, value];
  const def = kind === "claude" ? (info?.claude.effort_varies ? "모델마다 다름" : info?.claude.effort) : info?.codex.effort;
  return (
    <select
      className="set-select"
      aria-label={`${kind === "claude" ? "Claude" : "Codex"} 추론 강도`}
      title={kind === "claude" ? "새로 켤 때 --effort로 붙여요. 높을수록 오래 생각하고 한도를 많이 써요" : "새로 켤 때 -c model_reasoning_effort=로 붙여요. 높을수록 오래 생각하고 한도를 많이 써요"}
      value={value}
      onChange={(e) => setSettings({ [EFFORT_KEY[kind]]: e.target.value })}
    >
      <option value="">
        {kind === "claude" ? "Claude" : "Codex"} 설정 그대로{def ? ` (${def})` : ""}
      </option>
      {levels.map((l) => (
        <option key={l} value={l}>
          {effortName(l)}
        </option>
      ))}
    </select>
  );
}
/** 설정 찾기에서 Claude·Codex 옵션(쓸 에이전트 줄 안에 접혀 있다)을 찾는 낱말. 맞으면 그 줄을 펴 둔다 */
const OPTION_WORDS = "model 모델 opus sonnet haiku fable gpt 추론 강도 reasoning effort 생각 권한 확인 건너뛰기 bypass 승인 샌드박스 sandbox 추가 옵션 명령";
const MODEL_KEY = { claude: "claudeModel", codex: "codexModel" } as const;

/** 새 Claude·Codex의 모델 고르기. 목록에 없는 이름은 「직접 입력…」으로 (적은 이름은 다음부터 목록에 보인다) */
function ModelSelect({ kind, info, typing, onType }: { kind: "claude" | "codex"; info: AgentModels | null; typing: boolean; onType: (on: boolean) => void }) {
  const s = useSettings();
  const value = s[MODEL_KEY[kind]];
  const def = info?.[kind].default;
  const known: [string, string][] = kind === "claude" ? CLAUDE_MODELS : (info?.codex.models ?? []).map((m) => [m.id, m.name]);
  const options = value && !known.some(([id]) => id === value) ? [...known, [value, value] as [string, string]] : known;
  return (
    <select
      className="set-select"
      aria-label={`${kind === "claude" ? "Claude" : "Codex"} 모델`}
      title={
        kind === "claude"
          ? "새로 켤 때 --model로 붙여요. Fable·Opus·Sonnet·Haiku는 늘 그 이름의 최신 모델이에요"
          : "새로 켤 때 --model로 붙여요. 목록은 Codex가 받아 둔 모델이에요"
      }
      value={typing ? TYPE_MODEL : value}
      onChange={(e) => {
        const v = e.target.value;
        onType(v === TYPE_MODEL);
        if (v !== TYPE_MODEL) setSettings({ [MODEL_KEY[kind]]: v });
      }}
    >
      <option value="">
        {kind === "claude" ? "Claude" : "Codex"} 설정 그대로{def ? ` (${def})` : ""}
      </option>
      {options.map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
      <option value={TYPE_MODEL}>직접 입력…</option>
    </select>
  );
}

/** 「직접 입력…」: Enter·다른 곳 누르기 = 저장, Esc = 그만두기 */
function ModelInput({ kind, onDone }: { kind: "claude" | "codex"; onDone: () => void }) {
  const s = useSettings();
  const [draft, setDraft] = useState(s[MODEL_KEY[kind]]);
  /** Esc로 그만뒀다 (입력칸이 사라지며 blur가 와도 저장하지 않게) */
  const dropped = useRef(false);
  const save = () => {
    if (dropped.current) return;
    setSettings({ [MODEL_KEY[kind]]: draft.trim() });
    onDone();
  };
  return (
    <label className="set-launch-row">
      <span>모델 이름</span>
      <input
        className="set-input"
        value={draft}
        autoFocus
        spellCheck={false}
        placeholder={kind === "claude" ? "claude-opus-5-5 …" : "gpt-6-astra …"}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
          if (e.key === "Escape") {
            dropped.current = true;
            onDone();
          }
        }}
      />
    </label>
  );
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

/**
 * 단축키 하나의 키 (설정 → 단축키, 2026-12-11): 누르면 다음에 누른 키로 바꾼다. Esc = 그만두기, ⌫ = 없애기.
 * 받는 동안은 앱 단축키도 가져가지 않는다 (`setRecording`). 다른 곳을 누르면(단추가 포커스를 잃으면) 그만둔다
 */
function KeyInput({ sc, onNote }: { sc: Shortcut; onNote: (id: ShortcutId, text: string | null) => void }) {
  useSettings();
  const [on, setOn] = useState(false);
  const key = keyOf(sc.id);
  useEffect(() => {
    if (!on) return;
    setRecording(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.isComposing) return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      if (plain && e.code === "Escape") {
        onNote(sc.id, null);
        return setOn(false);
      }
      if (plain && (e.code === "Backspace" || e.code === "Delete")) {
        setKey(sc.id, "");
        onNote(sc.id, "없앴어요");
        return setOn(false);
      }
      const chord = chordOf(e);
      // 꾸밈키만 누른 것은 기다린다
      if (!chord) return;
      const bad = problem(chord);
      if (bad) return onNote(sc.id, `${label(chord)}: ${bad}`);
      const moved = setKey(sc.id, chord);
      onNote(sc.id, moved ? `「${moved}」에서 쓰던 키라 그쪽은 비웠어요` : null);
      setOn(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      setRecording(false);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [on]);
  return (
    <button
      type="button"
      className={`set-kbd set-key${on ? " on" : ""}${key ? "" : " none"}`}
      aria-label={`${sc.title} 단축키 바꾸기`}
      title={on ? "새 키를 누르세요 · Esc 그만두기 · ⌫ 없애기" : "눌러서 바꾸기"}
      onClick={() => {
        onNote(sc.id, null);
        setOn((v) => !v);
      }}
      onBlur={() => setOn(false)}
    >
      {on ? "키를 누르세요…" : key ? label(key) : "없음"}
    </button>
  );
}

function Row({ title, desc, children, below }: { title: string; desc?: string; children?: ReactNode; below?: ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-text">
        <b>{title}</b>
        {desc && <small>{desc}</small>}
      </span>
      {children && <span className="set-control">{children}</span>}
      {below && <div className="set-below">{below}</div>}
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

function Choice<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <span className="set-seg" role="radiogroup" aria-label={label}>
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

/** 한 줄: 찾기에 쓸 글(title·desc·words)과 그리는 법 */
type Item = { key: string; title: string; desc?: string; words?: string; node?: ReactNode; below?: ReactNode };
type Section = { id: SectionId; name: string; note?: string; items: Item[] };

/** 다음에 열(또는 지금 열린) 설정 탭에서 보일 묶음 (탭 줄 + 메뉴의 "에이전트 고르기·더하기…") */
let wanted: SectionId | null = null;
export function showSettingsSection(id: SectionId) {
  wanted = id;
  window.dispatchEvent(new CustomEvent("skein-settings-section", { detail: id }));
}

export default function SettingsView(props: Props) {
  const s = useSettings();
  const catalog = useCatalog();
  const [editor, setEditor] = useState(() => ({ font: readJSON("ggl.fontSize", 13), wrap: readJSON("ggl.wrap", false) }));
  /** 편집기 테마는 밝게·어둡게마다 따로 고른다. 지금 앱 테마 쪽 것만 보여 준다 */
  const dark = props.theme === "dark";
  const [themeIds, setThemeIds] = useState(() => ({ light: savedThemeId(false), dark: savedThemeId(true) }));
  // 초기값 함수 안에서 지우면 안 된다: 개발 모드(StrictMode)는 두 번 불러서 두 번째가 "look"이 됐다
  const [sel, setSel] = useState<SectionId>(() => wanted ?? "look");
  /** 단축키 줄 하나에 잠깐 붙는 말 (옮겨 온 키, 쓸 수 없는 키) */
  const [keyNote, setKeyNote] = useState<{ id: ShortcutId; text: string } | null>(null);
  useEffect(() => {
    wanted = null;
    const go = (e: Event) => {
      setSel((e as CustomEvent<SectionId>).detail);
      setQ("");
      wanted = null;
    };
    window.addEventListener("skein-settings-section", go);
    return () => window.removeEventListener("skein-settings-section", go);
  }, []);
  const [q, setQ] = useState("");
  /** 모델 고르기 (설정 파일의 기본값, Codex 모델 목록). 설정 탭을 열 때 한 번 읽는다 */
  const [models, setModels] = useState<AgentModels | null>(null);
  useEffect(() => {
    call<AgentModels>("agent_models").then(setModels, () => {});
  }, []);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const mobile = useMobile();
  const ms = mobile.st;
  // GitHub 연결 (2026-12-14 「3번 추천대로」): gh에 로그인한 계정을 보이고, 로그인·계정 바꾸기·git도 이 계정으로
  const gh = useGithubStatus();
  const ghs = gh.st;
  const [ghLogin, setGhLogin] = useState(false);
  const [ghNote, setGhNote] = useState<string | null>(null);
  const ghRun = (job: Promise<unknown>, done: string) =>
    job
      .then(() => {
        forgetRepos();
        setGhNote(done);
        return gh.reload();
      })
      .catch((e) => setGhNote(String(e).replace(/^Error: /, "")));
  /** QR을 띄운 때의 등록된 폰 수 (폰이 늘면 등록된 것이라 QR을 닫는다). 안 띄웠으면 null */
  const [qrFrom, setQrFrom] = useState<number | null>(null);
  useEffect(() => {
    if (ms && qrFrom !== null && ms.phones.length > qrFrom) setQrFrom(null);
  }, [ms, qrFrom]);

  const pickTheme = (id: string) => {
    setThemeIds((t) => ({ ...t, [dark ? "dark" : "light"]: id }));
    saveThemeId(dark, id);
    props.onEditor({ themeId: id });
  };
  const editorSet = (p: Partial<Omit<EditorPrefs, "themeId">>) => {
    setEditor((e) => ({ ...e, ...p }));
    try {
      if (p.font !== undefined) localStorage.setItem("ggl.fontSize", JSON.stringify(p.font));
      if (p.wrap !== undefined) localStorage.setItem("ggl.wrap", JSON.stringify(p.wrap));
    } catch {
      // 저장할 수 없는 곳
    }
    props.onEditor(p);
  };
  /** 움직임 세 칸: 끔 · 가볍게(초당 15번) · 부드럽게(30번 이상) */
  const motion = !s.motion ? "off" : s.fps >= 30 ? "smooth" : "light";
  const setMotion = (m: "off" | "light" | "smooth") =>
    setSettings(m === "off" ? { motion: false } : { motion: true, fps: m === "light" ? 15 : 30 });
  /** 글자 크기 한 줄: 대화창과 편집기를 같이 바꾼다 */
  const setFont = (n: number) => {
    setSettings({ termFontSize: n });
    editorSet({ font: n });
  };
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => setSettings({ [k]: v } as Partial<Settings>);
  const press = (key: string, run: () => void) => () => {
    run();
    setDone((d) => ({ ...d, [key]: true }));
  };

  const sections: Section[] = [
    {
      id: "look",
      name: "모양",
      items: [
        { key: "theme", title: "테마", words: "밝게 어둡게 다크", node: <Choice label="테마" value={props.theme} options={[["light", "밝게"], ["dark", "어둡게"]]} onChange={props.onTheme} /> },
        {
          key: "motion",
          title: "움직임",
          desc: "로딩 글자, 상태 점 맥박, 말풍선이 나타날 때. 끄면 CPU를 가장 덜 써요",
          words: "애니메이션 초당",
          node: <Choice label="움직임" value={motion} options={[["off", "끔"], ["light", "가볍게"], ["smooth", "부드럽게"]]} onChange={setMotion} />,
        },
        { key: "font", title: "글자 크기", desc: "대화창과 편집기", words: "폰트", node: <Stepper value={s.termFontSize} min={10} max={20} unit="px" onChange={setFont} /> },
        {
          // 사무실 묶음에 있던 것 (사무실은 2026-12-16에 뺐다): 탭 없이 켜면 빈 안내
          key: "start",
          title: "켤 때 열기",
          desc: "빈 화면 = 탭 없이 「왼쪽에서 에이전트를 골라요」",
          words: "시작",
          node: <Choice label="켤 때 열기" value={s.startTab === "git" ? "git" : "none"} options={[["none", "빈 화면"], ["git", "깃 그래프"]]} onChange={set("startTab")} />,
        },
        {
          key: "chatter",
          title: "에이전트 말풍선",
          desc: "왼쪽 에이전트가 가끔 하는 일을 혼잣말로 해요. 너무 오래 일하면 투덜대요",
          words: "말풍선 혼잣말 재미 심심",
          node: <Toggle on={s.chatter} onChange={set("chatter")} label="에이전트 말풍선" />,
        },
        {
          key: "disk",
          title: "저장공간 보이기",
          desc: "아래 상태 줄에 이 맥에 남은 저장공간 (Finder의 「사용 가능」과 같은 값). 20GB보다 적으면 주황으로 바뀌어요",
          words: "디스크 용량 남은 공간 상태 줄",
          node: <Toggle on={s.showDisk} onChange={set("showDisk")} label="저장공간 보이기" />,
        },
      ],
    },
    {
      id: "notify",
      name: "알림",
      note: "Skein 창이 뒤에 있을 때 에이전트가 부르면 알려요. 알림을 누르면 그 에이전트가 열려요",
      items: [
        {
          key: "notify",
          title: "맥 알림",
          desc: "허락을 기다리거나 일을 끝낸 에이전트. 여러 명이 몰리면 한 알림으로 묶어요. 처음 한 번 macOS가 허락을 물어요",
          words: "알림 notification 부르기 배지 dock",
          node: <Toggle on={s.notify} onChange={set("notify")} label="맥 알림" />,
        },
        {
          key: "sound",
          title: "알림 소리",
          desc: "macOS 소리 가운데 고르면 한 번 들려줘요",
          words: "소리 사운드 sound",
          node: (
            <select
              className="set-select"
              aria-label="알림 소리"
              value={s.notifySound}
              disabled={!s.notify}
              onChange={(e) => {
                setSettings({ notifySound: e.target.value });
                if (e.target.value) call("notify_sound", { name: e.target.value }).catch(() => {});
              }}
            >
              <option value="">소리 없음</option>
              {NOTIFY_SOUNDS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          ),
        },
        {
          key: "muted",
          title: "알림을 끈 프로젝트",
          desc: s.notifyMuted.length ? s.notifyMuted.join(", ") : "없어요. 에이전트 목록의 프로젝트 메뉴(…)에서 끌 수 있어요",
          words: "끄기 조용히 프로젝트",
          node: (
            <button type="button" className="set-btn" disabled={!s.notifyMuted.length} onClick={() => setSettings({ notifyMuted: [] })}>
              모두 다시 켜기
            </button>
          ),
        },
        {
          key: "badge",
          title: "Dock 숫자",
          desc: "Dock 아이콘에 나를 기다리는 에이전트 수(허락 기다림 + 안 읽음)가 늘 떠요",
          words: "배지 badge dock 숫자",
          node: <span className="set-note">늘 켜짐</span>,
        },
      ],
    },
    {
      id: "agents",
      name: "에이전트",
      items: [
        {
          key: "list",
          title: "쓸 에이전트",
          desc: "왼쪽 위 + 메뉴에 보여요. 이 맥에 설치된 것(로그인 셸에서 찾은 명령)만 켤 수 있어요",
          words: `copilot gemini cursor opencode amp droid grok qwen kimi kilo cline devin kiro antigravity hermes qoder letta pi omp mastracode maki muse 설치 목록 ${OPTION_WORDS}`,
          node: (
            <button type="button" className="set-btn" onClick={() => void loadCatalog(true, true)} disabled={catalog.loading}>
              {catalog.loading ? "찾는 중…" : "다시 찾기"}
            </button>
          ),
          below: (
            <AgentPicker
              value={s.agents ?? FIRST_AGENTS}
              onChange={(ids) => setSettings({ agents: ids })}
              expand={q.trim() !== ""}
              // Claude·Codex 줄을 누르면 그 아래에 모델·권한·추가 옵션 (찾기가 옵션에 맞으면 펴 둔다)
              detail={(id) => (id === "claude" || id === "codex" ? <AgentOptions kind={id} models={models} /> : null)}
              detailsOpen={q.trim() !== "" && OPTION_WORDS.includes(q.trim().toLowerCase())}
            />
          ),
        },
        {
          key: "custom",
          title: "직접 추가",
          desc: "목록에 없는 에이전트를 띄울 명령으로 더해요. 일함·기다림·쉼은 고른 에이전트의 규칙이나 화면이 움직이는지로 읽어요",
          words: "aider 명령 custom 등록",
          below: <CustomAgents />,
        },
        {
          key: "wheel",
          title: "대화창 휠 한 칸 줄 수",
          desc: "트랙패드·휠을 이만큼 굴리면 에이전트 화면이 한 칸 넘어가요",
          words: "스크롤",
          node: <Stepper value={s.wheelLines} min={1} max={10} unit="줄" onChange={set("wheelLines")} />,
        },
      ],
    },
    {
      id: "editor",
      name: "편집기",
      items: [
        {
          key: "etheme",
          title: "편집기 테마",
          desc: `앱이 ${dark ? "어둡게" : "밝게"}일 때 쓸 테마. 밝게·어둡게마다 따로 골라요`,
          node: (
            <select className="set-select" aria-label="편집기 테마" value={themeIds[dark ? "dark" : "light"]} onChange={(e) => pickTheme(e.target.value)}>
              {palettesFor(dark).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ),
        },
        { key: "wrap", title: "긴 줄 접기", desc: "화면보다 긴 줄을 다음 줄로 넘겨 보여요", node: <Toggle on={editor.wrap} onChange={(wrap) => editorSet({ wrap })} label="긴 줄 접기" /> },
        {
          key: "pastEnd",
          title: "끝 줄 아래로 더 스크롤",
          desc: "마지막 줄을 화면 맨 위까지 올릴 수 있게 아래에 빈 자리를 둬요 (VS Code의 scrollBeyondLastLine)",
          words: "스크롤 아래 여백 빈 줄 scroll past end beyond last line",
          node: <Toggle on={s.scrollPastEnd} onChange={set("scrollPastEnd")} label="끝 줄 아래로 더 스크롤" />,
        },
      ],
    },
    {
      id: "projects",
      name: "프로젝트",
      note: "에이전트가 일하는 저장소는 더하지 않아도 저절로 들어가요",
      items: [
        {
          key: "p-add",
          title: "프로젝트 추가",
          desc: "폴더 고르기 창에서 git 저장소나 노트 폴더(옵시디언 볼트)를 골라요 (⌘·⇧로 여러 개). GitHub에서는 내 저장소 목록이나 주소에서 받아서 더해요. 왼쪽 위 + 메뉴의 「프로젝트 추가…」와 같아요",
          words: "더하기 연결 폴더 저장소 github 깃허브 클론 clone 받기 가져오기",
          node: (
            <>
              <button type="button" className="set-btn" onClick={props.onAddProject}>
                <Plus size={13} /> 추가…
              </button>
              <button type="button" className="set-btn" onClick={props.onAddGithub}>
                <GithubMark size={13} /> GitHub에서…
              </button>
            </>
          ),
        },
        ...props.projects.map((r) => ({
          key: `p:${r}`,
          title: r.slice(r.lastIndexOf("/") + 1),
          desc: r,
          node: (
            <>
              {props.agentRoots.includes(r) && <small className="set-tag">에이전트도 일해요</small>}
              <button type="button" className="set-btn" onClick={() => props.onRemoveProject(r)} title="목록에서만 빼요. 폴더는 그대로예요">
                빼기
              </button>
            </>
          ),
        })),
      ],
    },
    {
      id: "github",
      name: "GitHub",
      note: "프로젝트 추가 → GitHub에서 가져오기가 이 계정의 저장소를 보여 줘요. 로그인은 GitHub CLI(gh)가 키체인에 맡아요",
      items: [
        ...(!ghs
          ? [{ key: "gh-wait", title: "GitHub 연결", desc: "읽는 중…" }]
          : !ghs.installed
            ? [
                {
                  key: "gh-missing",
                  title: "GitHub CLI(gh)가 없어요",
                  words: "github 깃허브 설치 brew gh 연결 연동",
                  desc: "터미널에서 brew install gh 로 깔면 여기서 GitHub에 연결할 수 있어요. 주소로 받기는 gh 없이도 돼요",
                  node: (
                    <button type="button" className="set-btn" onClick={() => void navigator.clipboard.writeText("brew install gh").then(() => setGhNote("brew install gh 를 복사했어요"))}>
                      명령 복사
                    </button>
                  ),
                },
              ]
            : [
                ...ghs.accounts.map((a) => ({
                  key: `gh:${a.user}`,
                  title: a.user,
                  words: "github 깃허브 계정 연결 연동 로그인",
                  desc: [
                    !a.ok ? "로그인이 만료됐어요. 아래 「다른 계정 추가」로 다시 로그인해 주세요" : a.active ? "지금 쓰는 계정 · 저장소 목록과 받기에 써요" : "로그인돼 있는 다른 계정",
                    a.ok && !a.scopes.includes("repo") && "비공개 저장소 권한(repo)이 없어요",
                    a.ok && !a.scopes.includes("read:org") && "조직 저장소가 안 보일 수 있어요 (read:org 없음)",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  node: a.active ? (
                    <>
                      <span className={`set-dot ${a.ok ? "good" : "bad"}`} />
                      <small className="set-tag">지금 씀</small>
                    </>
                  ) : (
                    <button type="button" className="set-btn" onClick={() => void ghRun(call("github_switch", { user: a.user }), `${a.user} 계정으로 바꿨어요`)}>
                      이 계정 쓰기
                    </button>
                  ),
                })),
                {
                  key: "gh-login",
                  title: ghs.accounts.length ? "다른 계정 추가" : "GitHub로 로그인",
                  words: "github 깃허브 계정 연결 연동 로그인 추가",
                  desc: ghNote ?? (ghs.problem || "브라우저에서 일회용 코드를 넣고 승인하면 연결돼요. Skein은 토큰을 갖지 않아요 (gh가 키체인에 둔다)"),
                  node: (
                    <button type="button" className="set-btn" disabled={ghLogin} onClick={() => (setGhNote(null), setGhLogin(true))}>
                      <GithubMark size={13} /> 로그인…
                    </button>
                  ),
                  below: ghLogin ? (
                    <GithubLogin
                      onDone={(user) => {
                        setGhLogin(false);
                        forgetRepos();
                        setGhNote(user ? `${user} 계정으로 연결했어요` : "연결했어요");
                        void gh.reload();
                      }}
                      onClose={() => setGhLogin(false)}
                    />
                  ) : undefined,
                },
                ...(ghs.accounts.length
                  ? [
                      {
                        key: "gh-git",
                        title: "git도 이 계정으로",
                        words: "github 깃허브 git 푸시 풀 credential 인증 setup-git",
                        desc: ghs.git
                          ? "이 맥의 git이 GitHub에 푸시·풀할 때 gh 계정을 써요 (gh auth setup-git). 끄면 그 설정만 걷어요"
                          : "켜면 이 맥의 git이 GitHub에 푸시·풀할 때 gh 계정을 써요 (gh auth setup-git, ~/.gitconfig에 적혀요). 꺼 두면 지금처럼 키체인 로그인을 써요",
                        node: (
                          <Toggle
                            on={ghs.git}
                            onChange={(on) => void ghRun(call("github_git", { on }), on ? "git도 gh 계정을 써요" : "git 설정을 되돌렸어요")}
                            label="git도 이 계정으로"
                          />
                        ),
                      },
                    ]
                  : []),
              ]),
      ],
    },
    {
      id: "phone",
      name: "폰 연결",
      note: "폰 앱에서 에이전트를 보고, 글을 보내고, 허락해요. 같은 Wi-Fi면 맥에 바로, 밖에서는 중계 서버를 거쳐요",
      items: [
        {
          key: "mobile-on",
          title: "폰 연결 켜기",
          words: "모바일 아이폰 안드로이드 원격",
          desc: !ms
            ? "읽는 중…"
            : ms.on
              ? `${ms.mac} · ${ms.addrs[0] ?? "주소 없음"}:${ms.port}에서 기다려요. 등록한 폰만 붙어요 (Skein이 켜져 있을 때만)`
              : (ms.error ?? "켜면 이 맥이 같은 네트워크에 포트를 하나 열어요. 등록한 폰만 붙을 수 있어요"),
          node: <Toggle on={!!ms?.on} onChange={(on) => void mobile.set(on)} label="폰 연결 켜기" />,
        },
        {
          key: "mobile-pair",
          title: "폰 등록하기",
          words: "QR 큐알 페어링",
          desc: "QR을 띄워 폰의 Skein 앱으로 찍어요. 폰은 한 대만 등록돼요: 새 폰을 등록하면 전에 등록한 폰은 지워져요",
          node: (
            <button type="button" className="set-btn" disabled={qrFrom !== null} onClick={() => setQrFrom(ms?.phones.length ?? 0)}>
              QR 띄우기
            </button>
          ),
          below:
            qrFrom !== null ? <PairQR onClose={() => setQrFrom(null)} replaces={ms?.phones[0]?.name} anywhere={!!ms?.relay.on} /> : undefined,
        },
        {
          key: "mobile-relay",
          title: "밖에서도 연결",
          words: "중계 릴레이 relay LTE 외부 원격 밖 cloudflare 서버 주소",
          desc: ms ? relayText(ms) : "읽는 중…",
          node: (
            <>
              {ms?.relay.up && <span className="set-dot good" />}
              <Toggle on={!!ms?.relay.on} onChange={(on) => void mobile.relay(on ? null : "")} label="밖에서도 연결" />
            </>
          ),
          below: ms?.relay.on ? <RelayAddress st={ms} onSave={mobile.relay} /> : undefined,
        },
        ...(ms?.phones ?? []).map((p) => ({
          key: `ph:${p.id}`,
          title: p.name,
          desc: p.online
            ? `지금 ${p.relayed ? "중계로 " : ""}연결됨${p.viewing ? " · 에이전트 화면을 보는 중" : ""}`
            : `마지막 연결 ${ago(p.last)} · 등록 ${ago(p.added)}`,
          node: (
            <>
              {p.online && <span className="set-dot good" />}
              <button type="button" className="set-btn" onClick={() => void mobile.forget(p.id)} title="이 폰을 지워요. 다시 쓰려면 QR을 새로 찍어야 해요">
                지우기
              </button>
            </>
          ),
        })),
      ],
    },
    {
      id: "keys",
      name: "단축키",
      note: "키를 누르고 새 키를 누르면 바뀌어요 · Esc 그만두기 · ⌫ 없애기",
      items: [
        ...SHORTCUTS.map((sc) => {
          const now = keyOf(sc.id);
          const changed = now !== sc.def;
          const note = keyNote?.id === sc.id ? keyNote.text : null;
          return {
            key: `k:${sc.id}`,
            title: sc.title,
            desc: [sc.where, changed && `처음 ${label(sc.def)}`, note].filter(Boolean).join(" · ") || undefined,
            words: `${label(now)} ${label(sc.def)} ${sc.where ?? ""} 키`,
            node: (
              <>
                {changed && (
                  <button
                    type="button"
                    className="set-btn"
                    title={`처음 키(${label(sc.def)})로`}
                    onClick={() => {
                      const moved = resetKey(sc.id);
                      setKeyNote(moved ? { id: sc.id, text: `「${moved}」에서 쓰던 키라 그쪽은 비웠어요` } : null);
                    }}
                  >
                    처음으로
                  </button>
                )}
                <KeyInput sc={sc} onNote={(id, text) => setKeyNote(text ? { id, text } : null)} />
              </>
            ),
          };
        }),
        { key: "k:click", title: "대화창·터미널의 링크 · 파일 열기", desc: "바꿀 수 없어요", words: "⌘ 클릭", node: <kbd className="set-kbd">⌘ + 클릭</kbd> },
        {
          key: "k:alt",
          title: "N번째 에이전트 열기",
          desc: "에이전트 목록 차례 (위에서부터 1~9) · 바꿀 수 없어요",
          words: "옵션 숫자 에이전트 이동 alt option",
          node: <kbd className="set-kbd">⌥1 … ⌥9</kbd>,
        },
        {
          key: "k:reset",
          title: "모든 단축키",
          desc: Object.keys(s.keys).length ? `바꾼 것 ${Object.keys(s.keys).length}개` : "처음 그대로예요",
          words: "초기화 되돌리기",
          node: (
            <button
              type="button"
              className="set-btn"
              disabled={!Object.keys(s.keys).length}
              onClick={() => {
                resetAllKeys();
                setKeyNote(null);
              }}
            >
              처음으로
            </button>
          ),
        },
      ],
    },
    {
      // 실험실 (2026-12-16 「실험기능으로 좀 넣어두자 설정에 실험실이라는 걸 넣어두고 on/off」): 써 보는 중인 기능. 처음엔 다 꺼짐
      id: "lab",
      name: "실험실",
      note: "써 보는 중인 기능이에요. 바뀌거나 빠질 수 있어요",
      items: [
        {
          key: "lab-chat",
          title: "채팅 보기",
          words: "채팅 말풍선 대화 메신저 실험",
          desc: "Claude 에이전트를 채팅처럼 읽어요. 끄면 터미널. 허락·고르는 창은 터미널에서 답해요",
          node: <Toggle on={s.labChat} onChange={(labChat) => setSettings({ labChat })} label="채팅 보기" />,
        },
        {
          key: "lab-ledger",
          title: "일 장부",
          words: "일 장부 배포 잊은 일 커밋 올림 개발계 운영 실험",
          desc: "에이전트로 한 일이 운영까지 나갔는지 봐요. 켜면 왼쪽 위 로고 줄에 장부 단추가 생기고, 10분마다 저장소를 다시 봐요",
          node: <Toggle on={s.labLedger} onChange={(labLedger) => setSettings({ labLedger })} label="일 장부" />,
        },
      ],
    },
    {
      id: "reset",
      name: "초기화",
      items: [
        {
          key: "order",
          title: "목록 순서",
          desc: done.order ? "처음 순서(프로젝트 이름, 띄운 순서)로 되돌렸어요" : "끌어서 바꾼 에이전트 목록 순서를 지워요",
          node: (
            <button type="button" className="set-btn" onClick={press("order", props.onResetOrder)}>
              처음으로
            </button>
          ),
        },
        {
          key: "sizes",
          title: "칸 크기",
          desc: done.sizes ? "옆 패널, 깃 그래프, 비교 칸, 미리보기 크기를 되돌렸어요" : "끌어서 바꾼 칸 너비·높이를 지워요",
          node: (
            <button type="button" className="set-btn" onClick={press("sizes", resetSizes)}>
              처음으로
            </button>
          ),
        },
      ],
    },
  ];
  // 예전에 고른 묶음이 없어졌으면 (예전 herdr 묶음) 첫 묶음으로
  const current = sections.some((x) => x.id === sel) ? sel : sections[0].id;

  const needle = q.trim().toLowerCase();
  const hit = (it: Item) => `${it.title} ${it.desc ?? ""} ${it.words ?? ""}`.toLowerCase().includes(needle);
  const shown = needle
    ? sections.map((sec) => ({ ...sec, items: sec.items.filter(hit) })).filter((sec) => sec.items.length)
    : sections.filter((sec) => sec.id === current);

  return (
    <div className="set-view">
      <div className="set-inner">
        {/* Skein 글자 로고: 아이콘 + SKEIN + 꼰 실 밑줄 (캔버스 6-3, 그림은 scripts/make-wordmark.py) */}
        <div className="set-brand">
          <img className="set-brand-icon" src={props.theme === "dark" ? logoDarkUrl : logoUrl} alt="" aria-hidden="true" />
          <img className="set-brand-word" src={props.theme === "dark" ? wordmarkDarkUrl : wordmarkUrl} alt="Skein" />
        </div>
        <header className="set-head">
          <h1>설정</h1>
          <label className="set-search">
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="설정 찾기 (예: 글자)" aria-label="설정 찾기" spellCheck={false} />
          </label>
        </header>
        <div className="set-body">
          <nav className="set-nav" aria-label="설정 묶음">
            {sections.map((sec) => {
              const on = !needle && sec.id === current;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={on ? "on" : ""}
                  aria-current={on ? "page" : undefined}
                  onClick={() => {
                    setSel(sec.id);
                    setQ("");
                  }}
                >
                  <SectionIcon id={sec.id} />
                  {sec.name}
                </button>
              );
            })}
          </nav>
          <main className="set-main">
            {shown.length === 0 && <p className="set-empty">맞는 설정이 없어요</p>}
            {shown.map((sec) => (
              <section key={sec.id} className="set-sec">
                <div className="set-sec-head">
                  <span className="set-sec-icon">
                    <SectionIcon id={sec.id} />
                  </span>
                  <h2>{sec.name}</h2>
                  {sec.note && <small>{sec.note}</small>}
                </div>
                {sec.items.map((it) => (
                  <Row key={it.key} title={it.title} desc={it.desc} below={it.below}>
                    {it.node}
                  </Row>
                ))}
              </section>
            ))}
            {!needle && sel === "projects" && props.projects.length === 0 && (
              <p className="set-empty">
                <Folder size={15} /> 더한 프로젝트가 없어요
              </p>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

/** 새 Claude·Codex에 더 붙일 옵션과 실제로 칠 명령 */
/** 쓸 에이전트 목록에서 Claude·Codex 줄을 펴면 보이는 옵션: 모델, 추론 강도, 권한 건너뛰기, 추가 옵션, 실제로 칠 명령 */
function AgentOptions({ kind, models }: { kind: "claude" | "codex"; models: AgentModels | null }) {
  const s = useSettings();
  const claude = kind === "claude";
  /** 모델에서 「직접 입력…」을 골랐다 */
  const [typing, setTyping] = useState(false);
  return (
    <>
      <div className="set-launch-row">
        <span>모델</span>
        <ModelSelect kind={kind} info={models} typing={typing} onType={setTyping} />
      </div>
      {typing && <ModelInput kind={kind} onDone={() => setTyping(false)} />}
      <div className="set-launch-row">
        <span>추론 강도</span>
        <EffortSelect kind={kind} info={models} />
      </div>
      <div className="set-launch-row" title={`새로 켤 때 ${BYPASS_FLAG[kind]}`}>
        <span>{claude ? "권한 확인 건너뛰기" : "승인·샌드박스 건너뛰기"}</span>
        <Toggle
          on={claude ? s.claudeBypass : s.codexBypass}
          onChange={(v) => setSettings(claude ? { claudeBypass: v } : { codexBypass: v })}
          label={claude ? "Claude 권한 확인 건너뛰기" : "Codex 승인·샌드박스 건너뛰기"}
        />
      </div>
      <LaunchExtra kind={kind} />
    </>
  );
}

function LaunchExtra({ kind }: { kind: "claude" | "codex" }) {
  const s = useSettings();
  const claude = kind === "claude";
  const extra = claude ? s.claudeArgs : s.codexArgs;
  const [draft, setDraft] = useState(extra);
  const command = [kind, ...launchArgs(kind, s)].join(" ");
  const save = () => {
    if (draft !== extra) setSettings(claude ? { claudeArgs: draft.trim() } : { codexArgs: draft.trim() });
  };
  return (
    <>
      <label className="set-launch-row">
        <span>추가 옵션</span>
        <input
          className="set-input"
          value={draft}
          spellCheck={false}
          placeholder={claude ? "--add-dir ../shared" : "-s workspace-write -a on-request"}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.currentTarget.blur(), save())}
        />
      </label>
      <code className="set-cmd" title="+ 로 새로 켤 때 실제로 치는 명령. 깨우기는 처음 켤 때의 옵션(모델도)을 그대로 써요">
        $ {command}
      </code>
    </>
  );
}
