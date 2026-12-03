// 파일 종류 아이콘 표 만들기: Material Icon Theme(MIT, VS Code에서 많이 쓰는 아이콘 테마)의 연결표에서
// 우리가 쓰는 확장자·파일 이름만 골라 src/fileIconMap.ts를 만든다. 쓰는 아이콘 그림만 앱에 들어간다 (전부 넣으면 1.6MB).
// 쓰는 법: cd office-tauri && node scripts/file-icons.mjs   (확장자를 더하려면 아래 EXTS·NAMES에 넣고 다시 돌린다)
import { readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";

const theme = JSON.parse(readFileSync(new URL("../node_modules/material-icon-theme/dist/material-icons.json", import.meta.url)));
const pkg = JSON.parse(readFileSync(new URL("../node_modules/material-icon-theme/package.json", import.meta.url)));

// 사용자의 저장소들에 있는 것과 편집기가 색칠하는 것 (languages.ts)
const EXTS = `dart ts mts cts tsx js mjs cjs jsx rs py pyi go kt kts java swift c h cpp cc cxx hpp hh m mm rb php sql gradle
groovy lua vue svelte astro sh bash zsh fish ps1 bat cmd json jsonc json5 jsonl ndjson arb map webmanifest ipynb yaml yml
toml ini cfg conf properties env txt log csv tsv md mdx markdown css scss sass less styl html htm xhtml xml plist xib
storyboard entitlements xcconfig xcscheme xcworkspacedata xcsettings xcprivacy pbxproj iml manifest svg png jpg jpeg gif webp
ico icns heic avif bmp lock pdf prisma ex exs heex erl hrl hs clj scala r pl pm proto graphql gql diff patch cmake tex http j2
jinja zip gz tar jar apk aab ipa mp4 mov mp3 wav ttf otf woff woff2 key pem crt p12 jks keystore exe dll wasm bin
d.ts test.ts spec.ts test.tsx spec.tsx test.js spec.js test.jsx g.dart freezed.dart`.split(/\s+/);

const NAMES = `package.json package-lock.json tsconfig.json vite.config.ts vite.config.js .gitignore .gitattributes .gitmodules
README.md CLAUDE.md AGENTS.md LICENSE CHANGELOG.md CONTRIBUTING.md Dockerfile docker-compose.yml docker-compose.yaml .dockerignore
Makefile Podfile Podfile.lock Gemfile Gemfile.lock .editorconfig .prettierrc .prettierignore .eslintrc .eslintrc.json
eslint.config.js .npmrc yarn.lock pnpm-lock.yaml bun.lockb go.mod go.sum Cargo.toml Cargo.lock pubspec.yaml pubspec.lock
analysis_options.yaml build.gradle build.gradle.kts settings.gradle gradlew gradle.properties AndroidManifest.xml Info.plist
.env .env.local .env.example tailwind.config.js tailwind.config.ts next.config.js next.config.ts tauri.conf.json
.babelrc jest.config.js vitest.config.ts CODEOWNERS Jenkinsfile Procfile .nvmrc .python-version requirements.txt`.split(/\s+/);

// 연결표에 없는 것 (가까운 아이콘으로)
const EXTRA_EXT = {
  arb: "i18n", // Flutter 번역 파일
  map: "javascript-map",
  entitlements: "xml",
  xcconfig: "settings",
  xcscheme: "xml",
  xcworkspacedata: "xml",
  xcsettings: "xml",
  xcprivacy: "xml",
  pbxproj: "settings",
  hrl: "erlang",
  aab: "android",
  p12: "key",
  jks: "key",
  keystore: "key",
};
// 확장자가 연결표에 없을 때 언어로 찾는다 (VS Code가 확장자로 언어를 정하는 것과 같게)
const LANG_OF = { kt: "kotlin", cmake: "cmake", ps1: "powershell", bat: "bat", cmd: "bat", tex: "latex" };

const ext = {};
const name = {};
const fe = theme.fileExtensions;
const fileNames = Object.fromEntries(Object.entries(theme.fileNames).map(([k, v]) => [k.toLowerCase(), v]));
for (const e of EXTS) {
  const icon = fe[e] ?? EXTRA_EXT[e] ?? theme.languageIds[LANG_OF[e]];
  if (icon) ext[e] = icon;
  else console.warn("아이콘 없음 (기본 파일 아이콘):", e);
}
for (const n of NAMES) {
  // 테마에 없는 이름(pubspec.yaml, Cargo.toml …)은 VS Code처럼 확장자 아이콘으로 둔다
  const icon = fileNames[n.toLowerCase()];
  if (icon) name[n.toLowerCase()] = icon;
}

// 밝은 화면에서 잘 안 보이는 아이콘은 _light 짝이 있다
const lightExt = theme.light?.fileExtensions ?? {};
const lightName = Object.fromEntries(Object.entries(theme.light?.fileNames ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
const light = {};
for (const [k, icon] of Object.entries(ext)) if (lightExt[k]) light[icon] = lightExt[k];
for (const [k, icon] of Object.entries(name)) if (lightName[k]) light[icon] = lightName[k];

const used = [...new Set([...Object.values(ext), ...Object.values(name), ...Object.values(light), theme.file])].sort();
const id = (icon) => "i_" + icon.replace(/[^a-zA-Z0-9]/g, "_");
const src = (icon) => {
  const path = theme.iconDefinitions[icon]?.iconPath;
  if (!path) throw new Error(`그림이 없는 아이콘: ${icon}`);
  // 연결표 안의 경로는 dist/ 기준 ("./../icons/dart.svg")
  return "material-icon-theme/" + posix.normalize(`dist/${path}`);
};

const out = [
  `// node scripts/file-icons.mjs 가 만든 파일 (직접 고치지 말 것). 아이콘: Material Icon Theme ${pkg.version} (MIT, Philipp Kief).`,
  ...used.map((icon) => `import ${id(icon)} from "${src(icon)}";`),
  "",
  "/** 아이콘 이름 → 그림 주소 */",
  `export const ICONS: Record<string, string> = {\n${used.map((icon) => `  ${JSON.stringify(icon)}: ${id(icon)},`).join("\n")}\n};`,
  "",
  "/** 밝은 화면에서 대신 쓸 아이콘 */",
  `export const LIGHT: Record<string, string> = ${JSON.stringify(light, null, 2)};`,
  "",
  "/** 확장자(test.ts처럼 점이 든 것도) → 아이콘 이름 */",
  `export const BY_EXT: Record<string, string> = ${JSON.stringify(ext, null, 2)};`,
  "",
  "/** 파일 이름 (작은 글자로) → 아이콘 이름 */",
  `export const BY_NAME: Record<string, string> = ${JSON.stringify(name, null, 2)};`,
  "",
  `export const DEFAULT_ICON = ${JSON.stringify(theme.file)};`,
  "",
];
writeFileSync(new URL("../src/fileIconMap.ts", import.meta.url), out.join("\n"));
console.log(`src/fileIconMap.ts: 확장자 ${Object.keys(ext).length}, 파일 이름 ${Object.keys(name).length}, 아이콘 그림 ${used.length}`);
