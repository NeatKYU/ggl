//! 퇴근시키기와 깨우기. hide의 에이전트 재우기(ADR 0020)를 따른다.
//! - 퇴근: 쉬는 Claude 에이전트에 Ctrl+C를 눌러 스스로 나가게 한다. 시그널로 강제로 끄지 않는다.
//!   그러면 에이전트가 켜 둔 터미널 설정이 창에 남는다.
//!   한 번 더 누르는 것은 화면에 "Press Ctrl-C again to exit"가 보일 때뿐이다. 정해진 시간마다 누르면
//!   이미 나가는 중인 에이전트 대신 셸이 키를 받는다.
//!   입력창에 쓰던 글이 있으면 Ctrl+C가 그 글을 지우므로 퇴근시키지 않는다.
//! - 깨우기: 같은 대화가 다른 창에 열려 있지 않고, 창이 셸 프롬프트일 때만 `claude --resume`으로 다시 띄운다.
//! 퇴근 명부는 앱 데이터 폴더의 sleepers.json에 남겨서 앱을 다시 켜도 기억한다.
//! - 키퍼(keep.rs) 창: 퇴근하면 Ctrl+C로 내린 뒤 창까지 닫고 (Skein 목록에 안 보이는 셸이 쌓이지 않게),
//!   깨우면 같은 창 번호로 키퍼에 다시 띄운다. herdr 창이 닫혔어도 폴더를 알면 키퍼에서 깨운다.
use std::path::Path;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::{herdr, keep, payroll};

/// Claude Code는 빈 입력창에서 Ctrl+C를 두 번 받으면 나간다
const MAX_PRESSES: usize = 2;
const WAIT_FOR_SHELL: Duration = Duration::from_secs(5);
const WAIT_FOR_AGENT: Duration = Duration::from_secs(15);
const LOOK_EVERY: Duration = Duration::from_millis(100);

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Sleeper {
    pub pane: String,
    pub session: String,
    pub title: String,
    pub project: String,
    pub kind: String,
    /// 퇴근한 시각 (유닉스 초)
    pub slept_at: u64,
    /// 퇴근으로 아낀 메모리 (MB)
    pub saved_mb: u32,
    /// 깨울 때 `--resume` 뒤에 붙일 원래 실행 옵션 (권한 모드, 모델 …)
    #[serde(default)]
    pub options: Vec<String>,
    /// 일하던 폴더 (창이 없어졌어도 키퍼에서 같은 대화로 깨울 수 있게)
    #[serde(default)]
    pub cwd: String,
}

/// 깨울 때 그대로 붙일 실행 옵션만 고른다. 권한 모드나 모델이 깨운 뒤에 바뀌지 않게 한다.
/// 처음 할 말 같은 나머지 인자는 버린다. 깨울 때 다시 보내면 안 된다.
pub fn launch_options(argv: &[String]) -> Vec<String> {
    const FLAGS: [&str; 2] = ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions"];
    const WITH_VALUE: [&str; 4] = ["--permission-mode", "--model", "--effort", "--add-dir"];
    let mut out = Vec::new();
    let mut args = argv.iter().skip(1);
    while let Some(a) = args.next() {
        let name = a.split('=').next().unwrap_or(a);
        if FLAGS.contains(&a.as_str()) {
            out.push(a.clone());
        } else if WITH_VALUE.contains(&name) {
            out.push(a.clone());
            if !a.contains('=') {
                out.extend(args.next().cloned());
            }
        }
    }
    out
}

