//! herdr 에이전트와 Claude 도우미 기록으로 사무실을 만든다.
//! - 일하는 도우미가 있는 에이전트는 방을 갖고 팀장 자리에 앉는다. 도우미마다 책상이 하나씩.
//! - 마지막 도우미가 끝나도 보고를 볼 수 있게 방을 `ROOM_GRACE` 동안 남긴다.
//! - 나머지는 공용 사무실 책상에 앉는다.
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::herdr;

/// 마지막 도우미가 끝난 뒤 방을 남겨 두는 시간
const ROOM_GRACE: Duration = Duration::from_secs(30 * 60);
/// 이 시간 넘게 기록이 늘지 않은 도우미는 "조용함"으로 본다
const QUIET_AFTER: Duration = Duration::from_secs(5 * 60);
/// 끝났다는 표시가 없어도 이만큼 조용하면 이미 멈춘 것으로 보고 책상을 치운다
const STALE_AFTER: Duration = Duration::from_secs(30 * 60);

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct Office {
    pub rooms: Vec<Room>,
    pub shared: Vec<Desk>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Room {
    pub id: String,
    pub lead: Desk,
    pub desks: Vec<Desk>,
    /// 최근(`ROOM_GRACE` 안에) 일을 끝내고 책상을 치운 도우미 수
    pub done_helpers: usize,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Desk {
    pub id: String,
    /// claude | codex | other
    pub kind: String,
    pub title: String,
    pub project: String,
    /// working | idle | blocked | done | quiet | unknown
    pub status: String,
    /// herdr 창 (도우미는 창이 없다)
    pub pane: Option<String>,
}

#[derive(Deserialize)]
struct HelperMeta {
    #[serde(default)]
    description: String,
    #[serde(default)]
    finished: Option<bool>,
}

struct Helper {
    id: String,
    title: String,
    live: bool,
    quiet: bool,
    last: SystemTime,
}

pub fn build() -> Office {
    let agents = match herdr::agents() {
        Ok(agents) => agents,
        Err(e) => return Office { error: Some(e), ..Default::default() },
    };
    let projects = claude_projects();
    let now = SystemTime::now();
    let mut office = Office::default();
    for a in agents {
        let kind = match a.agent.as_deref() {
            Some("claude") => "claude",
            Some("codex") => "codex",
            _ => "other",
        };
        let cwd = a.foreground_cwd.clone().or(a.cwd.clone()).unwrap_or_default();
        let title = a
            .terminal_title_stripped
            .clone()
            .filter(|t| !t.is_empty() && t != "Claude Code")
            .unwrap_or_else(|| "제목 없음".into());
        let lead = Desk {
            id: a.pane_id.clone(),
            kind: kind.into(),
            title,
            project: project_name(&cwd),
            status: a.agent_status.clone(),
            pane: Some(a.pane_id.clone()),
        };
        let helpers = match (&a.agent_session, kind) {
            (Some(s), "claude") => claude_helpers(&projects, &s.value, now),
            _ => Vec::new(),
        };
        let live: Vec<&Helper> = helpers.iter().filter(|h| h.live).collect();
        let recent_done =
            helpers.iter().filter(|h| !h.live && now.duration_since(h.last).unwrap_or_default() < ROOM_GRACE).count();
        if live.is_empty() && recent_done == 0 {
            office.shared.push(lead);
            continue;
        }
        let desks = live
            .iter()
            .map(|h| Desk {
                id: format!("{}/{}", a.pane_id, h.id),
                kind: "claude".into(),
                title: h.title.clone(),
                project: lead.project.clone(),
                status: if h.quiet { "quiet" } else { "working" }.into(),
                pane: None,
            })
            .collect();
        office.rooms.push(Room { id: a.pane_id.clone(), done_helpers: recent_done, lead, desks });
    }
    office
}

fn claude_projects() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects")
}

/// 세션이 띄운 도우미: `<프로젝트>/<세션>/subagents/agent-*.meta.json` (+ 같은 이름의 .jsonl 기록)
fn claude_helpers(projects: &Path, session: &str, now: SystemTime) -> Vec<Helper> {
    let Ok(dirs) = std::fs::read_dir(projects) else { return Vec::new() };
    let mut helpers = Vec::new();
    for dir in dirs.flatten() {
        let sub = dir.path().join(session).join("subagents");
        let Ok(files) = std::fs::read_dir(&sub) else { continue };
        for f in files.flatten() {
            let path = f.path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            let Some(id) = name.strip_suffix(".meta.json") else { continue };
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let Ok(meta) = serde_json::from_str::<HelperMeta>(&text) else { continue };
            let log = sub.join(format!("{id}.jsonl"));
            let last = std::fs::metadata(&log).or_else(|_| std::fs::metadata(&path)).and_then(|m| m.modified());
            let last = last.unwrap_or(SystemTime::UNIX_EPOCH);
            let idle = now.duration_since(last).unwrap_or_default();
            let live = meta.finished != Some(true) && idle < STALE_AFTER;
            let title = if meta.description.is_empty() { "도우미".into() } else { meta.description };
            helpers.push(Helper { id: id.into(), title, live, quiet: live && idle > QUIET_AFTER, last });
        }
    }
    helpers.sort_by(|a, b| a.id.cmp(&b.id));
    helpers
}

/// `/Users/sun/dev/client/Sun-Onboarding/.claude/worktrees/x` → `Sun-Onboarding`
fn project_name(cwd: &str) -> String {
    let root = cwd.split("/.claude/worktrees/").next().unwrap_or(cwd);
    let home = std::env::var("HOME").unwrap_or_default();
    if root == home || root.is_empty() {
        return "홈 (~)".into();
    }
    root.rsplit('/').next().unwrap_or(root).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_projects_by_their_root_folder() {
        assert_eq!(project_name("/Users/sun/dev/client/Sun-Onboarding"), "Sun-Onboarding");
        assert_eq!(project_name("/Users/sun/dev/client/Sun-Onboarding/.claude/worktrees/snow"), "Sun-Onboarding");
    }
}
