// Rust 쪽 office.rs, sleep.rs, git.rs, activity.rs의 구조와 같다.
/** 에이전트 종류: claude, codex, 목록(agents.rs)의 다른 에이전트 id, 직접 추가한 에이전트 id(custom-…), other (모르는 것) */
export type Kind = string;

/** 띄울 수 있는 에이전트 하나 (agents.rs `Entry`) */
export type AgentEntry = {
  id: string;
  name: string;
  /** 띄우는 명령 */
  cmd: string;
  /** 이 맥에서 찾은 실행 파일 자리. 없으면 설치되지 않았다 */
  path: string | null;
  /** 화면으로 상태를 읽을 규칙이 있다 (없으면 화면이 움직이는지로만 본다) */
  rules: boolean;
};

/** 설정에서 직접 추가한 에이전트 */
export type CustomAgent = {
  /** custom-<숫자> */
  id: string;
  name: string;
  /** 셸이 그대로 읽는 명령 (`aider --model sonnet`처럼) */
  command: string;
  /** 상태를 읽을 규칙 (목록의 에이전트 id). 없으면 화면이 움직이는지로 본다 */
  rules: string | null;
};
export type Status = "working" | "idle" | "blocked" | "done" | "quiet" | "unknown";

/** 에이전트 하나 (Rust 쪽 이름은 Desk) */
export type Desk = {
  id: string;
  kind: Kind;
  title: string;
  project: string;
  status: Status;
  pane: string | null;
  /** 일하는 폴더 (코드와 커밋을 보여 줄 저장소) */
  cwd: string;
  /** 이 에이전트가 쓰는 메모리 (MB). 팀원은 팀장 안에서 돌아서 없다. */
  mem_mb: number | null;
  /** 지금 퇴근시킬 수 있다 (쉬거나 끝낸 Claude, 일하는 팀원 없음, 뒤에서 도는 일 없음) */
  can_sleep: boolean;
  session: string | null;
  /** 뒤에서 도는 일의 수 (Claude의 뒤로 돌린 명령 · Monitor, Codex background terminal). 쉬는 중이어도 0이 아니면 쉬는 중과 다르게 그린다 */
  bg?: number;
};

/** 팀원을 띄운 에이전트(팀장)와 그 팀원들 */
export type Room = {
  id: string;
  lead: Desk;
  desks: Desk[];
  done_helpers: number;
};

export type Sleeper = {
  pane: string;
  session: string;
  title: string;
  project: string;
  kind: Kind;
  /** 퇴근한 시각 (유닉스 초) */
  slept_at: number;
  saved_mb: number;
  /** 일하던 폴더 (그 프로젝트 묶음의 + 로 띄울 곳). 예전 명부에는 없다 */
  cwd?: string;
};

/** 키퍼의 셸 자리 (탭 줄 + → 새 터미널, 에이전트가 끝나고 남은 셸). Skein을 꺼도 남는다 */
export type Shell = {
  pane: string;
  /** 지금 셸이 있는 폴더 */
  cwd: string;
  /** 셸 앞에서 돌고 있는 프로그램 (npm, cargo …) */
  program: string | null;
  /** 에이전트가 끝나고 남은 셸이면 그 종류 */
  left_by: Kind | null;
  mem_mb: number | null;
};

export type Office = {
  rooms: Room[];
  /** 팀원 없이 혼자 일하는 에이전트 */
  shared: Desk[];
  sleepers: Sleeper[];
  shells: Shell[];
  /** 깨어 있는 에이전트가 쓰는 메모리 합 (MB) */
  payroll_mb: number;
  /** 이 맥의 메모리 (MB). 에이전트 메모리가 4분의 1을 넘으면 상태 줄에서 칠한다 */
  ram_mb: number;
};

/** 이 맥 시동 디스크 (바이트): 남은 양은 Finder의 「사용 가능」과 같은 값 (지울 수 있는 캐시 포함) */
export type Disk = { free: number; total: number };

