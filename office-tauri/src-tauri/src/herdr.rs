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

/// herdr에서 그 에이전트의 창으로 간다.
pub fn focus(pane: &str) -> Result<(), String> {
    request("agent.focus", json!({ "target": pane })).map(|_| ())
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
