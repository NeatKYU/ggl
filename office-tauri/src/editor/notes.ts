// 옵시디언 노트 문법 (2026-12-17 「옵시디언을 여기서 내가 편집」): `[[노트]]` · `![[그림]]`이 가리키는 파일 찾기와
// 프로젝트 파일 목록 (미리보기 링크·그림, 편집기의 `[[` 자동완성이 같이 쓴다).
import { call } from "../bridge";

/** 프로젝트 파일 목록. 미리보기는 칠 때마다 다시 그려서 잠깐 기억한다 */
const lists = new Map<string, { at: number; files: Promise<string[]> }>();
const KEEP_MS = 5000;

export function noteFiles(root: string): Promise<string[]> {
  const got = lists.get(root);
  if (got && Date.now() - got.at < KEEP_MS) return got.files;
  const files = call<string[]>("list_files", { root }).catch(() => [] as string[]);
  lists.set(root, { at: Date.now(), files });
  return files;
}

/** 파일을 새로 만들었거나 지웠다: 다음에 다시 읽는다 */
export function forgetNoteFiles(root: string) {
  lists.delete(root);
}

/** macOS 파일 이름은 한글이 풀어 쓴 꼴(NFD)일 수 있어서 맞춰 보고, 옵시디언처럼 대소문자는 가리지 않는다 */
const fold = (s: string) => s.normalize("NFC").toLowerCase();

/**
 * `[[이름]]`이 가리키는 파일 (옵시디언처럼): 확장자가 없으면 `.md`. 지금 노트 옆 → 프로젝트 맨 위부터의 경로 →
 * 어느 폴더에서든 이름(또는 끝 경로 `폴더/이름`)이 같은 것 가운데 경로가 가장 짧은 것. 없으면 null
 */
export function resolveNote(files: string[], link: string, from: string): string | null {
  const name = fold(link.trim().replace(/^\/+/, ""));
  if (!name) return null;
  const wants = /\.[^./]+$/.test(name) ? [name] : [`${name}.md`, name];
  const byPath = new Map(files.map((f) => [fold(f), f]));
  const dir = fold(from.split("/").slice(0, -1).join("/"));
  for (const w of wants) {
    const near = byPath.get(dir ? `${dir}/${w}` : w) ?? byPath.get(w);
    if (near) return near;
  }
  for (const w of wants) {
    let best: string | null = null;
    for (const [k, f] of byPath) if (k.endsWith(`/${w}`) && (!best || f.length < best.length)) best = f;
    if (best) return best;
  }
  return null;
}

/** 자동완성에 보일 이름: `.md`는 확장자를 떼고 (옵시디언처럼), 같은 이름이 둘 이상이면 경로로 */
export function linkNames(files: string[]): { label: string; path: string }[] {
  const notes = files.filter((f) => /\.(md|markdown)$/i.test(f) || /\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(f));
  const stem = (f: string) => {
    const name = f.slice(f.lastIndexOf("/") + 1);
    return /\.md$/i.test(name) ? name.slice(0, -3) : name;
  };
  const count = new Map<string, number>();
  for (const f of notes) count.set(fold(stem(f)), (count.get(fold(stem(f))) ?? 0) + 1);
  return notes.map((f) => {
    const s = stem(f);
    const label = (count.get(fold(s)) ?? 0) > 1 ? (/\.md$/i.test(f) ? f.slice(0, -3) : f) : s;
    return { label: label.normalize("NFC"), path: f };
  });
}
