// 그림 비교 (2026-12-11 「편집기에서 diff비교가 안된다」): 바뀐 그림의 전과 후를 GitHub처럼 나란히 놓는다.
// 깃 그래프 비교 칸(GitDiff.tsx)과 편집기 그림 탭(Workspace.tsx: HEAD ↔ 지금, 커밋 보기)이 같이 쓴다.
// 글 비교는 글자 파일만 되어서 그림은 "글자 파일이 아니에요"로 멈췄다. 커밋에 있던 그림은 `bytes_at`(git show)으로 읽는다.
import { useEffect, useRef, useState } from "react";
import { Loading } from "../agents";
import { call } from "../bridge";
import { picture, svgSize } from "./Preview";
import ZoomImage, { scrollGroup, ZoomBar, zoomByKey, type Zoom } from "./ZoomImage";

/** 비교할 한쪽: rev = 커밋(`HEAD`, 커밋 번호, `번호^`), 빈 글 = 작업 폴더의 지금 파일. null = 그쪽엔 없다 (새 그림·지운 그림) */
export type Side = { rev: string; path: string } | null;

type Shot = { url: string; data: ArrayBuffer; revoke: boolean };

const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml", ico: "image/x-icon" };
const typeOf = (path: string) => {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIME[ext] ?? `image/${ext}`;
};

/** 한쪽 그림을 읽는다. 그 커밋에 없으면 null */
async function shot(root: string, side: Side): Promise<Shot | null> {
  if (!side) return null;
  if (!side.rev) {
    const pic = await picture(root, side.path);
    return { url: pic.url, data: await (await fetch(pic.url)).arrayBuffer(), revoke: false };
  }
  const data = await call<ArrayBuffer>("bytes_at", { root, rev: side.rev, path: side.path }).catch((e) => {
    if (String(e).includes("none")) return null;
    throw e;
  });
  if (!data) return null;
  return { url: URL.createObjectURL(new Blob([data], { type: typeOf(side.path) })), data, revoke: true };
}