/// 프로세스의 실행 인자 (macOS `KERN_PROCARGS2`). 키퍼도 앞 프로그램 이름을 볼 때 쓴다.
pub(crate) fn argv(pid: i32) -> Vec<String> {
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    let mut size: libc::size_t = 0;
    let null = std::ptr::null_mut();
    if unsafe { libc::sysctl(mib.as_mut_ptr(), 3, null, &mut size, null, 0) } != 0 {
        return Vec::new();
    }
    let mut buf = vec![0u8; size];
    let ptr = buf.as_mut_ptr() as *mut libc::c_void;
    if unsafe { libc::sysctl(mib.as_mut_ptr(), 3, ptr, &mut size, null, 0) } != 0 || size < 4 {
        return Vec::new();
    }
    buf.truncate(size);
    let argc = i32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    // 실행 파일 경로, 빈 바이트 몇 개, 그다음 argv
    let mut parts = buf[4..].split(|b| *b == 0).filter(|s| !s.is_empty());
    parts.next();
    parts.take(argc).map(|s| String::from_utf8_lossy(s).into_owned()).collect()
}

pub fn load(path: &Path) -> Vec<Sleeper> {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(path: &Path, list: &[Sleeper]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn shell_in_front(pane: &str) -> bool {
    herdr::process_info(pane).map(|i| i.shell_in_front()).unwrap_or(false)
}

/// Claude 입력창(`❯` 줄)에 사용자가 쓴 글이 있는지. `screen`은 글자 모양 코드가 남은 화면.
/// 흐린 글씨(SGR 2)는 Claude가 보여 주는 다음 할 말 추천이라 글로 치지 않는다.
pub fn has_draft(screen: &str) -> bool {
    let Some(line) = screen.lines().rev().find(|l| strip_sgr(l).trim_start().starts_with('❯')) else {
        return false;
    };
    let rest = &line[line.find('❯').map(|i| i + '❯'.len_utf8()).unwrap_or(0)..];
    let mut dim = false;
    let mut chars = rest.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            let mut code = String::new();
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    if c == 'm' {
                        for p in code.split(';') {
                            match p {
                                "" | "0" | "22" => dim = false,
                                "2" => dim = true,
                                _ => {}
                            }
                        }
                    }
                    break;
                }
                code.push(c);
            }
        } else if !dim && !c.is_whitespace() {
            return true;
        }
    }
    false
}

fn strip_sgr(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.by_ref().find(|c| c.is_ascii_alphabetic());
        } else {
            out.push(c);
        }
    }
    out
}

/// `claude --resume`은 `~/.claude/projects/<프로젝트>/<세션>.jsonl`이 있어야 이어서 연다
fn has_transcript(session: &str) -> bool {
    crate::activity::transcript(session).is_some()
}

/// "Press Ctrl-C again to exit" (Claude), "again to quit" (Codex)
fn asks_again(screen: &str) -> bool {
    let s = screen.to_lowercase();
    s.contains("again to exit") || s.contains("again to quit")
}

/// 일하거나 허락을 기다리면 내리지 않는다 (`what`: "퇴근시키지", "옮기지")
fn ready(status: &str, what: &str) -> Result<(), String> {
    match status {
        "idle" | "done" => Ok(()),
        "working" => Err(format!("일하는 중이라 {what} 않았어요")),
        "blocked" => Err(format!("결재를 기다리는 중이라 {what} 않았어요")),
        _ => Err(format!("상태를 알 수 없어서 {what} 않았어요")),
    }
}

/// herdr 창의 에이전트를 Ctrl+C로 내린다 (셸이 앞에 올 때까지). 한 번 더 누르는 것은 다시 물을 때만.
fn quit_herdr(pane: &str) -> Result<(), String> {
    herdr::send_keys(pane, &["ctrl+c"])?;
    let mut presses = 1;
    let start = Instant::now();
    while start.elapsed() < WAIT_FOR_SHELL {
        std::thread::sleep(LOOK_EVERY);
        if shell_in_front(pane) {
            return Ok(());
        }
        if presses < MAX_PRESSES && herdr::screen(pane, false).is_ok_and(|s| asks_again(&s)) {
            herdr::send_keys(pane, &["ctrl+c"])?;
            presses += 1;
        }
    }
    Err("Ctrl+C를 눌러도 나가지 않았어요. herdr에서 확인해 주세요".into())
}

