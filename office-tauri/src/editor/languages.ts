// 파일 이름으로 문법 색칠을 고른다. 언어 꾸러미는 그 파일을 처음 열 때 불러온다 (앱 첫 화면을 가볍게).
// 확장자가 없으면 이름(Dockerfile, .gitignore …)으로, 그래도 없으면 첫 줄의 #!로 고른다.
import type { Extension } from "@codemirror/state";
import { Language, LanguageSupport, StreamLanguage, type StreamParser } from "@codemirror/language";
import type { Rule } from "@codemirror/legacy-modes/mode/simple-mode";
import type { Parser } from "@lezer/common";
import { tags } from "@lezer/highlight";

export type Lang = { name: string; load: () => Promise<Extension> };

const legacy = (name: string, load: () => Promise<StreamParser<unknown>>): Lang => ({
  name,
  load: async () => StreamLanguage.define(await load()),
});

const js = (name: string, typescript: boolean, jsx: boolean): Lang => ({
  name,
  load: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript, jsx }),
});

/** legacy-modes에 없는 짧은 형식은 정규식 몇 줄로 칠한다 */
const simple = (name: string, start: Rule[]): Lang =>
  legacy(name, async () => (await import("@codemirror/legacy-modes/mode/simple-mode")).simpleMode({ start }));

const clike = (name: string, pick: (m: typeof import("@codemirror/legacy-modes/mode/clike")) => StreamParser<unknown>) =>
  legacy(name, async () => pick(await import("@codemirror/legacy-modes/mode/clike")));

const TS = js("TypeScript", true, false);
const JS = js("JavaScript", false, false);
const JSON_ = { name: "JSON", load: async () => (await import("@codemirror/lang-json")).json() };
/** 값이 여러 개거나 주석이 있는 JSON (jsonl, jsonc): 엄격한 JSON 문법은 빨갛게 칠한다 */
const JSON_LOOSE = legacy("JSON", async () => ({
  ...(await import("@codemirror/legacy-modes/mode/javascript")).json,
  tokenTable: { property: tags.propertyName },
}));
const HTML = { name: "HTML", load: async () => (await import("@codemirror/lang-html")).html() };
const CSS = { name: "CSS", load: async () => (await import("@codemirror/lang-css")).css() };
const MD = { name: "Markdown", load: async () => (await import("@codemirror/lang-markdown")).markdown() };
const YAML = { name: "YAML", load: async () => (await import("@codemirror/lang-yaml")).yaml() };
const PY = { name: "Python", load: async () => (await import("@codemirror/lang-python")).python() };
const XML = legacy("XML", async () => (await import("@codemirror/legacy-modes/mode/xml")).xml);
const SHELL = legacy("Shell", async () => (await import("@codemirror/legacy-modes/mode/shell")).shell);
const RUBY = legacy("Ruby", async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby);
const TOML = legacy("TOML", async () => (await import("@codemirror/legacy-modes/mode/toml")).toml);
const INI = legacy("INI", async () => (await import("@codemirror/legacy-modes/mode/properties")).properties);
const C = clike("C", (m) => m.c);
const CPP = clike("C++", (m) => m.cpp);
const KOTLIN = clike("Kotlin", (m) => m.kotlin);
const GROOVY = legacy("Groovy", async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy);
const PERL = legacy("Perl", async () => (await import("@codemirror/legacy-modes/mode/perl")).perl);
/** Elixir 모드는 없어서 문법이 닮은 Ruby로 칠한다 (do…end, :아톰, @속성, # 주석) */
const ELIXIR = legacy("Elixir", async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby);
/** .gitignore 같은 무시 목록: # 주석, ! 다시 넣기 */
const IGNORE = simple("무시 목록", [
  { regex: /#.*/, token: "comment", sol: true },
  { regex: /!/, token: "keyword", sol: true },
  { regex: /[*?]+|\[[^\]]*\]/, token: "operator" },
  { regex: /[^*?[]+/, token: null },
]);
const MAKE = simple("Makefile", [
  { regex: /#.*/, token: "comment" },
  { regex: /[\w./%-]+(?=\s*:(?!=))/, token: "def", sol: true },
  { regex: /\s*[\w.]+(?=\s*[:+?]?=)/, token: "variable", sol: true },
  { regex: /\$[({][^)}]*[)}]|\$[@<^*?%]/, token: "variable-2" },
  { regex: /\s*(?:include|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export|override)\b/, token: "keyword", sol: true },
  { regex: /"(?:[^"\\]|\\.)*"?|'[^']*'?/, token: "string" },
  { regex: /./, token: null },
]);
const PRISMA = simple("Prisma", [
  { regex: /\/\/.*/, token: "comment" },
  { regex: /\b(?:model|enum|type|view|datasource|generator)\b/, token: "keyword" },
  { regex: /@@?[\w.]+/, token: "meta" },
  { regex: /"(?:[^"\\]|\\.)*"?/, token: "string" },
  { regex: /\b(?:String|Int|BigInt|Float|Decimal|Boolean|DateTime|Json|Bytes|Unsupported)\b/, token: "type" },
  { regex: /\b(?:true|false|null)\b/, token: "atom" },
  { regex: /\b\d+(?:\.\d+)?\b/, token: "number" },
  { regex: /\b[A-Z]\w*/, token: "type" },
  { regex: /[?[\]=]/, token: "operator" },
  { regex: /\w+|./, token: null },
]);
/** Xcode 설정 (.xcconfig): // 주석, 이름 = 값, $(변수) */
const XCCONFIG = simple("Xcode 설정", [
  { regex: /\/\/.*/, token: "comment" },
  { regex: /#include\??/, token: "meta", sol: true },
  { regex: /\s*[\w[\]=*]+(?=\s*=)/, token: "variable", sol: true },
  { regex: /\$[({][^)}]*[)}]/, token: "variable-2" },
  { regex: /"[^"]*"?/, token: "string" },
  { regex: /./, token: null },
]);
const GOMOD = simple("Go 모듈", [
  { regex: /\/\/.*/, token: "comment" },
  { regex: /\b(?:module|go|toolchain|require|replace|exclude|retract|tool|godebug)\b/, token: "keyword" },
  { regex: /\bv\d+\.\d+\.\d+[\w.+-]*/, token: "number" },
  { regex: /=>/, token: "operator" },
  { regex: /\S+|./, token: null },
]);

