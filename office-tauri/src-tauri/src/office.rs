//! herdr 에이전트와 Claude 도우미 기록으로 에이전트 목록을 만든다.
//! - 일하는 도우미가 있는 에이전트는 `Room`(팀)이 되고, 도우미가 그 아래에 하나씩 붙는다.
//! - 마지막 도우미가 끝나도 결과를 볼 수 있게 팀을 `ROOM_GRACE` 동안 남긴다.
//! - 나머지는 혼자 일하는 에이전트(`shared`)다. 퇴근한 에이전트는 퇴근 명부에 있다.
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::sleep::{self, Sleeper};
use crate::{herdr, payroll};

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
    pub sleepers: Vec<Sleeper>,
    /// 깨어 있는 에이전트가 쓰는 메모리 합 (MB)
    pub payroll_mb: u32,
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
    /// 일하는 폴더 (코드와 커밋을 보여 줄 저장소)
    pub cwd: String,
    /// 이 에이전트가 쓰는 메모리 (MB). 도우미는 팀장 프로세스 안에서 돌아서 따로 없다.
    pub mem_mb: Option<u32>,
    /// 지금 퇴근시킬 수 있다 (쉬거나 끝낸 Claude, 일하는 도우미 없음)
    pub can_sleep: bool,
    /// herdr에서 지금 보고 있는 창이라 "모두 퇴근"에서 뺀다
    pub focused: bool,
    /// Claude 대화 번호 (활동 기록을 읽을 때 쓴다). 도우미는 없다.
    pub session: Option<String>,
}

#[derive(Deserialize)]
struct HelperMeta {
    #[serde(default)]
    description: String,
    #[serde(default)]
    finished: Option<bool>,
}

pub(crate) struct Helper {
    pub id: String,
    pub title: String,
    pub live: bool,
    pub quiet: bool,
    pub last: SystemTime,
    /// 도우미의 대화 기록
    pub log: PathBuf,
}

pub fn build(sleepers_file: &Path) -> Office {
    let agents = match herdr::agents() {
        Ok(agents) => agents,
        Err(e) => return Office { error: Some(e), ..Default::default() },
    };
    let projects = claude_projects();
    let now = SystemTime::now();
    let mut office = Office::default();
    for a in &agents {
        let kind = match a.agent.as_deref() {
            Some("claude") => "claude",
            Some("codex") => "codex",
            _ => "other",
        };
        let cwd = a.foreground_cwd.clone().or(a.cwd.clone()).unwrap_or_default();
        // 대화에 제목이 생기기 전 (막 띄웠을 때)은 터미널 제목이 비었거나 "Claude Code", 셸이 띄운 명령 그대로다.
        // 그동안은 herdr 탭처럼 "폴더 · 종류"로 부른다.
        let title = a
            .terminal_title_stripped
            .clone()
            .filter(|t| !t.is_empty() && t != "Claude Code" && !is_launch_command(t))
            .unwrap_or_else(|| {
                let folder = Path::new(&cwd).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let name = match kind {
                    "claude" => "Claude",
                    "codex" => "Codex",
                    _ => "에이전트",
                };
                if folder.is_empty() { name.into() } else { format!("{folder} · {name}") }
            });
        let helpers = match (&a.agent_session, kind) {
            (Some(s), "claude") => claude_helpers(&projects, &s.value, now),
            _ => Vec::new(),
        };
        let live: Vec<&Helper> = helpers.iter().filter(|h| h.live).collect();
        let mem_mb = payroll::agent_mb(&a.pane_id);
        office.payroll_mb += mem_mb.unwrap_or(0);
        let lead = Desk {
            id: a.pane_id.clone(),
            kind: kind.into(),
            title,
            project: project_name(&cwd),
            status: a.agent_status.clone(),
            pane: Some(a.pane_id.clone()),
            cwd: cwd.clone(),
            mem_mb,
            can_sleep: kind == "claude"
                && matches!(a.agent_status.as_str(), "idle" | "done")
                && a.agent_session.is_some()
                && live.is_empty(),
            focused: a.focused,
            session: a.agent_session.as_ref().map(|s| s.value.clone()),
        };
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
                cwd: lead.cwd.clone(),
                mem_mb: None,
                can_sleep: false,
                focused: false,
                session: None,
            })
            .collect();
        office.rooms.push(Room { id: a.pane_id.clone(), done_helpers: recent_done, lead, desks });
    }
    // 터미널에서 직접 다시 연 대화와, 창이 닫혀서 그 자리에서 깨울 수 없는 직원은 명부에 보이지 않는다.
    // 파일에서는 지우지 않는다: herdr가 다시 켜지는 동안 창 목록이 잠깐 비어도 잃지 않게.
    let live_sessions: Vec<&str> =
        agents.iter().filter_map(|a| a.agent_session.as_ref().map(|s| s.value.as_str())).collect();
    let panes = herdr::panes().unwrap_or_default();
    office.sleepers = sleep::load(sleepers_file)
        .into_iter()
        .filter(|s| !live_sessions.contains(&s.session.as_str()) && panes.contains(&s.pane))
        .collect();
    office
}

fn claude_projects() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects")
}

/// 세션이 띄운 도우미: `<프로젝트>/<세션>/subagents/agent-*.meta.json` (+ 같은 이름의 .jsonl 기록)
pub(crate) fn claude_helpers(projects: &Path, session: &str, now: SystemTime) -> Vec<Helper> {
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
            helpers.push(Helper { id: id.into(), title, live, quiet: live && idle > QUIET_AFTER, last, log });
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

    /// 막 띄운 에이전트의 터미널 제목(명령 그대로)은 제목으로 쓰지 않는다
    #[test]
    fn spots_launch_commands_in_titles() {
        assert!(super::is_launch_command("claude"));
        assert!(super::is_launch_command("claude --dangerously-skip-permissions"));
        assert!(super::is_launch_command("codex -s workspace-write"));
        assert!(!super::is_launch_command("claude 코드 리뷰"));
        assert!(!super::is_launch_command("Rust 기반 ggl IDE"));
    }

    #[test]
    fn names_projects_by_their_root_folder() {
        assert_eq!(project_name("/Users/sun/dev/client/Sun-Onboarding"), "Sun-Onboarding");
        assert_eq!(project_name("/Users/sun/dev/client/Sun-Onboarding/.claude/worktrees/snow"), "Sun-Onboarding");
    }
}

/// 셸이 띄운 에이전트 명령이 터미널 제목으로 보일 때 (`claude --dangerously-skip-permissions`)
fn is_launch_command(title: &str) -> bool {
    let first = title.split_whitespace().next().unwrap_or("");
    matches!(first, "claude" | "codex") && (title.len() == first.len() || title[first.len()..].trim_start().starts_with('-'))
}