/// 퇴근시킨다. 성공하면 명부에 적을 기록을 돌려준다.
pub fn sleep_one(pane: &str, title: &str, project: &str) -> Result<Sleeper, String> {
    if keep::is_keep(pane) {
        return sleep_kept(pane, title, project);
    }
    let agents = herdr::agents()?;
    let agent = agents.iter().find(|a| a.pane_id == pane).ok_or("에이전트를 찾지 못했어요")?;
    if agent.agent.as_deref() != Some("claude") {
        return Err("지금은 Claude만 퇴근시킬 수 있어요".into());
    }
    ready(&agent.agent_status, "퇴근시키지")?;
    let session = agent.agent_session.as_ref().map(|s| s.value.clone()).ok_or("세션 번호가 없어서 다시 깨울 수 없어요")?;
    if !has_transcript(&session) {
        return Err("아직 대화 기록이 없어서 다시 깨울 수 없어요".into());
    }
    if has_draft(&herdr::screen(pane, true)?) {
        return Err("입력창에 쓰던 글이 있어서 퇴근시키지 않았어요".into());
    }
    let saved_mb = payroll::agent_mb(pane).unwrap_or(0);
    let leader = herdr::process_info(pane)?.foreground_process_group_id.unwrap_or(0) as i32;
    let options = launch_options(&argv(leader));
    let cwd = agent.foreground_cwd.clone().or(agent.cwd.clone()).unwrap_or_default();
    quit_herdr(pane)?;
    let (title, project, kind) = (title.to_string(), project.to_string(), "claude".to_string());
    Ok(Sleeper { pane: pane.into(), session, title, project, kind, slept_at: now_secs(), saved_mb, options, cwd })
}

/// 키퍼 창 하나 (에이전트가 끝나 셸만 남았어도)
fn kept(pane: &str) -> Result<keep::Info, String> {
    keep::list()?.into_iter().find(|p| p.id == pane).ok_or_else(|| "에이전트를 찾지 못했어요".to_string())
}

/// 키퍼 창의 에이전트를 Ctrl+C로 내린다 (셸이 앞에 올 때까지). 한 번 더 누르는 것은 다시 물을 때만.
fn quit_kept(pane: &str) -> Result<(), String> {
    keep::write(pane, "\u{3}")?;
    let mut presses = 1;
    let start = Instant::now();
    while start.elapsed() < WAIT_FOR_SHELL {
        std::thread::sleep(LOOK_EVERY);
        if !kept(pane)?.busy {
            return Ok(());
        }
        if presses < MAX_PRESSES && keep::screen(pane, false).is_ok_and(|s| asks_again(&s)) {
            keep::write(pane, "\u{3}")?;
            presses += 1;
        }
    }
    Err("Ctrl+C를 눌러도 나가지 않았어요. 대화창에서 확인해 주세요".into())
}

/// 키퍼 창의 Claude를 퇴근시킨다. 내린 뒤 창까지 닫는다 (깨우면 같은 창 번호로 다시 띄운다).
fn sleep_kept(pane: &str, title: &str, project: &str) -> Result<Sleeper, String> {
    let info = kept(pane)?;
    if info.kind != "claude" || !info.busy {
        return Err("지금은 Claude만 퇴근시킬 수 있어요".into());
    }
    ready(&info.status, "퇴근시키지")?;
    let session = info.session.clone().ok_or("세션 번호가 없어서 다시 깨울 수 없어요")?;
    if !has_transcript(&session) {
        return Err("아직 대화 기록이 없어서 다시 깨울 수 없어요".into());
    }
    if has_draft(&keep::screen(pane, true)?) {
        return Err("입력창에 쓰던 글이 있어서 퇴근시키지 않았어요".into());
    }
    let saved_mb = payroll::round_mb(info.procs.iter().map(|&p| payroll::footprint(p)).sum());
    let options = launch_options(&std::iter::once("claude".to_string()).chain(info.args.iter().cloned()).collect::<Vec<_>>());
    quit_kept(pane)?;
    keep::kill(pane)?;
    let (title, project, kind) = (title.to_string(), project.to_string(), "claude".to_string());
    Ok(Sleeper { pane: pane.into(), session, title, project, kind, slept_at: now_secs(), saved_mb, options, cwd: info.cwd })
}

