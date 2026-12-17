// 아래 상태 줄의 저장공간: 이 맥에 남은 GB (2026-12-17 「이 맥의 저장공간을 좀 띄워줄 수 있나」).
// 켤 때 · 1분마다(창이 가려져 있으면 건너뜀) · 창이 앞으로 올 때 묻는다. 남은 양은 Finder의 「사용 가능」과 같은 값.
// 설정 › 모양 › 저장공간 보이기(`showDisk`, 처음 꺼짐)를 켠 사람만 그린다: 꺼져 있으면 이 칸이 없어서 묻지도 않는다.
import { useEffect, useState } from "react";
import { call } from "./bridge";
import { HardDrive } from "./icons";
import type { Disk } from "./types";

/** 이만큼보다 적게 남으면 메모리처럼 주황으로 칠한다 */
const LOW = 20e9;
const EVERY_MS = 60_000;

/** 바이트 → Finder처럼 1000 단위 GB. 10GB 아래만 소수 한 자리 */
export function gb(bytes: number): string {
  const n = bytes / 1e9;
  return n >= 10 ? `${Math.round(n)}GB` : `${n.toFixed(1)}GB`;
}

export function DiskItem() {
  const [disk, setDisk] = useState<Disk | null>(null);
  useEffect(() => {
    const load = () => {
      if (!document.hidden) call<Disk | null>("disk_free").then(setDisk).catch(() => {});
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    window.addEventListener("focus", load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);
  if (!disk) return null;
  const low = disk.free < LOW;
  const used = Math.round((1 - disk.free / disk.total) * 100);
  return (
    <span
      className={`sb-item${low ? " heavy" : ""}`}
      title={
        `저장공간 ${(disk.free / 1e9).toFixed(1)}GB 남음 · 전체 ${gb(disk.total)} 가운데 ${used}% 씀` +
        ` (Finder의 「사용 가능」과 같은 값)${low ? ` · ${gb(LOW)}보다 적게 남았어요` : ""}`
      }
    >
      <HardDrive size={12} /> {gb(disk.free)} 남음
    </span>
  );
}
