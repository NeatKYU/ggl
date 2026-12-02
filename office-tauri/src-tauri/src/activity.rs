//! 에이전트가 지금 무엇을 하는지: Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`)을 따라 읽는다.
//! 마지막으로 시킨 일, 마지막 답, 최근 도구 사용(어떤 파일을 읽고 고쳤는지, 어떤 명령을 돌렸는지), 도우미마다 마지막 도구.
//! 화면이 그 에이전트를 볼 때만 부른다. 처음에는 끝부분만 읽고, 그 뒤로는 새로 붙은 줄만 읽는다
//! (그림을 읽은 기록은 한 줄이 몇 MB라서 매번 다시 읽으면 무겁다).
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::office;

/// 처음 읽을 때 기록 끝에서 이만큼 읽는다
const FIRST_TAIL: u64 = 4 * 1024 * 1024;
const HELPER_TAIL: u64 = 512 * 1024;
/// 화면에 보내는 도구 사용 수와, 결과를 맞춰 보려고 기억해 두는 수
const MAX_TOOLS: usize = 40;
const KEEP_TOOLS: usize = 200;
/// 따라 읽는 기록 파일 수. 넘으면 처음부터 다시 읽는다.
const MAX_FOLLOWED: usize = 64;
const MAX_TEXT: usize = 600;
const MAX_TARGET: usize = 120;
/// 끝난 도우미를 그래프에 남겨 두는 시간
const DONE_GRACE: Duration = Duration::from_secs(30 * 60);
const MAX_HELPERS: usize = 8;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Activity {
    /// 대화 기록을 찾았다 (Codex나 아직 아무것도 안 시킨 Claude는 없다)
    pub found: bool,
    pub prompt: Option<Said>,
    /// 마지막으로 시킨 일 뒤에 한 답. 아직 답하지 않았으면 없다.
    pub reply: Option<Said>,
    /// 최근 도구 사용, 최신이 먼저
    pub tools: Vec<ToolUse>,
    pub helpers: Vec<HelperActivity>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Said {
    pub text: String,
    /// 유닉스 밀리초. 0이면 모름.
    pub time: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ToolUse {
    pub name: String,
    /// read | write | shell | web | agent | mcp | other
    pub group: String,
    /// 읽거나 고친 파일, 돌린 명령, 찾은 말 등
    pub target: String,
    pub time: i64,
    /// 결과가 왔다. 아직이면 하는 중이거나 허락을 기다리는 중이다.
    pub done: bool,
    pub failed: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct HelperActivity {
    /// `agent-…` (책상 id의 `/` 뒤와 같다)
    pub id: String,
    pub title: String,
    /// working | quiet | done
    pub status: String,
    pub last: Option<ToolUse>,
    pub time: i64,
}

pub fn read(session: &str, cwd: &str) -> Activity {
    let Some(path) = transcript(session) else { return Activity::default() };
    let parsed = follow(&path, FIRST_TAIL, cwd);
    let now = SystemTime::now();
    let projects = path.parent().and_then(Path::parent).map(Path::to_path_buf).unwrap_or_default();
    let mut helpers: Vec<_> = office::claude_helpers(&projects, session, now)
        .into_iter()
        .filter(|h| h.live || now.duration_since(h.last).unwrap_or_default() < DONE_GRACE)
        .collect();
    // 일하는 도우미가 먼저, 그다음 최근에 끝난 순서
    helpers.sort_by(|a, b| b.live.cmp(&a.live).then(b.last.cmp(&a.last)));
    helpers.truncate(MAX_HELPERS);
    let helpers = helpers
        .into_iter()
        .map(|h| HelperActivity {
            last: follow(&h.log, HELPER_TAIL, cwd).tools.into_iter().next(),
            status: match (h.live, h.quiet) {
                (true, false) => "working",
                (true, true) => "quiet",
                _ => "done",
            }
            .into(),
            time: millis(h.last),
            id: h.id,
            title: h.title,
        })
        .collect();
    Activity { found: true, prompt: parsed.prompt, reply: parsed.reply, tools: parsed.tools, helpers }
}

/// `~/.claude/projects/*/<세션>.jsonl`
pub fn transcript(session: &str) -> Option<PathBuf> {
    let projects = PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects");
    std::fs::read_dir(projects)
        .ok()?
        .flatten()
        .map(|d| d.path().join(format!("{session}.jsonl")))
        .find(|p| p.is_file())
}

fn millis(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn followed() -> &'static Mutex<HashMap<PathBuf, Reader>> {
    static FOLLOWED: OnceLock<Mutex<HashMap<PathBuf, Reader>>> = OnceLock::new();
    FOLLOWED.get_or_init(Default::default)
}

/// 기록 파일을 따라 읽는다. 처음이면 끝에서 `first_tail`만큼, 그 뒤로는 지난번에 읽은 곳부터.
/// 쓰는 중인 마지막 줄(줄바꿈 전)은 다음에 읽는다.
fn follow(path: &Path, first_tail: u64, cwd: &str) -> Parsed {
    let Ok(mut f) = File::open(path) else { return Parsed::default() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut all = followed().lock().unwrap();
    if all.len() >= MAX_FOLLOWED && !all.contains_key(path) {
        all.clear();
    }
    let r = all.entry(path.to_path_buf()).or_default();
    // 파일이 줄었으면 (다시 쓰였으면) 처음부터
    if r.offset > len {
        *r = Reader::default();
    }
    let fresh = r.offset == 0;
    let start = if fresh { len.saturating_sub(first_tail) } else { r.offset };
    let mut buf = Vec::new();
    if f.seek(SeekFrom::Start(start)).is_err() || f.read_to_end(&mut buf).is_err() {
        return r.result();
    }
    let mut from = 0;
    // 중간부터 읽기 시작했으면 잘린 첫 줄은 버린다
    if fresh && start > 0 {
        match buf.iter().position(|b| *b == b'\n') {
            Some(i) => from = i + 1,
            None => return r.result(),
        }
    }
    let Some(end) = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1).filter(|&e| e > from) else {
        // 새로 다 쓴 줄이 없다. 처음이면 잘린 줄만큼은 넘긴다.
        r.offset = start + from as u64;
        return r.result();
    };
    r.feed(&String::from_utf8_lossy(&buf[from..end]), cwd);
    r.offset = start + end as u64;
    r.result()
}

#[derive(Default)]
struct Parsed {
    prompt: Option<Said>,
    reply: Option<Said>,
    tools: Vec<ToolUse>,
}

/// 기록 한 파일을 읽어 온 상태. 줄을 더 먹일 수 있다.
#[derive(Default)]
struct Reader {
    /// 여기까지 읽었다 (파일 바이트 위치, 줄 끝)
    offset: u64,
    prompt: Option<Said>,
    reply: Option<Said>,
    /// 시킨 일이 읽은 부분보다 앞에 있으면 Claude가 자주 적어 두는 마지막 입력으로 대신한다 (시각은 없다)
    last_prompt: Option<String>,
    /// (도구 사용 id, 사용) 오래된 것이 먼저
    tools: VecDeque<(String, ToolUse)>,
}

impl Reader {
    fn feed(&mut self, text: &str, cwd: &str) {
        for line in text.lines() {
            self.line(line, cwd);
        }
    }

    fn line(&mut self, line: &str, cwd: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        if v["isSidechain"].as_bool() == Some(true) {
            return;
        }
        let time = v["timestamp"].as_str().and_then(iso_ms).unwrap_or(0);
        let content = &v["message"]["content"];
        match v["type"].as_str() {
            Some("assistant") => {
                for item in content.as_array().into_iter().flatten() {
                    match item["type"].as_str() {
                        Some("text") => {
                            let said = item["text"].as_str().unwrap_or_default().trim();
                            if !said.is_empty() {
                                self.reply = Some(Said { text: clip(said, MAX_TEXT), time });
                            }
                        }
                        Some("tool_use") => {
                            let name = item["name"].as_str().unwrap_or_default();
                            let (group, target) = describe(name, &item["input"], cwd);
                            let id = item["id"].as_str().unwrap_or_default().to_string();
                            let tool = ToolUse {
                                name: name.to_string(),
                                group: group.into(),
                                target,
                                time,
                                done: false,
                                failed: false,
                            };
                            self.tools.push_back((id, tool));
                            if self.tools.len() > KEEP_TOOLS {
                                self.tools.pop_front();
                            }
                        }
                        _ => {}
                    }
                }
            }
            Some("user") => {
                let meta = v["isMeta"].as_bool() == Some(true);
                if let Some(text) = content.as_str() {
                    if !meta && is_prompt(text) {
                        self.said(text, time);
                    }
                }
                for item in content.as_array().into_iter().flatten() {
                    match item["type"].as_str() {
                        Some("tool_result") => {
                            let id = item["tool_use_id"].as_str().unwrap_or_default();
                            if let Some((_, t)) = self.tools.iter_mut().rev().find(|(x, _)| x == id) {
                                t.done = true;
                                t.failed = item["is_error"].as_bool() == Some(true);
                            }
                        }
                        Some("text") => {
                            let text = item["text"].as_str().unwrap_or_default();
                            if !meta && is_prompt(text) {
                                self.said(text, time);
                            }
                        }
                        _ => {}
                    }
                }
            }
            Some("last-prompt") => self.last_prompt = v["lastPrompt"].as_str().map(str::to_string),
            _ => {}
        }
    }

    /// 사람이 새 일을 시켰다. 그 전의 답은 지난 일의 답이다.
    fn said(&mut self, text: &str, time: i64) {
        self.prompt = Some(Said { text: clip(text.trim(), MAX_TEXT), time });
        self.reply = None;
    }

    fn result(&self) -> Parsed {
        let fallback = || {
            let t = self.last_prompt.as_deref().filter(|t| is_prompt(t))?;
            Some(Said { text: clip(t.trim(), MAX_TEXT), time: 0 })
        };
        Parsed {
            prompt: self.prompt.clone().or_else(fallback),
            reply: self.reply.clone(),
            tools: self.tools.iter().rev().take(MAX_TOOLS).map(|(_, t)| t.clone()).collect(),
        }
    }
}

/// 사람이 친 글만. 명령 출력, 시스템 알림, 대화 이어 붙이기 요약은 뺀다.
fn is_prompt(text: &str) -> bool {
    let t = text.trim_start();
    !t.is_empty()
        && !t.starts_with('<')
        && !t.starts_with("This session is being continued")
        && !t.starts_with("[Request interrupted")
        && !t.starts_with("Caveat:")
}

fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    }
}

/// 도구 이름과 입력으로 무리(그래프에서 어느 쪽과 주고받는지)와 대상을 정한다
fn describe(name: &str, input: &Value, cwd: &str) -> (&'static str, String) {
    let s = |k: &str| input[k].as_str().unwrap_or_default().to_string();
    let rel = |p: String| {
        let short = p.strip_prefix(cwd).map(|r| r.trim_start_matches('/')).filter(|r| !r.is_empty());
        short.map(str::to_string).unwrap_or(p)
    };
    let first_line = |t: String| t.lines().next().unwrap_or_default().to_string();
    let (group, target) = match name {
        "Read" | "NotebookRead" => ("read", rel(s("file_path"))),
        "Edit" | "MultiEdit" | "Write" => ("write", rel(s("file_path"))),
        "NotebookEdit" => ("write", rel(s("notebook_path"))),
        "Grep" | "Glob" => ("read", s("pattern")),
        "LS" => ("read", rel(s("path"))),
        "Bash" => {
            let d = s("description");
            ("shell", first_line(if d.is_empty() { s("command") } else { d }))
        }
        "BashOutput" | "KillShell" | "KillBash" | "Monitor" | "TaskOutput" | "TaskStop" => ("shell", String::new()),
        "WebFetch" => ("web", s("url")),
        "WebSearch" => ("web", s("query")),
        "Task" | "Agent" => ("agent", s("description")),
        "Skill" => ("other", s("skill")),
        n if n.starts_with("mcp__") => ("mcp", mcp_label(n)),
        _ => ("other", String::new()),
    };
    (group, clip(&target, MAX_TARGET))
}

/// `mcp__plugin_dart-flutter_dart-mcp-server__hot_reload` → `dart-mcp-server · hot_reload`
fn mcp_label(name: &str) -> String {
    let rest = name.trim_start_matches("mcp__");
    let (server, tool) = rest.rsplit_once("__").unwrap_or((rest, ""));
    let server = match server.strip_prefix("plugin_") {
        Some(p) => p.rsplit('_').next().unwrap_or(p),
        None => server,
    };
    if tool.is_empty() { server.to_string() } else { format!("{server} · {tool}") }
}

/// `2026-12-01T05:05:08.446Z` → 유닉스 밀리초 (UTC만)
fn iso_ms(s: &str) -> Option<i64> {
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi, se) = (num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let ms = match s.get(19..20) {
        Some(".") => {
            let frac: String = s[20..].chars().take_while(char::is_ascii_digit).take(3).collect();
            format!("{frac:0<3}").parse::<i64>().ok()?
        }
        _ => 0,
    };
    // 그레고리력 날짜 → 1970년부터 날 수 (Howard Hinnant의 days_from_civil)
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((mo + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000 + ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str, cwd: &str) -> Parsed {
        let mut r = Reader::default();
        r.feed(text, cwd);
        r.result()
    }

    #[test]
    fn reads_iso_times() {
        assert_eq!(iso_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(iso_ms("2026-12-01T05:05:08.446Z"), Some(1_796_101_508_446));
        assert_eq!(iso_ms("2026-12-01T05:05:08.4Z"), Some(1_796_101_508_400));
        assert_eq!(iso_ms("어제"), None);
    }

    #[test]
    fn follows_prompts_replies_and_tools() {
        let cwd = "/repo";
        let lines = [
            r#"{"type":"user","timestamp":"2026-12-01T00:00:00Z","message":{"content":"버튼 색 바꿔 줘"}}"#,
            r#"{"type":"user","isMeta":true,"timestamp":"2026-12-01T00:00:01Z","message":{"content":"<command-name>x</command-name>"}}"#,
            r#"{"type":"assistant","timestamp":"2026-12-01T00:00:02Z","message":{"content":[
                {"type":"text","text":"볼게요"},
                {"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/repo/lib/a.dart"}}]}}"#,
            r#"{"type":"user","timestamp":"2026-12-01T00:00:03Z","message":{"content":[
                {"type":"tool_result","tool_use_id":"t1","content":"..."}]}}"#,
            r#"{"type":"assistant","timestamp":"2026-12-01T00:00:04Z","message":{"content":[
                {"type":"tool_use","id":"t2","name":"Bash","input":{"command":"flutter test\nmore","description":""}},
                {"type":"tool_use","id":"t3","name":"mcp__plugin_dart-flutter_dart-mcp-server__hot_reload","input":{}}]}}"#,
            r#"{"type":"user","timestamp":"2026-12-01T00:00:05Z","message":{"content":[
                {"type":"tool_result","tool_use_id":"t2","is_error":true,"content":"fail"}]}}"#,
        ];
        let text: String = lines.iter().map(|l| l.replace('\n', "")).collect::<Vec<_>>().join("\n");
        let p = parse(&text, cwd);
        assert_eq!(p.prompt.unwrap().text, "버튼 색 바꿔 줘");
        assert_eq!(p.reply.unwrap().text, "볼게요");
        let short: Vec<_> = p.tools.iter().map(|t| (t.group.as_str(), t.target.as_str(), t.done, t.failed)).collect();
        assert_eq!(
            short,
            [
                ("mcp", "dart-mcp-server · hot_reload", false, false),
                ("shell", "flutter test", true, true),
                ("read", "lib/a.dart", true, false),
            ]
        );
    }

    #[test]
    fn a_new_prompt_hides_the_old_reply() {
        let text = [
            r#"{"type":"assistant","timestamp":"2026-12-01T00:00:00Z","message":{"content":[{"type":"text","text":"끝났어요"}]}}"#,
            r#"{"type":"user","timestamp":"2026-12-01T00:00:09Z","message":{"content":[{"type":"text","text":"다음 일"}]}}"#,
        ]
        .join("\n");
        let p = parse(&text, "/repo");
        assert_eq!(p.prompt.unwrap().text, "다음 일");
        assert!(p.reply.is_none());
    }

    #[test]
    fn reads_only_what_was_added_since_last_time() {
        let dir = std::env::temp_dir().join(format!("ggl-activity-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("t.jsonl");
        let tool = |id: &str, path: &str| {
            format!(
                r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"Read","input":{{"file_path":"{path}"}}}}]}}}}"#
            )
        };
        let result = |id: &str| format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}"}}]}}}}"#);
        // 처음에는 끝부분만 읽는다: 잘린 첫 줄은 버린다
        let first = tool("a", "a.rs");
        std::fs::write(&file, format!("{}\n{first}\n", "x".repeat(50))).unwrap();
        let p = follow(&file, first.len() as u64 + 10, "");
        assert_eq!(p.tools.iter().map(|t| t.target.as_str()).collect::<Vec<_>>(), ["a.rs"]);
        // 쓰는 중인 줄(줄바꿈 전)은 아직 안 읽는다
        let mut text = std::fs::read_to_string(&file).unwrap();
        let second = tool("b", "b.rs");
        text.push_str(&format!("{}\n{}", result("a"), &second[..20]));
        std::fs::write(&file, &text).unwrap();
        let p = follow(&file, 0, "");
        assert_eq!(p.tools.len(), 1);
        assert!(p.tools[0].done);
        // 마저 쓰면 읽는다
        text.push_str(&format!("{}\n", &second[20..]));
        std::fs::write(&file, &text).unwrap();
        let p = follow(&file, 0, "");
        assert_eq!(p.tools.iter().map(|t| t.target.as_str()).collect::<Vec<_>>(), ["b.rs", "a.rs"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `GGL_SESSION=<세션 번호> GGL_CWD=<폴더> cargo test reads_a_real_session -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_a_real_session() {
        let session = std::env::var("GGL_SESSION").expect("GGL_SESSION=<세션 번호>");
        let cwd = std::env::var("GGL_CWD").unwrap_or_default();
        let started = std::time::Instant::now();
        let a = read(&session, &cwd);
        let first = started.elapsed();
        let started = std::time::Instant::now();
        let again = read(&session, &cwd);
        println!("처음 {first:?}, 다시 {:?}\n{a:#?}", started.elapsed());
        assert!(a.found);
        assert!(again.tools.len() >= a.tools.len());
    }
}
