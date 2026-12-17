//! 채팅 보기 (설정 › 실험실, 2026-12-16 「말풍선이 제일 나아」, 캔버스 「Skein 시안 모음」 › 채팅 보기 (실험) › 시안 1):
//! Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`)을 말풍선 줄로 읽는다.
//! 줄은 넷: 시킨 일 · 답(마크다운 그대로) · 도구 묶음(답과 답 사이에 이어진 도구 사용) · 알림(멈춤 · 자동 압축).
//! 키퍼 · 홀더 · 대화창은 그대로이고, 화면이 채팅을 볼 때만 부른다.
//! 처음에는 기록 끝 2MB만, 그 뒤로는 새로 붙은 줄만 읽고 (`activity.rs`와 같은 방식), 화면에는 화면이 가진 것 뒤만 보낸다.
//! 더 앞은 「앞 대화 더 보기」로 2MB씩 (`older`).
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use serde_json::Value;

use crate::activity;

/// 처음 읽을 때 기록 끝에서 이만큼. 말풍선이 `FIRST_ITEMS`보다 적으면 4배씩 `MAX_FIRST_TAIL`까지 넓힌다.
/// 앞 대화를 더 볼 때는 한 번에 `OLDER_CHUNK`
const FIRST_TAIL: u64 = 2 * 1024 * 1024;
const FIRST_ITEMS: usize = 40;
const MAX_FIRST_TAIL: u64 = 32 * 1024 * 1024;
const OLDER_CHUNK: u64 = 2 * 1024 * 1024;
/// 따라 읽으며 쥐고 있는 줄 수. 넘으면 앞에서 버린다 (화면은 이미 받은 것을 그대로 쥔다)
const MAX_ITEMS: usize = 400;
/// 이보다 긴 도구 결과 줄(그림을 읽은 결과는 한 줄이 몇 MB)은 풀지 않고 결과 번호만 찾는다
const BIG_LINE: usize = 256 * 1024;
/// 따라 읽는 기록 파일 수. 넘으면 처음부터 다시 읽는다
const MAX_FOLLOWED: usize = 16;
/// 답 한 덩어리의 글자 수 상한 (넘으면 끝만 남긴다)
const MAX_TEXT: usize = 40_000;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Item {
    /// 사람이 시킨 일
    Me { text: String, time: i64 },
    /// Claude의 답 (마크다운). 같은 메시지의 글 조각은 하나로 잇는다
    Ai {
        text: String,
        time: i64,
        #[serde(skip)]
        msg: String,
    },
    /// 답과 답 사이에 이어진 도구 사용
    Tools { tools: Vec<Tool>, time: i64 },
    /// 멈춤 · 자동 압축 같은 알림
    Note { text: String, time: i64 },
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Tool {
    pub name: String,
    /// read | write | shell | web | agent | mcp | other (`activity.rs`의 `describe`와 같다)
    pub group: String,
    /// 읽거나 고친 파일(작업 폴더 기준), 돌린 명령, 찾은 말 등
    pub target: String,
    /// 고친 줄 수 (Edit · MultiEdit · Write만, 대강: 바꾸기 전 · 뒤 글의 줄 수)
    pub add: u32,
    pub del: u32,
    /// 결과가 왔다. 아직이면 하는 중이거나 허락을 기다린다
    pub done: bool,
    pub failed: bool,
}

/// 화면에 보내는 것: 화면이 가진 줄(`have`) 뒤, 바뀐 줄이 있으면 그 줄부터
#[derive(Serialize, Default, Debug)]
pub struct Chat {
    /// 대화 기록을 찾았다 (아직 아무것도 안 시킨 Claude는 없다)
    pub found: bool,
    /// 따라 읽기를 새로 시작할 때마다 바뀐다. 화면이 가진 것과 다르면 화면은 처음부터 다시 받는다
    pub epoch: u64,
    /// `items` 첫 줄의 번호 (이 따라 읽기에서 센 번호)
    pub from: usize,
    pub items: Vec<Item>,
    /// 이 따라 읽기가 시작한 기록 바이트. 0보다 크면 앞에 더 있다 (`older`)
    pub start: u64,
}

#[derive(Serialize, Default, Debug)]
pub struct Older {
    pub items: Vec<Item>,
    pub start: u64,
}

/// 줄을 먹여 말풍선 줄을 만든다
#[derive(Default)]
struct Feed {
    items: Vec<Item>,
    /// `items[0]`의 번호 (앞에서 버린 줄 수)
    base: usize,
    /// 결과를 기다리는 도구 사용: 도구 사용 id → (줄 번호, 묶음 안 자리)
    open: HashMap<String, (usize, usize)>,
    /// 이번에 먹인 줄로 새로 생기거나 바뀐 줄 가운데 가장 앞 번호
    touched: Option<usize>,
}

impl Feed {
    fn touch(&mut self, seq: usize) {
        self.touched = Some(self.touched.map_or(seq, |t| t.min(seq)));
    }

    fn push(&mut self, item: Item) {
        let seq = self.base + self.items.len();
        self.items.push(item);
        self.touch(seq);
    }

    fn line(&mut self, line: &str, cwd: &str) {
        if line.len() > BIG_LINE && line.contains("\"tool_use_id\":\"") {
            return self.big(line);
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        if v["isSidechain"].as_bool() == Some(true) {
            return;
        }
        let time = v["timestamp"].as_str().and_then(activity::iso_ms).unwrap_or(0);
        let content = &v["message"]["content"];
        match v["type"].as_str() {
            Some("assistant") => {
                let msg = v["message"]["id"].as_str().unwrap_or_default();
                for item in content.as_array().into_iter().flatten() {
                    match item["type"].as_str() {
                        Some("text") => {
                            let text = item["text"].as_str().unwrap_or_default().trim();
                            if !text.is_empty() {
                                self.answer(text, time, msg);
                            }
                        }
                        Some("tool_use") => {
                            let name = item["name"].as_str().unwrap_or_default();
                            let input = &item["input"];
                            let (group, target) = activity::describe(name, input, cwd);
                            let (add, del) = changed(name, input);
                            let tool = Tool {
                                name: name.to_string(),
                                group: group.into(),
                                target,
                                add,
                                del,
                                done: false,
                                failed: false,
                            };
                            self.tool(item["id"].as_str().unwrap_or_default(), tool, time);
                        }
                        _ => {}
                    }
                }
            }
            Some("user") => {
                let meta = v["isMeta"].as_bool() == Some(true);
                if let Some(text) = content.as_str() {
                    self.said(text, meta, time);
                }
                for item in content.as_array().into_iter().flatten() {
                    match item["type"].as_str() {
                        Some("tool_result") => {
                            let failed = item["is_error"].as_bool() == Some(true);
                            self.result(item["tool_use_id"].as_str().unwrap_or_default(), failed);
                        }
                        Some("text") => self.said(item["text"].as_str().unwrap_or_default(), meta, time),
                        _ => {}
                    }
                }
            }
            // 에이전트가 일하는 동안 보낸 말은 user 줄이 아니라 「줄 서 있던 명령」으로 남는다 (2026-12-16 「채팅했는데 내 채팅 내용이 안 나오네」):
            // {"type":"attachment","attachment":{"type":"queued_command","prompt":"…","origin":{"kind":"human"}}}
            Some("attachment") if v["attachment"]["type"].as_str() == Some("queued_command") => {
                let a = &v["attachment"];
                let human = a["origin"]["kind"].as_str().is_none_or(|k| k == "human");
                let text = match &a["prompt"] {
                    Value::String(t) => t.clone(),
                    Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
                    _ => String::new(),
                };
                if human && a["commandMode"].as_str().is_none_or(|m| m == "prompt") {
                    self.said(&text, false, time);
                }
            }
            Some("system") if v["subtype"].as_str() == Some("compact_boundary") => {
                let auto = v["compactMetadata"]["trigger"].as_str() == Some("auto");
                let text = if auto { "대화가 길어서 자동으로 줄였어요" } else { "대화를 줄였어요" };
                self.push(Item::Note { text: text.into(), time });
            }
            _ => {}
        }
    }

    /// 아주 긴 도구 결과 줄: 풀지 않고 결과 번호만 찾아 끝난 것으로 둔다
    fn big(&mut self, line: &str) {
        if line.contains("\"isSidechain\":true") {
            return;
        }
        let failed = line.contains("\"is_error\":true");
        const KEY: &str = "\"tool_use_id\":\"";
        let mut rest = line;
        while let Some(i) = rest.find(KEY) {
            rest = &rest[i + KEY.len()..];
            let id: String = rest.chars().take_while(|c| *c != '"').collect();
            self.result(&id, failed);
        }
    }

    fn said(&mut self, text: &str, meta: bool, time: i64) {
        let t = text.trim();
        if t.starts_with("[Request interrupted") {
            self.push(Item::Note { text: "멈췄어요".into(), time });
        } else if !meta && activity::is_prompt(t) {
            self.push(Item::Me { text: t.to_string(), time });
        }
    }

    fn answer(&mut self, text: &str, time: i64, msg: &str) {
        let seq = self.base + self.items.len();
        if let Some(Item::Ai { text: last, msg: m, .. }) = self.items.last_mut() {
            if !msg.is_empty() && m == msg {
                last.push_str("\n\n");
                last.push_str(text);
                *last = clip_tail(last, MAX_TEXT);
                return self.touch(seq - 1);
            }
        }
        self.push(Item::Ai { text: clip_tail(text, MAX_TEXT), time, msg: msg.to_string() });
    }

    fn tool(&mut self, id: &str, tool: Tool, time: i64) {
        let seq = self.base + self.items.len();
        if let Some(Item::Tools { tools, .. }) = self.items.last_mut() {
            tools.push(tool);
            let at = tools.len() - 1;
            self.open.insert(id.to_string(), (seq - 1, at));
            return self.touch(seq - 1);
        }
        self.push(Item::Tools { tools: vec![tool], time });
        self.open.insert(id.to_string(), (seq, 0));
    }

    fn result(&mut self, id: &str, failed: bool) {
        let Some((seq, at)) = self.open.remove(id) else { return };
        let Some(Item::Tools { tools, .. }) = seq.checked_sub(self.base).and_then(|i| self.items.get_mut(i)) else {
            return;
        };
        if let Some(t) = tools.get_mut(at) {
            t.done = true;
            t.failed = failed;
            self.touch(seq);
        }
    }

    /// 쥐는 줄이 너무 많으면 앞에서 버린다
    fn trim(&mut self) {
        let over = self.items.len().saturating_sub(MAX_ITEMS);
        if over == 0 {
            return;
        }
        self.items.drain(..over);
        self.base += over;
        let base = self.base;
        self.open.retain(|_, (seq, _)| *seq >= base);
    }
}

/// Edit · MultiEdit · Write가 고친 줄 수 (더한 줄, 뺀 줄). 대강: 바꾸기 전 · 뒤 글의 줄 수
fn changed(name: &str, input: &Value) -> (u32, u32) {
    let lines = |v: &Value| v.as_str().map_or(0, |s| s.lines().count() as u32);
    match name {
        "Edit" => (lines(&input["new_string"]), lines(&input["old_string"])),
        "MultiEdit" => input["edits"].as_array().into_iter().flatten().fold((0, 0), |(a, d), e| {
            (a + lines(&e["new_string"]), d + lines(&e["old_string"]))
        }),
        "Write" => (lines(&input["content"]), 0),
        _ => (0, 0),
    }
}

/// 끝 `max`글자만 (앞을 잘랐으면 「…」로 시작)
fn clip_tail(text: &str, max: usize) -> String {
    let n = text.chars().count();
    if n <= max {
        return text.to_string();
    }
    let (at, _) = text.char_indices().nth(n - max).unwrap_or((0, ' '));
    format!("…{}", &text[at..])
}

/// 기록 하나를 따라 읽는 상태
#[derive(Default)]
struct Follow {
    epoch: u64,
    /// 여기까지 읽었다 (줄 끝 바이트)
    offset: u64,
    /// 여기부터 읽었다 (줄 처음 바이트)
    start: u64,
    feed: Feed,
}

fn followed() -> &'static Mutex<HashMap<PathBuf, Follow>> {
    static FOLLOWED: OnceLock<Mutex<HashMap<PathBuf, Follow>>> = OnceLock::new();
    FOLLOWED.get_or_init(Default::default)
}

fn next_epoch() -> u64 {
    static EPOCH: AtomicU64 = AtomicU64::new(1);
    EPOCH.fetch_add(1, Ordering::Relaxed)
}

/// 대화 기록을 따라 읽어 화면이 가진 줄(`have`, 그때의 `epoch`) 뒤를 돌려준다
pub fn read(session: &str, cwd: &str, have: usize, epoch: u64) -> Chat {
    match activity::transcript(session) {
        Some(path) => read_path(&path, cwd, have, epoch),
        None => Chat::default(),
    }
}

fn read_path(path: &Path, cwd: &str, have: usize, epoch: u64) -> Chat {
    let Ok(mut f) = File::open(path) else { return Chat::default() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut all = followed().lock().unwrap();
    if all.len() >= MAX_FOLLOWED && !all.contains_key(path) {
        all.clear();
    }
    let r = all.entry(path.to_path_buf()).or_insert_with(|| Follow { epoch: next_epoch(), ..Default::default() });
    // 파일이 줄었으면 (다시 쓰였으면) 처음부터
    if r.offset > len {
        *r = Follow { epoch: next_epoch(), ..Default::default() };
    }
    r.feed.touched = None;
    if r.offset == 0 {
        // 처음: 끝 2MB에서 말풍선이 모자라면 (그림을 읽은 결과가 몇 MB씩이라 끝 2MB에 몇 줄 없기도 하다) 4배씩 넓힌다
        let mut tail = FIRST_TAIL;
        loop {
            if let Some((feed, start, end)) = window(&mut f, len.saturating_sub(tail), len, cwd) {
                if feed.items.len() >= FIRST_ITEMS || start == 0 || tail >= MAX_FIRST_TAIL {
                    (r.feed, r.start, r.offset) = (feed, start, end);
                    break;
                }
            } else if tail >= MAX_FIRST_TAIL || tail >= len {
                break;
            }
            tail *= 4;
        }
    } else {
        let mut buf = Vec::new();
        // 쓰는 중인 마지막 줄(줄바꿈 전)은 다음에 읽는다
        if f.seek(SeekFrom::Start(r.offset)).is_ok() && f.read_to_end(&mut buf).is_ok() {
            if let Some(end) = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1) {
                for line in String::from_utf8_lossy(&buf[..end]).lines() {
                    r.feed.line(line, cwd);
                }
                r.offset += end as u64;
            }
        }
    }
    r.feed.trim();
    let base = r.feed.base;
    let total = base + r.feed.items.len();
    let from = if epoch == r.epoch {
        // 화면이 가진 마지막 줄은 늘 다시 보낸다 (도구 결과가 붙거나 답이 이어졌을 수 있다)
        have.saturating_sub(1).min(r.feed.touched.unwrap_or(total)).clamp(base, total)
    } else {
        base
    };
    Chat { found: true, epoch: r.epoch, from, items: r.feed.items[from - base..].to_vec(), start: r.start }
}

/// 기록의 `from`부터 `to`까지를 읽어 말풍선으로: (말풍선, 읽기 시작한 줄 처음, 읽은 줄 끝).
/// 중간부터면 잘린 첫 줄은 버리고, 끝의 쓰는 중인 줄은 남긴다. 다 쓴 줄이 하나도 없으면 None
fn window(f: &mut File, from: u64, to: u64, cwd: &str) -> Option<(Feed, u64, u64)> {
    let mut buf = vec![0; (to - from) as usize];
    f.seek(SeekFrom::Start(from)).ok()?;
    f.read_exact(&mut buf).ok()?;
    let first = if from > 0 { buf.iter().position(|b| *b == b'\n')? + 1 } else { 0 };
    let end = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1).filter(|&e| e > first)?;
    let mut feed = Feed::default();
    for line in String::from_utf8_lossy(&buf[first..end]).lines() {
        feed.line(line, cwd);
    }
    Some((feed, from + first as u64, from + end as u64))
}

