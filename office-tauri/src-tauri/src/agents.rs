//! Skein이 띄울 수 있는 에이전트 목록과, 화면으로 상태를 읽는 규칙.
//! 목록·실행 파일 이름·규칙은 herdr(Apache-2.0)를 따른다: 상태 규칙은 `agent-rules/`에 그대로 옮겼다 (README 참고).
//! Claude와 Codex는 실제로 띄워 맞춘 `detect.rs`가 읽고, 나머지는 여기 엔진이 읽는다.
//! 규칙이 없는 에이전트(직접 추가한 것 포함)는 화면이 움직이는지로만 본다 (`activity`).

use crate::detect::Seen;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

pub struct Agent {
    pub id: &'static str,
    pub name: &'static str,
    /// 띄우는 명령 (로그인 셸의 PATH에서 찾는다)
    pub cmd: &'static str,
    rules: Option<&'static str>,
}

macro_rules! rules {
    ($file:literal) => {
        Some(include_str!(concat!("../agent-rules/", $file)))
    };
}

/// 설정·처음 고르기 화면에 이 차례로 보인다 (많이 쓰는 것부터)
pub const CATALOG: &[Agent] = &[
    Agent { id: "claude", name: "Claude Code", cmd: "claude", rules: None },
    Agent { id: "codex", name: "Codex", cmd: "codex", rules: None },
    Agent { id: "copilot", name: "GitHub Copilot CLI", cmd: "copilot", rules: rules!("github-copilot.toml") },
    Agent { id: "gemini", name: "Gemini CLI", cmd: "gemini", rules: rules!("gemini.toml") },
    Agent { id: "cursor", name: "Cursor Agent", cmd: "cursor-agent", rules: rules!("cursor.toml") },
    Agent { id: "opencode", name: "OpenCode", cmd: "opencode", rules: rules!("opencode.toml") },
    Agent { id: "amp", name: "Amp", cmd: "amp", rules: rules!("amp.toml") },
    Agent { id: "droid", name: "Droid", cmd: "droid", rules: rules!("droid.toml") },
    Agent { id: "grok", name: "Grok CLI", cmd: "grok", rules: rules!("grok.toml") },
    Agent { id: "qwen", name: "Qwen Code", cmd: "qwen", rules: rules!("qwen.toml") },
    Agent { id: "kimi", name: "Kimi Code CLI", cmd: "kimi", rules: rules!("kimi.toml") },
    Agent { id: "kilo", name: "Kilo Code CLI", cmd: "kilo", rules: rules!("kilo.toml") },
    Agent { id: "cline", name: "Cline", cmd: "cline", rules: rules!("cline.toml") },
    Agent { id: "devin", name: "Devin CLI", cmd: "devin", rules: rules!("devin.toml") },
    Agent { id: "kiro", name: "Kiro CLI", cmd: "kiro-cli", rules: rules!("kiro.toml") },
    Agent { id: "agy", name: "Antigravity CLI", cmd: "agy", rules: rules!("antigravity.toml") },
    Agent { id: "hermes", name: "Hermes Agent", cmd: "hermes", rules: rules!("hermes.toml") },
    Agent { id: "qodercli", name: "Qoder CLI", cmd: "qodercli", rules: rules!("qodercli.toml") },
    Agent { id: "letta", name: "Letta Code", cmd: "letta", rules: rules!("letta.toml") },
    Agent { id: "pi", name: "Pi", cmd: "pi", rules: rules!("pi.toml") },
    Agent { id: "omp", name: "OMP", cmd: "omp", rules: None },
    Agent { id: "mastracode", name: "MastraCode", cmd: "mastracode", rules: None },
    Agent { id: "maki", name: "Maki", cmd: "maki", rules: rules!("maki.toml") },
    Agent { id: "muse", name: "Muse", cmd: "muse", rules: rules!("muse.toml") },
];

pub fn find(id: &str) -> Option<&'static Agent> {
    CATALOG.iter().find(|a| a.id == id)
}

/// 화면 이름: 목록에 있으면 그 이름, 없으면(직접 추가한 것) 받은 그대로
pub fn name_of(id: &str) -> Option<&'static str> {
    find(id).map(|a| a.name)
}