function same(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** 커밋 `rev`에 있던 그림 (편집기의 커밋 보기 탭). 그 커밋에 없으면 null. 다 쓰면 `URL.revokeObjectURL` */
export async function pictureAt(root: string, rev: string, path: string): Promise<{ url: string; bytes: number } | null> {
  const s = await shot(root, { rev, path });
  return s && { url: s.url, bytes: s.data.byteLength };
}

/** 작업 폴더의 그림(`url`)이 HEAD와 다른가. HEAD에 없으면(새 그림) false: 비교할 전이 없다 */
export async function differsFromHead(root: string, path: string, url: string): Promise<boolean> {
  const head = await shot(root, { rev: "HEAD", path });
  if (!head) return false;
  URL.revokeObjectURL(head.url);
  return !same(head.data, await (await fetch(url)).arrayBuffer());
}

const kb = (n: number) => (n < 1024 ? `${n}B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);

type Props = {
  root: string;
  before: Side;
  after: Side;
  /** 두 쪽의 이름 (`HEAD (마지막 커밋)`, `지금 파일` …) */
  labels: [string, string];
  /** 바뀌면 다시 읽는다 (디스크에서 그림이 바뀌었을 때) */
  version?: number;
  /** 배율을 바깥(편집기 그림 탭)이 쥐면: 배율 단추·키도 바깥이 맡는다. 없으면 이 안에서 (깃 그래프 비교 칸) */
  zoom?: Zoom;
  onZoom?: (z: Zoom) => void;
  /** 지금 보이는 배율 (뒤쪽 그림, 없으면 앞쪽) */
  onScale?: (s: number) => void;
};

export default function ImageDiff({ root, before, after, labels, version, ...outer }: Props) {
  const [own, setOwn] = useState<Zoom>(null);
  const zoom = outer.onZoom ? (outer.zoom ?? null) : own;
  const setZoom = outer.onZoom ?? setOwn;
  /** 두 쪽이 지금 보이는 배율 */
  const [scales, setScales] = useState<[number, number]>([0, 0]);
  const group = useRef(scrollGroup()).current;
  const [shots, setShots] = useState<[Shot | null, Shot | null] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sizes, setSizes] = useState<[string, string]>(["", ""]);
  const key = JSON.stringify([root, before, after, version]);
  useEffect(() => {
    let alive = true;
    let got: (Shot | null)[] = [];
    setShots(null);
    setError(null);
    setSizes(["", ""]);
    setScales([0, 0]);
    Promise.all([shot(root, before), shot(root, after)])
      .then((s) => {
        got = s;
        if (alive) setShots([s[0], s[1]]);
        else s.forEach((x) => x?.revoke && URL.revokeObjectURL(x.url));
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
      got.forEach((x) => x?.revoke && URL.revokeObjectURL(x.url));
    };
  }, [key]);

  const scale = (shots?.[1] && scales[1]) || scales[0];
  useEffect(() => {
    if (scale) outer.onScale?.(scale);
  }, [scale]);

  if (error) return <p className="img-diff-note">그림을 읽지 못했어요: {error}</p>;
  if (!shots) return <p className="img-diff-note"><Loading text="두 쪽 그림을 읽는 중…" /></p>;
  const [a, b] = shots;
  const summary =
    a && b && same(a.data, b.data)
      ? "두 그림이 같아요"
      : [
          sizes[0] && sizes[1] && (sizes[0] === sizes[1] ? `크기 그대로 ${sizes[1]}` : `${sizes[0]} → ${sizes[1]}`),
          a && b && `${kb(a.data.byteLength)} → ${kb(b.data.byteLength)}`,
        ]
          .filter(Boolean)
          .join(" · ");
  // SVG는 벡터라 맞춤이면 칸에 꽉 차게 키우고, 크기는 글의 width·height·viewBox에서 읽는다
  const isSvg = /\.svg$/i.test(after?.path ?? before?.path ?? "");
  const svgNat = (sh: Shot | null) => (isSvg && sh ? svgSize(new TextDecoder().decode(sh.data)) : null);
  const side = (s: Shot | null, i: 0 | 1) => (
    <figure className={`img-side ${i ? "add" : "del"}`}>
      <figcaption>
        <b>{labels[i]}</b>
        {s ? <span>{[sizes[i], kb(s.data.byteLength)].filter(Boolean).join(" · ")}</span> : <span>{i ? "지운 그림" : "새 그림"}</span>}
      </figcaption>
      <div className="img-frame">
        {s ? (
          <ZoomImage
            className="img-zoom"
            url={s.url}
            alt={labels[i]}
            zoom={zoom}
            onZoom={setZoom}
            group={group}
            grow={isSvg}
            natural={svgNat(s)}
            onScale={(v) => setScales((old) => (i ? [old[0], v] : [v, old[1]]))}
            onNatural={(w, h) => {
              const [nw, nh] = svgNat(s) ?? [w, h];
              const size = `${Math.round(nw)}×${Math.round(nh)}`;
              setSizes((old) => (i ? [old[0], size] : [size, old[1]]));
            }}
          />
        ) : (
          <span className="img-none">없음</span>
        )}
      </div>
    </figure>
  );
  return (
    <div
      className="img-diff"
      aria-label="그림 비교"
      // 배율을 이 안에서 쥘 때만 키도 여기서 (그림을 누르면 여기로 포커스가 온다)
      tabIndex={outer.onZoom ? undefined : -1}
      onKeyDown={(e) => {
        if (outer.onZoom) return;
        const z = zoomByKey(e.nativeEvent, zoom, scale);
        if (z === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        setZoom(z);
      }}
    >
      <div className="img-sides">
        {side(a, 0)}
        {side(b, 1)}
      </div>
      <div className="img-diff-foot">
        <p className="img-diff-sum">{summary}</p>
        {!outer.onZoom && <ZoomBar zoom={zoom} scale={scale} onZoom={setZoom} />}
      </div>
    </div>
  );
}