const BY_EXT: Record<string, Lang> = {
  dart: clike("Dart", (m) => m.dart),
  ts: TS,
  mts: TS,
  cts: TS,
  tsx: js("TypeScript JSX", true, true),
  js: JS,
  mjs: JS,
  cjs: JS,
  jsx: js("JavaScript JSX", false, true),
  rs: { name: "Rust", load: async () => (await import("@codemirror/lang-rust")).rust() },
  json: JSON_,
  arb: JSON_,
  map: JSON_,
  webmanifest: JSON_,
  ipynb: JSON_,
  geojson: JSON_,
  har: JSON_,
  tsbuildinfo: JSON_,
  jsonl: JSON_LOOSE,
  ndjson: JSON_LOOSE,
  jsonc: JSON_LOOSE,
  json5: JSON_LOOSE,
  css: CSS,
  scss: { name: "SCSS", load: async () => (await import("@codemirror/lang-css")).css() },
  less: legacy("Less", async () => (await import("@codemirror/legacy-modes/mode/css")).less),
  sass: legacy("Sass", async () => (await import("@codemirror/legacy-modes/mode/sass")).sass),
  styl: legacy("Stylus", async () => (await import("@codemirror/legacy-modes/mode/stylus")).stylus),
  html: HTML,
  htm: HTML,
  xhtml: HTML,
  vue: { ...HTML, name: "Vue" },
  svelte: { ...HTML, name: "Svelte" },
  astro: { ...HTML, name: "Astro" },
  md: MD,
  markdown: MD,
  mdx: { ...MD, name: "MDX" },
  yaml: YAML,
  yml: YAML,
  py: PY,
  pyi: PY,
  bzl: PY,
  swift: legacy("Swift", async () => (await import("@codemirror/legacy-modes/mode/swift")).swift),
  kt: KOTLIN,
  kts: KOTLIN,
  java: clike("Java", (m) => m.java),
  scala: clike("Scala", (m) => m.scala),
  sc: clike("Scala", (m) => m.scala),
  cs: clike("C#", (m) => m.csharp),
  gradle: GROOVY,
  groovy: GROOVY,
  c: C,
  h: C,
  cpp: CPP,
  cc: CPP,
  cxx: CPP,
  hpp: CPP,
  hh: CPP,
  hxx: CPP,
  ino: CPP,
  m: clike("Objective-C", (m) => m.objectiveC),
  mm: clike("Objective-C++", (m) => m.objectiveCpp),
  sh: SHELL,
  zsh: SHELL,
  bash: SHELL,
  command: SHELL,
  fish: SHELL,
  mk: MAKE,
  ps1: legacy("PowerShell", async () => (await import("@codemirror/legacy-modes/mode/powershell")).powerShell),
  toml: TOML,
  go: legacy("Go", async () => (await import("@codemirror/legacy-modes/mode/go")).go),
  rb: RUBY,
  rake: RUBY,
  gemspec: RUBY,
  podspec: RUBY,
  ex: ELIXIR,
  exs: ELIXIR,
  heex: { ...HTML, name: "HEEx" },
  erl: legacy("Erlang", async () => (await import("@codemirror/legacy-modes/mode/erlang")).erlang),
  hrl: legacy("Erlang", async () => (await import("@codemirror/legacy-modes/mode/erlang")).erlang),
  lua: legacy("Lua", async () => (await import("@codemirror/legacy-modes/mode/lua")).lua),
  pl: PERL,
  pm: PERL,
  r: legacy("R", async () => (await import("@codemirror/legacy-modes/mode/r")).r),
  hs: legacy("Haskell", async () => (await import("@codemirror/legacy-modes/mode/haskell")).haskell),
  clj: legacy("Clojure", async () => (await import("@codemirror/legacy-modes/mode/clojure")).clojure),
  proto: legacy("Protobuf", async () => (await import("@codemirror/legacy-modes/mode/protobuf")).protobuf),
  sql: legacy("SQL", async () => (await import("@codemirror/legacy-modes/mode/sql")).standardSQL),
  prisma: PRISMA,
  xml: XML,
  svg: { ...XML, name: "SVG" },
  plist: XML,
  storyboard: XML,
  xib: XML,
  entitlements: XML,
  xcscheme: XML,
  xcsettings: XML,
  xcworkspacedata: XML,
  xcprivacy: XML,
  iml: XML,
  manifest: XML,
  xsd: XML,
  xsl: XML,
  csproj: XML,
  resx: XML,
  xcconfig: XCCONFIG,
  properties: INI,
  ini: INI,
  cfg: INI,
  conf: INI,
  editorconfig: INI,
  gitmodules: INI,
  diff: legacy("Diff", async () => (await import("@codemirror/legacy-modes/mode/diff")).diff),
  patch: legacy("Diff", async () => (await import("@codemirror/legacy-modes/mode/diff")).diff),
  cmake: legacy("CMake", async () => (await import("@codemirror/legacy-modes/mode/cmake")).cmake),
  tex: legacy("LaTeX", async () => (await import("@codemirror/legacy-modes/mode/stex")).stex),
  http: legacy("HTTP", async () => (await import("@codemirror/legacy-modes/mode/http")).http),
  j2: legacy("Jinja", async () => (await import("@codemirror/legacy-modes/mode/jinja2")).jinja2),
  jinja: legacy("Jinja", async () => (await import("@codemirror/legacy-modes/mode/jinja2")).jinja2),
};