/// 이 종류를 읽을 규칙이 있는가 (Claude·Codex는 `detect.rs`)
pub fn has_rules(id: &str) -> bool {
    matches!(id, "claude" | "codex") || compiled().contains_key(id)
}

// ── 설치돼 있나 ──

#[derive(Serialize, Clone, Debug)]
pub struct Entry {
    pub id: &'static str,
    pub name: &'static str,
    pub cmd: &'static str,
    /// 로그인 셸에서 찾은 실행 파일 자리. 없으면 설치되지 않은 것.
    pub path: Option<String>,
    /// 화면으로 상태를 읽을 수 있다 (없으면 화면이 움직이는지로만 본다)
    pub rules: bool,
}

/// 목록 전부와 이 맥에 설치된 자리. 로그인 셸 한 번으로 찾는다 (nvm·Homebrew·~/.local/bin 같은 PATH가 셸 설정에 있어서).
/// 셸을 띄우는 데 0.8초쯤 걸려서 찾은 결과를 `cache`에 적어 두고, 거기 없는 이름만 찾는다. `refresh`(설정의 다시 찾기)면 모두 다시.
/// 적어 둔 자리가 없어졌으면 (지웠으면) 없는 것으로 친다.
/// `extra`: 직접 추가한 에이전트의 명령 첫 낱말들 (설치됐는지 같이 본다)
pub fn installed(extra: &[String], cache: &std::path::Path, refresh: bool) -> (Vec<Entry>, HashMap<String, Option<String>>) {
    let mut names: Vec<String> = CATALOG.iter().map(|a| a.cmd.to_string()).collect();
    for e in extra {
        if !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+/~".contains(c)) && !names.contains(e) {
            names.push(e.clone());
        }
    }
    let mut found: HashMap<String, Option<String>> = if refresh {
        HashMap::new()
    } else {
        std::fs::read_to_string(cache).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    };
    let missing: Vec<String> = names.iter().filter(|n| !found.contains_key(*n)).cloned().collect();
    if !missing.is_empty() {
        found.extend(lookup(&missing));
        if let Ok(text) = serde_json::to_string_pretty(&found) {
            if let Some(dir) = cache.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(cache, text);
        }
    }
    for path in found.values_mut() {
        if path.as_deref().is_some_and(|p| !std::path::Path::new(p).exists()) {
            *path = None;
        }
    }
    let entries = CATALOG
        .iter()
        .map(|a| Entry { id: a.id, name: a.name, cmd: a.cmd, path: found.get(a.cmd).cloned().flatten(), rules: has_rules(a.id) })
        .collect();
    let extra = extra.iter().map(|e| (e.clone(), found.get(e).cloned().flatten())).collect();
    (entries, extra)
}

fn lookup(names: &[String]) -> HashMap<String, Option<String>> {
    let shell = std::env::var("SHELL").ok().filter(|s| s.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
    // 이름은 위에서 글자를 걸렀다 (셸에 그대로 넣어도 된다). 찾은 것만 "이름\t자리"로 찍는다.
    let script = format!(
        "for c in {}; do p=$(command -v -- \"$c\" 2>/dev/null) && case \"$p\" in /*) printf '%s\\t%s\\n' \"$c\" \"$p\";; esac; done",
        names.join(" ")
    );
    let out = std::process::Command::new(&shell)
        .args(["-l", "-i", "-c", &script])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    let mut found: HashMap<String, Option<String>> = names.iter().map(|n| (n.clone(), None)).collect();
    if let Ok(out) = out {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            if let Some((name, path)) = line.split_once('\t') {
                if found.contains_key(name) {
                    found.insert(name.to_string(), Some(path.to_string()));
                }
            }
        }
    }
    found
}

// ── 규칙 엔진 (herdr `src/detect/manifest.rs`의 판정 부분을 옮겼다) ──

#[derive(Deserialize)]
struct Manifest {
    #[serde(default)]
    rules: Vec<RawRule>,
}

#[derive(Deserialize)]
struct RawRule {
    id: String,
    state: Option<String>,
    #[serde(default)]
    priority: i32,
    #[serde(default = "whole_recent")]
    region: String,
    #[serde(default)]
    skip_state_update: bool,
    #[serde(flatten)]
    gate: RawGate,
}

