// 마크다운·SVG 미리보기. 마크다운은 marked로 HTML을 만들고 DOMPurify로 스크립트·이벤트 속성을 걷어 낸 뒤 그린다
// (저장소의 README가 앱 안에서 명령을 부르지 못하게). 맨 위 블록마다 원본 줄(data-line)을 달아서
// 나란히 볼 때 편집기 스크롤을 따라간다. 코드 블록은 편집기와 같은 문법 색, 저장소 안 그림은 read_bytes로 읽고,
// 링크는 #제목이면 그 자리로, 저장소 안 파일이면 편집기로, 웹 주소면 기본 브라우저로 연다.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import ZoomImage, { type Zoom } from "./ZoomImage";
import { Marked, Renderer, type Token, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { highlightCode } from "@lezer/highlight";
import { StyleModule } from "style-mod";
import { call } from "../bridge";
import { parserFor } from "./languages";
import { highlightStyle, type Palette } from "./themes";
import { noteFiles, resolveNote } from "./notes";

export type PreviewHandle = {
  /** 편집기 맨 위에 보이는 줄 (0부터, 소수면 그 줄 안의 위치) */
  syncTo: (line: number, atEnd: boolean) => void;
};

type Props = {
  kind: "markdown" | "svg";
  text: string;
  root: string;
  path: string;
  pal: Palette;
  /** 저장소 안 다른 파일 링크를 눌렀다 */
  onOpen: (path: string) => void;
  onError: (message: string) => void;
  /** SVG 배율 (그림 탭과 같은 확대·축소, 편집기 탭이 탭마다 쥔다) */
  zoom?: Zoom;
  onZoom?: (z: Zoom) => void;
  onScale?: (s: number) => void;
};

/** SVG 글에서 원래 크기: width·height(px나 단위 없는 수), 하나만 있으면 viewBox 비율로, 없으면 viewBox. 모르면 null */
export function svgSize(text: string): [number, number] | null {
  const tag = text.match(/<svg\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const attr = (name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];
  const px = (v?: string) => (v && /^\s*[\d.]+\s*(px)?\s*$/i.test(v) ? parseFloat(v) || null : null);
  const vb = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const vw = vb?.length === 4 && vb[2] > 0 ? vb[2] : null;
  const vh = vb?.length === 4 && vb[3] > 0 ? vb[3] : null;
  const w = px(attr("width"));
  const h = px(attr("height"));
  if (w && h) return [w, h];
  if (w && vw && vh) return [w, (w * vh) / vw];
  if (h && vw && vh) return [(h * vw) / vh, h];
  if (vw && vh) return [vw, vh];
  return null;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

/** 편집기가 그림으로 보여 주는 파일 */
export function imageType(path: string): string | null {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return ext === "svg" ? null : (MIME[ext] ?? null);
}

/** 미리보기가 있는 파일 */
export function previewKind(path: string): "markdown" | "svg" | null {
  if (/\.(md|markdown|mdx)$/i.test(path)) return "markdown";
  if (/\.svg$/i.test(path)) return "svg";
  return null;
}

export type Picture = { url: string; bytes: number };

/** 저장소 안 그림을 Blob 주소로 (같은 그림은 한 번만 읽는다) */
const blobs = new Map<string, Promise<Picture>>();
export function picture(root: string, path: string): Promise<Picture> {
  const key = `${root}/${path}`;
  let got = blobs.get(key);
  if (!got) {
    const type = MIME[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
    got = call<ArrayBuffer>("read_bytes", { root, path }).then((b) => ({
      url: URL.createObjectURL(new Blob([b], { type })),
      bytes: b.byteLength,
    }));
    blobs.set(key, got);
    got.catch(() => blobs.delete(key));
  }
  return got;
}

/** 파일이 바뀌었거나 탭을 닫았다: 다음에 다시 읽는다 */
export function forgetPicture(root: string, path: string) {
  const key = `${root}/${path}`;
  blobs.get(key)?.then((p) => URL.revokeObjectURL(p.url)).catch(() => {});
  blobs.delete(key);
}

/** 깨진 %가 있어도 멈추지 않게 */
function decode(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** `from` 파일 옆의 상대 경로 → 저장소 안 경로. 저장소 밖으로 나가면 없음. */
function resolveIn(from: string, rel: string): string | null {
  const parts = rel.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const p of rel.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(p);
  }
  return parts.length ? parts.join("/") : null;
}

const hasScheme = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

/** GitHub처럼 제목에 붙는 id (한글은 그대로, 같은 제목이면 -1, -2) */
function slugger() {
  const seen = new Map<string, number>();
  return (html: string) => {
    const text = html.replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY_OF[c]);
const ENTITY_OF: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** 제목 글 → 그 제목의 id (`slugger`와 같은 규칙, 같은 이름 번호는 빼고) */
const slugOf = (text: string) =>
  text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/** `대상#제목|보일 글` → 나눈 것 */
function wikiParts(inner: string) {
  const bar = inner.indexOf("|");
  const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
  const alias = bar < 0 ? "" : inner.slice(bar + 1).trim();
  const hash = target.indexOf("#");
  return { file: hash < 0 ? target : target.slice(0, hash).trim(), head: hash < 0 ? "" : target.slice(hash + 1).trim(), alias };
}

/**
 * 옵시디언 노트 문법 (2026-12-17 「옵시디언을 여기서 내가 편집」). 링크·그림은 이름만 `data-note`·`data-wiki`에 두고,
 * 그린 뒤에 프로젝트 파일 목록에서 찾는다 (Preview의 effect, `notes.ts`의 `resolveNote`).
 * `[[노트]]` `[[노트#제목|글]]` `[[#제목]]` · `![[그림.png|300]]` · `![[노트]]`(끼워 넣기 대신 링크) · `==칠한 글==`
 */
const obsidianSyntax = {
  extensions: [
    {
      name: "wikiEmbed",
      level: "inline" as const,
      start: (src: string) => (src.indexOf("![[") < 0 ? undefined : src.indexOf("![[")),
      tokenizer(src: string) {
        const m = /^!\[\[([^\]\n]+?)\]\]/.exec(src);
        if (m) return { type: "wikiEmbed", raw: m[0], inner: m[1] };
      },
      renderer(t: Tokens.Generic) {
        const { file, head, alias } = wikiParts(t.inner);
        if (PICTURE.test(file)) {
          const size = /^(\d+)(?:x(\d+))?$/.exec(alias);
          const dims = size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ""}` : "";
          return `<img data-wiki="${esc(file)}" alt="${esc(size || !alias ? file : alias)}"${dims}>`;
        }
        const label = alias || (head ? `${file} › ${head}` : file);
        return `<a class="md-wiki md-embed" href="#" data-note="${esc(file)}" data-head="${esc(head)}">${esc(label)}</a>`;
      },
    },
    {
      name: "wikiLink",
      level: "inline" as const,
      start: (src: string) => (src.indexOf("[[") < 0 ? undefined : src.indexOf("[[")),
      tokenizer(src: string) {
        const m = /^\[\[([^\]\n]+?)\]\]/.exec(src);
        if (m) return { type: "wikiLink", raw: m[0], inner: m[1] };
      },
      renderer(t: Tokens.Generic) {
        const { file, head, alias } = wikiParts(t.inner);
        const label = alias || (file && head ? `${file} › ${head}` : file || head);
        return `<a class="md-wiki" href="#" data-note="${esc(file)}" data-head="${esc(head)}">${esc(label)}</a>`;
      },
    },
    {
      name: "highlight",
      level: "inline" as const,
      start: (src: string) => (src.indexOf("==") < 0 ? undefined : src.indexOf("==")),
      tokenizer(this: { lexer: { inlineTokens: (s: string) => Token[] } }, src: string) {
        const m = /^==(?=\S)([^\n]*?\S)==/.exec(src);
        if (m) return { type: "highlight", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
      },
      renderer(this: { parser: { parseInline: (t: Token[]) => string } }, t: Tokens.Generic) {
        return `<mark>${this.parser.parseInline(t.tokens ?? [])}</mark>`;
      },
    },
  ],
};

/** 콜아웃 종류 → 색 묶음 (옵시디언 기본 종류와 별명) */
const CALLOUT: Record<string, string> = {
  note: "blue", info: "blue", todo: "blue", abstract: "cyan", summary: "cyan", tldr: "cyan",
  tip: "cyan", hint: "cyan", important: "cyan", success: "green", check: "green", done: "green",
  question: "yellow", help: "yellow", faq: "yellow", warning: "orange", caution: "orange", attention: "orange",
  failure: "red", fail: "red", missing: "red", danger: "red", error: "red", bug: "red",
  example: "purple", quote: "gray", cite: "gray",
};

/** `%%주석%%`을 뺀다 (줄 수는 그대로, 코드 블록 안은 둔다) */
function dropComments(text: string): string {
  if (!text.includes("%%")) return text;
  const fence = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\S\n]*$/gm;
  let out = "";
  let at = 0;
  const strip = (s: string) => s.replace(/%%[\s\S]*?%%/g, (c) => c.replace(/[^\n]/g, ""));
  for (const m of text.matchAll(fence)) {
    out += strip(text.slice(at, m.index)) + m[0];
    at = m.index! + m[0].length;
  }
  return out + strip(text.slice(at));
}

/** 앞머리(--- … ---) → 속성 표 (옵시디언 「속성」처럼: 이름 | 값, 목록 값은 쉼표로) */
function properties(yaml: string): string {
  const rows: [string, string[]][] = [];
  for (const line of yaml.split(/\r?\n/)) {
    const kv = /^([^\s:#-][^:]*):[ \t]*(.*)$/.exec(line);
    if (kv) {
      const v = kv[2].trim();
      const list = /^\[(.*)\]$/.exec(v);
      rows.push([kv[1].trim(), list ? list[1].split(",").map((x) => x.trim()).filter(Boolean) : v ? [v] : []]);
      continue;
    }
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && rows.length) rows[rows.length - 1][1].push(item[1].trim());
  }
  if (!rows.length) return "";
  const unquote = (v: string) => v.replace(/^(["'])(.*)\1$/, "$2");
  const body = rows
    .map(([k, vs]) => `<div class="md-prop"><span>${esc(k)}</span><span>${esc(vs.map(unquote).join(", ")) || "—"}</span></div>`)
    .join("");
  return `<div class="md-props" data-line="0">${body}</div>\n`;
}

/** 맨 위 블록에 원본 줄 번호를 달아 HTML로 */
function render(text: string): string {
  // 앞머리(--- … ---)는 빈 줄로 바꿔서 줄 번호는 그대로 두고, 화면에는 속성 표로
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  const props = front ? properties(front[1]) : "";
  if (front) text = front[0].replace(/[^\n]/g, "") + text.slice(front[0].length);
  text = dropComments(text);
  const md = new Marked({ gfm: true });
  md.use(obsidianSyntax);
  const lineOf = new Map<Token, number>();
  const slug = slugger();
  const base = new Renderer();
  const mark = (html: string, t: Token) => {
    const line = lineOf.get(t);
    return line === undefined ? html : html.replace(/^<([a-z][a-z0-9]*)/, `<$1 data-line="${line}"`);
  };
  md.use({
    renderer: {
      heading(t: Tokens.Heading) {
        const inner = this.parser.parseInline(t.tokens);
        return mark(`<h${t.depth} id="${slug(inner)}">${inner}</h${t.depth}>\n`, t);
      },
      paragraph(t: Tokens.Paragraph) {
        return mark(base.paragraph.call(this, t), t);
      },
      code(t: Tokens.Code) {
        return mark(base.code.call(this, t), t);
      },
      blockquote(t: Tokens.Blockquote) {
        const inner = this.parser.parse(t.tokens);
        // 옵시디언 콜아웃: 첫 줄이 `> [!종류] 제목` (`-`는 접힘, `+`는 펼친 접기)
        const m = /^<p>\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*?)(\n|<\/p>\n?)/.exec(inner);
        if (!m) return mark(`<blockquote>\n${inner}</blockquote>\n`, t);
        const kind = m[1].toLowerCase();
        const title = m[3] || esc(kind[0].toUpperCase() + kind.slice(1));
        const rest = (m[4] === "\n" ? "<p>" : "") + inner.slice(m[0].length);
        const color = CALLOUT[kind] ?? "blue";
        const body = rest.trim() ? `<div class="md-callout-body">${rest}</div>` : "";
        const html = m[2]
          ? `<details class="md-callout c-${color}"${m[2] === "+" ? " open" : ""}><summary class="md-callout-title">${title}</summary>${body}</details>\n`
          : `<div class="md-callout c-${color}"><div class="md-callout-title">${title}</div>${body}</div>\n`;
        return mark(html, t);
      },
      list(t: Tokens.List) {
        return mark(base.list.call(this, t), t);
      },
      table(t: Tokens.Table) {
        return mark(base.table.call(this, t), t);
      },
      hr(t: Tokens.Hr) {
        return mark(base.hr.call(this, t), t);
      },
    },
  });
  const tokens = md.lexer(text);
  // 블록 원문을 원본에서 찾아 줄을 센다 (링크 정의처럼 토큰이 안 남는 줄이 있어도 어긋나지 않게)
  const src = text.replace(/\r\n?/g, "\n");
  let at = 0;
  let line = 0;
  for (const t of tokens) {
    const found = t.raw ? src.indexOf(t.raw, at) : -1;
    if (found >= 0) {
      for (let i = at; i < found; i++) if (src.charCodeAt(i) === 10) line++;
      at = found;
    }
    if (t.type !== "space") lineOf.set(t, line);
    for (let i = at; i < at + t.raw.length && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
    at += t.raw.length;
  }
  return props + md.parser(tokens);
}

/** 스크립트·이벤트 속성·javascript: 주소를 걷어 낸다. 저장소 안 그림은 src를 data-src로 옮겨 두고 나중에 읽는다. */
const purify = DOMPurify(window);
purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    if (src && !hasScheme(src)) {
      node.setAttribute("data-src", src);
      node.removeAttribute("src");
    }
  }
});

async function paintCode(box: HTMLElement, pal: Palette, stale: () => boolean) {
  const style = highlightStyle(pal);
  if (style.module) StyleModule.mount(document, style.module);
  for (const code of box.querySelectorAll<HTMLElement>("pre > code[class*='language-']")) {
    const lang = /language-(\S+)/.exec(code.className)?.[1] ?? "";
    const parser = await parserFor(lang);
    if (stale()) return;
    if (!parser) continue;
    const text = code.textContent ?? "";
    const out = document.createDocumentFragment();
    highlightCode(
      text,
      parser.parse(text),
      style,
      (piece, classes) => {
        if (!classes) return void out.append(piece);
        const span = document.createElement("span");
        span.className = classes;
        span.textContent = piece;
        out.append(span);
      },
      () => out.append("\n"),
    );
    code.replaceChildren(out);
  }
}

export default forwardRef<PreviewHandle, Props>(function Preview(props, ref) {
  const { kind, text, root, path, pal } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const generation = useRef(0);

  // 마크다운: 글이 바뀌면 다시 그린다 (스크롤 자리는 그대로)
  useEffect(() => {
    if (kind !== "markdown" || !body.current) return;
    const gen = ++generation.current;
    const stale = () => gen !== generation.current;
    const box = body.current;
    try {
      box.innerHTML = purify.sanitize(render(text));
    } catch (e) {
      box.textContent = `미리보기를 그리지 못했어요: ${e}`;
      return;
    }
    const show = (img: HTMLImageElement, target: string) =>
      picture(root, target).then((p) => {
        if (!stale()) img.src = p.url;
      });
    for (const img of box.querySelectorAll<HTMLImageElement>("img[data-src]")) {
      const src = decode(img.dataset.src!.split(/[?#]/)[0]);
      const target = resolveIn(path, src);
      // 노트 옆에 없으면 옵시디언처럼 프로젝트 맨 위 · 같은 이름으로도 찾는다
      const again = () =>
        noteFiles(root)
          .then((files) => {
            const found = resolveNote(files, src, path);
            if (!found || found === target) throw new Error();
            return show(img, found);
          })
          .catch(() => img.classList.add("md-missing"));
      if (target) show(img, target).catch(again);
      else void again();
    }
    // 옵시디언 링크·그림: 이름 → 파일 (없는 노트는 흐리게)
    const wikis = box.querySelectorAll<HTMLElement>("img[data-wiki], a.md-wiki[data-note]:not([data-note=''])");
    if (wikis.length)
      void noteFiles(root).then((files) => {
        if (stale()) return;
        for (const el of wikis) {
          const target = resolveNote(files, el.dataset.wiki ?? el.dataset.note ?? "", path);
          if (el instanceof HTMLImageElement) {
            if (target) show(el, target).catch(() => el.classList.add("md-missing"));
            else el.classList.add("md-missing");
          } else if (target) el.dataset.path = target;
          else el.classList.add("md-unresolved");
        }
      });
    void paintCode(box, pal, stale);
  }, [kind, text, root, path, pal]);

  useImperativeHandle(ref, () => ({
    syncTo: (line, atEnd) => {
      const el = scroller.current;
      const box = body.current;
      if (!el || !box) return;
      if (atEnd) return void (el.scrollTop = el.scrollHeight);
      const blocks = [...box.querySelectorAll<HTMLElement>("[data-line]")];
      const top = el.getBoundingClientRect().top - el.scrollTop;
      let prev: [number, number] = [0, 0];
      let next: [number, number] | null = null;
      for (const b of blocks) {
        const at: [number, number] = [Number(b.dataset.line), b.getBoundingClientRect().top - top];
        if (at[0] <= line) prev = at;
        else {
          next = at;
          break;
        }
      }
      const [l0, y0] = prev;
      const [l1, y1] = next ?? [l0 + 1, y0];
      el.scrollTop = Math.max(0, y0 + ((line - l0) / Math.max(1, l1 - l0)) * (y1 - y0) - 12);
    },
  }));

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    if (a.classList.contains("md-wiki")) {
      const { note, head, path: target } = a.dataset;
      if (target) propsRef.current.onOpen(target);
      else if (!note && head) body.current?.querySelector(`[id="${CSS.escape(slugOf(head))}"]`)?.scrollIntoView({ block: "start" });
      else if (note) propsRef.current.onError(`아직 없는 노트예요: ${note}`);
      return;
    }
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      const id = decode(href.slice(1));
      body.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
      return;
    }
    if (/^(https?:|mailto:)/i.test(href)) {
      call("open_url", { url: href }).catch((err) => propsRef.current.onError(String(err)));
      return;
    }
    if (!href || hasScheme(href)) return;
    const target = resolveIn(path, decode(href.split("#")[0]));
    if (target) propsRef.current.onOpen(target);
  };

  const svg = kind === "svg" ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}` : null;
  const svgNat = useMemo(() => (kind === "svg" ? svgSize(text) : null), [kind, text]);

  return (
    <div className={`ed-preview${pal.dark ? " dark" : ""}`} ref={scroller} tabIndex={-1}>
      {svg ? (
        // 그림 탭과 같은 확대·축소. 맞춤이면 칸에 꽉 차게 키운다 (2026-12-11 「svg 미리보기도 좀 지원해줘」: 그림 확대를 넣으며
        // 같이 쓰던 .ed-image를 바꿔서 SVG가 왼쪽 위에 작게 붙어 있었다)
        <ZoomImage
          className="ed-image"
          url={svg}
          alt={path}
          grow
          natural={svgNat}
          zoom={props.zoom ?? null}
          onZoom={props.onZoom ?? (() => {})}
          onScale={props.onScale}
        />
      ) : (
        <div className="md-body" ref={body} onClick={onClick} onAuxClick={(e) => e.preventDefault()} />
      )}
    </div>
  );
});