/** 화면에서 쓰는 모양: 에이전트 하나와 그 팀원 */
export type Agent = { lead: Desk; helpers: Desk[]; doneHelpers: number };

/** Claude 계정 한도 하나 (5시간, 주간, 모델별 주간). `resets_at`은 ISO 8601 */
export type Limit = { name: string; percent: number; resets_at: string | null };

/** 저장된 Claude 계정 (ccsw). `n`은 ccsw 번호, 사용량 `error`: dead · expired · failed */
export type Account = {
  n: number;
  email: string;
  plan: string;
  current: boolean;
  usage: { fetched_at: number; limits: Limit[]; error: string | null } | null;
};

/** 퇴근시키기 결과 하나 */
export type Outcome = {
  pane: string;
  title: string;
  ok: boolean;
  message: string;
  saved_mb: number;
};

// ── 활동 (대화 기록 끝부분) ──

export type Said = { text: string; /** 밀리초. 0이면 모름 */ time: number };

export type ToolGroup = "read" | "write" | "shell" | "web" | "agent" | "mcp" | "other";

export type ToolUse = {
  name: string;
  group: ToolGroup;
  target: string;
  time: number;
  /** 결과가 왔다. 아직이면 하는 중이거나 허락을 기다리는 중 */
  done: boolean;
  failed: boolean;
};

export type HelperActivity = {
  id: string;
  title: string;
  status: "working" | "quiet" | "done";
  last: ToolUse | null;
  time: number;
};

/** 뒤에서 도는 일 (사무실의 하청): 뒤로 돌린 명령과 Monitor. 에이전트가 쉬거나 끝낸 뒤에도 돈다 */
export type Background = {
  /** Claude의 작업 번호 */
  id: string;
  /** shell = 명령, watch = Monitor (명령의 출력을 지켜본다) */
  kind: "shell" | "watch";
  /** 설명, 없으면 명령 첫 줄 */
  label: string;
  /** 시작한 시각 (밀리초) */
  time: number;
};

/** 컨텍스트: 마지막 답이 읽은 토큰, 이 기록에서 본 마지막 자동 압축 직전 토큰 (못 봤으면 0) */
export type Context = { tokens: number; compact_at: number };


export type Activity = {
  found: boolean;
  prompt: Said | null;
  reply: Said | null;
  /** 최신이 먼저 */
  tools: ToolUse[];
  helpers: HelperActivity[];
  /** 지금 뒤에서 도는 일, 오래된 것이 먼저 */
  background: Background[];
  /** 사무실 팀별 안내판의 컨텍스트 */
  context?: Context | null;
};

// ── git ──

export type Changed = {
  path: string;
  /** M 고침 · A 새로 넣음 · D 지움 · R 이름 바꿈 · ? 아직 git에 없음 */
  status: string;
  added: number | null;
  removed: number | null;
  untracked: boolean;
  /** 이름이 바뀐 파일의 옛 경로 */
  old_path?: string | null;
};

export type Project = {
  root: string;
  branch: string;
  /** 올리지 않은 커밋 수 */
  ahead: number | null;
  /** 받지 않은 커밋 수 */
  behind: number | null;
  files: Changed[];
};

export type Ref = { name: string; kind: "head" | "branch" | "remote" | "tag" };

export type GraphRow = {
  /** 커밋 안 한 변경 줄은 비어 있다 */
  sha: string;
  short: string;
  subject: string;
  author: string;
  time: number;
  refs: Ref[];
  merge: boolean;
  lane: number;
  color: number;
  /** [시작 레인, 끝 레인, 색, 점선이면 1] */
  edges: [number, number, number, number][];
};

export type Graph = { root: string; branch: string; rows: GraphRow[]; lanes: number; more: boolean };