#[derive(Deserialize, Default)]
struct RawGate {
    #[serde(default)]
    all: Vec<RawGate>,
    #[serde(default)]
    any: Vec<RawGate>,
    #[serde(default, rename = "not")]
    not: Vec<RawGate>,
    #[serde(default)]
    contains: Vec<String>,
    #[serde(default)]
    regex: Vec<String>,
    #[serde(default)]
    line_regex: Vec<String>,
}

fn whole_recent() -> String {
    "whole_recent".into()
}

struct Rule {
    /// 규칙 이름 (시험에서 어느 규칙이 맞았나 볼 때)
    #[cfg_attr(not(test), allow(dead_code))]
    id: String,
    state: Option<Seen>,
    priority: i32,
    region: String,
    skip: bool,
    gate: Gate,
}

struct Gate {
    all: Vec<Gate>,
    any: Vec<Gate>,
    not: Vec<Gate>,
    contains: Vec<String>,
    regex: Vec<Regex>,
    line_regex: Vec<Regex>,
}

fn compile_gate(g: &RawGate) -> Result<Gate, String> {
    let re = |ps: &[String]| ps.iter().map(|p| Regex::new(p).map_err(|e| e.to_string())).collect::<Result<Vec<_>, _>>();
    Ok(Gate {
        all: g.all.iter().map(compile_gate).collect::<Result<_, _>>()?,
        any: g.any.iter().map(compile_gate).collect::<Result<_, _>>()?,
        not: g.not.iter().map(compile_gate).collect::<Result<_, _>>()?,
        contains: g.contains.iter().map(|c| c.to_lowercase()).collect(),
        regex: re(&g.regex)?,
        line_regex: re(&g.line_regex)?,
    })
}

fn parse(text: &str) -> Result<Vec<Rule>, String> {
    let m: Manifest = toml::from_str(text).map_err(|e| e.to_string())?;
    m.rules
        .iter()
        .map(|r| {
            let state = match r.state.as_deref() {
                Some("working") => Some(Seen::Working),
                Some("blocked") => Some(Seen::Blocked),
                Some("idle") => Some(Seen::Idle),
                _ => None,
            };
            let gate = compile_gate(&r.gate).map_err(|e| format!("{}: {e}", r.id))?;
            Ok(Rule { id: r.id.clone(), state, priority: r.priority, region: r.region.clone(), skip: r.skip_state_update, gate })
        })
        .collect()
}

/// 규칙은 처음 쓸 때 한 번만 읽는다. 못 읽은 파일은 건너뛴다 (키퍼는 panic이면 모든 자리와 같이 끝난다).
fn compiled() -> &'static HashMap<&'static str, Vec<Rule>> {
    static RULES: OnceLock<HashMap<&'static str, Vec<Rule>>> = OnceLock::new();
    RULES.get_or_init(|| {
        CATALOG
            .iter()
            .filter_map(|a| {
                let text = a.rules?;
                match parse(text) {
                    Ok(rules) => Some((a.id, rules)),
                    Err(e) => {
                        eprintln!("{} 상태 규칙을 읽지 못했어요: {e}", a.id);
                        None
                    }
                }
            })
            .collect()
    })
}

fn gate_matches(g: &Gate, text: &str, lower: &str) -> bool {
    g.contains.iter().all(|c| lower.contains(c.as_str()))
        && g.regex.iter().all(|r| r.is_match(text))
        && g.line_regex.iter().all(|r| text.lines().any(|l| r.is_match(l)))
        && g.all.iter().all(|n| gate_matches(n, text, lower))
        && (g.any.is_empty() || g.any.iter().any(|n| gate_matches(n, text, lower)))
        && !g.not.iter().any(|n| gate_matches(n, text, lower))
}

