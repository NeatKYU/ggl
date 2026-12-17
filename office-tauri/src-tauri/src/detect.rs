//! 키퍼 자리의 에이전트 상태를 터미널 제목과 화면 아래쪽으로 알아낸다 (일함, 허락 기다림, 쉼).
//! herdr의 감지 규칙(Apache-2.0, `distribution/agent-detection/claude.toml`·`codex.toml` 2026.10.11.1판)을
//! 줄여 옮겼다. 위에 있는 규칙이 이긴다. 안 읽음(done)은 여기서 정하지 않는다: 일하다 쉬면 키퍼가 안 읽음으로 친다.

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Seen {
    Working,
    Blocked,
    Idle,
}

/// 키퍼가 부르는 곳: Claude·Codex는 여기 규칙, 나머지는 herdr 상태 규칙(`agents.rs`).
/// `progress`는 마지막 진행 표시(OSC 9;4), 상태 규칙만 쓴다.
pub fn read(kind: &str, title: &str, progress: &str, screen: &str) -> Option<Seen> {
    match kind {
        "claude" | "codex" => detect(kind, title, screen),
        _ => crate::agents::detect(kind, title, progress, screen),
    }
}

/// 모르면 None (전 상태를 그대로 둔다: 대화 기록 보기·모델 고르기 같은 창이 떠 있을 때)
pub fn detect(kind: &str, title: &str, screen: &str) -> Option<Seen> {
    let lines: Vec<&str> = screen.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).collect();
    match kind {
        "claude" => claude(title, &lines),
        "codex" => codex(title, &lines),
        _ => None,
    }
}

/// 뒤에서 도는 일의 수 (2026-12-17 「background나 shell로 뒤에서 작업하고있으면 쉬고있는거랑은 구분지어줘」). 없으면 0.
/// Claude Code 2.1.351은 입력칸 아래 줄에 `⏸ manual mode on · 1 shell, 1 monitor · ↓ to manage` (뒤로 돌린 명령 · Monitor),
/// Codex 0.165는 아래쪽에 `1 background terminal running · /ps to view · /stop to close` (둘 다 시험용 tmux에서 본 것).
/// 셈은 쉬는 동안만 쓴다: 일하는 중 · 허락 기다림이 먼저다.
pub fn background(kind: &str, screen: &str) -> u32 {
    let lines: Vec<&str> = screen.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).collect();
    match kind {
        // 입력칸 아래 (마지막 가로줄 다음) 줄에서만: 위의 「done · 1 shell still running」은 지나간 말이다
        "claude" => after_last_rule(&lines).iter().filter_map(|l| l.split(" · ").find_map(counted_tasks)).sum(),
        "codex" => bottom(&lines, 6)
            .iter()
            .filter_map(|l| {
                let at = l.find(" background terminal")?;
                let n = l[..at].rsplit(|c: char| !c.is_ascii_digit()).next()?;
                l[at..].contains("running").then(|| n.parse::<u32>().ok()).flatten()
            })
            .sum(),
        _ => 0,
    }
}

/// `1 shell` · `1 shell, 2 monitors` 처럼 수 + 뒤에서 도는 것 이름만으로 된 조각의 수 합 (아니면 None)
fn counted_tasks(part: &str) -> Option<u32> {
    let part = part.trim();
    let mut sum = 0;
    for piece in part.split(", ") {
        let (n, what) = piece.trim().split_once(' ')?;
        let n: u32 = n.parse().ok()?;
        let what = what.trim();
        let what = what.strip_suffix('s').unwrap_or(what);
        if !matches!(what, "shell" | "monitor" | "agent" | "local agent" | "background task" | "task" | "teammate" | "workflow") {
            return None;
        }
        sum += n;
    }
    (!part.is_empty()).then_some(sum)
}

/// 아래에서부터 `n`줄 (빈 줄은 뺀 것)
fn bottom<'b, 'a>(lines: &'b [&'a str], n: usize) -> &'b [&'a str] {
    &lines[lines.len().saturating_sub(n)..]
}