/** 깃 그래프에서 저장소를 바꾸는 작업 (Rust ops.rs의 Op) */
export type GitOp =
  | { kind: "checkout"; branch: string }
  | { kind: "checkoutRemote"; remote: string }
  | { kind: "pull" }
  | { kind: "push"; remote: string; refspec: string; upstream: boolean }
  | { kind: "fetch" }
  | { kind: "merge"; what: string }
  | { kind: "cherryPick"; sha: string }
  | { kind: "abort"; state: "merge" | "cherryPick" | "rebase" }
  | { kind: "tag"; name: string; sha: string; message: string | null }
  | { kind: "pushTag"; remote: string; refname: string };

/** 메뉴·단추 하나 */
export type GitItem = {
  text: string;
  op: GitOp;
  /** 실행 전에 확인 창으로 묻는다 */
  confirm: boolean;
  command: string;
  hint: string | null;
  progress: string;
  failed: string;
};

/** 커밋 줄의 오른쪽 클릭 메뉴 */
export type GitMenu = { groups: GitItem[][]; tag: boolean; tag_pushes: GitItem[]; names: string[] };

/** 깃 그래프 머리의 단추 */
export type GitBar = {
  branch: string | null;
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
  pull: GitItem | null;
  pushes: GitItem[];
  push_hint: string | null;
  fetch: GitItem | null;
  stalled: string | null;
  abort: GitItem | null;
};

export type CommitInfo = {
  sha: string;
  short: string;
  subject: string;
  body: string;
  author: string;
  email: string;
  time: number;
  parents: string[];
  files: Changed[];
};

// ── 편집기 ──

export type Opened = {
  text: string;
  /** 디스크 시각 (밀리초). 저장할 때 그대로 돌려준다. */
  mtime: number;
  /** UTF-8이 아니어서 읽기만 하는 파일 */
  readonly: boolean;
};

export type LspItem = {
  label: string;
  kind: number | null;
  detail: string | null;
  insert: string;
  /** [시작 줄, 시작 글자, 끝 줄, 끝 글자] */
  range: [number, number, number, number] | null;
};

export type Problem = {
  from: [number, number];
  to: [number, number];
  /** 1 오류 · 2 경고 · 3 정보 · 4 힌트 */
  severity: number;
  message: string;
};

export type Diagnostics = { path: string; problems: Problem[] };

export type LspStatus = {
  lang: string;
  root: string;
  mem_mb: number;
  /** 프로젝트를 분석하는 중 */
  busy: boolean;
};

/** 파일 탭 하나를 여는 방법. rev가 있으면 그 커밋의 바뀐 부분을 읽기만 한다. */
/** 열 파일. `line`은 대화창에서 `파일:줄`을 눌러 열 때 그 줄로 간다 (탭을 가르는 키에는 안 들어간다).
 *  `col`·`len`이 있으면 그 줄의 그 자리(UTF-16 글자)를 골라 두고(⇧⌘F 찾은 곳), `focus`면 편집기에 포커스 */
export type FileRef = { root: string; path: string; rev?: string; diff?: boolean; line?: number; col?: number; len?: number; focus?: boolean };

/** 편집기에서 열어 달라는 요청. n이 바뀔 때마다 한 번 연다. */
export type OpenRequest = FileRef & { key: string; n: number };

/** 파일 탭의 표시 (저장 안 함, 디스크와 부딪힘) */
export type FileFlags = { dirty: boolean; conflict: boolean };

/** 가운데 탭 하나 */
export type Tab =
  | { key: string; kind: "file"; file: FileRef }
  | {
      key: string;
      kind: "agent";
      id: string;
      /** 열 때의 제목 (에이전트가 끝나도 남는다) */
      title: string;
      /** 목록에서 한 번 눌러 연 미리보기 탭. 다른 에이전트를 누르면 이 탭이 바뀐다. */
      preview: boolean;
    }
  | { key: string; kind: "git"; root: string }
  /** 탭 줄의 +로 연 터미널: ggl 안에서 그 폴더의 셸 (탭을 닫으면 셸도 끝난다) */
  | { key: string; kind: "term"; pane: string; title: string; cwd: string }
  /** 설정 (하나만) */
  | { key: string; kind: "settings" }
  /** 일 장부 (하나만, 2026-12-15): 에이전트로 한 일이 어디까지 나갔는지 */
  | { key: string; kind: "ledger" };