/// 규칙으로 읽은 상태. 규칙이 없는 종류면 None, 맞은 규칙이 "모름"이거나 상태를 바꾸지 말라는 것이면 None,
/// 아무 규칙도 안 맞으면 쉼 (herdr와 같다).
pub fn detect(id: &str, title: &str, progress: &str, screen: &str) -> Option<Seen> {
    let rules = compiled().get(id)?;
    let mut best: Option<&Rule> = None;
    // 같은 영역은 한 번만 잘라 소문자로 바꾼다 (규칙마다 바꾸면 화면 하나에 수십 번)
    let mut cut: Vec<(&str, &str, String)> = Vec::new();
    for r in rules {
        // 이미 더 높은(같은) 우선순위가 맞았으면 볼 것도 없다
        if best.is_some_and(|b| b.priority >= r.priority) {
            continue;
        }
        let i = match cut.iter().position(|(spec, _, _)| *spec == r.region) {
            Some(i) => i,
            None => {
                let text = region(&r.region, title, progress, screen);
                cut.push((&r.region, text, text.to_lowercase()));
                cut.len() - 1
            }
        };
        let (_, text, lower) = &cut[i];
        if gate_matches(&r.gate, text, lower) {
            best = Some(r);
        }
    }
    match best {
        None => Some(Seen::Idle),
        Some(r) if r.skip => None,
        Some(r) => r.state,
    }
}

/// 맞은 규칙 이름 (시험용)
#[cfg(test)]
fn explain(id: &str, title: &str, progress: &str, screen: &str) -> Option<String> {
    let rules = compiled().get(id)?;
    let mut best: Option<&Rule> = None;
    for r in rules {
        let text = region(&r.region, title, progress, screen);
        if gate_matches(&r.gate, text, &text.to_lowercase()) && best.is_none_or(|b| r.priority > b.priority) {
            best = Some(r);
        }
    }
    best.map(|r| r.id.clone())
}

// ── 화면 영역 (herdr와 같은 이름·같은 뜻) ──

fn region<'a>(spec: &str, title: &'a str, progress: &'a str, s: &'a str) -> &'a str {
    match spec.trim() {
        "osc_title" => title,
        "osc_progress" => progress,
        "whole_recent" => s,
        "after_last_prompt_marker" => after_last_prompt_marker(s),
        "before_current_prompt_marker" => before_current_prompt_marker(s),
        "whole_recent_without_current_prompt_marker" => {
            if current_prompt_index(&s.lines().collect::<Vec<_>>()).is_some() {
                ""
            } else {
                s
            }
        }
        "current_prompt_block_marker" => current_prompt_block_marker(s).unwrap_or(""),
        "after_current_prompt_block_marker" => after_current_prompt_block_marker(s).unwrap_or(""),
        "prompt_box_body" => prompt_box_body(s).unwrap_or(""),
        "above_prompt_box" => above_prompt_box(s),
        "last_non_empty_above_prompt_box" => last_non_empty_line(above_prompt_box(s)),
        "after_last_horizontal_rule" => after_last_horizontal_rule(s),
        other => {
            let count = |name: &str| other.strip_prefix(name)?.strip_prefix('(')?.strip_suffix(')')?.parse::<usize>().ok();
            if let Some(n) = count("bottom_lines") {
                let lines: Vec<&str> = s.lines().collect();
                return from_line(s, &lines, lines.len().saturating_sub(n));
            }
            if let Some(n) = count("bottom_non_empty_lines") {
                let lines: Vec<&str> = s.lines().collect();
                let start = lines.iter().enumerate().rev().filter(|(_, l)| !l.trim().is_empty()).take(n).last().map(|(i, _)| i);
                return start.map_or("", |i| from_line(s, &lines, i));
            }
            if let Some(n) = count("top_non_empty_lines").filter(|n| *n > 0) {
                let lines: Vec<&str> = s.lines().collect();
                let end = lines.iter().enumerate().filter(|(_, l)| !l.trim().is_empty()).take(n).last().map(|(i, _)| i);
                return end.map_or("", |i| &s[..line_start(s, &lines, i + 1)]);
            }
            ""
        }
    }
}

fn line_start(s: &str, lines: &[&str], index: usize) -> usize {
    lines[..index.min(lines.len())].iter().map(|l| l.len() + 1).sum::<usize>().min(s.len())
}

fn from_line<'a>(s: &'a str, lines: &[&str], index: usize) -> &'a str {
    &s[line_start(s, lines, index)..]
}

fn prompt_line(l: &str) -> bool {
    l == "›" || l.starts_with("› ")
}

fn block_marker_line(l: &str) -> bool {
    l.starts_with('•') || l.starts_with('■') || l.starts_with('✗') || l.starts_with('✓')
}

