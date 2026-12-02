// 파일 이름으로 문법 색칠을 고른다. 언어 꾸러미는 그 파일을 처음 열 때 불러온다 (앱 첫 화면을 가볍게).
import type { Extension } from "@codemirror/state";
import { StreamLanguage, type StreamParser } from "@codemirror/language";

export type Lang = { name: string; load: () => Promise<Extension> };

const legacy = (name: string, load: () => Promise<StreamParser<unknown>>): Lang => ({
  name,
  load: async () => StreamLanguage.define(await load()),
});

const js = (name: string, typescript: boolean, jsx: boolean): Lang => ({
  name,
  load: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript, jsx }),
});

const BY_EXT: Record<string, Lang> = {
  dart: legacy("Dart", async () => (await import("@codemirror/legacy-modes/mode/clike")).dart),
  ts: js("TypeScript", true, false),
  tsx: js("TypeScript JSX", true, true),
  js: js("JavaScript", false, false),
  mjs: js("JavaScript", false, false),
  cjs: js("JavaScript", false, false),
  jsx: js("JavaScript JSX", false, true),
  rs: { name: "Rust", load: async () => (await import("@codemirror/lang-rust")).rust() },
  json: { name: "JSON", load: async () => (await import("@codemirror/lang-json")).json() },
  css: { name: "CSS", load: async () => (await import("@codemirror/lang-css")).css() },
  scss: { name: "SCSS", load: async () => (await import("@codemirror/lang-css")).css() },
  html: { name: "HTML", load: async () => (await import("@codemirror/lang-html")).html() },
  htm: { name: "HTML", load: async () => (await import("@codemirror/lang-html")).html() },
  md: { name: "Markdown", load: async () => (await import("@codemirror/lang-markdown")).markdown() },
  yaml: { name: "YAML", load: async () => (await import("@codemirror/lang-yaml")).yaml() },
  yml: { name: "YAML", load: async () => (await import("@codemirror/lang-yaml")).yaml() },
  py: { name: "Python", load: async () => (await import("@codemirror/lang-python")).python() },
  swift: legacy("Swift", async () => (await import("@codemirror/legacy-modes/mode/swift")).swift),
  kt: legacy("Kotlin", async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin),
  kts: legacy("Kotlin", async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin),
  java: legacy("Java", async () => (await import("@codemirror/legacy-modes/mode/clike")).java),
  gradle: legacy("Gradle", async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy),
  c: legacy("C", async () => (await import("@codemirror/legacy-modes/mode/clike")).c),
  h: legacy("C", async () => (await import("@codemirror/legacy-modes/mode/clike")).c),
  cpp: legacy("C++", async () => (await import("@codemirror/legacy-modes/mode/clike")).cpp),
  cc: legacy("C++", async () => (await import("@codemirror/legacy-modes/mode/clike")).cpp),
  m: legacy("Objective-C", async () => (await import("@codemirror/legacy-modes/mode/clike")).objectiveC),
  sh: legacy("Shell", async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  zsh: legacy("Shell", async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  bash: legacy("Shell", async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  toml: legacy("TOML", async () => (await import("@codemirror/legacy-modes/mode/toml")).toml),
  go: legacy("Go", async () => (await import("@codemirror/legacy-modes/mode/go")).go),
  rb: legacy("Ruby", async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby),
  sql: legacy("SQL", async () => (await import("@codemirror/legacy-modes/mode/sql")).standardSQL),
  xml: legacy("XML", async () => (await import("@codemirror/legacy-modes/mode/xml")).xml),
  plist: legacy("XML", async () => (await import("@codemirror/legacy-modes/mode/xml")).xml),
  properties: legacy("Properties", async () => (await import("@codemirror/legacy-modes/mode/properties")).properties),
};

const BY_NAME: Record<string, Lang> = {
  Dockerfile: legacy("Dockerfile", async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile),
  ".env": BY_EXT.properties,
  Podfile: BY_EXT.rb,
  Gemfile: BY_EXT.rb,
};

export function languageFor(path: string): Lang | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith(".env")) return BY_NAME[".env"];
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (BY_EXT[name.slice(dot + 1).toLowerCase()] ?? null) : null;
}

/** 언어 서버가 있을 수 있는 파일 (Rust 쪽 lsp.rs의 language와 같다) */
export function mayHaveServer(path: string): boolean {
  return /\.(dart|rs)$/.test(path);
}
