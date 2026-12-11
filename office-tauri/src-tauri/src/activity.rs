//! 에이전트가 지금 무엇을 하는지: Claude 대화 기록(`~/.claude/projects/<프로젝트>/<세션>.jsonl`)을 따라 읽는다.
//! 마지막으로 시킨 일, 마지막 답, 최근 도구 사용(어떤 파일을 읽고 고쳤는지, 어떤 명령을 돌렸는지), 팀원마다 마지막 도구,
//! 뒤에서 도는 일(사무실의 하청: 뒤로 돌린 명령과 Monitor).
//! 화면이 그 에이전트를 볼 때만 부른다. 처음에는 끝부분만 읽고, 그 뒤로는 새로 붙은 줄만 읽는다
//! (그림을 읽은 기록은 한 줄이 몇 MB라서 매번 다시 읽으면 무겁다).
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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
/// 끝난 팀원을 그래프에 남겨 두는 시간
const DONE_GRACE: Duration = Duration::from_secs(30 * 60);
const MAX_HELPERS: usize = 8;
/// 화면에 보내는 뒤에서 도는 일 수 (최근 것), 기록에서 따라가는 수
const MAX_BACKGROUND: usize = 6;
const KEEP_BACKGROUND: usize = 32;
/// 결과를 기다리는 Bash·Monitor 사용을 기억해 두는 수
const MAX_ASKED: usize = 32;
/// 사무실 아래 지표 띠의 명령 수·실패·가장 오래 걸린 명령: 지난 이만큼의 명령을 보낸다 (기억은 KEEP_RAN개까지)
const RAN_WINDOW_MS: i64 = 60 * 60 * 1000;
const KEEP_RAN: usize = 400;
/// Monitor가 저절로 끝나는 시간: 입력에 없을 때, 가장 길 때
const WATCH_DEFAULT_MS: i64 = 5 * 60 * 1000;
const WATCH_MAX_MS: i64 = 60 * 60 * 1000;
/// 뒤에서 도는 명령을 찾으려고 프로세스를 훑는 간격 (그 사이에는 지난 결과)
const SCAN_EVERY: Duration = Duration::from_millis(1500);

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
    /// 지금 뒤에서 도는 일, 오래된 것이 먼저
    pub background: Vec<Background>,
    /// 지금 컨텍스트 (마지막 답을 쓸 때 읽은 토큰). 아직 답이 없으면 없다
    pub context: Option<Context>,
    /// 지난 1시간 돌린 명령 (Bash), 오래된 것이 먼저
    pub ran: Vec<Ran>,
}

/// 컨텍스트: 마지막 답(본 대화, 팀원 빼고)의 usage에서 읽은 토큰 = 입력 + 캐시에서 읽음 + 캐시에 씀.
/// `compact_at` = 이 기록에서 본 마지막 자동 압축 직전 토큰 (`compact_boundary`의 preTokens, 못 봤으면 0).
/// 자동 압축이 그쯤에서 일어나서, 사무실은 이 값에 견줘 얼마나 찼는지 보인다
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Context {
    pub tokens: u64,
    pub compact_at: u64,
}

/// 돌린 명령 하나: 시작 시각(유닉스 밀리초) · 걸린 밀리초(아직 돌면 0) · 실패 · 설명(없으면 명령 첫 줄)
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Ran {
    pub time: i64,
    pub took: i64,
    pub failed: bool,
    pub target: String,
}

