//! 채팅 보기 (설정 › 실험실, 2026-12-16 「말풍선이 제일 나아」, 캔버스 「Skein 시안 모음」 › 채팅 보기 (실험) › 시안 1):
//! Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`)을 말풍선 줄로 읽는다.
//! 줄은 넷: 시킨 일 · 답(마크다운 그대로) · 도구 묶음(답과 답 사이에 이어진 도구 사용) · 알림(멈춤 · 자동 압축).
//! 키퍼 · 홀더 · 대화창은 그대로이고, 화면이 채팅을 볼 때만 부른다.
//! 처음에는 기록 끝 2MB만, 그 뒤로는 새로 붙은 줄만 읽고 (`activity.rs`와 같은 방식), 화면에는 화면이 가진 것 뒤만 보낸다.
//! 더 앞은 「앞 대화 더 보기」로 2MB씩 (`older`).
//! Codex 대화 기록(`~/.codex/sessions/년/월/일/rollout-<시각>-<대화 번호>.jsonl`)도 같은 말풍선 줄로 읽는다 (2026-12-17 화면 점검 P4,
//! 아래 `Feed::codex`). 줄 모양이 달라서(`{"timestamp","type","payload"}`) 줄마다 어느 쪽인지 본다.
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
        if line.len() > BIG_LINE && is_codex_line(line) {
            return self.codex_big(line);
        }
        if line.len() > BIG_LINE && line.contains("\"tool_use_id\":\"") {
            return self.big(line);
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        if v["payload"].is_object() {
            return self.codex(&v, cwd);
        }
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

    /// Codex 기록 한 줄. 시킨 일 = event_msg › item_completed › UserMessage (response_item의 user 글에는 AGENTS.md · 환경 안내가
    /// 섞여 있다), 답 = response_item › message(assistant: 중간 말 commentary · 마지막 final_answer), 도구 = response_item ›
    /// custom_tool_call · function_call · web_search_call (결과는 *_output의 call_id), 멈춤 = turn_aborted, 줄이기 = ContextCompaction.
    /// 2026-12-17 이 맥의 기록 1,610개(Codex 0.120~0.165)에서 본 모양
    fn codex(&mut self, v: &Value, cwd: &str) {
        let p = &v["payload"];
        let time = v["timestamp"].as_str().and_then(activity::iso_ms).unwrap_or(0);
        let texts = |parts: &Value, kinds: &[&str]| -> String {
            let list = parts.as_array().into_iter().flatten();
            let picked = list.filter(|c| c["type"].as_str().is_some_and(|t| kinds.contains(&t)));
            picked.filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n\n")
        };
        match (v["type"].as_str().unwrap_or_default(), p["type"].as_str().unwrap_or_default()) {
            ("event_msg", "item_completed") => {
                let item = &p["item"];
                match item["type"].as_str() {
                    Some("UserMessage") => {
                        let text = texts(&item["content"], &["text"]);
                        let images = item["content"].as_array().into_iter().flatten();
                        let images = images.filter(|c| c["type"].as_str().is_some_and(|t| t.contains("image"))).count();
                        let text = if text.trim().is_empty() && images > 0 { format!("[그림 {images}장]") } else { text };
                        self.said(&text, false, time);
                    }
                    Some("ContextCompaction") => self.push(Item::Note { text: "대화가 길어서 자동으로 줄였어요".into(), time }),
                    _ => {}
                }
            }
            ("event_msg", "turn_aborted") => self.push(Item::Note { text: "멈췄어요".into(), time }),
            ("response_item", "message") if p["role"].as_str() == Some("assistant") => {
                let text = texts(&p["content"], &["output_text"]);
                if !text.trim().is_empty() {
                    self.answer(text.trim(), time, p["id"].as_str().unwrap_or_default());
                }
            }
            ("response_item", kind @ ("custom_tool_call" | "function_call" | "local_shell_call" | "web_search_call")) => {
                let Some(tool) = codex_tool(kind, p, cwd) else { return };
                let id = p["call_id"].as_str().or(p["id"].as_str()).unwrap_or_default().to_string();
                self.tool(&id, tool, time);
                // 웹 찾기는 결과 줄이 따로 없다 (한 줄에 끝난 상태로 온다)
                if kind == "web_search_call" {
                    self.result(&id, p["status"].as_str() == Some("failed"));
                }
            }
            ("response_item", "custom_tool_call_output" | "function_call_output") => {
                let out = match &p["output"] {
                    Value::String(s) => s.clone(),
                    o => texts(o, &["input_text", "output_text", "text"]),
                };
                self.result(p["call_id"].as_str().unwrap_or_default(), codex_failed(&out));
            }
            _ => {}
        }
    }

    /// 아주 긴 Codex 줄: 도구 결과면 풀지 않고 call_id만 찾아 끝난 것으로, 나머지(줄인 대화 · 상태 사진)는 건너뛴다
    fn codex_big(&mut self, line: &str) {
        let head = &line[..line.floor_char_boundary(400)];
        if !(head.contains("\"function_call_output\"") || head.contains("\"custom_tool_call_output\"")) {
            return;
        }
        const KEY: &str = "\"call_id\":\"";
        if let Some(i) = line.find(KEY) {
            let id: String = line[i + KEY.len()..].chars().take_while(|c| *c != '"').collect();
            let out = line.find("\"output\":").map_or("", |o| &line[o..]);
            self.result(&id, codex_failed(out));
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

/// Codex 기록 줄인지 (`{"timestamp":…,"type":…,"payload":{…`): 앞쪽만 본다
fn is_codex_line(line: &str) -> bool {
    line.starts_with("{\"timestamp\"") && line[..line.floor_char_boundary(200)].contains("\"payload\":")
}

/// Codex 도구 사용 하나를 화면이 아는 Claude 도구 이름으로 (명령 → Bash, 패치 → Edit, 그림 보기 → Read, 웹 → WebSearch, 팀원 → Agent).
/// 요즘 Codex(0.147~)는 도구를 자바스크립트 한 덩어리(`exec`)로 부른다: `await tools.exec_command({"cmd": "…"})`, 패치는
/// `const patch = "*** Begin Patch\n…"; await tools.apply_patch(patch)`. 그 전에는 function_call 하나에 JSON 인자.
/// 기다리기 · 계획 · 입력 보내기 같은 잔일은 빼서 None
fn codex_tool(kind: &str, p: &Value, cwd: &str) -> Option<Tool> {
    let input = p["input"].as_str().unwrap_or_default();
    let args: Value = match &p["arguments"] {
        Value::String(s) => serde_json::from_str(s).unwrap_or(Value::Null),
        v => v.clone(),
    };
    let js = kind == "custom_tool_call" && p["name"].as_str() == Some("exec");
    let name = if js { js_tool(input).unwrap_or("exec") } else { p["name"].as_str().unwrap_or_default() };
    // 인자 하나 (명령이 ["bash", "-lc", "…"]처럼 목록이면 마지막 것)
    let get = |k: &str| -> String {
        if js {
            return js_string_after(input, k).unwrap_or_default();
        }
        match &args[k] {
            Value::String(s) => s.clone(),
            Value::Array(a) => a.last().and_then(Value::as_str).unwrap_or_default().to_string(),
            _ => String::new(),
        }
    };
    let first = |keys: &[&str]| keys.iter().map(|k| get(k)).find(|s| !s.is_empty()).unwrap_or_default();
    let shell = |cmd: &str| ("Bash", serde_json::json!({ "command": cmd }), String::new());
    let (claude, claude_input, patch): (&str, Value, String) = match (kind, name) {
        ("web_search_call", _) => {
            let q = p["action"]["query"].as_str().or(p["action"]["url"].as_str()).unwrap_or_default();
            ("WebSearch", serde_json::json!({ "query": q }), String::new())
        }
        ("local_shell_call", _) => match &p["action"]["command"] {
            Value::Array(a) => shell(a.last().and_then(Value::as_str).unwrap_or_default()),
            v => shell(v.as_str().unwrap_or_default()),
        },
        (_, "apply_patch") => {
            let patch = if js { js_patch(input) } else if input.is_empty() { get("input") } else { input.to_string() };
            let file = patched_files(&patch).first().cloned().unwrap_or_default();
            ("Edit", serde_json::json!({ "file_path": file }), patch)
        }
        (_, "exec_command") => shell(&get("cmd")),
        (_, "shell" | "shell_command") => shell(&get("command")),
        (_, "view_image") => ("Read", serde_json::json!({ "file_path": get("path") }), String::new()),
        (_, "web__run" | "web_search" | "web_fetch") => {
            ("WebSearch", serde_json::json!({ "query": first(&["ref_id", "q", "query", "url"]) }), String::new())
        }
        (_, "spawn_agent" | "send_message" | "followup_task" | "interrupt_agent" | "close_agent") => {
            ("Agent", serde_json::json!({ "description": first(&["agent_type", "target"]) }), String::new())
        }
        (_, "sleep" | "wait" | "wait_agent" | "list_agents" | "update_plan" | "write_stdin") => return None,
        // tools.… 부르기를 못 찾은 스크립트: 첫 줄을 명령처럼
        (_, "exec") if js => shell(input.lines().next().unwrap_or_default()),
        _ => (name, Value::Null, String::new()),
    };
    let (group, target) = activity::describe(claude, &claude_input, cwd);
    let (group, target) = if group == "other" && target.is_empty() { (group, name.to_string()) } else { (group, target) };
    let (add, del) = patch.lines().fold((0, 0), |(a, d), l| match l.as_bytes().first() {
        Some(b'+') if !l.starts_with("+++") => (a + 1, d),
        Some(b'-') if !l.starts_with("---") => (a, d + 1),
        _ => (a, d),
    });
    Some(Tool { name: claude.to_string(), group: group.into(), target, add, del, done: false, failed: false })
}

/// 자바스크립트 글에서 처음 부르는 도구 이름 (`tools.exec_command(` → exec_command)
fn js_tool(src: &str) -> Option<&str> {
    let mut rest = src;
    while let Some(i) = rest.find("tools.") {
        let after = &rest[i + "tools.".len()..];
        let end = after.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(after.len());
        if end > 0 && after[end..].starts_with('(') {
            return Some(&after[..end]);
        }
        rest = after;
    }
    None
}

/// 자바스크립트 글 안의 패치 글 하나 (`"*** Begin Patch\n…"`를 JSON 글처럼 풀어서). 못 풀면 빈 글
fn js_patch(src: &str) -> String {
    let Some(i) = src.find("\"*** Begin Patch") else { return String::new() };
    serde_json::Deserializer::from_str(&src[i..]).into_iter::<String>().next().and_then(Result::ok).unwrap_or_default()
}

/// Codex 도구 결과가 실패인지: 사람이 그만둠 · 스크립트 실패 · 0이 아닌 종료 코드 (앞 600바이트만 본다)
fn codex_failed(out: &str) -> bool {
    let head = &out[..out.floor_char_boundary(600)];
    if head.contains("aborted by user") || head.contains("Script failed") {
        return true;
    }
    let code = |k: &str| {
        let i = head.find(k)? + k.len();
        let n: String = head[i..].trim_start().chars().take_while(|c| *c == '-' || c.is_ascii_digit()).collect();
        n.parse::<i64>().ok()
    };
    ["Process exited with code ", "\"exit_code\":", "\\\"exit_code\\\":", "Exit code: "].iter().any(|k| code(k).is_some_and(|c| c != 0))
}

/// apply_patch 글의 파일들 (`*** Update File: <경로>` · Add · Delete)
fn patched_files(patch: &str) -> Vec<String> {
    patch
        .lines()
        .filter_map(|l| {
            ["*** Update File: ", "*** Add File: ", "*** Delete File: "].iter().find_map(|k| l.trim_start().strip_prefix(k))
        })
        .map(|p| p.trim().to_string())
        .collect()
}

/// 자바스크립트 글에서 `key: "…"` 또는 `"key":"…"`의 글 (JSON 글 하나로 풀어 읽는다)
fn js_string_after(src: &str, key: &str) -> Option<String> {
    let mut rest = src;
    while let Some(i) = rest.find(key) {
        let inside = rest[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_');
        if inside {
            rest = &rest[i + key.len()..];
            continue;
        }
        let after = rest[i + key.len()..].trim_start_matches('"').trim_start();
        if let Some(v) = after.strip_prefix(':') {
            let v = v.trim_start();
            if v.starts_with('"') {
                return serde_json::Deserializer::from_str(v).into_iter::<String>().next().and_then(Result::ok);
            }
        }
        rest = &rest[i + key.len()..];
    }
    None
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
    /// 최근 `KEEP_CHANGED` 동안 제자리에서 바뀐 줄 번호 (도구 결과가 붙음 · 답이 이어짐). 읽는 쪽이 여럿이면
    /// (맥 채팅 보기 · 폰 채팅 · 폰 허락 카드, 2026-12-17) 새 줄을 먹인 쪽만 바뀐 줄을 알아서 다른 쪽은 놓쳤다
    changed: Vec<(std::time::Instant, usize)>,
}

/// 바뀐 줄을 다른 읽는 쪽도 받게 남겨 두는 시간 (화면은 일하는 동안 1초마다, 멈추면 상태가 바뀔 때 묻는다)
const KEEP_CHANGED: std::time::Duration = std::time::Duration::from_secs(15);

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

/// Codex 에이전트의 대화 기록을 따라 읽는다 (`read`와 같다, 기록 파일만 다르다)
pub fn read_codex(session: &str, cwd: &str, have: usize, epoch: u64) -> Chat {
    match codex_rollout(session) {
        Some(path) => read_path(&path, cwd, have, epoch),
        None => Chat::default(),
    }
}

/// Codex 대화 기록 파일: `<CODEX_HOME 또는 ~/.codex>/sessions/년/월/일/rollout-<시각>-<대화 번호>.jsonl`. 새 날짜 폴더부터 찾고
/// 찾은 것은 기억한다 (채팅을 보는 동안 1초마다 묻는다). 못 찾았으면 5초 동안은 다시 훑지 않는다
pub fn codex_rollout(session: &str) -> Option<PathBuf> {
    static FOUND: OnceLock<Mutex<HashMap<String, (Option<PathBuf>, std::time::Instant)>>> = OnceLock::new();
    if session.is_empty() || !session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let found = FOUND.get_or_init(Default::default);
    if let Some((p, at)) = found.lock().unwrap().get(session) {
        match p {
            Some(p) if p.is_file() => return Some(p.clone()),
            None if at.elapsed() < std::time::Duration::from_secs(5) => return None,
            _ => {}
        }
    }
    let home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".codex"));
    let newest_first = |dir: &Path| {
        let mut v: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        v.sort_by(|a, b| b.cmp(a));
        v
    };
    let suffix = format!("-{session}.jsonl");
    let hit = newest_first(&home.join("sessions")).iter().find_map(|year| {
        newest_first(year).iter().find_map(|month| {
            newest_first(month).iter().find_map(|day| {
                newest_first(day).into_iter().find(|f| {
                    f.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-") && n.ends_with(&suffix))
                })
            })
        })
    });
    found.lock().unwrap().insert(session.to_string(), (hit.clone(), std::time::Instant::now()));
    hit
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
    let had = r.feed.base + r.feed.items.len();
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
    let now = std::time::Instant::now();
    r.changed.retain(|(at, _)| now.duration_since(*at) < KEEP_CHANGED);
    // 새로 붙은 줄은 가진 줄 수(`have`)로 누구나 받는다. 제자리에서 바뀐 줄만 남겨 둔다
    if let Some(t) = r.feed.touched.filter(|t| *t < had) {
        r.changed.push((now, t));
    }
    let touched = r.changed.iter().map(|(_, s)| *s).chain(r.feed.touched).min();
    let from = if epoch == r.epoch {
        // 화면이 가진 마지막 줄은 늘 다시 보낸다 (도구 결과가 붙거나 답이 이어졌을 수 있다)
        have.saturating_sub(1).min(touched.unwrap_or(total)).clamp(base, total)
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

/// Codex의 「앞 대화 더 보기」
pub fn older_codex(session: &str, cwd: &str, before: u64) -> Older {
    match codex_rollout(session) {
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

        // 읽는 쪽이 둘이면 (맥 채팅 보기 · 폰): 새 줄을 먹이지 않은 쪽도 제자리에서 바뀐 줄(뒤에 줄이 더 붙은 도구 묶음)부터 받는다
        f.write_all(
            [
                line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m3","content":[
                    {"type":"tool_use","id":"t3","name":"Bash","input":{"command":"sleep 1"}}]}})),
                line(serde_json::json!({"type":"assistant","timestamp":ts,"message":{"id":"m4","content":[{"type":"text","text":"기다려요."}]}})),
            ]
            .concat()
            .as_bytes(),
        )
        .unwrap();
        // 둘 다 새 두 줄까지 받는다 (앞 t2 결과는 아직 남겨 둔 바뀐 줄이라 2번부터)
        assert_eq!(read_path(&path, "/r", 5, c.epoch).from, 2);
        assert_eq!(read_path(&path, "/r", 5, c.epoch).from, 2);
        f.write_all(
            line(serde_json::json!({"type":"user","timestamp":ts,"message":{"content":[{"type":"tool_result","tool_use_id":"t3","content":"ok"}]}}))
                .as_bytes(),
        )
        .unwrap();
        let a = read_path(&path, "/r", 7, c.epoch);
        let b = read_path(&path, "/r", 7, c.epoch);
        for r in [&a, &b] {
            assert!(r.from <= 5, "바뀐 도구 묶음(5번)부터: {}", r.from);
            assert!(matches!(&r.items[5 - r.from], Item::Tools { tools, .. } if tools[0].done));
        }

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

    #[test]
    fn reads_codex_rollouts() {
        // 2026-12-17 이 맥의 Codex 기록(0.147~0.165)에서 본 줄 모양
        let ts = "2026-12-17T06:51:23.249Z";
        let lines = [
            serde_json::json!({"timestamp":ts,"type":"session_meta","payload":{"id":"s1","cwd":"/r","cli_version":"0.165.0"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"<permissions instructions>"}]}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions"}]}}),
            serde_json::json!({"timestamp":ts,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"테스트 고쳐줘","text_elements":[]}]}}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"message","role":"assistant","id":"m1","phase":"commentary","content":[{"type":"output_text","text":"볼게요."}]}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"c1",
                "input":"const r = await tools.exec_command({\"cmd\":\"cargo test\",\"workdir\":\"/r\"}); text(r.output)"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c1",
                "output":[{"type":"input_text","text":"Script completed\nOutput:\n {\"chunk_id\":\"1\",\"exit_code\":101}"}]}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","call_id":"c2",
                "input":"const patch = \"*** Begin Patch\\n*** Update File: /r/src/a.rs\\n@@\\n-old\\n+new\\n+more\\n*** End Patch\";\ntext(await tools.apply_patch(patch));"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c2","output":"Script completed"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"function_call","name":"wait_agent","call_id":"c3","arguments":"{}"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"web_search_call","status":"completed","action":{"type":"search","query":"vt100 crate"}}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"function_call","name":"shell","call_id":"c4",
                "arguments":"{\"command\":[\"bash\",\"-lc\",\"ls src\"]}"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"function_call_output","call_id":"c4","output":"Exit code: 0\nOutput:\na.rs"}}),
            serde_json::json!({"timestamp":ts,"type":"response_item","payload":{"type":"message","role":"assistant","id":"m2","phase":"final_answer","content":[{"type":"output_text","text":"고쳤어요."}]}}),
            serde_json::json!({"timestamp":ts,"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"고쳤어요."}}),
            serde_json::json!({"timestamp":ts,"type":"event_msg","payload":{"type":"turn_aborted","reason":"interrupted"}}),
        ];
        let mut f = Feed::default();
        for l in lines {
            f.line(&l.to_string(), "/r");
        }
        // 시킨 일 · 중간 말 · 도구 넷(명령 실패 · 패치 +2 −1 · 웹 · 예전 shell) · 답 · 멈춤. AGENTS.md · 개발자 글 · 기다리기는 빠진다
        assert_eq!(f.items.len(), 5, "{:?}", f.items);
        assert!(matches!(&f.items[0], Item::Me { text, .. } if text == "테스트 고쳐줘"));
        assert!(matches!(&f.items[1], Item::Ai { text, .. } if text == "볼게요."));
        let Item::Tools { tools, .. } = &f.items[2] else { panic!() };
        let seen: Vec<_> = tools.iter().map(|t| (t.group.as_str(), t.target.as_str(), t.add, t.del, t.done, t.failed)).collect();
        assert_eq!(
            seen,
            [
                ("shell", "cargo test", 0, 0, true, true),
                ("write", "src/a.rs", 2, 1, true, false),
                ("web", "vt100 crate", 0, 0, true, false),
                ("shell", "ls src", 0, 0, true, false),
            ]
        );
        assert!(matches!(&f.items[3], Item::Ai { text, .. } if text == "고쳤어요."));
        assert!(matches!(&f.items[4], Item::Note { text, .. } if text == "멈췄어요"));

        // 끝 모양 · 낱말 가운데의 키 (seq의 q)는 인자로 안 본다
        assert!(codex_failed("aborted by user after 2.6s"));
        assert!(codex_failed("Chunk ID: 1\nWall time: 0.0 seconds\nProcess exited with code 127\nOutput:"));
        assert!(!codex_failed("Chunk ID: 1\nProcess exited with code 0\nOutput:\nError: 이건 출력"));
        assert_eq!(js_string_after("f({seq:\"x\", q:\"y\"})", "q").as_deref(), Some("y"));
        assert_eq!(js_tool("const r = await tools.view_image({ path: \"/a.png\" })"), Some("view_image"));
    }

    /// 진짜 대화 기록을 읽는 시간: `GGL_SESSION=<세션> [GGL_KIND=codex] cargo test --release chat_measure -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn chat_measure() {
        let session = std::env::var("GGL_SESSION").expect("GGL_SESSION");
        // Codex 기록이면 GGL_KIND=codex
        let codex = std::env::var("GGL_KIND").is_ok_and(|k| k == "codex");
        let read = |have, epoch| if codex { read_codex(&session, "", have, epoch) } else { read(&session, "", have, epoch) };
        let t = std::time::Instant::now();
        let c = read(0, 0);
        let first = t.elapsed();
        let t = std::time::Instant::now();
        let again = read(c.items.len(), c.epoch);
        let json = serde_json::to_string(&c).unwrap().len();
        println!("처음 {first:?} · 줄 {} · JSON {json}B / 다음 {:?} · 다시 보낸 줄 {}", c.items.len(), t.elapsed(), again.items.len());
        // 내가 시킨 말(me)이 몇 개 · 마지막 것
        let mine: Vec<_> = c.items.iter().filter_map(|i| if let Item::Me { text, .. } = i { Some(text.clone()) } else { None }).collect();
        println!("내 말 {}개 · 마지막 {:?}", mine.len(), mine.last().map(|t| t.chars().take(60).collect::<String>()));
    }
}
