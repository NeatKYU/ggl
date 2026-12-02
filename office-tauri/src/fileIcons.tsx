// 파일 종류 아이콘 (VS Code 아이콘 테마처럼 확장자마다). 그림 파일 없이 작은 SVG로 그린다.
// 언어는 색 있는 글자 딱지, 나머지는 모양 ({}, #, <>, 그림, 자물쇠 …).
type Shape = "badge" | "braces" | "hash" | "angle" | "md" | "lines" | "image" | "lock" | "terminal" | "branch" | "page";
type Spec = { shape: Shape; color: string; label?: string; ink?: string };

const badge = (label: string, color: string, ink?: string): Spec => ({ shape: "badge", label, color, ink });

const BY_EXT: Record<string, Spec> = {
  dart: badge("D", "#0b8fd1"),
  ts: badge("TS", "#3178c6"),
  mts: badge("TS", "#3178c6"),
  cts: badge("TS", "#3178c6"),
  tsx: badge("TX", "#1f8fbf"),
  js: badge("JS", "#e3bd2b", "#2b2620"),
  mjs: badge("JS", "#e3bd2b", "#2b2620"),
  cjs: badge("JS", "#e3bd2b", "#2b2620"),
  jsx: badge("JX", "#e3bd2b", "#2b2620"),
  rs: badge("RS", "#c8704a"),
  py: badge("PY", "#3a75a8"),
  go: badge("GO", "#00a7cf"),
  kt: badge("K", "#8e62e6"),
  kts: badge("K", "#8e62e6"),
  java: badge("J", "#c05a30"),
  swift: badge("S", "#ec5a3c"),
  c: badge("C", "#5866b8"),
  h: badge("H", "#7a59bf"),
  cpp: badge("C+", "#3d6db3"),
  cc: badge("C+", "#3d6db3"),
  hpp: badge("H+", "#7a59bf"),
  m: badge("M", "#4385e8"),
  mm: badge("M", "#4385e8"),
  rb: badge("RB", "#c8352d"),
  php: badge("P", "#6f7cb6"),
  sql: badge("SQ", "#d98a00"),
  gradle: badge("G", "#18a09f"),
  groovy: badge("G", "#3f8fa6"),
  lua: badge("L", "#2b3fa0"),
  vue: badge("V", "#3fb27f"),
  svelte: badge("S", "#f0592c"),
  sh: { shape: "terminal", color: "#3f9f4a" },
  bash: { shape: "terminal", color: "#3f9f4a" },
  zsh: { shape: "terminal", color: "#3f9f4a" },
  fish: { shape: "terminal", color: "#3f9f4a" },
  json: { shape: "braces", color: "#c7a01c" },
  jsonc: { shape: "braces", color: "#c7a01c" },
  json5: { shape: "braces", color: "#c7a01c" },
  arb: { shape: "braces", color: "#0b8fd1" },
  yaml: { shape: "lines", color: "#cf4a3f" },
  yml: { shape: "lines", color: "#cf4a3f" },
  toml: { shape: "lines", color: "#9a6a40" },
  ini: { shape: "lines", color: "#8a8a8a" },
  cfg: { shape: "lines", color: "#8a8a8a" },
  conf: { shape: "lines", color: "#8a8a8a" },
  properties: { shape: "lines", color: "#8a8a8a" },
  env: { shape: "lines", color: "#c9a227" },
  txt: { shape: "lines", color: "#9a958e" },
  log: { shape: "lines", color: "#9a958e" },
  csv: { shape: "lines", color: "#2f9a5a" },
  md: { shape: "md", color: "#3a86c6" },
  mdx: { shape: "md", color: "#3a86c6" },
  css: { shape: "hash", color: "#6b4fbb" },
  scss: { shape: "hash", color: "#c6538c" },
  sass: { shape: "hash", color: "#c6538c" },
  less: { shape: "hash", color: "#2f5b99" },
  html: { shape: "angle", color: "#e24d26" },
  htm: { shape: "angle", color: "#e24d26" },
  xml: { shape: "angle", color: "#0a78b8" },
  plist: { shape: "angle", color: "#0a78b8" },
  xib: { shape: "angle", color: "#0a78b8" },
  storyboard: { shape: "angle", color: "#0a78b8" },
  svg: { shape: "image", color: "#e8a020" },
  png: { shape: "image", color: "#9a6bd0" },
  jpg: { shape: "image", color: "#9a6bd0" },
  jpeg: { shape: "image", color: "#9a6bd0" },
  gif: { shape: "image", color: "#9a6bd0" },
  webp: { shape: "image", color: "#9a6bd0" },
  ico: { shape: "image", color: "#9a6bd0" },
  icns: { shape: "image", color: "#9a6bd0" },
  heic: { shape: "image", color: "#9a6bd0" },
  lock: { shape: "lock", color: "#8d8a84" },
  pdf: badge("PD", "#d23b33"),
};

const BY_NAME: Record<string, Spec> = {
  ".gitignore": { shape: "branch", color: "#e8553a" },
  ".gitattributes": { shape: "branch", color: "#e8553a" },
  ".gitmodules": { shape: "branch", color: "#e8553a" },
  Dockerfile: badge("DK", "#2396ed"),
  Makefile: { shape: "terminal", color: "#8a6a2a" },
  "package-lock.json": { shape: "lock", color: "#8d8a84" },
  "yarn.lock": { shape: "lock", color: "#8d8a84" },
  "pnpm-lock.yaml": { shape: "lock", color: "#8d8a84" },
  "Cargo.lock": { shape: "lock", color: "#8d8a84" },
  "pubspec.lock": { shape: "lock", color: "#8d8a84" },
  "Podfile.lock": { shape: "lock", color: "#8d8a84" },
  LICENSE: { shape: "page", color: "#c7a01c" },
  ".env": { shape: "lines", color: "#c9a227" },
};

