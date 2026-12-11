// 깃 그래프 안의 비교 칸: 바뀐 파일을 누르면 그 커밋 전과 후 (커밋 안 한 변경이면 HEAD와 지금 파일)를 나란히 또는 한 칸으로 보여 준다.
// 편집기 테마와 같은 색, 같은 문법 색칠. 바뀌지 않은 긴 부분은 접어 두고, ↑↓로 바뀐 곳 사이를 오간다. 읽기만 한다.
// 그림은 글 대신 전 | 후 그림을 나란히 (ImageDiff.tsx).
import { useEffect, useRef, useState } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { getChunks, MergeView, unifiedMergeView } from "@codemirror/merge";
import { Loading } from "../agents";
import { call } from "../bridge";
import { FileTypeIcon } from "../fileIcons";
import { ArrowDown, ArrowUp, Close, Code, Columns, Diff, Eye, FileIcon, Picture } from "../icons";
import { hint, hit } from "../shortcuts";
import type { Changed, Opened } from "../types";
import { fontTheme } from "./extensions";
import ImageDiff from "./ImageDiff";
import { imageType, previewKind } from "./Preview";
import { languageFor } from "./languages";
import { palette, savedThemeId, themeExtension } from "./themes";

type Props = {
  root: string;
  file: Changed;
  /** 커밋을 보는 중이면 그 커밋 (첫 부모와 비교), 없으면 커밋 안 한 변경 (HEAD와 비교) */
  sha: string | null;
  appDark: boolean;
  onClose: () => void;
  /** 편집기 탭으로 열기 (전처럼) */
  onOpen: () => void;
};

type Texts = { before: string | null; after: string | null };

/** 바뀐 곳은 밑줄·옆줄 없이 바탕색만 (지운 쪽 빨강, 새 쪽 초록, 바뀐 글자는 진하게). GitHub·VS Code 비교 화면처럼. */
function diffColors(dark: boolean): Extension {
  const del = dark ? "rgba(248, 81, 73, 0.16)" : "#ffebe9";
  const delText = dark ? "rgba(248, 81, 73, 0.42)" : "#ffc2bd";
  const add = dark ? "rgba(46, 160, 67, 0.16)" : "#e6ffec";
  const addText = dark ? "rgba(46, 160, 67, 0.45)" : "#acf2bd";
  const plain = { textDecoration: "none !important" };
  return EditorView.theme({
    "&.cm-merge-a .cm-changedLine, .cm-deletedChunk": { backgroundColor: `${del} !important` },
    "&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine": { backgroundColor: `${add} !important` },
    "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": { background: `${delText} !important`, borderRadius: "2px" },
    "&.cm-merge-b .cm-changedText, .cm-inlineChangedLine .cm-changedText": { background: `${addText} !important`, borderRadius: "2px" },
    ".cm-insertedLine, .cm-deletedLine, .cm-deletedLine del, ins, del": plain,
    ".cm-collapsedLines": { background: "transparent !important", opacity: 0.75, fontSize: "12px" },
  });
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 다음에 열 때 기본값일 뿐
  }
}

/** 비교할 두 글: 커밋이면 부모와 그 커밋, 아니면 HEAD와 작업 폴더. 없는 쪽(새 파일, 지운 파일)은 null. */
async function readTexts(root: string, file: Changed, sha: string | null): Promise<Texts> {
  const oldPath = file.old_path ?? file.path;
  if (sha) {
    const [before, after] = await Promise.all([
      file.status === "A" ? null : call<string | null>("file_at", { root, rev: `${sha}^`, path: oldPath }).catch(() => null),
      file.status === "D" ? null : call<string | null>("file_at", { root, rev: sha, path: file.path }),
    ]);
    return { before, after };
  }
  const [before, after] = await Promise.all([
    file.untracked || file.status === "A" ? null : call<string | null>("head_text", { root, path: oldPath }).catch(() => null),
    file.status === "D" ? null : call<Opened>("read_file", { root, path: file.path }).then((o) => o.text),
  ]);
  return { before, after };
}

