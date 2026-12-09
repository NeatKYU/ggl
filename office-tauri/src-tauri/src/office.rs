//! herdr 에이전트, 키퍼(keep.rs)가 띄운 에이전트, Claude 도우미 기록으로 에이전트 목록을 만든다.
//! - 일하는 도우미가 있는 에이전트는 `Room`(팀)이 되고, 도우미가 그 아래에 하나씩 붙는다.
//! - 마지막 도우미가 끝나도 결과를 볼 수 있게 팀을 `ROOM_GRACE` 동안 남긴다.
//! - 나머지는 혼자 일하는 에이전트(`shared`)다. 퇴근한 에이전트는 퇴근 명부에 있다.
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::sleep::{self, Sleeper};
use crate::{herdr, keep, payroll};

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
    /// 키퍼의 셸 창 (탭 줄 + → 새 터미널, 에이전트가 끝나고 남은 셸). Skein을 꺼도 남는다
    pub shells: Vec<Shell>,
    /// 깨어 있는 에이전트가 쓰는 메모리 합 (MB)
    pub payroll_mb: u32,
    /// herdr가 떠 있는데 말이 안 통한다 (꺼져 있는 것은 오류가 아니다)
    pub error: Option<String>,
    /// herdr가 떠 있다 (상태 줄·설정의 herdr 표시)
    pub herdr: bool,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Shell {
    /// 키퍼 창 (`k3`)
    pub pane: String,
    /// 지금 셸이 있는 폴더
    pub cwd: String,
    /// 셸 앞에서 돌고 있는 프로그램 (npm, cargo …). 셸만 있으면 없음
    pub program: Option<String>,
    /// 에이전트(claude, codex)가 끝나고 남은 셸이면 그 종류
    pub left_by: Option<String>,
    /// 앞에서 도는 프로그램이 쓰는 메모리 (MB)
    pub mem_mb: Option<u32>,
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

/// 목록에 앉힐 에이전트 하나 (herdr 창이든 키퍼 창이든)
struct Seat {
    pane: String,
    /// claude | codex | 목록의 다른 에이전트 id | 직접 추가한 에이전트 id | other (herdr가 모르는 것)
    kind: String,
    /// 화면 이름 (목록의 이름이나 직접 추가할 때 정한 이름)
    name: Option<String>,
    cwd: String,
    /// 터미널 제목 (앞의 상태 글자는 뗀 것)
    title: Option<String>,
    status: String,
    session: Option<String>,
    focused: bool,
    mem_mb: Option<u32>,
    /// 퇴근·깨우기를 할 수 있다
    sleepable: bool,
}

/// herdr가 알려 준 에이전트 이름 → 종류 (Skein 목록에 없으면 other)
fn kind_of(name: Option<&str>) -> String {
    match name {
        Some(n) if crate::agents::find(n).is_some() => n.to_string(),
        _ => "other".to_string(),
    }
}

/// 키퍼 창의 터미널 제목에서 앞의 상태 글자(Claude의 ✳·돌아가는 점)를 뗀다 (herdr의 terminal_title_stripped처럼).
/// Codex 제목은 `⠋ 할 일 | 폴더`, 허락을 기다리면 `[ ! ] Action Required | 할 일 | 폴더`라서 할 일만 남긴다
/// (폴더만 있으면 빈 제목: 목록이 "폴더 · Codex"로 부른다).
fn strip_title(kind: &str, title: &str) -> String {
    let t = title.trim_start_matches(|c: char| !c.is_alphanumeric()).trim();
    if kind != "codex" {
        return t.to_string();
    }
    let parts: Vec<&str> = t.strip_prefix("Action Required").unwrap_or(t).split(" | ").map(str::trim).collect();
    let parts: Vec<&str> = parts.into_iter().filter(|p| !p.is_empty()).collect();
    if parts.len() >= 2 { parts[0].to_string() } else { String::new() }
}

pub fn build(sleepers_file: &Path) -> Office {
    let (agents, error, herdr_on) = match herdr::agents() {
        Ok(agents) => (agents, None, true),
        // herdr가 꺼져 있으면 (지웠거나 켜지 않았으면) 알릴 일이 아니다: 에이전트는 Skein 키퍼에서 돈다
        Err(e) => {
            let on = herdr::reachable();
            (Vec::new(), on.then_some(e), on)
        }
    };
    let kept = keep::list().unwrap_or_default();
    if error.is_some() && kept.is_empty() {
        return Office { error, herdr: herdr_on, ..Default::default() };
    }
    let mut seats: Vec<Seat> = agents
        .iter()
        .map(|a| Seat {
            pane: a.pane_id.clone(),
            kind: kind_of(a.agent.as_deref()),
            name: a.agent.as_deref().and_then(crate::agents::name_of).map(str::to_string),
            cwd: a.foreground_cwd.clone().or(a.cwd.clone()).unwrap_or_default(),
            title: a.terminal_title_stripped.clone(),
            status: a.agent_status.clone(),
            session: a.agent_session.as_ref().map(|s| s.value.clone()),
            focused: a.focused,
            mem_mb: payroll::agent_mb(&a.pane_id),
            sleepable: true,
        })
        .collect();
    // 키퍼 창은 에이전트가 앞에 떠 있는 동안만 에이전트다 (끝나면 셸만 남는다). 상태는 키퍼가 화면으로 매긴다.
    seats.extend(kept.iter().filter(|p| p.busy && p.kind != "shell").map(|p| Seat {
        pane: p.id.clone(),
        kind: p.kind.clone(),
        name: p.name.clone(),
        cwd: p.cwd.clone(),
        title: Some(strip_title(&p.kind, &p.title)),
        status: p.status.clone(),
        session: p.session.clone(),
        focused: false,
        mem_mb: Some(payroll::round_mb(p.procs.iter().map(|&pid| payroll::footprint(pid)).sum())),
        sleepable: true,
    }));
    let projects = claude_projects();
    let now = SystemTime::now();
    let mut office = Office { error, herdr: herdr_on, shells: office_shells(&kept), ..Default::default() };
    for a in &seats {
        let (kind, cwd) = (a.kind.as_str(), &a.cwd);
        // 대화에 제목이 생기기 전 (막 띄웠을 때)은 터미널 제목이 비었거나 "Claude Code", 셸이 띄운 명령 그대로다.
        // 그동안은 herdr 탭처럼 "폴더 · 종류"로 부른다.
        let title = a
            .title
            .clone()
            .filter(|t| !t.is_empty() && t != "Claude Code" && !is_launch_command(t))
            .unwrap_or_else(|| {
                let folder = Path::new(cwd).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let name = match kind {
                    "claude" => "Claude",
                    "codex" => "Codex",
                    _ => a.name.as_deref().unwrap_or("에이전트"),
                };
                if folder.is_empty() { name.into() } else { format!("{folder} · {name}") }
            });
        let helpers = match (&a.session, kind) {
            (Some(s), "claude") => claude_helpers(&projects, s, now),
            _ => Vec::new(),
        };
        let live: Vec<&Helper> = helpers.iter().filter(|h| h.live).collect();
        office.payroll_mb += a.mem_mb.unwrap_or(0);
        let lead = Desk {
            id: a.pane.clone(),
            kind: kind.into(),
            title,
            project: project_name(cwd),
            status: a.status.clone(),
            pane: Some(a.pane.clone()),
            cwd: cwd.clone(),
            mem_mb: a.mem_mb,
            can_sleep: a.sleepable
                && kind == "claude"
                && matches!(a.status.as_str(), "idle" | "done")
                && a.session.is_some()
                && live.is_empty(),
            focused: a.focused,
            session: a.session.clone(),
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
                id: format!("{}/{}", a.pane, h.id),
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
        office.rooms.push(Room { id: a.pane.clone(), done_helpers: recent_done, lead, desks });
    }
    // 터미널에서 직접 다시 연 대화와, 창이 닫혀서 깨울 수 없는 직원은 명부에 보이지 않는다.
    // 키퍼 창이었거나 일하던 폴더를 아는 직원은 키퍼에서 깨운다 (herdr 창이 닫혔어도).
    // 파일에서는 지우지 않는다: herdr가 다시 켜지는 동안 창 목록이 잠깐 비어도 잃지 않게.
    let live_sessions: Vec<&str> = seats.iter().filter_map(|a| a.session.as_deref()).collect();
    let panes = herdr::panes().unwrap_or_default();
    office.sleepers = sleep::load(sleepers_file)
        .into_iter()
        .filter(|s| {
            !live_sessions.contains(&s.session.as_str()) && (panes.contains(&s.pane) || keep::is_keep(&s.pane) || !s.cwd.is_empty())
        })
        .collect();
    office
}

/// 키퍼의 셸 창들: 셸 창과, 에이전트가 끝나고 셸만 남은 창
fn office_shells(kept: &[keep::Info]) -> Vec<Shell> {
    kept.iter()
        .filter(|p| p.kind == "shell" || !p.busy)
        .map(|p| Shell {
            pane: p.id.clone(),
            cwd: p.cwd.clone(),
            program: p.program.clone(),
            left_by: (p.kind != "shell").then(|| p.kind.clone()),
            mem_mb: (!p.procs.is_empty()).then(|| payroll::round_mb(p.procs.iter().map(|&pid| payroll::footprint(pid)).sum())),
        })
        .collect()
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
    /// 사무실을 한 번 만드는 시간 (앱은 바뀐 신호마다, herdr가 없으면 5초마다 만든다). 떠 있는 키퍼에 목록만 묻는다:
    /// `cargo test --release office_measure -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn office_measure() {
        let file = std::env::temp_dir().join("skein-measure-sleepers.json");
        let _ = build(&file);
        let n = 20;
        let t = std::time::Instant::now();
        let mut desks = 0;
        for _ in 0..n {
            let o = build(&file);
            desks = o.shared.len() + o.rooms.len();
        }
        println!("사무실 만들기 {:.1}ms (에이전트 {desks})", t.elapsed().as_secs_f64() * 1000.0 / n as f64);
        let t = std::time::Instant::now();
        for _ in 0..n {
            let _ = crate::herdr::agents();
            let _ = crate::herdr::reachable();
            let _ = crate::herdr::panes();
        }
        println!("  그 가운데 herdr 묻기 {:.2}ms", t.elapsed().as_secs_f64() * 1000.0 / n as f64);
    }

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

    /// 키퍼 창 제목: Claude가 앞에 붙이는 상태 글자를 뗀다
    #[test]
    fn strips_status_marks_from_titles() {
        assert_eq!(strip_title("claude", "✳ Rust 기반 ggl IDE"), "Rust 기반 ggl IDE");
        assert_eq!(strip_title("claude", "◐ 깃 그래프"), "깃 그래프");
        assert_eq!(strip_title("claude", "Claude Code"), "Claude Code");
        assert_eq!(strip_title("claude", ""), "");
        assert_eq!(strip_title("codex", "⠋ Answer 1+1 | sleep-test"), "Answer 1+1");
        assert_eq!(strip_title("codex", "[ ! ] Action Required | Answer 1+1 | sleep-test"), "Answer 1+1");
        assert_eq!(strip_title("codex", "sleep-test"), "");
        assert_eq!(strip_title("codex", "⠼ sleep-test"), "");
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