const BY_NAME: Record<string, Lang> = {
  Dockerfile: legacy("Dockerfile", async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile),
  Containerfile: legacy("Dockerfile", async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile),
  ".env": INI,
  ".editorconfig": INI,
  ".npmrc": INI,
  ".gitconfig": INI,
  ".gitmodules": INI,
  ".gitattributes": IGNORE,
  CODEOWNERS: IGNORE,
  Podfile: RUBY,
  Gemfile: RUBY,
  Rakefile: RUBY,
  Brewfile: RUBY,
  Vagrantfile: RUBY,
  Fastfile: RUBY,
  Appfile: RUBY,
  Matchfile: RUBY,
  Pluginfile: RUBY,
  Jenkinsfile: GROOVY,
  Makefile: MAKE,
  makefile: MAKE,
  GNUmakefile: MAKE,
  "CMakeLists.txt": BY_EXT.cmake,
  "nginx.conf": legacy("Nginx", async () => (await import("@codemirror/legacy-modes/mode/nginx")).nginx),
  "go.mod": GOMOD,
  "go.work": GOMOD,
  "Cargo.lock": TOML,
  "poetry.lock": TOML,
  "uv.lock": TOML,
  "pubspec.lock": YAML,
  "Podfile.lock": YAML,
  "yarn.lock": YAML,
  "flake.lock": JSON_,
  "composer.lock": JSON_,
  ".babelrc": JSON_LOOSE,
  ".swcrc": JSON_LOOSE,
  BUILD: PY,
  WORKSPACE: PY,
  ".bashrc": SHELL,
  ".bash_profile": SHELL,
  ".zshrc": SHELL,
  ".zprofile": SHELL,
  ".zshenv": SHELL,
  ".profile": SHELL,
};