/// 뒤에서 도는 일 (사무실의 하청): 뒤로 돌린 명령(`run_in_background`, 시간이 넘어 뒤로 옮겨진 명령)과 Monitor.
/// 에이전트가 쉬거나 끝낸 뒤에도 돈다.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Background {
    /// Claude의 작업 번호 (`b…`)
    pub id: String,
    /// shell = 명령 | watch = Monitor (명령의 출력을 지켜본다)
    pub kind: String,
    /// 설명, 없으면 명령 첫 줄
    pub label: String,
    /// 시작한 시각 (유닉스 밀리초)
    pub time: i64,
    /// Monitor가 저절로 끝나는 시각 (유닉스 밀리초). 명령은 0
    #[serde(skip)]
    until: i64,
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
    // 일하는 팀원이 먼저, 그다음 최근에 끝난 순서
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
    let background = alive(parsed.background);
    let since = millis(now) - RAN_WINDOW_MS;
    let ran = parsed.ran.into_iter().filter(|r| r.time >= since).collect();
    Activity {
        found: true,
        prompt: parsed.prompt,
        reply: parsed.reply,
        tools: parsed.tools,
        helpers,
        background,
        context: parsed.context,
        ran,
    }
}

/// 기록에는 아직 도는 일이어도 정말 도는 것만 남긴다. 명령은 그 셸이 살아 있어야 하고 (Claude 화면에서 끄거나
/// Claude가 꺼지면 기록에 아무것도 안 남는다), Monitor는 저절로 끝나는 시각 전이어야 한다
/// (Monitor의 셸은 출력 파일이 아니라 Claude에게 바로 쓰기 때문에 프로세스로는 알 수 없다).
fn alive(list: Vec<Background>) -> Vec<Background> {
    if list.is_empty() {
        return list;
    }
    let now = millis(SystemTime::now());
    let running = running_tasks();
    let mut list: Vec<_> =
        list.into_iter().filter(|b| if b.kind == "shell" { running.contains(&b.id) } else { b.until > now }).collect();
    let old = list.len().saturating_sub(MAX_BACKGROUND);
    list.drain(..old);
    list
}

/// 뒤에서 도는 명령의 작업 번호들. Claude는 명령마다 셸을 띄우고 그 셸의 출력을 `…/tasks/<작업 번호>.output`으로
/// 보낸다 (앞에서 도는 명령도 같다). 셸이 끝나면 그 일도 끝난다. 모든 프로세스를 훑어도 1ms쯤이다.
fn running_tasks() -> HashSet<String> {
    static LAST: OnceLock<Mutex<Option<(Instant, HashSet<String>)>>> = OnceLock::new();
    let mut last = LAST.get_or_init(Default::default).lock().unwrap();
    if let Some((at, found)) = last.as_ref() {
        if at.elapsed() < SCAN_EVERY {
            return found.clone();
        }
    }
    let found = scan_task_outputs();
    *last = Some((Instant::now(), found.clone()));
    found
}

/// macOS `sys/proc_info.h`의 `vnode_fdinfowithpath` (libc 크레이트에 없다). 앞 24바이트는 `proc_fileinfo`
/// (fi_openflags, fi_status, fi_offset, fi_type, fi_guardflags)라 읽지 않는다
#[repr(C)]
struct VnodeFdInfoWithPath {
    _flags: [u32; 2],
    _offset: i64,
    _kind: [i32; 2],
    path: libc::vnode_info_path,
}
const PROC_PIDFDVNODEPATHINFO: libc::c_int = 2;

/// 표준 출력(1번)이 Claude 작업 출력 파일인 프로세스를 모두 찾는다 (내 사용자 것만 읽힌다)
fn scan_task_outputs() -> HashSet<String> {
    let mut found = HashSet::new();
    let n = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    if n <= 0 {
        return found;
    }
    let mut pids = vec![0 as libc::pid_t; n as usize + 64];
    let bytes = (pids.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
    let n = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes) };
    let size = std::mem::size_of::<VnodeFdInfoWithPath>() as libc::c_int;
    for &pid in pids.iter().take(n.max(0) as usize) {
        let mut info: VnodeFdInfoWithPath = unsafe { std::mem::zeroed() };
        let got = unsafe {
            libc::proc_pidfdinfo(pid, 1, PROC_PIDFDVNODEPATHINFO, (&mut info as *mut VnodeFdInfoWithPath).cast(), size)
        };
        if got != size {
            continue;
        }
        let raw = unsafe { std::slice::from_raw_parts(info.path.vip_path.as_ptr().cast::<u8>(), 1024) };
        let path = &raw[..raw.iter().position(|&b| b == 0).unwrap_or(raw.len())];
        if let Some(task) = std::str::from_utf8(path).ok().and_then(task_of_output) {
            found.insert(task);
        }
    }
    found
}