fn current_prompt_index(lines: &[&str]) -> Option<usize> {
    let i = lines.iter().rposition(|l| prompt_line(l))?;
    (!lines[i + 1..].iter().any(|l| block_marker_line(l))).then_some(i)
}

fn after_last_prompt_marker(s: &str) -> &str {
    let lines: Vec<&str> = s.lines().collect();
    match lines.iter().rposition(|l| prompt_line(l)) {
        Some(i) => from_line(s, &lines, i + 1),
        None => s,
    }
}

fn before_current_prompt_marker(s: &str) -> &str {
    let lines: Vec<&str> = s.lines().collect();
    match current_prompt_index(&lines) {
        Some(i) => &s[..line_start(s, &lines, i)],
        None => s,
    }
}

fn current_prompt_block_marker(s: &str) -> Option<&str> {
    let lines: Vec<&str> = s.lines().collect();
    let i = current_prompt_index(&lines)?;
    lines[..i].iter().rev().find(|l| block_marker_line(l)).copied()
}

fn after_current_prompt_block_marker(s: &str) -> Option<&str> {
    let lines: Vec<&str> = s.lines().collect();
    let i = current_prompt_index(&lines)?;
    let b = lines[..i].iter().rposition(|l| block_marker_line(l))?;
    Some(from_line(s, &lines, b))
}

fn horizontal_rule(line: &str) -> bool {
    let t = line.trim();
    let n = t.chars().take_while(|&c| c == '─').count();
    if n == 0 {
        return false;
    }
    let rest = t.char_indices().nth(n).map_or("", |(i, _)| &t[i..]).trim_start();
    rest.is_empty() || n >= 3
}

/// 아래에서 두 번째 가로줄 (입력 상자의 윗줄)
fn prompt_box_top(lines: &[&str]) -> Option<usize> {
    lines.iter().enumerate().rev().filter(|(_, l)| horizontal_rule(l)).nth(1).map(|(i, _)| i)
}

fn prompt_box_body(s: &str) -> Option<&str> {
    let lines: Vec<&str> = s.lines().collect();
    let top = prompt_box_top(&lines)?;
    let end = lines[top + 1..].iter().position(|l| horizontal_rule(l)).map_or(lines.len(), |r| top + 1 + r);
    Some(&s[line_start(s, &lines, top + 1)..line_start(s, &lines, end)])
}

fn above_prompt_box(s: &str) -> &str {
    let lines: Vec<&str> = s.lines().collect();
    match prompt_box_top(&lines) {
        Some(top) => &s[..line_start(s, &lines, top)],
        None => s,
    }
}

fn after_last_horizontal_rule(s: &str) -> &str {
    let (mut end, mut at) = (0, 0);
    for l in s.lines() {
        let next = at + l.len() + 1;
        if horizontal_rule(l) {
            end = next.min(s.len());
        }
        at = next;
    }
    &s[end..]
}

