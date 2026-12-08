//! herdr 소켓(`~/.config/herdr/herdr.sock`)과 말한다.
//! 요청 하나에 연결 하나: JSON 한 줄을 보내고 JSON 한 줄을 받는다. 구독만 연결을 계속 열어 둔다.
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize, Clone, Debug)]
pub struct Agent {
    pub pane_id: String,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub agent_status: String,
    #[serde(default)]
    pub terminal_title_stripped: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub foreground_cwd: Option<String>,
    #[serde(default)]
    pub agent_session: Option<Session>,
    /// herdr에서 지금 보고 있는 창
    #[serde(default)]
    pub focused: bool,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Session {
    pub value: String,
}

fn socket() -> PathBuf {
    let home = std::env::var_os("HOME").unwrap_or_default();
    PathBuf::from(home).join(".config/herdr/herdr.sock")
}

fn connect() -> Result<UnixStream, String> {
    UnixStream::connect(socket()).map_err(|e| format!("herdr에 연결하지 못했어요: {e}"))
}

fn request(method: &str, params: Value) -> Result<Value, String> {
    let mut stream = connect()?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok();
    writeln!(stream, "{}", json!({ "id": "ggl", "method": method, "params": params })).map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).map_err(|e| e.to_string())?;
    let reply: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
    match reply.get("error") {
        Some(err) => Err(err.to_string()),
        None => Ok(reply["result"].clone()),
    }
}

pub fn agents() -> Result<Vec<Agent>, String> {
    let result = request("agent.list", json!({}))?;
    serde_json::from_value(result["agents"].clone()).map_err(|e| e.to_string())
}

/// 열려 있는 모든 창 (에이전트가 없는 셸 창도)
pub fn panes() -> Result<Vec<String>, String> {
    let result = request("pane.list", json!({}))?;
    let panes = result["panes"].as_array().cloned().unwrap_or_default();
    Ok(panes.iter().filter_map(|p| p["pane_id"].as_str().map(str::to_string)).collect())
}

/// herdr에서 그 에이전트의 창으로 가고, herdr를 띄운 터미널 앱을 앞으로 가져온다.
pub fn focus(pane: &str) -> Result<(), String> {
    request("agent.focus", json!({ "target": pane }))?;
    if let Some(app) = host_app() {
        let _ = std::process::Command::new("/usr/bin/open").arg(app).status();
    }
    Ok(())
}

/// herdr에 "사람이 이 에이전트를 봤다"고 알린다. herdr는 창에 포커스가 갈 때만 끝남(안 읽음)을 지운다
/// (`agent.focus` → `mark_active_tab_seen`). 따로 "봤음" API가 없어서 포커스를 옮긴다: herdr 화면도 이 창으로 간다.
/// 터미널 앱은 앞으로 가져오지 않는다 (Skein에서 보고 있으니까).
pub fn mark_seen(pane: &str) -> Result<(), String> {
    request("agent.focus", json!({ "target": pane }))?;
    Ok(())
}

