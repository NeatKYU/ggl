// 미리보기용 가짜 시작 화면 통계 (mock.ts가 `usage_*` 명령에서 불러온다, 개발 빌드에만).
// 숫자는 2026-12-17 이 맥에서 센 값을 닮게 지었다. 주소 값 usage=wait(세는 중) · fail(못 셈) · empty(처음 깐 맥)
import type { Key, Period, RecentFolder, Usage } from "./Start";

const DAY = 86_400_000;
const HOME = "/Users/sun";

const FOLDERS: RecentFolder[] = [
  { name: "Sun-Onboarding", path: `${HOME}/dev/Sun-Onboarding`, short: "~/dev/Sun-Onboarding" },
  { name: "freezz-web-client", path: `${HOME}/dev/freezz-web-client`, short: "~/dev/freezz-web-client" },
  { name: "mobility-core-service", path: `${HOME}/dev/mobility-core-service`, short: "~/dev/mobility-core-service" },
  { name: "skein", path: `${HOME}/skein`, short: "~/skein" },
];

/** 늘 같은 난수 (그림이 새로 고칠 때마다 바뀌지 않게) */
function random(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

/** `n`칸에 합이 `total`이 되게 나눈다 (`weight`가 0인 칸은 0) */
function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => Math.round((total * w) / sum));
}

export function mockUsage(cmd: string): Promise<unknown> {
  const mode = new URLSearchParams(location.search).get("usage");
  if (mode === "wait") return new Promise(() => {});
  if (mode === "fail") return Promise.reject("기록 폴더를 못 읽었어요");
  if (cmd === "usage_folders") return Promise.resolve(mode === "empty" ? [] : FOLDERS);

  const now = new Date();
  const today = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / DAY);
  const hour = now.getHours();
  const weekday = (d: number) => (new Date(d * DAY).getUTCDay() + 6) % 7;
  const monday = today - weekday(today);
  const grassFrom = monday - 20 * 7;
  if (mode === "empty") {
    const zero = (key: Key, start: number, n: number): Period =>
      ({ key, tokens: 0, cost: 0, agents: 0, codex: 0, peak: 0, record: false, work_ms: 0, start, bars: Array(n).fill(0) });
    return Promise.resolve({
      today,
      hour,
      first: today,
      periods: [zero("today", today, 24), zero("week", monday, 7), zero("d30", today - 29, 30), zero("all", monday, 1)],
      grass_from: grassFrom,
      days: Array(today - grassFrom + 1).fill([0, 0]),
    } satisfies Usage);
  }

  const first = today - 139;
  const rnd = random(today);
  // 날마다: 주말은 가끔 쉬고, 최근으로 올수록 많이
  const daily = Array.from({ length: today - grassFrom + 1 }, (_, i) => {
    const d = grassFrom + i;
    if (d < first) return 0;
    if (d === today) return 880_000_000;
    if (weekday(d) >= 5 && rnd() < 0.6) return 0;
    if (rnd() < 0.12) return 0;
    const late = (d - first) / (today - first);
    return Math.round((0.08 + 0.9 * late * late) * (0.4 + rnd()) * 900_000_000);
  });
  const days: [number, number][] = daily.map((t) => [t, t ? Math.max(1, Math.round(t / 40_000_000)) : 0]);
  const sumFrom = (d: number) => daily.slice(Math.max(0, d - grassFrom)).reduce((a, b) => a + b, 0);
  const hourly = spread(
    880_000_000,
    Array.from({ length: 24 }, (_, h) => (h > hour || h < 8 ? 0 : 0.3 + rnd() + (h >= 13 && h <= 16 ? 1 : 0))),
  );
  const weeks = Math.floor((today - (first - weekday(first))) / 7) + 1;
  const weekly = Array.from({ length: weeks }, (_, w) => {
    const s = first - weekday(first) + 7 * w;
    return daily.slice(Math.max(0, s - grassFrom), Math.max(0, s - grassFrom + 7)).reduce((a, b) => a + b, 0);
  });
  const usage: Usage = {
    today,
    hour,
    first,
    periods: [
      { key: "today", tokens: 880_000_000, cost: 387, agents: 23, codex: 2, peak: 10, record: true, work_ms: 11 * 3.6e6, start: today, bars: hourly },
      {
        key: "week",
        tokens: sumFrom(monday),
        cost: 1934,
        agents: 47,
        codex: 4,
        peak: 10,
        record: true,
        work_ms: 76 * 3.6e6,
        start: monday,
        bars: Array.from({ length: 7 }, (_, i) => daily[monday + i - grassFrom] ?? 0),
      },
      {
        key: "d30",
        tokens: sumFrom(today - 29),
        cost: 6800,
        agents: 199,
        codex: 21,
        peak: 10,
        record: true,
        work_ms: 255 * 3.6e6,
        start: today - 29,
        bars: Array.from({ length: 30 }, (_, i) => daily[today - 29 + i - grassFrom] ?? 0),
      },
      {
        key: "all",
        tokens: sumFrom(first),
        cost: 9293,
        agents: 352,
        codex: 46,
        peak: 10,
        record: true,
        work_ms: 372 * 3.6e6,
        start: first - weekday(first),
        bars: weekly,
      },
    ],
    grass_from: grassFrom,
    days,
  };
  return Promise.resolve(usage);
}