export default function GitDiff(props: Props) {
  const { root, file, sha, appDark } = props;
  const host = useRef<HTMLDivElement>(null);
  const [texts, setTexts] = useState<Texts | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 나란히(왼쪽 전, 오른쪽 후) 또는 한 칸(지운 줄과 새 줄을 위아래로) */
  const [side, setSide] = useState<boolean>(() => load("ggl.diffSide", true));
  /** 바뀌지 않은 긴 부분을 접는다 */
  const [fold, setFold] = useState<boolean>(() => load("ggl.diffFold", true));
  const [chunks, setChunks] = useState(0);
  /** 새 파일·지운 파일은 한쪽이 비어서 나란히 볼 게 없다: 한 칸으로 */
  const oneSided = !!texts && (texts.before === null || texts.after === null);
  const sideBySide = side && !oneSided;
  /** ↑↓가 움직일 편집기 (나란히면 오른쪽)와 스크롤하는 칸, 지금 보는 바뀐 곳 */
  const target = useRef<EditorView | null>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const at = useRef(-1);
  /** SVG는 처음엔 그림으로, 단추로 글(코드) 비교와 오간다 (2026-12-11 「svg가 gitgraph에서 안보인다」: 글 비교만 있었다) */
  const svg = previewKind(file.path) === "svg";
  const [svgPic, setSvgPic] = useState<boolean>(() => load("ggl.svgDiffPicture", true));
  /** 그림이면 글을 읽지 않고 ImageDiff가 두 쪽 그림을 읽는다 */
  const pic = !!imageType(file.path) || (svg && svgPic);

  useEffect(() => {
    let alive = true;
    setTexts(null);
    setError(null);
    if (pic) return;
    readTexts(root, file, sha)
      .then((t) => alive && setTexts(t))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [root, file.path, file.status, sha, pic]);

  // 편집기를 만든다 (글, 보기, 테마가 바뀌면 새로)
  useEffect(() => {
    const el = host.current;
    if (!el || !texts) return;
    let destroyed = false;
    let destroy = () => {};
    const pal = palette(savedThemeId(appDark), appDark);
    const font = load("ggl.fontSize", 13);
    const lang = languageFor(file.path, texts.after ?? texts.before ?? "");
    (lang ? lang.load().catch(() => []) : Promise.resolve([] as Extension)).then((language) => {
      if (destroyed) return;
      const common: Extension = [
        lineNumbers(),
        language,
        themeExtension(pal),
        fontTheme(font),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        diffColors(pal.dark),
        // 접힌 부분의 말 (누르면 펼친다)
        EditorState.phrases.of({ "$ unchanged lines": "안 바뀐 $줄 (눌러서 펼치기)", "$ more lines": "$줄 더" }),
      ];
      const collapse = fold ? { margin: 3, minSize: 6 } : undefined;
      const before = texts.before ?? "";
      const after = texts.after ?? "";
      if (sideBySide) {
        const mv = new MergeView({
          a: { doc: before, extensions: common },
          b: { doc: after, extensions: common },
          parent: el,
          gutter: false,
          highlightChanges: true,
          collapseUnchanged: collapse,
        });
        target.current = mv.b;
        scroller.current = mv.dom;
        setChunks(mv.chunks.length);
        destroy = () => mv.destroy();
      } else {
        const view = new EditorView({
          parent: el,
          state: EditorState.create({
            doc: after,
            extensions: [common, unifiedMergeView({ original: before, mergeControls: false, gutter: false, highlightChanges: !oneSided, collapseUnchanged: collapse })],
          }),
        });
        target.current = view;
        scroller.current = view.scrollDOM;
        setChunks(getChunks(view.state)?.chunks.length ?? 0);
        destroy = () => view.destroy();
      }
      // 처음 바뀐 곳으로 (줄 높이를 잰 뒤에)
      at.current = -1;
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => go(1)));
    });
    return () => {
      destroyed = true;
      target.current = null;
      destroy();
      el.replaceChildren();
    };
  }, [texts, sideBySide, fold, appDark]);

  /** 다음(이전) 바뀐 곳으로. 비교 칸 안만 스크롤한다 (편집기의 scrollIntoView는 바깥 화면까지 밀어 올린다). */
  const go = (dir: 1 | -1) => {
    const v = target.current;
    const box = scroller.current;
    const list = v ? (getChunks(v.state)?.chunks ?? []) : [];
    if (!v || !box || list.length === 0) return;
    at.current = (at.current + dir + list.length) % list.length;
    const pos = Math.min(list[at.current].fromB, v.state.doc.length);
    v.dispatch({ selection: { anchor: pos } });
    v.requestMeasure({
      read: () => v.lineBlockAt(pos).top + v.documentTop - box.getBoundingClientRect().top + box.scrollTop,
      write: (y) => box.scrollTo({ top: Math.max(0, y - 48) }),
    });
  };

  const slash = file.path.lastIndexOf("/");
  const st = file.untracked ? "N" : file.status;
  const oldPath = file.old_path ?? file.path;
  const what = pic
    ? file.untracked || file.status === "A"
      ? "새 그림"
      : file.status === "D"
        ? "지운 그림"
        : file.old_path
          ? `이름 바뀜: ${file.old_path} →`
          : sha
            ? "이 커밋 전 ↔ 후"
            : "HEAD ↔ 지금 파일"
    : texts && texts.before === null && texts.after !== null
      ? "새 파일"
      : texts && texts.after === null && texts.before !== null
        ? "지운 파일"
        : file.old_path
          ? `이름 바뀜: ${file.old_path} →`
          : sha
            ? "이 커밋 전 ↔ 후"
            : "HEAD ↔ 지금 파일";

  return (
    <section
      className="gd"
      aria-label={`${file.path} 비교`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") props.onClose();
        else if (hit(e.nativeEvent, "diffNext")) go(1);
        else if (hit(e.nativeEvent, "diffPrev")) go(-1);
        else return;
        e.preventDefault();
      }}
    >
      <header className="gd-head">
        <span className={`st st-${st}`}>{st}</span>
        <FileTypeIcon path={file.path} />
        <span className="gd-name" title={file.path}>
          <b>{file.path.slice(slash + 1)}</b>
          <span>{slash >= 0 ? file.path.slice(0, slash) : ""}</span>
        </span>
        <span className="gd-what">{what}</span>
        <span className="chg-n">
          {file.added != null && <span className="plus">+{file.added}</span>}
          {file.removed != null && file.removed > 0 && <span className="minus">−{file.removed}</span>}
        </span>
        <span className="grow" />
        {!pic && chunks > 0 && <span className="gd-count">{chunks}곳 바뀜</span>}
        {svg && (
          <button
            type="button"
            className="ib"
            onClick={() => {
              setSvgPic(!svgPic);
              store("ggl.svgDiffPicture", !svgPic);
            }}
            title={svgPic ? "글(코드)로 비교" : "그림으로 비교"}
            aria-label={svgPic ? "글로 비교" : "그림으로 비교"}
          >
            {svgPic ? <Code size={15} /> : <Picture size={15} />}
          </button>
        )}
        {!pic && (
          <>
        <button type="button" className="ib" onClick={() => go(-1)} disabled={!chunks} title={`이전 바뀐 곳${hint("diffPrev")}`} aria-label="이전 바뀐 곳">
          <ArrowUp size={15} />
        </button>
        <button type="button" className="ib" onClick={() => go(1)} disabled={!chunks} title={`다음 바뀐 곳${hint("diffNext")}`} aria-label="다음 바뀐 곳">
          <ArrowDown size={15} />
        </button>
        <button
          type="button"
          className={`ib toggle${fold ? " on" : ""}`}
          onClick={() => {
            setFold(!fold);
            store("ggl.diffFold", !fold);
          }}
          title={fold ? "바뀌지 않은 부분도 다 보기" : "바뀐 곳 둘레만 보기 (안 바뀐 긴 부분 접기)"}
          aria-label="안 바뀐 부분 접기"
          aria-pressed={fold}
        >
          <Eye size={15} />
        </button>
        <button
          type="button"
          className="ib"
          disabled={oneSided}
          onClick={() => {
            setSide(!side);
            store("ggl.diffSide", !side);
          }}
          title={side ? "한 칸으로 보기 (지운 줄과 새 줄을 위아래로)" : "나란히 보기 (왼쪽 전, 오른쪽 후)"}
          aria-label={side ? "한 칸으로 보기" : "나란히 보기"}
        >
          {side ? <Diff size={15} /> : <Columns size={15} />}
        </button>
          </>
        )}
        <button type="button" className="ib" onClick={props.onOpen} title="편집기 탭으로 열기" aria-label="편집기 탭으로 열기">
          <FileIcon size={15} />
        </button>
        <button type="button" className="ib" onClick={props.onClose} title="비교 닫기 (Esc)" aria-label="비교 닫기">
          <Close size={15} />
        </button>
      </header>
      {sideBySide && !pic && (
        <div className="gd-sides" aria-hidden="true">
          <span>{sha ? "이 커밋 전" : "HEAD (마지막 커밋)"}</span>
          <span>{sha ? "이 커밋 후" : "지금 파일"}</span>
        </div>
      )}
      <div className="gd-body">
        {pic ? (
          <div className="gd-view">
            <ImageDiff
              root={root}
              before={
                (sha ? file.status === "A" : file.untracked || file.status === "A") ? null : { rev: sha ? `${sha}^` : "HEAD", path: oldPath }
              }
              after={file.status === "D" ? null : { rev: sha ?? "", path: file.path }}
              labels={sha ? ["이 커밋 전", "이 커밋 후"] : ["HEAD (마지막 커밋)", "지금 파일"]}
            />
          </div>
        ) : error ? (
          <p className="gd-note">
            비교할 수 없어요: {error}
            <button type="button" className="pill" onClick={props.onOpen}>
              편집기 탭으로 열기
            </button>
          </p>
        ) : !texts ? (
          <p className="gd-note">
            <Loading text="두 쪽 내용을 읽는 중…" />
          </p>
        ) : null}
        <div className={`gd-view${sideBySide ? " side" : ""}`} ref={host} hidden={pic || !texts || !!error} />
      </div>
    </section>
  );
}