/// 이 대화가 이미 어딘가(키퍼나 herdr)에 떠 있다
fn session_open(session: &str) -> bool {
    keep::list().unwrap_or_default().iter().any(|p| p.busy && p.session.as_deref() == Some(session))
        || herdr::agents().unwrap_or_default().iter().any(|a| a.agent_session.as_ref().is_some_and(|x| x.value == session))
}

/// 키퍼에서 깨운다: 그 창 번호가 비어 있으면 같은 번호로 (열려 있던 탭이 이어진다)
fn wake_kept(s: &Sleeper) -> Result<(), String> {
    if s.cwd.is_empty() {
        return Err("일하던 폴더를 몰라서 깨울 수 없어요".into());
    }
    if session_open(&s.session) {
        return Err("이 대화는 이미 다른 창에서 열려 있어요".into());
    }
    let free = keep::is_keep(&s.pane) && !keep::list().unwrap_or_default().iter().any(|p| p.id == s.pane);
    let pane = keep::spawn_with(&s.kind, &s.cwd, &s.options, Some(&s.session), free.then_some(s.pane.as_str()))?;
    let start = Instant::now();
    while start.elapsed() < WAIT_FOR_AGENT {
        if kept(&pane).is_ok_and(|p| p.busy) {
            return Ok(());
        }
        std::thread::sleep(LOOK_EVERY * 2);
    }
    let screen = keep::screen(&pane, false).unwrap_or_default();
    let last = screen.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    Err(format!("다시 뜨지 않았어요: {last}"))
}

/// 종료할 때 Ctrl+C를 누르는 최대 횟수: 일하는 중이면 멈추고, 쓰던 글이 있으면 지우고, 한 번 더 물으면 나간다
const MAX_END_PRESSES: usize = 4;
/// 화면이 바뀌기를 기다렸다가 다시 누르는 간격
const PRESS_GAP: Duration = Duration::from_millis(700);
const WAIT_FOR_END: Duration = Duration::from_secs(8);

/// 에이전트를 끝낸다. 퇴근과 달리 일하는 중이어도 멈추고 나가게 하고, 명부에 적지 않는다.
/// 창은 셸로 돌아가서 남는다. 대화 기록도 남아서 `claude --resume`으로 다시 열 수 있다.
pub fn end_one(pane: &str) -> Result<(), String> {
    if !herdr::agents()?.iter().any(|a| a.pane_id == pane) {
        return Err("에이전트를 찾지 못했어요".into());
    }
    let start = Instant::now();
    let mut presses = 0;
    let mut last: Option<Instant> = None;
    while start.elapsed() < WAIT_FOR_END {
        if shell_in_front(pane) {
            return Ok(());
        }
        let waited = last.is_none_or(|t| t.elapsed() >= PRESS_GAP);
        let asked = last.is_some() && herdr::screen(pane, false).is_ok_and(|s| asks_again(&s));
        if presses < MAX_END_PRESSES && (waited || asked) {
            herdr::send_keys(pane, &["ctrl+c"])?;
            presses += 1;
            last = Some(Instant::now());
        }
        std::thread::sleep(LOOK_EVERY);
    }
    Err("Ctrl+C를 눌러도 나가지 않았어요. herdr에서 확인해 주세요".into())
}