fn lower(lines: &[&str]) -> String {
    lines.join("\n").to_lowercase()
}

/// 가로줄(─)만으로 된 줄 다음부터. 없으면 전부.
fn after_last_rule<'a>(lines: &[&'a str]) -> Vec<&'a str> {
    let rule = |l: &str| {
        let t = l.trim();
        t.chars().count() >= 3 && t.chars().all(|c| c == '─')
    };
    match lines.iter().rposition(|l| rule(l)) {
        Some(i) => lines[i + 1..].to_vec(),
        None => lines.to_vec(),
    }
}

fn starts_with_any(s: &str, glyphs: &[char]) -> bool {
    s.chars().next().is_some_and(|c| glyphs.contains(&c))
}

/// 제목 맨 앞이 돌아가는 글자 + 빈칸 (Claude: 점자 U+2800~28FF, 2.1.228부터 반원 ◐◑◒◓)
fn claude_title_spins(title: &str) -> bool {
    let mut it = title.chars();
    matches!((it.next(), it.next()), (Some(c), Some(' ')) if ('\u{2800}'..='\u{28FF}').contains(&c) || ('\u{25D0}'..='\u{25D3}').contains(&c))
}

/// Claude의 돌아가는 줄: `✻ Thinking… (12s · esc to interrupt)`
fn claude_spinner_line(line: &str) -> bool {
    let t = line.trim_start();
    if !starts_with_any(t, &['*', '·', '✢', '✳', '✶', '✻', '✽']) {
        return false;
    }
    let rest = t.chars().skip(1).collect::<String>();
    if !rest.starts_with(char::is_whitespace) || rest.trim().is_empty() {
        return false;
    }
    let Some(i) = rest.find('…') else { return false };
    let after = &rest[i + '…'.len_utf8()..];
    after.trim().is_empty() || after.trim_start().strip_prefix('(').is_some_and(|x| x.starts_with(|c: char| c.is_ascii_digit()))
}

fn claude(title: &str, lines: &[&str]) -> Option<Seen> {
    if claude_title_spins(title) {
        return Some(Seen::Working);
    }
    let low12 = lower(bottom(lines, 12));
    // 대화 기록 보기(ctrl+o): 상태를 바꾸지 않는다
    if lower(bottom(lines, 3)).contains("showing detailed transcript") {
        return None;
    }
    // 고르는 창 (권한, 질문, 계획): 맨 아래 가로줄 다음에 "esc to cancel" + "enter to confirm/select"
    let tail = lower(&after_last_rule(lines));
    let navigate = ["tab/arrow keys to navigate", "arrow keys to navigate", "arrows to navigate", "↑/↓ to navigate", "↑↓ to navigate"];
    if tail.contains("esc to cancel")
        && (tail.contains("enter to confirm") || (tail.contains("enter to select") && navigate.iter().any(|n| tail.contains(n))))
    {
        return Some(Seen::Blocked);
    }
    // 일하는 중: 아래쪽에 "esc to interrupt" 줄이나 돌아가는 줄
    let interrupt = |l: &&str| starts_with_any(l.trim_start(), &['⏸', '⏵']) && l.to_lowercase().contains("esc to interrupt");
    let tail12 = bottom(lines, 12);
    if tail12.iter().any(interrupt) || tail12.iter().any(|l| claude_spinner_line(l)) {
        return Some(Seen::Working);
    }
    if tail12.iter().any(|l| l.contains("Waiting for") && l.contains("background agent")) {
        return Some(Seen::Working);
    }
    // 입력칸(❯)이 보이고 고르는 창이 아니면 쉰다
    let picking = ["enter to select", "esc to cancel", "tab/arrow keys", "arrow keys to navigate", "↑/↓ to navigate"];
    if tail12.iter().any(|l| l.trim_start().starts_with('❯')) && !picking.iter().any(|p| low12.contains(p)) {
        return Some(Seen::Idle);
    }
    // 권한 묻기 (예전 모양까지)
    let whole = lower(lines);
    let asks = ["do you want to proceed?", "waiting for permission", "do you want to allow this connection?", "tab to amend", "ctrl+e to explain"];
    if asks.iter().any(|a| whole.contains(a)) {
        return Some(Seen::Blocked);
    }
    if title.starts_with("✳ ") {
        return Some(Seen::Idle);
    }
    None
}