/** 백업·예시 꼬리 (config.yml.example, login.html.backup)는 떼고 다시 본다 */
const SPARE = /\.(?:bak|backup|old|orig|sample|example|template|dist|tmpl|tpl|in)$/i;

/** #! 줄의 실행기 → 언어 */
function shebang(first: string): Lang | null {
  const m = /^#!\s*(?:\S*\/)?(?:env\s+(?:-\S+\s+)*)?(\S+)/.exec(first);
  if (!m) return null;
  const run = m[1].replace(/[\d.]+$/, "");
  if (/^(?:ba|z|da|k|fi)?sh$/.test(run)) return SHELL;
  if (run === "python") return PY;
  if (run === "node" || run === "deno" || run === "bun") return JS;
  if (run === "tsx" || run === "ts-node") return TS;
  if (run === "ruby") return RUBY;
  if (run === "elixir") return ELIXIR;
  if (run === "perl") return PERL;
  return null;
}

/** `text`(파일 내용)를 주면 확장자가 없는 실행 파일의 #!와 .prettierrc 같은 설정 파일 모양도 본다 */
export function languageFor(path: string, text?: string): Lang | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith(".env")) return BY_NAME[".env"];
  if (/^\.\w*ignore$/.test(name)) return IGNORE;
  if (/^Dockerfile\b|\.dockerfile$/i.test(name)) return BY_NAME.Dockerfile;
  if (/^\.\w+rc$/.test(name) && text !== undefined) return /^\s*[{[]/.test(text) ? JSON_LOOSE : YAML;
  if (SPARE.test(name)) {
    const inner = languageFor(path.replace(SPARE, ""), text);
    if (inner) return inner;
  }
  const dot = name.lastIndexOf(".");
  const byExt = dot > 0 ? BY_EXT[name.slice(dot + 1).toLowerCase()] : undefined;
  if (byExt) return byExt;
  return text?.startsWith("#!") ? shebang(text.split("\n", 1)[0]) : null;
}

/** 마크다운 코드 블록의 언어 이름(```ts, ```bash …) → 확장자 */
const FENCE: Record<string, string> = {
  typescript: "ts",
  javascript: "js",
  node: "js",
  rust: "rs",
  python: "py",
  shell: "sh",
  console: "sh",
  shellsession: "sh",
  terminal: "sh",
  kotlin: "kt",
  ruby: "rb",
  golang: "go",
  markdown: "md",
  elixir: "ex",
  objc: "m",
  "objective-c": "m",
  "c++": "cpp",
  csharp: "cs",
  "c#": "cs",
  jsonc: "jsonc",
  yml: "yaml",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  makefile: "Makefile",
  make: "Makefile",
  gitignore: ".gitignore",
  ini: "ini",
  env: ".env",
  erlang: "erl",
  haskell: "hs",
  perl: "pl",
  powershell: "ps1",
  protobuf: "proto",
  latex: "tex",
};

/** 코드 블록을 칠할 파서. 언어 꾸러미를 처음 쓸 때 불러온다. */
export async function parserFor(fence: string): Promise<Parser | null> {
  const id = fence.trim().split(/[\s{]/)[0].toLowerCase();
  if (!id) return null;
  const mapped = FENCE[id] ?? id;
  const lang = BY_NAME[mapped] ?? BY_EXT[mapped];
  if (!lang) return null;
  const ext = await lang.load().catch(() => null);
  if (ext instanceof LanguageSupport) return ext.language.parser;
  if (ext instanceof Language) return ext.parser;
  return null;
}

/** 언어 서버가 있을 수 있는 파일 (Rust 쪽 lsp.rs의 language와 같다) */
export function mayHaveServer(path: string): boolean {
  return /\.(dart|rs)$/.test(path);
}