/// herdr 화면(클라이언트)이 떠 있는 터미널 앱 (예: `/Applications/iTerm.app`).
/// herdr 프로세스에서 부모를 따라 올라가다 처음 만나는 `.app` 안의 실행 파일. Skein이 띄운 attach는 뺀다.
fn host_app() -> Option<String> {
    let out = std::process::Command::new("/bin/ps").args(["-axo", "pid=,ppid=,comm="]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let procs: std::collections::HashMap<u32, (u32, &str)> = text
        .lines()
        .filter_map(|l| {
            // 번호 칸은 오른쪽으로 맞춰져서 앞에 빈칸이 있다. 실행 파일 경로에는 빈칸이 있을 수 있다.
            let (pid, rest) = l.trim_start().split_once(char::is_whitespace)?;
            let (ppid, comm) = rest.trim_start().split_once(char::is_whitespace)?;
            Some((pid.parse().ok()?, (ppid.parse().ok()?, comm.trim())))
        })
        .collect();
    let me = std::env::current_exe().ok()?.to_string_lossy().into_owned();
    let bundle = |comm: &str| comm.find(".app/Contents/MacOS/").map(|i| comm[..i + 4].to_string());
    procs.iter().filter(|(_, (_, comm))| comm.ends_with("/herdr") || *comm == "herdr").find_map(|(pid, _)| {
        let mut at = *pid;
        for _ in 0..32 {
            let (ppid, comm) = procs.get(&at)?;
            if let Some(app) = bundle(comm) {
                // Skein이 대화창으로 띄운 attach는 빼고
                return (!me.starts_with(&app) && !app.ends_with("/Skein.app")).then_some(app);
            }
            at = *ppid;
        }
        None
    })
}

#[derive(Deserialize, Clone, Debug, Default)]
pub struct ProcessInfo {
    #[serde(default)]
    pub foreground_process_group_id: Option<i64>,
    #[serde(default)]
    pub foreground_processes: Vec<Process>,
    #[serde(default)]
    pub shell_pid: Option<i64>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Process {
    pub pid: i32,
}

impl ProcessInfo {
    /// 셸이 터미널을 잡고 있다 (에이전트가 나갔다)
    pub fn shell_in_front(&self) -> bool {
        self.shell_pid.is_some() && self.foreground_process_group_id == self.shell_pid
    }
}

/// 창의 앞쪽 프로세스들 (에이전트 본체와 그 아래 MCP 서버 등)
pub fn process_info(pane: &str) -> Result<ProcessInfo, String> {
    let result = request("pane.process_info", json!({ "pane_id": pane }))?;
    serde_json::from_value(result["process_info"].clone()).map_err(|e| e.to_string())
}

/// 창의 터미널 id. `herdr terminal attach`는 이것으로 붙는다 (에이전트가 없는 셸 창에도).
pub fn terminal_id(pane: &str) -> Result<String, String> {
    let result = request("pane.get", json!({ "pane_id": pane }))?;
    result["pane"]["terminal_id"].as_str().map(String::from).ok_or_else(|| format!("{pane} 창의 터미널을 찾지 못했어요"))
}

/// 키를 누른다. 이름은 herdr 형식 (`ctrl+c`, `esc`, `enter` …)
pub fn send_keys(pane: &str, keys: &[&str]) -> Result<(), String> {
    request("agent.send_keys", json!({ "target": pane, "keys": keys })).map(|_| ())
}

/// 지금 보이는 화면. `ansi`면 색과 굵기 같은 글자 모양 코드도 남긴다.
pub fn screen(pane: &str, ansi: bool) -> Result<String, String> {
    let format = if ansi { "ansi" } else { "text" };
    let result = request("agent.read", json!({ "target": pane, "source": "visible", "format": format }))?;
    Ok(result["read"]["text"].as_str().unwrap_or_default().to_string())
}

/// herdr에 새 탭을 만들고 첫 창 id를 돌려준다. herdr 화면은 그 탭으로 옮기지 않는다 (`focus: false`).
/// `agent`(claude, codex)를 주면 그 창에서 `args`(설정의 실행 옵션)로 에이전트를 띄우고 입력을 받을 준비가 될 때까지 기다린다.
pub fn new_tab(cwd: &str, label: &str, agent: Option<&str>, args: &[String]) -> Result<String, String> {
    let created = request("tab.create", json!({ "cwd": cwd, "label": label, "focus": false }))?;
    let pane = created["root_pane"]["pane_id"].as_str().ok_or("herdr가 새 창 id를 주지 않았어요")?.to_string();
    if let Some(kind) = agent {
        let folder = std::path::Path::new(cwd).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        if let Err(e) = start_agent(&pane, kind, &agent_name(kind, &folder, &pane), &args) {
            // 띄우지 못했으면 만든 탭도 지운다 (빈 셸 탭이 남지 않게)
            if let Some(tab) = created["tab"]["tab_id"].as_str() {
                let _ = request("tab.close", json!({ "tab_id": tab }));
            }
            return Err(e);
        }
    }
    Ok(pane)
}

/// herdr 에이전트 이름: 영문 소문자로 시작하고 소문자·숫자·`-`·`_`만, 32자까지 (아니면 agent.start가 거절한다).
/// `claude-gitgraph-lite-w1p3`처럼 종류, 폴더, 창 번호 (창 번호로 겹치지 않게).
pub fn agent_name(kind: &str, folder: &str, pane: &str) -> String {
    let clean = |s: &str| {
        let mut out = String::new();
        for c in s.to_lowercase().chars() {
            let c = if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' { c } else { '-' };
            if !(c == '-' && out.ends_with('-')) {
                out.push(c);
            }
        }
        out.trim_matches('-').to_string()
    };
    let tag: String = pane.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let mut head = clean(&format!("{kind}-{folder}"));
    head.truncate(31 - tag.len().min(8) - 1);
    let head = head.trim_end_matches('-');
    format!("{head}-{}", &tag[..tag.len().min(8)])
}

/// 셸 프롬프트에 있는 창에서 에이전트를 띄우고, 입력을 받을 준비가 될 때까지 기다린다.
pub fn start_agent(pane: &str, kind: &str, name: &str, args: &[&str]) -> Result<(), String> {
    let params = json!({ "pane_id": pane, "kind": kind, "name": name, "args": args, "timeout_ms": 30000 });
    let mut stream = connect()?;
    stream.set_read_timeout(Some(Duration::from_secs(35))).ok();
    writeln!(stream, "{}", json!({ "id": "ggl", "method": "agent.start", "params": params })).map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).map_err(|e| e.to_string())?;
    let reply: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
    match reply.get("error") {
        Some(err) => Err(err["message"].as_str().map(str::to_string).unwrap_or_else(|| err.to_string())),
        None => Ok(()),
    }
}

/// 상태가 바뀔 때마다 `changed`를 부른다. 창이 생기거나 사라지면 구독할 창 목록이 달라지므로 돌아온다.
/// 연결이 끊겨도 돌아온다. 부르는 쪽이 다시 구독한다.
pub fn subscribe(panes: &[String], changed: &dyn Fn()) -> Result<(), String> {
    let mut subs = vec![
        json!({ "type": "pane.created" }),
        json!({ "type": "pane.closed" }),
        json!({ "type": "pane.exited" }),
        json!({ "type": "pane.agent_detected" }),
    ];
    subs.extend(panes.iter().map(|p| json!({ "type": "pane.agent_status_changed", "pane_id": p })));
    let mut stream = connect()?;
    let req = json!({ "id": "ggl-sub", "method": "events.subscribe", "params": { "subscriptions": subs } });
    writeln!(stream, "{req}").map_err(|e| e.to_string())?;
    for line in BufReader::new(stream).lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.contains("subscription_started") {
            continue;
        }
        changed();
        if !line.contains("pane.agent_status_changed") {
            return Ok(());
        }
    }
    Err("herdr 구독이 끊겼어요".into())
}