fn last_non_empty_line(s: &str) -> &str {
    s.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agents_rules_all_compile() {
        for a in CATALOG {
            if let Some(text) = a.rules {
                let rules = parse(text).unwrap_or_else(|e| panic!("{}: {e}", a.id));
                assert!(!rules.is_empty(), "{}", a.id);
            }
        }
        assert_eq!(compiled().len(), CATALOG.iter().filter(|a| a.rules.is_some()).count());
    }

    /// 한 번 읽는 데 드는 시간 (키퍼는 화면이 바뀐 자리마다 0.25초에 한 번 읽는다):
    /// `cargo test --release agents_measure -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn agents_measure() {
        let line = "│ some output from the agent, a long line with words and symbols ─ ✻ ■ ›  ".repeat(3);
        let screen: String = (0..50).map(|i| format!("{i} {line}\n")).collect();
        for a in CATALOG.iter().filter(|a| a.rules.is_some()) {
            let n = 200;
            let t = std::time::Instant::now();
            for _ in 0..n {
                std::hint::black_box(detect(a.id, "title", "", &screen));
            }
            println!("{:>10}: {:>7.1}µs  (규칙 {}개)", a.id, t.elapsed().as_secs_f64() * 1e6 / n as f64, compiled()[a.id].len());
        }
    }

    /// 적어 둔 결과가 있으면 셸을 띄우지 않는다. 적어 둔 자리가 없어졌으면 없는 것으로.
    #[test]
    fn agents_use_the_saved_lookup() {
        let dir = std::env::temp_dir().join(format!("skein-agent-cache-{}", std::process::id()));
        let cache = dir.join("agent-paths.json");
        let mut saved: HashMap<String, Option<String>> = CATALOG.iter().map(|a| (a.cmd.to_string(), None)).collect();
        saved.insert("claude".into(), Some("/bin/sh".into()));
        saved.insert("codex".into(), Some("/no/such/codex".into()));
        saved.insert("aider".into(), None);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&cache, serde_json::to_string(&saved).unwrap()).unwrap();
        let t = std::time::Instant::now();
        let (list, extra) = installed(&["aider".into()], &cache, false);
        let took = t.elapsed();
        std::fs::remove_dir_all(&dir).ok();
        assert!(took < std::time::Duration::from_millis(200), "셸을 띄우지 않아야 해요 ({took:?})");
        assert_eq!(list.iter().find(|e| e.id == "claude").unwrap().path.as_deref(), Some("/bin/sh"));
        assert_eq!(list.iter().find(|e| e.id == "codex").unwrap().path, None);
        assert_eq!(extra["aider"], None);
    }

    #[test]
    fn agents_ids_are_unique() {
        let mut ids: Vec<&str> = CATALOG.iter().map(|a| a.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
    }

    #[test]
    fn agents_read_opencode() {
        let working = "some output\n■■■■■■ working\nesc interrupt\n";
        assert_eq!(detect("opencode", "", "", working), Some(Seen::Working));
        let blocked = "△ Permission required\n  bash: rm -rf build\n";
        assert_eq!(detect("opencode", "", "", blocked), Some(Seen::Blocked));
        assert_eq!(detect("opencode", "", "", "┃ type a message\n"), Some(Seen::Idle));
    }

    #[test]
    fn agents_read_gemini() {
        assert_eq!(detect("gemini", "", "", "⠋ Thinking (esc to cancel, 3s)\n"), Some(Seen::Working));
        assert_eq!(detect("gemini", "", "", "│ Apply this change?\n│ ● 1. Yes, allow once\n"), Some(Seen::Blocked));
    }

    #[test]
    fn agents_read_osc_progress() {
        // Grok: 진행 표시(OSC 9;4)가 일함/쉼을 알린다
        assert_eq!(explain("grok", "", "4;1;-1", "").as_deref(), Some("osc_progress_working"));
        assert_eq!(detect("grok", "", "4;1;-1", ""), Some(Seen::Working));
    }

    #[test]
    fn agents_without_rules_say_nothing() {
        assert_eq!(detect("omp", "", "", "anything"), None);
        assert_eq!(detect("my-own-agent", "", "", "anything"), None);
        assert!(!has_rules("omp") && has_rules("claude") && has_rules("copilot"));
    }

    #[test]
    fn agents_regions_cut_the_screen() {
        let s = "a\n› old\n• done\nb\n› \n";
        assert_eq!(after_last_prompt_marker(s), "");
        assert_eq!(before_current_prompt_marker(s), "a\n› old\n• done\nb\n");
        let boxed = "x\n────\n> hi\n────\ny\n";
        assert_eq!(prompt_box_body(boxed), Some("> hi\n"));
        assert_eq!(above_prompt_box(boxed), "x\n");
        assert_eq!(after_last_horizontal_rule(boxed), "y\n");
        assert_eq!(region("bottom_lines(2)", "", "", "1\n2\n3\n"), "2\n3\n");
        assert_eq!(region("bottom_non_empty_lines(1)", "", "", "1\n\n3\n\n"), "3\n\n");
        assert_eq!(region("top_non_empty_lines(1)", "", "", "\n1\n2\n"), "\n1\n");
        // 한글이 섞여도 글자 경계에서 자른다 (panic 없이)
        assert_eq!(region("bottom_lines(1)", "", "", "가나\n다라"), "다라");
        assert!(horizontal_rule("───") && horizontal_rule("─ ") && !horizontal_rule("─ a") && horizontal_rule("─── 제목"));
    }
}