/// `…/tasks/bx1y2z3w4.output` → `bx1y2z3w4`
fn task_of_output(path: &str) -> Option<String> {
    let name = path.rsplit_once("/tasks/")?.1.strip_suffix(".output")?;
    (!name.is_empty() && !name.contains('/')).then(|| name.to_string())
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

/// 대화 기록 끝(`tail` 바이트)에 남은 작업 폴더들, 새것부터 다른 것만 `max`개까지. Claude는 기록 줄마다 그때의 작업 폴더
/// (`"cwd"`, Bash에서 `cd`하면 따라간다)를 적어서, 홈 폴더에서 띄운 에이전트도 지금 어느 저장소에서 일하는지 알 수 있다
/// (대화창에 보인 파일 경로를 찾을 때, 2026-12-10)
pub fn recent_cwds(path: &Path, tail: u64, max: usize) -> Vec<String> {
    let Ok(mut f) = File::open(path) else { return vec![] };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = Vec::new();
    if f.seek(SeekFrom::Start(len.saturating_sub(tail))).is_err() || f.read_to_end(&mut buf).is_err() {
        return vec![];
    }
    let text = String::from_utf8_lossy(&buf);
    let mut found: Vec<String> = Vec::new();
    for line in text.lines().rev() {
        let Some(at) = line.find("\"cwd\":\"") else { continue };
        let rest = &line[at + 6..];
        // 따옴표로 싼 JSON 글 하나만 떼어 풀어 쓴다 (줄 전체를 읽지 않는다)
        let Some(cwd) = serde_json::Deserializer::from_str(rest).into_iter::<String>().next().and_then(Result::ok) else {
            continue;
        };
        if !found.contains(&cwd) {
            found.push(cwd);
            if found.len() >= max {
                break;
            }
        }
    }
    found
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
    // 처음 읽은 끝부분에 자동 압축이 없으면 그 앞에서 마지막 것을 찾는다 (긴 대화는 압축이 수 MB 앞에 있다)
    if fresh && start > 0 && r.compact_at == 0 {
        r.compact_at = last_compact_before(&mut f, start).unwrap_or(0);
    }
    r.result()
}

/// 기록의 `before` 바이트 앞에서 마지막 자동 압축 직전 토큰 (`"trigger":"auto","preTokens":N`). 끝에서부터 4MB씩 거꾸로,
/// 64MB까지만 본다 (그림이 든 기록은 수백 MB라서). 대화마다 처음 한 번만 부른다
fn last_compact_before(f: &mut File, before: u64) -> Option<u64> {
    const CHUNK: u64 = 4 * 1024 * 1024;
    const LIMIT: u64 = 64 * 1024 * 1024;
    const KEY: &[u8] = br#""trigger":"auto","preTokens":"#;
    let mut end = before;
    while end > 0 && before - end < LIMIT {
        // 조각 사이에 걸린 열쇠도 찾게 조금 겹쳐 읽는다
        let start = end.saturating_sub(CHUNK);
        let mut buf = vec![0; (end - start) as usize + KEY.len() + 12];
        f.seek(SeekFrom::Start(start)).ok()?;
        let n = f.read(&mut buf).ok()?;
        let buf = &buf[..n];
        if let Some(at) = buf.windows(KEY.len()).rposition(|w| w == KEY) {
            let digits: String = buf[at + KEY.len()..].iter().take_while(|b| b.is_ascii_digit()).map(|&b| b as char).collect();
            return digits.parse().ok();
        }
        end = start;
    }
    None
}

#[derive(Default)]
struct Parsed {
    prompt: Option<Said>,
    reply: Option<Said>,
    tools: Vec<ToolUse>,
    /// 기록상 아직 안 끝난 뒤의 일 (정말 도는지는 `alive`가 본다)
    background: Vec<Background>,
    context: Option<Context>,
    /// 돌린 명령, 오래된 것이 먼저 (지난 1시간만 남기는 건 `read`)
    ran: Vec<Ran>,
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
    /// 뒤로 갈 수 있는 도구 사용(Bash·Monitor) 가운데 결과를 아직 못 본 것: (도구 사용 id, 종류, 이름, Monitor 시간 ms)
    asked: VecDeque<(String, &'static str, String, i64)>,
    /// 뒤에서 도는 일 (기록상 아직 안 끝남), 오래된 것이 먼저
    background: Vec<Background>,
    /// 마지막 답의 컨텍스트 토큰, 마지막 자동 압축 직전 토큰
    context: Option<u64>,
    compact_at: u64,
    /// (도구 사용 id, 명령) 오래된 것이 먼저
    ran: VecDeque<(String, Ran)>,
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
                let u = &v["message"]["usage"];
                let tokens = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
                    .iter()
                    .map(|k| u[k].as_u64().unwrap_or(0))
                    .sum::<u64>();
                if tokens > 0 {
                    self.context = Some(tokens);
                }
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
                            self.ask(name, &item["input"], &id, &target);
                            if name == "Bash" {
                                let ran = Ran { time, took: 0, failed: false, target: target.clone() };
                                self.ran.push_back((id.clone(), ran));
                                if self.ran.len() > KEEP_RAN {
                                    self.ran.pop_front();
                                }
                            }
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
                    self.notified(text);
                }
                for item in content.as_array().into_iter().flatten() {
                    match item["type"].as_str() {
                        Some("tool_result") => {
                            let id = item["tool_use_id"].as_str().unwrap_or_default();
                            let failed = item["is_error"].as_bool() == Some(true);
                            if let Some((_, t)) = self.tools.iter_mut().rev().find(|(x, _)| x == id) {
                                t.done = true;
                                t.failed = failed;
                            }
                            if let Some((_, r)) = self.ran.iter_mut().rev().find(|(x, _)| x == id) {
                                r.took = (time - r.time).max(1);
                                r.failed = failed;
                            }
                            self.answered(id, &item["content"], time);
                        }
                        Some("text") => {
                            let text = item["text"].as_str().unwrap_or_default();
                            if !meta && is_prompt(text) {
                                self.said(text, time);
                            }
                            self.notified(text);
                        }
                        _ => {}
                    }
                }
            }
            // 에이전트가 바쁠 때 온 알림은 여기 먼저 적히고 나중에 user 줄로 다시 온다
            Some("queue-operation") => self.notified(v["content"].as_str().unwrap_or_default()),
            Some("last-prompt") => self.last_prompt = v["lastPrompt"].as_str().map(str::to_string),
            // 자동 압축: 그 직전 토큰이 이 대화가 압축되는 자리다. 압축 뒤 컨텍스트는 다음 답에서 다시 읽는다
            Some("system") if v["subtype"].as_str() == Some("compact_boundary") => {
                let m = &v["compactMetadata"];
                if m["trigger"].as_str() == Some("auto") {
                    self.compact_at = m["preTokens"].as_u64().unwrap_or(self.compact_at);
                }
                self.context = None;
            }
            _ => {}
        }
    }

    /// 뒤로 갈 수 있는 도구(Bash·Monitor)는 결과가 올 때까지 기억한다. 뒤의 일을 멈추는 도구면 그 일을 지운다.
    fn ask(&mut self, name: &str, input: &Value, id: &str, target: &str) {
        let (kind, label, ms) = match name {
            "Bash" => ("shell", target.to_string(), 0),
            "Monitor" => {
                let d = input["description"].as_str().unwrap_or_default();
                let first_line = || input["command"].as_str().unwrap_or_default().lines().next().unwrap_or("");
                let label = if d.is_empty() { first_line() } else { d };
                let ms = input["timeout_ms"].as_i64().unwrap_or(WATCH_DEFAULT_MS).clamp(0, WATCH_MAX_MS);
                ("watch", clip(label, MAX_TARGET), ms)
            }
            "TaskStop" | "KillShell" | "KillBash" => {
                let task = input["task_id"].as_str().or(input["shell_id"].as_str()).unwrap_or_default();
                self.background.retain(|b| b.id != task);
                return;
            }
            _ => return,
        };
        self.asked.push_back((id.to_string(), kind, label, ms));
        if self.asked.len() > MAX_ASKED {
            self.asked.pop_front();
        }
    }

    /// Bash·Monitor의 결과가 일이 뒤로 갔다고 하면 뒤에서 도는 일로 둔다
    fn answered(&mut self, id: &str, content: &Value, time: i64) {
        let Some(i) = self.asked.iter().position(|a| a.0 == id) else { return };
        let (_, kind, label, ms) = self.asked.remove(i).unwrap();
        let Some(task) = moved_to_background(&result_text(content)) else { return };
        self.background.retain(|b| b.id != task);
        let until = if ms > 0 { time + ms } else { 0 };
        self.background.push(Background { id: task, kind: kind.into(), label, time, until });
        if self.background.len() > KEEP_BACKGROUND {
            self.background.remove(0);
        }
    }

    /// 뒤의 일이 끝났다는 알림. `<status>`가 있으면 끝남·실패·멈춤이고, 없으면 Monitor가 본 일 하나다.
    fn notified(&mut self, text: &str) {
        for part in text.split("<task-notification>").skip(1) {
            if let (Some(task), Some(_)) = (tag(part, "task-id"), tag(part, "status")) {
                self.background.retain(|b| b.id != task);
            }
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
            background: self.background.clone(),
            context: self.context.map(|tokens| Context { tokens, compact_at: self.compact_at }),
            ran: self.ran.iter().map(|(_, r)| r.clone()).collect(),
        }
    }
}