/// 퇴근한 에이전트를 같은 창에서 같은 대화로 다시 띄운다. 키퍼 창이었거나 herdr 창이 닫혔으면 키퍼에서 띄운다.
pub fn wake(s: &Sleeper) -> Result<(), String> {
    let gone = !keep::is_keep(&s.pane) && herdr::process_info(&s.pane).is_err();
    if keep::is_keep(&s.pane) || (gone && !s.cwd.is_empty()) {
        return wake_kept(s);
    }
    let info = herdr::process_info(&s.pane).map_err(|_| "창이 닫혀서 깨울 수 없어요".to_string())?;
    if !info.shell_in_front() {
        return Err("창에서 다른 프로그램이 돌고 있어서 깨우지 않았어요".into());
    }
    // 에이전트가 막 나간 창은 herdr가 잠깐 동안 아직 에이전트 창으로 알고 있어서 시작을 거절한다
    let start = Instant::now();
    let agents = loop {
        let agents = herdr::agents()?;
        if !agents.iter().any(|a| a.pane_id == s.pane) {
            break agents;
        }
        if start.elapsed() > WAIT_FOR_SHELL {
            return Err("herdr가 아직 이 창을 에이전트 창으로 알고 있어요. 조금 뒤에 다시 깨워 주세요".into());
        }
        std::thread::sleep(LOOK_EVERY * 2);
    };
    if agents.iter().any(|a| a.agent_session.as_ref().is_some_and(|x| x.value == s.session)) {
        return Err("이 대화는 이미 다른 창에서 열려 있어요".into());
    }
    let name = format!("skein-{}", s.session.chars().take(8).collect::<String>());
    let mut args = vec!["--resume", s.session.as_str()];
    args.extend(s.options.iter().map(String::as_str));
    herdr::start_agent(&s.pane, "claude", &name, &args)?;
    // herdr는 시작 줄을 친 뒤 성공을 알릴 때가 있다. 정말 다시 떠 있는지 본다.
    let start = Instant::now();
    while start.elapsed() < WAIT_FOR_AGENT {
        if herdr::agents()?.iter().any(|a| a.pane_id == s.pane) && !shell_in_front(&s.pane) {
            return Ok(());
        }
        std::thread::sleep(LOOK_EVERY * 2);
    }
    let screen = herdr::screen(&s.pane, false).unwrap_or_default();
    let last = screen.lines().rev().map(str::trim).filter(|l| !l.is_empty()).nth(1).unwrap_or("");
    Err(format!("다시 뜨지 않았어요: {last}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_a_draft_but_not_a_dim_suggestion() {
        assert!(!has_draft("────\n❯\u{a0}\n────\n  ⏵⏵ bypass permissions on"));
        assert!(!has_draft("❯\u{a0}\x1b[0m\x1b[2mdevelop 푸시해줘\x1b[0m"));
        assert!(has_draft("────\n❯\u{a0}이것도 고쳐줘\n────"));
        assert!(has_draft("❯\u{a0}\x1b[0m\x1b[1;38;5;231m이것도\x1b[0m"));
        assert!(has_draft("\x1b[38;5;246m❯\x1b[0m 고쳐"));
        assert!(!has_draft("아무 입력창도 없음"));
    }

    /// 이미 떠 있는 에이전트를 종료만 한다 (버려도 되는 창에서만):
    /// `GGL_END_TEST_PANE=<창> cargo test ends_only_this_agent -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn ends_only_this_agent() {
        let pane = std::env::var("GGL_END_TEST_PANE").expect("GGL_END_TEST_PANE");
        end_one(&pane).expect("종료");
        assert!(shell_in_front(&pane));
    }

    /// 진짜 herdr 창에서 에이전트를 띄웠다가 종료해 본다. 버려도 되는 셸 창에서만:
    /// `GGL_END_TEST_PANE=w1:pB GGL_END_TEST_SESSION=<세션> cargo test ends_a_real_agent -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn ends_a_real_agent() {
        let pane = std::env::var("GGL_END_TEST_PANE").expect("GGL_END_TEST_PANE");
        let session = std::env::var("GGL_END_TEST_SESSION").expect("GGL_END_TEST_SESSION");
        assert!(shell_in_front(&pane), "셸 창이어야 해요");
        herdr::start_agent(&pane, "claude", "ggl-end-test", &["--resume", &session]).expect("시작");
        let start = Instant::now();
        while start.elapsed() < WAIT_FOR_AGENT && shell_in_front(&pane) {
            std::thread::sleep(LOOK_EVERY);
        }
        // 화면이 다 뜰 때까지 조금 더
        std::thread::sleep(Duration::from_secs(2));
        let start = Instant::now();
        end_one(&pane).expect("종료");
        println!("종료 {:?} 걸림", start.elapsed());
        assert!(shell_in_front(&pane));
    }

    /// 진짜 herdr 창으로 퇴근과 깨우기를 해 본다. 버려도 되는 Claude 창에서만:
    /// `GGL_SLEEP_TEST_PANE=w1:pB cargo test sleeps_and_wakes_a_real_agent -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn sleeps_and_wakes_a_real_agent() {
        let pane = std::env::var("GGL_SLEEP_TEST_PANE").expect("GGL_SLEEP_TEST_PANE");
        let start = Instant::now();
        let s = sleep_one(&pane, "시험", "시험").expect("퇴근");
        println!("퇴근 {:?} 걸림, {}MB 아낌, 세션 {}", start.elapsed(), s.saved_mb, s.session);
        assert!(shell_in_front(&pane));
        let start = Instant::now();
        wake(&s).expect("깨우기");
        println!("깨우기 {:?} 걸림", start.elapsed());
        let leader = herdr::process_info(&pane).unwrap().foreground_process_group_id.unwrap() as i32;
        println!("옵션 {:?} → 다시 뜬 명령 {:?}", s.options, argv(leader));
        assert_eq!(launch_options(&argv(leader)), s.options, "원래 옵션으로 돌아와야 한다");
        // herdr는 세션 번호를 Claude 시작 훅에서 조금 늦게 받는다
        let start = Instant::now();
        let session = loop {
            let back = herdr::agents().unwrap().into_iter().find(|a| a.pane_id == pane).expect("다시 떠 있음");
            if back.agent_session.is_some() || start.elapsed() > Duration::from_secs(10) {
                break back.agent_session.map(|x| x.value);
            }
            std::thread::sleep(Duration::from_millis(300));
        };
        assert_eq!(session, Some(s.session), "같은 대화로 돌아와야 한다");
    }

    #[test]
    fn keeps_permission_and_model_options_only() {
        let argv = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        assert_eq!(launch_options(&argv("claude --dangerously-skip-permissions")), ["--dangerously-skip-permissions"]);
        assert_eq!(
            launch_options(&argv(
                "/Users/sun/.local/bin/claude --resume 316d --allow-dangerously-skip-permissions --model fable \
                 --effort high --permission-mode bypassPermissions"
            )),
            [
                "--allow-dangerously-skip-permissions",
                "--model",
                "fable",
                "--effort",
                "high",
                "--permission-mode",
                "bypassPermissions"
            ]
        );
        assert_eq!(launch_options(&argv("claude --model=opus 이거 고쳐줘")), ["--model=opus"]);
        assert!(launch_options(&argv("claude --resume 189e")).is_empty());
    }

    #[test]
    fn reads_this_process_arguments() {
        let args = argv(std::process::id() as i32);
        assert_eq!(args.len(), std::env::args().count());
        assert!(args[0].ends_with(&std::env::args().next().unwrap().rsplit('/').next().unwrap().to_string()));
    }

    #[test]
    fn notices_the_press_again_hint_of_codex_too() {
        assert!(asks_again("Press Ctrl+C again to quit"));
    }

    #[test]
    fn notices_the_press_again_hint() {
        assert!(asks_again("  Press Ctrl-C again to exit"));
        assert!(!asks_again("❯ "));
    }
}