/// 제목에 Codex의 돌아가는 글자(점자 한 칸)가 낱말로 있다
fn codex_title_spins(title: &str) -> bool {
    title.split(' ').any(|w| w.chars().count() == 1 && w.chars().all(|c| "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏".contains(c)))
}

/// `Working (12s • esc to interrupt)`, `(1m 05s)`처럼 시간이 가는 줄
fn codex_timer_line(line: &str) -> bool {
    let Some(open) = line.rfind(" (") else { return false };
    let inside = &line[open + 2..];
    let Some(close) = inside.find(')') else { return false };
    let inside = &inside[..close];
    let time = inside.split(" • ").next().unwrap_or_default();
    // `1m`, `05s`처럼 숫자 + 단위 (글자 단위로 잘라야 한글이 섞여도 안 죽는다: 키퍼는 panic이면 끝난다)
    let part = |p: &str| {
        let mut cs = p.chars();
        let unit = cs.next_back();
        let digits = cs.as_str();
        matches!(unit, Some('h' | 'm' | 's')) && !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
    };
    time.ends_with('s') && time.split(' ').all(part) && (inside == time || inside.ends_with("to interrupt"))
}

fn codex(title: &str, lines: &[&str]) -> Option<Seen> {
    if title.contains("Action Required") {
        return Some(Seen::Blocked);
    }
    if codex_title_spins(title) {
        return Some(Seen::Working);
    }
    let whole = lower(lines);
    // 대화 기록 보기
    if ["↑/↓ to scroll", "pgup/pgdn to", "home/end to jump", "q to quit"].iter().all(|p| whole.contains(p)) {
        return None;
    }
    // 시작할 때 묻는 창 (폴더 믿기, 업데이트, 훅 검토)과 승인·질문
    let blockers = [
        "do you trust the contents of this directory?",
        "trust this folder?",
        "press enter to confirm or esc to cancel",
        "enter to submit answer",
        "enter to submit all",
        "allow command?",
        "[y/n]",
        "yes (y)",
    ];
    let low20 = lower(bottom(lines, 20));
    let startup = (low20.contains("update available") && (low20.contains("skip until next version") || low20.contains("esc skip")))
        || (low20.contains("hooks need review") && low20.contains("esc skip"));
    let asks = (whole.contains("do you want to") || whole.contains("would you like to")) && (whole.contains("yes") || whole.contains('❯'));
    if startup || blockers.iter().any(|b| low20.contains(b)) || asks {
        return Some(Seen::Blocked);
    }
    if bottom(lines, 12).iter().any(|l| codex_timer_line(l)) {
        return Some(Seen::Working);
    }
    if !title.trim().is_empty() || bottom(lines, 12).iter().any(|l| l.trim_start().starts_with('›')) {
        return Some(Seen::Idle);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const CLAUDE_IDLE: &str = " ▐▛███▛█   Claude Code v2.1.339
▝▜██████▀  Opus 5.5 with xhigh effort · Claude Ultra
────────────────────────────────────────
❯ Try \"fix lint errors\"
────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents";

    #[test]
    fn reads_claude() {
        assert_eq!(detect("claude", "✳ Claude Code", CLAUDE_IDLE), Some(Seen::Idle));
        assert_eq!(detect("claude", "⠂ 깃 그래프", CLAUDE_IDLE), Some(Seen::Working));
        assert_eq!(detect("claude", "◐ 깃 그래프", CLAUDE_IDLE), Some(Seen::Working));
        let working = "> 1+1은?\n\n✻ Pondering… (3s · ↓ 12 tokens)\n────\n❯ \n────\n  ⏵⏵ auto mode on · esc to interrupt";
        assert_eq!(detect("claude", "", working), Some(Seen::Working));
        let ask = "● Bash(date)\n────────────────────\n Bash command\n   date\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend";
        assert_eq!(detect("claude", "✳ 날짜", ask), Some(Seen::Blocked));
        let form = "────────────────────\n Which one?\n ❯ 1. A\n   2. B\n Enter to select · ↑/↓ to navigate · Esc to cancel";
        assert_eq!(detect("claude", "✳ 질문", form), Some(Seen::Blocked));
        // 끝난 줄(✻ Worked for 12s)은 일하는 중이 아니다
        let done = "✻ Worked for 12s\n────\n❯ \n────\n  ⏵⏵ auto mode on (shift+tab to cycle)";
        assert_eq!(detect("claude", "✳ 끝", done), Some(Seen::Idle));
        assert_eq!(detect("claude", "", "Showing detailed transcript · ctrl+o to toggle"), None);
    }

    #[test]
    fn reads_codex() {
        let idle = "  >_ OpenAI Codex (v0.165.0)\n› Ask Codex to do anything\n  ? for shortcuts";
        assert_eq!(detect("codex", "", idle), Some(Seen::Idle));
        assert_eq!(detect("codex", "⠋ sleep-test", idle), Some(Seen::Working));
        assert_eq!(detect("codex", "Action Required", idle), Some(Seen::Blocked));
        let working = "› 1+1?\n\n• Working (4s • esc to interrupt)\n\n› \n  ? for shortcuts";
        assert_eq!(detect("codex", "", working), Some(Seen::Working));
        assert_eq!(detect("codex", "", "• Thinking (1m 05s)\n› "), Some(Seen::Working));
        let update = "  Update available · 0.165.0 → 0.174.0\n› 1. Update now\n  2. Skip\n  3. Skip until next version\n  enter continue · esc skip";
        assert_eq!(detect("codex", "", update), Some(Seen::Blocked));
        let allow = "  Allow command?\n  $ date\n› 1. Yes\n  2. No";
        assert_eq!(detect("codex", "", allow), Some(Seen::Blocked));
        // 시간처럼 보이지 않는 괄호는 일하는 중이 아니다
        assert!(!codex_timer_line("› fix the bug (see #12)"));
        assert!(codex_timer_line("• Running tests (2m 3s • esc to interrupt)"));
        assert!(!codex_timer_line("• 한글 (가나 다s)"));
    }

    #[test]
    fn counts_background_work() {
        // Claude Code 2.1.351 (시험용 tmux에서 찍은 것): 끝낸 줄의 「still running」은 세지 않고 입력칸 아래 줄만
        let two = "⏺ two\n✻ Worked for 2s · done 4:29 PM · 1 shell, 1 monitor still running\n────\n❯ \n────\n  ⏸ manual mode on · 1 shell, 1 monitor · ↓ to manage\n  sun  주간 ████████░░ 77% 사용";
        assert_eq!(background("claude", two), 2);
        let shell = "⏺ started\n────\n❯ \n────\n  1 shell · ↓ to manage";
        assert_eq!(background("claude", shell), 1);
        assert_eq!(background("claude", CLAUDE_IDLE), 0);
        // 입력칸에 친 글 · 위쪽 대화의 수는 세지 않는다
        let typed = "⏺ 2 shells are fine\n────\n❯ 3 monitors\n────\n  ⏸ manual mode on";
        assert_eq!(background("claude", typed), 0);
        let codex = "› \n\n  1 background terminal running · /ps to view · /stop to close\n  gpt-5.6-luna · 100% context left";
        assert_eq!(background("codex", codex), 1);
        assert_eq!(background("codex", "• Ran ls\n› Ask Codex to do anything"), 0);
        assert_eq!(background("opencode", two), 0);
    }
}