// ── 일 장부 (ledger.rs) ──

/** 한 단계(개발계 · 운영)에 나갔다고 볼 곳 */
export type LedgerTarget =
  | { kind: "unknown" }
  | { kind: "skip" }
  | { kind: "branch"; name: string }
  | { kind: "tag"; globs: string[] }
  | { kind: "store"; bundle: string };

export type LedgerRepoConfig = {
  key: string;
  root: string;
  on: boolean;
  dev: LedgerTarget;
  prod: LedgerTarget;
  android: LedgerTarget;
  more_tags: string[];
};

export type LedgerConfig = { done: boolean; repos: LedgerRepoConfig[] };

/** 처음 설정: 지난 30일 동안 에이전트가 일한 저장소 */
export type LedgerCandidate = { key: string; root: string; talks: number; on: boolean };

/** 찾은 배포 규칙에서 사람이 확인할 칸 (dev | prod | android | tags) */
export type LedgerAsk = {
  id: string;
  label: string;
  options: { label: string; target: LedgerTarget }[];
  pick: number;
  why: string;
  unsure: boolean;
};

export type LedgerFound = { key: string; root: string; sure: boolean; asks: LedgerAsk[]; notes: string[] };

export type LedgerTalk = {
  id: string;
  title: string;
  cwd: string;
  last: number;
  prompt: string;
  reply: string;
  files: number;
  /** 지금 떠 있는 에이전트 (목록 id) */
  agent: string | null;
  /** 퇴근한 에이전트 (자리) */
  sleeper: string | null;
};

export type LedgerItem = {
  id: string;
  repo: string;
  root: string;
  branch: string;
  kind: "wip" | "branch" | "merged" | "direct";
  title: string;
  subject: string;
  /** 0 작업 중 · 1 커밋 · 2 올림 · 3 개발계 · 4 운영 */
  stage: number;
  dirty: number;
  unpushed: number;
  upstream: boolean;
  commits: number;
  missing_dev: number | null;
  missing_prod: number | null;
  last: number;
  talks: LedgerTalk[];
  need: "dirty" | "unpushed" | "waiting" | "stale" | null;
  shipped: boolean;
  since: number;
};

/** 기능 (2026-12-17): 저장소를 넘어 같이 나가야 하는 일. 같은 브랜치 이름 · 같은 작업 번호 · 그 일 하나만 다룬 대화로만 잇는다 */
export type LedgerFeature = {
  id: string;
  title: string;
  /** 조각 (LedgerItem id) */
  parts: string[];
  /** 이은 까닭 */
  why: string[];
  /** 같이 접어 둘 긴 대화 (LedgerTopic id). 같이 나가야 한다는 뜻은 아니다 */
  topic: string | null;
  /** split 앱이 먼저 운영에 나갔는데 다른 저장소는 아직 · order 앱보다 다른 저장소가 먼저 운영에 · local 로컬에 묵음 · wait 개발계에서 오래 기다림 */
  problem: "split" | "order" | "local" | "wait" | null;
};

/** 여러 기능을 오간 긴 대화 */
export type LedgerTopic = { id: string; title: string };

export type LedgerRepoView = {
  key: string;
  name: string;
  root: string;
  dev: string | null;
  prod: string | null;
  dev_skip: boolean;
  /** 앱: 개발계가 없고 운영이 태그 · 앱스토어 */
  app: boolean;
  prod_at: number;
};

export type Ledger = {
  done: boolean;
  checked_at: number;
  repos: LedgerRepoView[];
  items: LedgerItem[];
  features: LedgerFeature[];
  topics: LedgerTopic[];
  need: number;
  errors: string[];
};
