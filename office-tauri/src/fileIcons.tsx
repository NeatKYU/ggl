// 파일 종류 아이콘: VS Code에서 많이 쓰는 Material Icon Theme(MIT)의 그림을 확장자·파일 이름에 맞춰 쓴다.
// 어떤 파일에 어떤 그림인지는 scripts/file-icons.mjs가 만든 fileIconMap.ts에 있다 (쓰는 그림만 앱에 들어간다).
// 폴더 아이콘은 여기서 그린 노란 폴더 그대로.
import { BY_EXT, BY_NAME, DEFAULT_ICON, ICONS, LIGHT } from "./fileIconMap";

/** 백업·예시 꼬리 (config.yml.example, login.html.backup)는 떼고 본다 */
const SPARE = /\.(?:bak|backup|old|orig|sample|example|template|dist|tmpl|tpl)$/;

/** 파일 이름 → 아이콘 이름. 이름이 먼저, 그다음 긴 꼬리부터 (a.test.ts → test.ts → ts). */
export function iconName(path: string): string {
  let name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  for (;;) {
    if (BY_NAME[name]) return BY_NAME[name];
    if (name.startsWith(".env")) return BY_NAME[".env"] ?? DEFAULT_ICON;
    const parts = name.split(".");
    for (let i = 1; i < parts.length; i++) {
      const icon = BY_EXT[parts.slice(i).join(".")];
      if (icon) return icon;
    }
    if (!SPARE.test(name)) return DEFAULT_ICON;
    name = name.replace(SPARE, "");
  }
}

/** 파일 이름에 맞는 아이콘 (기본 16px). 밝은 화면용 그림이 따로 있으면 테마에 따라 바꿔 보인다. */
export function FileTypeIcon({ path, size = 16 }: { path: string; size?: number }) {
  const icon = iconName(path);
  const light = LIGHT[icon];
  const img = (name: string, cls: string) => (
    <img className={`fti ${cls}`} src={ICONS[name] ?? ICONS[DEFAULT_ICON]} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
  );
  if (!light) return img(icon, "");
  return (
    <>
      {img(icon, "fti-dark")}
      {img(light, "fti-light")}
    </>
  );
}

/** 폴더 (열림 · 닫힘) */
/** 노란 폴더. color를 주면 그 색 폴더 (에이전트 목록의 프로젝트 = 팀 색, 펼친 폴더의 뒤쪽은 조금 어둡게) */
export function FolderIcon({ open, size = 16, color }: { open: boolean; size?: number; color?: string }) {
  const back = color ? { fill: `color-mix(in srgb, ${color} 72%, #000)` } : undefined;
  const front = color ? { fill: color } : undefined;
  return (
    <svg className="fti" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {open ? (
        <>
          <path d="M1.5 4a1.2 1.2 0 0 1 1.2-1.2h3.2l1.4 1.5h5.6a1.2 1.2 0 0 1 1.2 1.2v1H4.3L2.2 12.6H1.5z" fill="#d9a441" style={back} />
          <path d="M3.9 6.5h11.1l-2.2 6.7H1.7z" fill="#f0c46a" style={front} />
        </>
      ) : (
        <path d="M1.5 4a1.2 1.2 0 0 1 1.2-1.2h3.2l1.4 1.5h5.6a1.2 1.2 0 0 1 1.2 1.2v6.9a1.2 1.2 0 0 1-1.2 1.2H2.7a1.2 1.2 0 0 1-1.2-1.2z" fill="#e5b552" style={front} />
      )}
    </svg>
  );
}
