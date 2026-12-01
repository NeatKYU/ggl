// Rust 쪽 office.rs의 구조와 같다.
export type Kind = "claude" | "codex" | "other";
export type Status = "working" | "idle" | "blocked" | "done" | "quiet" | "unknown";

export type Desk = {
  id: string;
  kind: Kind;
  title: string;
  project: string;
  status: Status;
  pane: string | null;
};

export type Room = {
  id: string;
  lead: Desk;
  desks: Desk[];
  done_helpers: number;
};

export type Office = {
  rooms: Room[];
  shared: Desk[];
  error: string | null;
};

export type LogEntry = {
  time: string;
  text: string;
  tone: "plain" | "ask" | "report";
};