/// 「앞 대화 더 보기」: 기록의 `before` 바이트(줄 처음) 앞 2MB를 따로 읽는다. 그 뒤에 대화가 이어졌으니 도구는 다 끝난 것으로 둔다
pub fn older(session: &str, cwd: &str, before: u64) -> Older {
    match activity::transcript(session) {
        Some(path) => older_path(&path, cwd, before),
        None => Older::default(),
    }
}

fn older_path(path: &Path, cwd: &str, before: u64) -> Older {
    let Ok(mut f) = File::open(path) else { return Older::default() };
    let start = before.saturating_sub(OLDER_CHUNK);
    let Some((mut feed, start, _)) = window(&mut f, start, before, cwd) else { return Older { items: vec![], start } };
    for item in &mut feed.items {
        if let Item::Tools { tools, .. } = item {
            tools.iter_mut().for_each(|t| t.done = true);
        }
    }
    Older { items: feed.items, start }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn line(v: Value) -> String {
        format!("{v}\n")
    }

    fn sample() -> String {
        let ts = "2026-12-16T05:00:00.000Z";
        [
            line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":"채팅 보기 붙여줘"}})),
            line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m1","content":[{"type":"text","text":"볼게요."}]}})),
            line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m1","content":[
                {"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/r/src/a.rs"}}]}})),
            line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m1","content":[
                {"type":"tool_use","id":"t2","name":"Edit","input":{"file_path":"/r/src/a.rs","old_string":"a\nb","new_string":"a\nb\nc"}}]}})),
            line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}})),
            line(serde_json::json!({"type":"user","timestamp":ts,"isSidechain":true,"message":{"content":"팀원 안쪽"}})),
            line(serde_json::json!({"type":"user","timestamp":ts,"isMeta":true,"message":{"content":"메타"}})),
            line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":"<command-name>/clear</command-name>"}})),
        ]
        .concat()
    }

    #[test]
    fn reads_bubbles_and_follows_new_lines() {
        let dir = std::env::temp_dir().join(format!("skein-chat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.jsonl");
        std::fs::write(&path, sample()).unwrap();

        let c = read_path(&path, "/r", 0, 0);
        assert!(c.found);
        assert_eq!(c.from, 0);
        assert_eq!(c.items.len(), 3, "{:?}", c.items);
        assert!(matches!(&c.items[0], Item::Me { text, .. } if text == "채팅 보기 붙여줘"));
        assert!(matches!(&c.items[1], Item::Ai { text, .. } if text == "볼게요."));
        let Item::Tools { tools, .. } = &c.items[2] else { panic!() };
        assert_eq!(tools.len(), 2);
        assert_eq!((tools[0].group.as_str(), tools[0].target.as_str(), tools[0].done), ("read", "src/a.rs", true));
        assert_eq!((tools[1].add, tools[1].del, tools[1].done), (3, 2, false));

        // 아무것도 안 붙었으면 화면이 가진 마지막 줄만 다시
        let same = read_path(&path, "/r", 3, c.epoch);
        assert_eq!((same.from, same.items.len()), (2, 1));

        // 결과가 오고 답이 이어지면: 바뀐 도구 묶음부터
        let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        let ts = "2026-12-16T05:00:09.000Z";
        f.write_all(
            [
                line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":[
                    {"type":"tool_result","tool_use_id":"t2","content":"bad","is_error":true}]}})),
                line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m2","content":[{"type":"text","text":"고쳤어요."}]}})),
                line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":"[Request interrupted by user]"}})),
            ]
            .concat()
            .as_bytes(),
        )
        .unwrap();
        let next = read_path(&path, "/r", 3, c.epoch);
        assert_eq!(next.from, 2);
        assert_eq!(next.items.len(), 3);
        let Item::Tools { tools, .. } = &next.items[0] else { panic!() };
        assert!(tools[1].done && tools[1].failed);
        assert!(matches!(&next.items[2], Item::Note { text, .. } if text == "멈췄어요"));

        // 다른 epoch(화면이 처음 보는 것)이면 처음부터
        let again = read_path(&path, "/r", 5, 999_999);
        assert_eq!((again.from, again.items.len()), (0, 5));

        // 앞 대화: 끝까지 따로 읽고, 도구는 끝난 것으로
        let len = std::fs::metadata(&path).unwrap().len();
        let old = older_path(&path, "/r", len);
        assert_eq!(old.start, 0);
        assert!(old.items.iter().all(|i| !matches!(i, Item::Tools { tools, .. } if tools.iter().any(|t| !t.done))));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn skips_big_results_without_parsing() {
        let mut f = Feed::default();
        f.tool("t9", Tool { name: "Read".into(), group: "read".into(), target: "a.png".into(), add: 0, del: 0, done: false, failed: false }, 0);
        let big = format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"t9","content":"{}"}}]}}}}"#, "x".repeat(BIG_LINE));
        f.line(&big, "/");
        let Item::Tools { tools, .. } = &f.items[0] else { panic!() };
        assert!(tools[0].done);
    }

    #[test]
    fn reads_queued_prompts() {
        // 일하는 동안 보낸 말 (줄 서 있던 명령)도 내 말로
        let mut f = Feed::default();
        f.line(r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"그것도 고쳐줘","commandMode":"prompt","origin":{"kind":"human"}},"timestamp":"2026-12-16T07:30:00.000Z"}"#, "");
        f.line(r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"<task-notification>…","commandMode":"task-notification","origin":{"kind":"task"}}}"#, "");
        assert_eq!(f.items.len(), 1);
        assert!(matches!(&f.items[0], Item::Me { text, .. } if text == "그것도 고쳐줘"));
    }

    /// 진짜 대화 기록을 읽는 시간: `GGL_SESSION=<세션> cargo test --release chat_measure -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn chat_measure() {
        let session = std::env::var("GGL_SESSION").expect("GGL_SESSION");
        let t = std::time::Instant::now();
        let c = read(&session, "", 0, 0);
        let first = t.elapsed();
        let t = std::time::Instant::now();
        let again = read(&session, "", c.items.len(), c.epoch);
        let json = serde_json::to_string(&c).unwrap().len();
        println!("처음 {first:?} · 줄 {} · JSON {json}B / 다음 {:?} · 다시 보낸 줄 {}", c.items.len(), t.elapsed(), again.items.len());
        // 내가 시킨 말(me)이 몇 개 · 마지막 것
        let mine: Vec<_> = c.items.iter().filter_map(|i| if let Item::Me { text, .. } = i { Some(text.clone()) } else { None }).collect();
        println!("내 말 {}개 · 마지막 {:?}", mine.len(), mine.last().map(|t| t.chars().take(60).collect::<String>()));
    }
}