#[cfg(test)]
mod tests {
    /// 새 Claude·Codex: herdr가 받는 에이전트 이름 (예전에는 "폴더 · Claude"를 넘겨서 agent.start가 거절했다)
    #[test]
    fn makes_agent_names_herdr_accepts() {
        let ok = |n: &str| {
            n.len() <= 32
                && n.starts_with(|c: char| c.is_ascii_lowercase())
                && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        };
        let long = "a".repeat(60);
        for (kind, folder) in [("claude", "gitgraph-lite"), ("codex", "Sun-Onboarding"), ("claude", "한글 폴더"), ("claude", long.as_str())] {
            let n = super::agent_name(kind, folder, "w1:pH");
            assert!(ok(&n), "{n}");
        }
        assert_eq!(super::agent_name("claude", "gitgraph-lite", "w1:p3"), "claude-gitgraph-lite-w1p3");
        assert_eq!(super::agent_name("codex", "한글 폴더", "w2:p10"), "codex-w2p10");
    }

    /// herdr를 띄운 터미널 앱을 찾는다 (앞으로 가져오지는 않는다):
    /// `cargo test finds_the_terminal_app_running_herdr -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn finds_the_terminal_app_running_herdr() {
        let app = super::host_app();
        println!("터미널 앱: {app:?}");
        assert!(app.is_some_and(|a| a.ends_with(".app")));
    }
}