function specFor(path: string): Spec {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith(".env")) return BY_NAME[".env"];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return BY_EXT[ext] ?? { shape: "page", color: "#9a958e" };
}

const TEXT = { fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, sans-serif", fontWeight: 800 } as const;

/** 파일 이름에 맞는 16px 아이콘 */
export function FileTypeIcon({ path, size = 16 }: { path: string; size?: number }) {
  const s = specFor(path);
  const c = s.color;
  let body: React.ReactNode;
  switch (s.shape) {
    case "badge": {
      const label = s.label ?? "";
      body = (
        <>
          <rect x="1.5" y="2.5" width="13" height="11" rx="3" fill={c} />
          <text x="8" y={label.length > 1 ? 10.4 : 11} textAnchor="middle" fontSize={label.length > 1 ? 6.6 : 8.4} fill={s.ink ?? "#fff"} style={TEXT}>
            {label}
          </text>
        </>
      );
      break;
    }
    case "braces":
      body = (
        <text x="8" y="12" textAnchor="middle" fontSize="11" fill={c} style={TEXT}>
          {"{}"}
        </text>
      );
      break;
    case "hash":
      body = (
        <text x="8" y="12.5" textAnchor="middle" fontSize="13" fill={c} style={TEXT}>
          #
        </text>
      );
      break;
    case "angle":
      body = <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />;
      break;
    case "md":
      body = (
        <>
          <rect x="1" y="3.5" width="14" height="9" rx="2" fill="none" stroke={c} strokeWidth="1.4" />
          <path d="M3.5 10.2V5.8l2 2.2 2-2.2v4.4M11 5.8v4.2M9.4 8.6 11 10.3l1.6-1.7" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
      break;
    case "lines":
      body = (
        <>
          <path d="M3.5 1.8h6l3 3v9.4h-9z" fill="none" stroke={c} strokeWidth="1.3" strokeLinejoin="round" />
          <path d="M5.5 7.5h5M5.5 10h5M5.5 12.5h3" stroke={c} strokeWidth="1.3" strokeLinecap="round" />
        </>
      );
      break;
    case "image":
      body = (
        <>
          <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke={c} strokeWidth="1.4" />
          <circle cx="5.6" cy="6.3" r="1.3" fill={c} />
          <path d="M2.5 12.2 6.5 8.5l2.4 2.2 2.3-1.8 2.3 2.2" fill="none" stroke={c} strokeWidth="1.3" strokeLinejoin="round" />
        </>
      );
      break;
    case "lock":
      body = (
        <>
          <rect x="3" y="7" width="10" height="7" rx="1.8" fill={c} />
          <path d="M5.3 7V5.3a2.7 2.7 0 0 1 5.4 0V7" fill="none" stroke={c} strokeWidth="1.5" />
        </>
      );
      break;
    case "terminal":
      body = (
        <>
          <rect x="1.5" y="2.5" width="13" height="11" rx="2.5" fill="none" stroke={c} strokeWidth="1.4" />
          <path d="M4.5 6l2 2-2 2M8.5 10.5h3" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
      break;
    case "branch":
      body = (
        <>
          <circle cx="5" cy="3.8" r="1.6" fill={c} />
          <circle cx="5" cy="12.2" r="1.6" fill={c} />
          <circle cx="11.5" cy="5.5" r="1.6" fill={c} />
          <path d="M5 5.4v5.2M11.5 7.1c0 3-6.5 2.2-6.5 3.5" fill="none" stroke={c} strokeWidth="1.4" />
        </>
      );
      break;
    default:
      body = (
        <>
          <path d="M3.5 1.8h6l3 3v9.4h-9z" fill="none" stroke={c} strokeWidth="1.3" strokeLinejoin="round" />
          <path d="M9.5 1.8v3h3" fill="none" stroke={c} strokeWidth="1.3" strokeLinejoin="round" />
        </>
      );
  }
  return (
    <svg className="fti" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {body}
    </svg>
  );
}

/** 폴더 (열림 · 닫힘) */
export function FolderIcon({ open, size = 16 }: { open: boolean; size?: number }) {
  return (
    <svg className="fti" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {open ? (
        <>
          <path d="M1.5 4a1.2 1.2 0 0 1 1.2-1.2h3.2l1.4 1.5h5.6a1.2 1.2 0 0 1 1.2 1.2v1H4.3L2.2 12.6H1.5z" fill="#d9a441" />
          <path d="M3.9 6.5h11.1l-2.2 6.7H1.7z" fill="#f0c46a" />
        </>
      ) : (
        <path d="M1.5 4a1.2 1.2 0 0 1 1.2-1.2h3.2l1.4 1.5h5.6a1.2 1.2 0 0 1 1.2 1.2v6.9a1.2 1.2 0 0 1-1.2 1.2H2.7a1.2 1.2 0 0 1-1.2-1.2z" fill="#e5b552" />
      )}
    </svg>
  );
}