/// 도구 결과의 글 (글 하나이거나 글 조각 목록)
fn result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().filter_map(|i| i["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// 일이 뒤로 갔다는 결과에서 작업 번호를 꺼낸다. Claude가 쓰는 말 그대로만 본다 (명령 출력에 같은 말이 섞여도
/// 처음부터 그 말이거나, 시간이 넘었다는 마지막 줄이어야 한다):
/// `Command running in background with ID: b…`, `… was moved to the background (ID: b…)`, `Monitor started (task b…`
fn moved_to_background(text: &str) -> Option<String> {
    let id_after = |s: &str, marker: &str| {
        let i = s.find(marker)? + marker.len();
        let id: String = s[i..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
        (!id.is_empty()).then_some(id)
    };
    let text = text.trim_start();
    if text.starts_with("Command running in background with ID: ") || text.starts_with("Monitor started (task ") {
        return id_after(text, "ID: ").or_else(|| id_after(text, "(task "));
    }
    let last = text.lines().rev().find(|l| l.starts_with("Command did not complete within"))?;
    id_after(last, "moved to the background (ID: ")
}

/// `<name>값</name>`의 값
fn tag<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let open = format!("<{name}>");
    let start = text.find(&open)? + open.len();
    let end = text[start..].find(&format!("</{name}>"))? + start;
    Some(text[start..end].trim())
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

    /// 사무실 지표 띠: 컨텍스트(마지막 답의 usage, 자동 압축 자리)와 돌린 명령의 걸린 시간·실패
    #[test]
    fn reads_context_and_commands() {
        let lines = [
            r#"{"type":"assistant","timestamp":"2026-12-11T00:00:00Z","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":1000,"cache_creation_input_tokens":95},"content":[
                {"type":"tool_use","id":"b1","name":"Bash","input":{"command":"cargo build","description":"빌드"}}]}}"#,
            r#"{"type":"user","timestamp":"2026-12-11T00:01:30Z","message":{"content":[
                {"type":"tool_result","tool_use_id":"b1","is_error":true,"content":"error"}]}}"#,
            r#"{"type":"system","subtype":"compact_boundary","compactMetadata":{"trigger":"auto","preTokens":368000}}"#,
            r#"{"type":"assistant","timestamp":"2026-12-11T00:02:00Z","message":{"usage":{"input_tokens":2,"cache_read_input_tokens":30000},"content":[
                {"type":"tool_use","id":"b2","name":"Bash","input":{"command":"npm test"}}]}}"#,
        ];
        let text: String = lines.iter().map(|l| l.replace('\n', "")).collect::<Vec<_>>().join("\n");
        let p = parse(&text, "/repo");
        assert_eq!(p.context, Some(Context { tokens: 30_002, compact_at: 368_000 }));
        let ran: Vec<_> = p.ran.iter().map(|r| (r.target.as_str(), r.took, r.failed)).collect();
        assert_eq!(ran, [("빌드", 90_000, true), ("npm test", 0, false)]);
        // 압축 직후 (아직 답이 없으면) 컨텍스트는 모른다
        let p = parse(&lines[..3].iter().map(|l| l.replace('\n', "")).collect::<Vec<_>>().join("\n"), "/repo");
        assert_eq!(p.context, None);
        // 처음 읽은 끝부분 앞에 있는 압축도 찾는다
        let dir = std::env::temp_dir().join(format!("ggl-compact-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("c.jsonl");
        let tail = lines[3].replace('\n', "");
        std::fs::write(&file, format!("{}\n{}\n{tail}\n", lines[2], "x".repeat(5000))).unwrap();
        let p = follow(&file, tail.len() as u64 + 2, "/repo");
        assert_eq!(p.context, Some(Context { tokens: 30_002, compact_at: 368_000 }));
        let _ = std::fs::remove_dir_all(&dir);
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

    #[test]
    fn follows_background_work() {
        let at = |s: u32| format!("2026-12-08T00:00:{s:02}Z");
        let call = |s: u32, id: &str, name: &str, input: &str| {
            format!(
                r#"{{"type":"assistant","timestamp":"{}","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"{name}","input":{input}}}]}}}}"#,
                at(s)
            )
        };
        let result = |s: u32, id: &str, text: &str| {
            let text = serde_json::to_string(text).unwrap();
            format!(
                r#"{{"type":"user","timestamp":"{}","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}","content":{text}}}]}}}}"#,
                at(s)
            )
        };
        let notice = |id: &str, status: Option<&str>| {
            let status = status.map(|s| format!("<status>{s}</status>\n")).unwrap_or_default();
            serde_json::to_string(&format!("<task-notification>\n<task-id>{id}</task-id>\n{status}<summary>…</summary>\n</task-notification>"))
                .unwrap()
        };
        let mut r = Reader::default();
        r.feed(
            &[
                call(1, "t1", "Bash", r#"{"command":"npm run dev","description":"개발 서버 켜기","run_in_background":true}"#),
                result(2, "t1", "Command running in background with ID: bx1. Output is being written to: /tmp/s/tasks/bx1.output."),
                call(3, "t2", "Bash", r#"{"command":"cargo test\nmore","description":""}"#),
                result(4, "t2", "running 3 tests\nCommand did not complete within its 120s timeout and was moved to the background (ID: bx2). Output…"),
                call(5, "t3", "Monitor", r#"{"command":"gh run watch","description":"CI 결과","timeout_ms":600000}"#),
                result(6, "t3", "Monitor started (task bm1, expires in 10m unless the source ends first)."),
                // 명령 출력에 같은 말이 섞여도 뒤로 간 게 아니다
                call(7, "t4", "Bash", r#"{"command":"grep -r ID logs","description":"기록 찾기"}"#),
                result(8, "t4", "a.log: Command running in background with ID: bzz.\nb.log: moved to the background (ID: bzy)"),
            ]
            .join("\n"),
            "/repo",
        );
        let ids = |r: &Reader| r.result().background.iter().map(|b| b.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&r), ["bx1", "bx2", "bm1"]);
        let b = r.result().background;
        assert_eq!((b[0].kind.as_str(), b[0].label.as_str()), ("shell", "개발 서버 켜기"));
        assert_eq!(b[1].label, "cargo test");
        assert_eq!((b[2].kind.as_str(), b[2].label.as_str()), ("watch", "CI 결과"));
        assert_eq!(b[2].until, b[2].time + 600_000);
        // Monitor가 본 일 하나(상태 없음)는 끝이 아니고, 상태가 있는 알림은 끝이다 (바쁠 때 줄 선 알림도)
        r.feed(
            &[
                format!(r#"{{"type":"user","timestamp":"{}","message":{{"content":{}}}}}"#, at(9), notice("bm1", None)),
                format!(r#"{{"type":"queue-operation","operation":"enqueue","content":{}}}"#, notice("bx2", Some("completed"))),
            ]
            .join("\n"),
            "/repo",
        );
        assert_eq!(ids(&r), ["bx1", "bm1"]);
        // 멈추기
        r.feed(&call(10, "t5", "TaskStop", r#"{"task_id":"bx1"}"#), "/repo");
        assert_eq!(ids(&r), ["bm1"]);
    }

    #[test]
    fn reads_the_task_id_of_an_output_file() {
        assert_eq!(task_of_output("/private/tmp/claude-501/-Users-sun/abc/tasks/bfd1trfrk.output").as_deref(), Some("bfd1trfrk"));
        assert_eq!(task_of_output("/private/tmp/claude-501/x/tasks/.output"), None);
        assert_eq!(task_of_output("/Users/sun/out.log"), None);
        assert_eq!(std::mem::size_of::<VnodeFdInfoWithPath>(), 1200);
    }

    /// 표준 출력이 작업 출력 파일인 프로세스를 찾고, 끝나면 못 찾는다
    #[test]
    fn finds_shells_writing_task_outputs() {
        let dir = std::env::temp_dir().join(format!("ggl-tasks-{}", std::process::id())).join("tasks");
        std::fs::create_dir_all(&dir).unwrap();
        let task = format!("bggltest{}", std::process::id());
        let out = File::create(dir.join(format!("{task}.output"))).unwrap();
        let mut child = std::process::Command::new("/bin/sleep").arg("30").stdout(out).spawn().unwrap();
        assert!(scan_task_outputs().contains(&task));
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(!scan_task_outputs().contains(&task));
        let _ = std::fs::remove_dir_all(dir.parent().unwrap());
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

    #[test]
    fn reads_recent_working_folders() {
        let path = std::env::temp_dir().join(format!("ggl-cwds-{}.jsonl", std::process::id()));
        let lines = [
            r#"{"type":"user","cwd":"/a","message":{}}"#,
            r#"{"type":"assistant","cwd":"/b/\"q\"","sessionId":"x"}"#,
            r#"{"type":"summary"}"#,
            r#"{"type":"user","cwd":"/a"}"#,
            r#"{"type":"user","cwd":"/c/한글"}"#,
        ];
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        assert_eq!(recent_cwds(&path, 1 << 20, 5), ["/c/한글", "/a", "/b/\"q\""]);
        assert_eq!(recent_cwds(&path, 1 << 20, 2), ["/c/한글", "/a"]);
        // 끝에서 읽은 만큼만 (마지막 줄만큼이면 그 줄만)
        assert_eq!(recent_cwds(&path, lines[4].len() as u64 + 1, 5), ["/c/한글"]);
        assert!(recent_cwds(Path::new("/없는/파일.jsonl"), 1024, 5).is_empty());
        let _ = std::fs::remove_file(&path);
    }
}
