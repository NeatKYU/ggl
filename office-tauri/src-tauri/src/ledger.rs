//! 일 장부 (2026-12-15): 에이전트로 한 일이 어디까지 나갔는지. 작업 중 › 커밋 › 올림 › 개발계 › 운영.
//! 에이전트가 다 닫혀도 안다: Claude 대화 기록(`~/.claude/projects`)과 git을 읽는다. AI는 쓰지 않는다 (규칙이라 묶은 까닭을 보여 줄 수 있다).
//! - 대화 요약: 기록마다 제목 · 처음 시킨 일 · 마지막 답 · 고친 파일 · 브랜치. 처음 한 번만 끝까지 읽고 그 뒤로는 새로 붙은 줄만 읽는다
//!   (지난 14일 기록이 3GB쯤이다). 요약은 `ledger-sessions.json`에 남겨서 Claude가 30일 지난 기록을 지워도 남는다.
//! - 저장소마다 일: 커밋 안 한 변경(작업 폴더마다), 브랜치, 개발계에 바로 한 커밋과 머지된 브랜치.
//! - 단계: 개발계 · 운영에 들어갔는지는 내용이 같은 커밋(`git cherry`)으로 맞춘다. promote 브랜치로 옮기면 커밋 아이디가 바뀌어서다.
//! - 묶음: 같은 대화가 고친 일끼리, 같은 브랜치 이름끼리.
//! - 배포 규칙: 처음 한 번 저장소마다 찾아서(워크플로 · 앱스토어 · 태그) 사람이 확인한다 (`ledger.json`). 모르는 칸은 비워 둔다.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const DAY_MS: i64 = 86_400_000;
/// 이만큼 지난 일은 장부에 안 올린다
const WINDOW_DAYS: i64 = 14;
/// 처음 설정에서 저장소를 찾는 기간
const FIND_DAYS: i64 = 30;
/// 리모트 새로고침 간격
const FETCH_EVERY: Duration = Duration::from_secs(10 * 60);
/// 이름은 운영 · 개발계 같아도 이만큼 안 움직인 브랜치는 규칙으로 안 본다 (앱 저장소의 `prod`가 08-14에 멈춰 있었다)
const STALE_DAYS: i64 = 60;
/// 일로 치지 않는 브랜치 (합치는 곳)
const MAINLINE: &[&str] = &["main", "master", "develop", "dev", "test", "staging", "release", "prod", "production", "HEAD"];

static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_dir(dir: PathBuf) {
    let _ = DIR.set(dir);
}

fn dir() -> PathBuf {
    // 시험: `GGL_LEDGER_DIR`에 따로 둔다 (`skein ledger-dump`)
    if let Some(d) = std::env::var_os("GGL_LEDGER_DIR") {
        return PathBuf::from(d);
    }
    DIR.get().cloned().unwrap_or_else(|| std::env::temp_dir().join("skein"))
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// ───────────────────────── 배포 규칙 ─────────────────────────

/// 한 단계(개발계 · 운영)에 나갔다고 볼 곳
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    /// 모름: 그 단계는 비워 둔다
    #[default]
    Unknown,
    /// 이 저장소는 이 단계를 안 쓴다
    Skip,
    /// 이 브랜치에 올리면 (리모트 브랜치로 본다)
    Branch { name: String },
    /// 이 모양의 태그(`v*`)가 붙으면 (가장 최근 태그까지 나간 것)
    Tag { globs: Vec<String> },
    /// 앱스토어에 나가 있는 버전의 태그까지
    Store { bundle: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Config {
    /// 처음 설정을 마쳤다
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub repos: Vec<RepoConfig>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RepoConfig {
    /// 리모트 이름 (`wegooli/mobility-core-service`). 컴퓨터마다 폴더가 달라도 같은 저장소다
    pub key: String,
    pub root: String,
    #[serde(default = "yes")]
    pub on: bool,
    #[serde(default)]
    pub dev: Target,
    #[serde(default)]
    pub prod: Target,
    /// 앱: 플레이스토어. 모름이면 iOS 앱스토어만 본다
    #[serde(default)]
    pub android: Target,
    /// 운영으로 더 치는 태그 모양 (`skein-v*`)
    #[serde(default)]
    pub more_tags: Vec<String>,
}

fn yes() -> bool {
    true
}

fn config_path() -> PathBuf {
    dir().join("ledger.json")
}

pub fn config() -> Config {
    std::fs::read_to_string(config_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(repos: Vec<RepoConfig>) -> Result<(), String> {
    let c = Config { done: true, repos };
    std::fs::create_dir_all(dir()).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&c).map_err(|e| e.to_string())?;
    std::fs::write(config_path(), text).map_err(|e| format!("장부 설정을 저장하지 못했어요: {e}"))?;
    *last().lock().unwrap() = None;
    Ok(())
}

// ───────────────────────── git ─────────────────────────

fn git(dir: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=8")
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn git1(dir: &str, args: &[&str]) -> Option<String> {
    git(dir, args).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn is_ancestor(root: &str, a: &str, b: &str) -> bool {
    Command::new("git")
        .args(["-C", root, "merge-base", "--is-ancestor", a, b])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn exists(root: &str, rev: &str) -> bool {
    git1(root, &["rev-parse", "--verify", "--quiet", &format!("{rev}^{{commit}}")]).is_some()
}

fn count(root: &str, args: &[&str]) -> u32 {
    git1(root, args).and_then(|s| s.parse().ok()).unwrap_or(0)
}

/// 저장소 맨 위 폴더 (작업 폴더면 그 작업 폴더)
fn toplevel(cwd: &str) -> Option<String> {
    git1(cwd, &["rev-parse", "--show-toplevel"])
}

/// `git@github.com:wegooli/x.git` · `https://github.com/wegooli/x` → `wegooli/x`
fn remote_key(root: &str) -> Option<String> {
    let url = git1(root, &["remote", "get-url", "origin"])?;
    let url = url.trim_end_matches('/').trim_end_matches(".git");
    let path = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('/').map(|(_, p)| p)?,
        None => url.split_once(':').map(|(_, p)| p)?,
    };
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    (parts.len() >= 2).then(|| format!("{}/{}", parts[parts.len() - 2], parts[parts.len() - 1]))
}

/// 같은 저장소의 다른 작업 폴더까지 (`git worktree list`): (폴더, 브랜치)
fn worktrees(root: &str) -> Vec<(String, String)> {
    let Some(text) = git(root, &["worktree", "list", "--porcelain"]) else {
        return vec![(root.to_string(), String::new())];
    };
    let mut out = Vec::new();
    let (mut path, mut branch) = (None::<String>, String::new());
    for line in text.lines().chain(std::iter::once("")) {
        if let Some(p) = line.strip_prefix("worktree ") {
            path = Some(p.to_string());
        } else if let Some(b) = line.strip_prefix("branch ") {
            branch = b.trim_start_matches("refs/heads/").to_string();
        } else if line.is_empty() {
            if let Some(p) = path.take() {
                if Path::new(&p).is_dir() {
                    out.push((p, std::mem::take(&mut branch)));
                }
            }
            branch.clear();
        }
    }
    out
}

/// 리모트 브랜치 이름들과 마지막 커밋 시각(유닉스 초)
fn remote_branches(root: &str) -> HashMap<String, i64> {
    git(root, &["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/remotes/origin"])
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let (n, t) = l.split_once('\t')?;
            let n = n.strip_prefix("origin/")?;
            (n != "HEAD" && !n.is_empty()).then(|| (n.to_string(), t.parse().unwrap_or(0)))
        })
        .collect()
}

/// 태그 이름들, 최근 것부터 (이름, 만든 시각 유닉스 초)
fn tags(root: &str) -> Vec<(String, i64)> {
    git(root, &["for-each-ref", "--sort=-creatordate", "--count=200", "--format=%(refname:short)%09%(creatordate:unix)", "refs/tags"])
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let (n, t) = l.split_once('\t')?;
            Some((n.to_string(), t.parse().unwrap_or(0)))
        })
        .collect()
}

/// `v*` 같은 아주 작은 글롭 (`*`만)
fn glob(pat: &str, s: &str) -> bool {
    match pat.split_once('*') {
        None => pat == s,
        Some((head, rest)) => {
            let Some(tail) = s.strip_prefix(head) else { return false };
            if rest.is_empty() {
                return true;
            }
            (0..=tail.len()).filter(|&i| tail.is_char_boundary(i)).any(|i| glob(rest, &tail[i..]))
        }
    }
}

/// `skein-v0.2.1` → `skein-v*`, `2.23.2` → `*` 아닌 `[0-9]*` 대신 숫자로 시작하면 `*`
fn tag_family(tag: &str) -> String {
    let head: String = tag.chars().take_while(|c| !c.is_ascii_digit()).collect();
    format!("{head}*")
}

fn is_version(tag: &str) -> bool {
    let t = tag.trim_start_matches(['v', 'V']);
    t.split('.').count() >= 2 && t.split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

// ───────────────────────── 앱스토어 ─────────────────────────

#[derive(Serialize, Clone, Debug)]
pub struct Store {
    pub version: String,
    /// 그 버전이 올라간 날 (`2026-12-15`)
    pub date: String,
}

fn country() -> String {
    // 맥의 지역 (`ko_KR` → kr). 앱이 그 나라 스토어에만 있을 수 있다
    let locale = Command::new("defaults").args(["read", "-g", "AppleLocale"]).output().ok();
    let locale = locale.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    locale.rsplit(['_', '-']).next().filter(|c| c.len() == 2).unwrap_or("us").to_lowercase()
}

/// 앱스토어 공개 조회 (키 필요 없음). 30분 동안 기억한다
pub fn store(bundle: &str) -> Option<Store> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, Option<Store>)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some((at, s)) = cache.lock().unwrap().get(bundle) {
        if at.elapsed() < Duration::from_secs(30 * 60) {
            return s.clone();
        }
    }
    let mut found = None;
    for c in [country(), String::new()] {
        let url = if c.is_empty() {
            format!("https://itunes.apple.com/lookup?bundleId={bundle}")
        } else {
            format!("https://itunes.apple.com/lookup?bundleId={bundle}&country={c}")
        };
        let Ok(out) = Command::new("curl").args(["-s", "--max-time", "8", &url]).output() else { continue };
        let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) else { continue };
        if let Some(r) = v["results"].get(0) {
            found = Some(Store {
                version: r["version"].as_str().unwrap_or_default().to_string(),
                date: r["currentVersionReleaseDate"].as_str().unwrap_or_default().chars().take(10).collect(),
            });
            break;
        }
    }
    cache.lock().unwrap().insert(bundle.to_string(), (Instant::now(), found.clone()));
    found
}

/// iOS 앱의 번들 아이디 (Xcode 프로젝트에서). 시험 · 확장 앱 것은 뺀다
fn bundle_id(root: &Path) -> Option<String> {
    let mut projects = Vec::new();
    for d in [root.join("ios"), root.to_path_buf()] {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            if e.path().extension().is_some_and(|x| x == "xcodeproj") {
                projects.push(e.path().join("project.pbxproj"));
            }
        }
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    for p in projects {
        let Ok(text) = std::fs::read_to_string(&p) else { continue };
        for line in text.lines() {
            let Some(v) = line.trim().strip_prefix("PRODUCT_BUNDLE_IDENTIFIER = ") else { continue };
            let v = v.trim_end_matches(';').trim_matches('"');
            let low = v.to_lowercase();
            if v.contains("$(") || ["test", "extension", "widget", "liveactivity", "notification", "share", "example"].iter().any(|w| low.contains(w)) {
                continue;
            }
            *seen.entry(v.to_string()).or_default() += 1;
        }
    }
    seen.into_iter().max_by_key(|(v, n)| (*n, usize::MAX - v.len())).map(|(v, _)| v)
}

// ───────────────────────── 워크플로 읽기 ─────────────────────────

/// 워크플로 하나: 올리면 도는 브랜치 · 태그와, 개발계 · 운영을 짐작할 낱말
struct Flow {
    file: String,
    branches: Vec<String>,
    tags: Vec<String>,
    envs: Vec<String>,
    /// prod | dev | 모름
    kind: Option<&'static str>,
    /// 배포 워크플로처럼 보인다 (시험만 하는 워크플로는 뺀다)
    deploy: bool,
}

fn unquote(s: &str) -> String {
    s.trim().trim_matches(|c| c == '"' || c == '\'').trim().to_string()
}

fn strip_comment(line: &str) -> &str {
    match line.find(" #") {
        Some(i) => &line[..i],
        None if line.trim_start().starts_with('#') => "",
        None => line,
    }
}

fn inline_list(v: &str) -> Vec<String> {
    let v = v.trim();
    if let Some(inner) = v.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
        inner.split(',').map(unquote).filter(|x| !x.is_empty()).collect()
    } else if v.is_empty() {
        vec![]
    } else {
        vec![unquote(v)]
    }
}

/// `on.push.branches` · `on.push.tags` · `environment`만 읽는 작은 YAML 읽기 (워크플로는 모양이 거의 같다)
fn parse_flow(file: &str, text: &str) -> Flow {
    let lines: Vec<(usize, String)> = text
        .lines()
        .map(strip_comment)
        .filter(|l| !l.trim().is_empty())
        .map(|l| (l.len() - l.trim_start().len(), l.trim().to_string()))
        .collect();
    let (mut branches, mut tags, mut envs, mut names, mut jobs) = (vec![], vec![], vec![], vec![], vec![]);
    let mut i = 0;
    while i < lines.len() {
        let (ind, l) = &lines[i];
        if *ind == 0 {
            if let Some(v) = l.strip_prefix("name:") {
                names.push(unquote(v));
            }
        }
        if *ind == 0 && (l == "on:" || l == "\"on\":" || l == "'on':") {
            // on: 아래에서 push: 를 찾는다
            let mut j = i + 1;
            while j < lines.len() && lines[j].0 > 0 {
                if lines[j].1 == "push:" {
                    let pi = lines[j].0;
                    let mut k = j + 1;
                    while k < lines.len() && lines[k].0 > pi {
                        let (ki, kl) = (&lines[k].0, &lines[k].1);
                        for (key, into) in [("branches:", &mut branches), ("tags:", &mut tags)] {
                            if let Some(v) = kl.strip_prefix(key) {
                                into.extend(inline_list(v));
                                let mut m = k + 1;
                                while m < lines.len() && lines[m].0 > *ki && lines[m].1.starts_with('-') {
                                    into.push(unquote(&lines[m].1[1..]));
                                    m += 1;
                                }
                            }
                        }
                        k += 1;
                    }
                }
                j += 1;
            }
            i = j;
            continue;
        }
        if let Some(v) = l.strip_prefix("environment:") {
            let v = v.trim();
            if v.is_empty() {
                if let Some(n) = lines.get(i + 1).and_then(|(_, n)| n.strip_prefix("name:")) {
                    envs.push(unquote(n));
                }
            } else if let Some(n) = v.split("name:").nth(1) {
                envs.push(unquote(n.trim_end_matches('}')));
            } else {
                envs.push(unquote(v));
            }
        }
        // jobs: 아래 이름 (deploy-prod: 같은)
        if *ind == 2 && l.ends_with(':') && !l.contains(' ') {
            jobs.push(l.trim_end_matches(':').to_string());
        }
        i += 1;
    }
    let toks = |words: &[String]| -> Vec<String> {
        let joined = words.join(" ").to_lowercase();
        joined.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()).map(String::from).collect()
    };
    let has = |toks: &[String], set: &[&str]| toks.iter().any(|t| set.contains(&t.as_str()));
    const PROD: &[&str] = &["prod", "production", "release", "live", "운영"];
    const DEV: &[&str] = &["dev", "development", "develop", "test", "testing", "staging", "stage", "qa", "beta", "개발", "개발계"];
    // 파일 이름 → 환경 → 워크플로 이름 → 브랜치 → 작업 이름 차례로, 한쪽만 나오는 첫 곳을 믿는다
    // (운영 워크플로에도 `test-gate` 같은 시험 작업이 있다)
    let tiers = [vec![file.to_string()], envs.clone(), names.clone(), branches.clone(), jobs.clone()];
    let kind = tiers.iter().map(|w| toks(w)).find_map(|t| match (has(&t, PROD), has(&t, DEV)) {
        (true, false) => Some("prod"),
        (false, true) => Some("dev"),
        _ => None,
    });
    let all = toks(&tiers.concat());
    let deploy = !envs.is_empty() || has(&all, &["deploy", "release", "publish", "cd", "배포"]);
    Flow { file: file.to_string(), branches, tags, envs, kind, deploy }
}

fn flows(root: &Path) -> Vec<Flow> {
    let mut out: Vec<Flow> = std::fs::read_dir(root.join(".github/workflows"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "yml" || x == "yaml"))
        .filter_map(|e| {
            let text = std::fs::read_to_string(e.path()).ok()?;
            Some(parse_flow(&e.file_name().to_string_lossy(), &text))
        })
        .filter(|f| f.deploy && (!f.branches.is_empty() || !f.tags.is_empty()))
        .collect();
    out.sort_by(|a, b| a.file.cmp(&b.file));
    out
}

// ───────────────────────── 처음 설정: 저장소 찾기 · 규칙 짐작 ─────────────────────────

#[derive(Serialize, Clone, Debug)]
pub struct Candidate {
    pub key: String,
    pub root: String,
    /// 지난 30일 대화 수
    pub talks: u32,
    /// 지금 장부에 들어 있다 (설정을 다시 열 때)
    pub on: bool,
}

/// 지난 30일 동안 에이전트가 일한 저장소 + Skein의 프로젝트들. 리모트가 없는 폴더는 뺀다
pub fn candidates(roots: &[String]) -> Vec<Candidate> {
    let since = now_ms() - FIND_DAYS * DAY_MS;
    let mut talks: HashMap<String, u32> = HashMap::new();
    for (path, _) in transcripts(since) {
        if let Some(cwd) = first_cwd(&path) {
            *talks.entry(cwd).or_default() += 1;
        }
    }
    let mut by_key: BTreeMap<String, (String, u32)> = BTreeMap::new();
    let mut top_cache: HashMap<String, Option<(String, String)>> = HashMap::new();
    let mut resolve = |cwd: &str| -> Option<(String, String)> {
        top_cache
            .entry(cwd.to_string())
            .or_insert_with(|| {
                if !Path::new(cwd).is_dir() {
                    return None;
                }
                let top = toplevel(cwd)?;
                // 작업 폴더(worktree)면 원래 저장소 폴더로
                let common = git1(&top, &["rev-parse", "--path-format=absolute", "--git-common-dir"]);
                let main = common.as_deref().and_then(|c| c.strip_suffix("/.git")).map(String::from).unwrap_or(top.clone());
                let main = if Path::new(&main).is_dir() { main } else { top };
                Some((remote_key(&main)?, main))
            })
            .clone()
    };
    for (cwd, n) in &talks {
        if let Some((key, root)) = resolve(cwd) {
            let e = by_key.entry(key).or_insert((root, 0));
            e.1 += n;
        }
    }
    for r in roots {
        if let Some((key, root)) = resolve(r) {
            by_key.entry(key).or_insert((root, 0));
        }
    }
    let cfg = config();
    let mut out: Vec<Candidate> = by_key
        .into_iter()
        .map(|(key, (root, talks))| {
            let on = if cfg.done { cfg.repos.iter().any(|r| r.key == key && r.on) } else { true };
            Candidate { key, root, talks, on }
        })
        .collect();
    out.sort_by(|a, b| b.talks.cmp(&a.talks).then(a.key.cmp(&b.key)));
    out
}

#[derive(Serialize, Clone, Debug)]
pub struct Opt {
    pub label: String,
    pub target: Target,
}

/// 사람이 확인할 칸 하나
#[derive(Serialize, Clone, Debug)]
pub struct Ask {
    /// dev | prod | android | tags
    pub id: String,
    pub label: String,
    pub options: Vec<Opt>,
    /// 짐작한 것 (없으면 「모름」)
    pub pick: usize,
    /// 근거 (워크플로 파일 · 조회 결과)
    pub why: String,
    /// 코드가 짐작하지 못했다 (Claude에게 묻기 단추)
    pub unsure: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Found {
    pub key: String,
    pub root: String,
    /// 확인할 칸이 없다 (접어서 보여 준다)
    pub sure: bool,
    pub asks: Vec<Ask>,
    /// 뺀 것 · 참고 (문서 배포, 이름만 운영인 브랜치 …)
    pub notes: Vec<String>,
}

fn md(secs: i64) -> String {
    // 유닉스 초 → MM-DD (이 맥 시간대)
    let out = Command::new("date").args(["-r", &secs.to_string(), "+%m-%d"]).output().ok();
    out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default()
}

fn opt(label: impl Into<String>, target: Target) -> Opt {
    Opt { label: label.into(), target }
}

/// 저장소 하나의 배포 규칙 짐작. 이미 정한 것이 있으면 그것을 고른 채로
pub fn detect(key: &str, root: &str) -> Found {
    let saved = config().repos.into_iter().find(|r| r.key == key);
    let path = Path::new(root);
    let now = now_ms() / 1000;
    let remotes = remote_branches(root);
    let fresh = |b: &str| remotes.get(b).is_some_and(|t| now - t < STALE_DAYS * 86_400);
    let fl = flows(path);
    let mut notes = Vec::new();
    let mut asks = Vec::new();

    // 개발계
    let dev_flow = fl.iter().find(|f| f.kind == Some("dev") && !f.branches.is_empty());
    let mut dev_opts: Vec<Opt> = Vec::new();
    let mut dev_pick = None;
    let mut dev_why = String::new();
    if let Some(f) = dev_flow {
        dev_opts.push(opt(&f.branches[0], Target::Branch { name: f.branches[0].clone() }));
        dev_pick = Some(0);
        dev_why = if f.envs.is_empty() { f.file.clone() } else { format!("{} · 환경 {}", f.file, f.envs.join(", ")) };
    }
    for b in ["develop", "dev", "test", "staging"] {
        if fresh(b) && !dev_opts.iter().any(|o| o.label == b) {
            dev_opts.push(opt(b, Target::Branch { name: b.into() }));
        }
    }
    dev_opts.push(opt("없음", Target::Skip));
    dev_opts.push(opt("모름", Target::Unknown));

    // 운영
    let prod_flow = fl.iter().find(|f| f.kind == Some("prod"));
    let mut prod_opts: Vec<Opt> = Vec::new();
    let mut prod_pick = None;
    let mut prod_why = String::new();
    let all_tags = tags(root);
    let bundle = bundle_id(path);
    if let Some(f) = prod_flow {
        if let Some(b) = f.branches.first() {
            prod_opts.push(opt(b, Target::Branch { name: b.clone() }));
        } else {
            prod_opts.push(opt(format!("{} 태그", f.tags.join(", ")), Target::Tag { globs: f.tags.clone() }));
        }
        prod_pick = Some(0);
        prod_why = if f.envs.is_empty() { f.file.clone() } else { format!("{} · 환경 {}", f.file, f.envs.join(", ")) };
    } else if let Some(b) = &bundle {
        let latest = all_tags.iter().find(|(t, _)| is_version(t));
        match store(b) {
            Some(s) => {
                prod_opts.push(opt("앱스토어", Target::Store { bundle: b.clone() }));
                prod_pick = Some(0);
                prod_why = format!("앱스토어 조회 {b} → 지금 {} ({})", s.version, s.date.get(5..).unwrap_or(&s.date));
                if let Some((t, at)) = latest {
                    prod_why.push_str(&format!(" · 태그 {t} ({})", md(*at)));
                }
            }
            None => prod_why = format!("앱스토어에서 {b}를 찾지 못했어요"),
        }
        if let Some((t, _)) = latest {
            prod_opts.push(opt("태그를 찍으면", Target::Tag { globs: vec![tag_family(t)] }));
        }
    }
    for b in ["release", "main", "master", "prod", "production"] {
        if prod_opts.iter().any(|o| o.label == b) || !remotes.contains_key(b) {
            continue;
        }
        if fresh(b) {
            prod_opts.push(opt(b, Target::Branch { name: b.into() }));
        } else if ["prod", "production", "release"].contains(&b) {
            notes.push(format!("{b} 브랜치는 이름만 운영이에요 · {} 뒤로 안 움직여서 운영으로 안 봤어요", md(remotes[b])));
        }
    }
    prod_opts.push(opt("모름", Target::Unknown));

    // 다른 배포 (문서 등): 개발계 · 운영으로 안 넣는다
    for f in &fl {
        if f.kind.is_none() {
            let on = if f.branches.is_empty() { format!("{} 태그", f.tags.join(", ")) } else { f.branches.join(", ") };
            notes.push(format!("{on} → {} 는 단계에 안 넣어요", f.file));
        }
    }

    let pick_of = |opts: &[Opt], guess: Option<usize>, saved: Option<&Target>| -> usize {
        if let Some(t) = saved {
            if let Some(i) = opts.iter().position(|o| &o.target == t) {
                return i;
            }
        }
        guess.unwrap_or(opts.len() - 1)
    };
    let dev_unsure = dev_pick.is_none();
    let prod_unsure = prod_pick.is_none();
    asks.push(Ask {
        id: "dev".into(),
        label: "개발계".into(),
        pick: pick_of(&dev_opts, dev_pick, saved.as_ref().map(|s| &s.dev)),
        options: dev_opts,
        why: dev_why,
        unsure: dev_unsure,
    });
    let prod_is_tag = prod_opts.get(prod_pick.unwrap_or(usize::MAX)).is_some_and(|o| matches!(o.target, Target::Tag { .. }));
    let prod_globs: Vec<String> = match prod_opts.get(prod_pick.unwrap_or(usize::MAX)).map(|o| &o.target) {
        Some(Target::Tag { globs }) => globs.clone(),
        _ => vec![],
    };
    asks.push(Ask {
        id: "prod".into(),
        label: if bundle.is_some() && prod_flow.is_none() { "운영 · iOS".into() } else { "운영".into() },
        pick: pick_of(&prod_opts, prod_pick, saved.as_ref().map(|s| &s.prod)),
        options: prod_opts,
        why: prod_why,
        unsure: prod_unsure,
    });
    // 앱: 플레이스토어는 공개 조회가 없다
    if bundle.is_some() && path.join("android").is_dir() {
        let fam = all_tags.iter().find(|(t, _)| is_version(t)).map(|(t, _)| tag_family(t));
        let mut o = vec![];
        if let Some(f) = fam {
            o.push(opt("태그를 찍으면", Target::Tag { globs: vec![f] }));
        }
        o.push(opt("모름", Target::Unknown));
        asks.push(Ask {
            id: "android".into(),
            label: "운영 · Android".into(),
            pick: pick_of(&o, None, saved.as_ref().map(|s| &s.android)),
            options: o,
            why: "플레이스토어는 공개 조회가 없어요".into(),
            unsure: false,
        });
    }
    // 운영이 태그인데 최근 태그가 그 모양에 안 걸린다
    if prod_is_tag {
        let recent: Vec<&String> = all_tags
            .iter()
            .filter(|(t, at)| now - at < STALE_DAYS * 86_400 && !prod_globs.iter().any(|g| glob(g, t)))
            .map(|(t, _)| t)
            .collect();
        if let Some(t) = recent.first() {
            let fam = tag_family(t);
            let o = vec![opt("운영 아님", Target::Skip), opt("운영", Target::Tag { globs: vec![fam.clone()] })];
            let picked = saved.as_ref().is_some_and(|s| s.more_tags.contains(&fam));
            asks.push(Ask {
                id: "tags".into(),
                label: format!("{fam} 태그"),
                pick: usize::from(picked),
                options: o,
                why: format!("최근 태그 {t}은 {}에 안 걸려요", prod_globs.join(", ")),
                unsure: false,
            });
        }
    }
    let sure = !dev_unsure && !prod_unsure && asks.len() == 2;
    Found { key: key.to_string(), root: root.to_string(), sure, asks, notes }
}

// ───────────────────────── 대화 기록 요약 ─────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct Sess {
    id: String,
    title: String,
    /// 처음 시킨 일
    prompt: String,
    /// 마지막으로 시킨 일
    last_prompt: String,
    /// 마지막 답
    reply: String,
    cwds: Vec<String>,
    /// 마지막 브랜치와 거친 브랜치들
    branch: String,
    branches: Vec<String>,
    /// 고친 파일 (절대 경로)
    files: Vec<String>,
    /// 이 대화가 만든 PR (`wegooli/x#12`)
    #[serde(default)]
    prs: Vec<String>,
    /// git 명령에 나온 브랜치 이름 (임시 작업 폴더에서 만들고 올린 브랜치도 이 대화와 잇는다)
    #[serde(default)]
    refs: Vec<String>,
    first: i64,
    last: i64,
}

#[derive(Serialize, Deserialize, Clone)]
struct Cached {
    offset: u64,
    s: Sess,
}

/// 요약에 칸을 더하면 올린다 (전에 읽은 기록도 처음부터 다시 읽는다)
const CACHE_V: u32 = 3;

#[derive(Serialize, Deserialize, Default)]
struct CacheFile {
    v: u32,
    files: HashMap<String, Cached>,
}

fn projects_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects")
}

/// `since`(밀리초) 뒤에 바뀐 대화 기록들
fn transcripts(since: i64) -> Vec<(PathBuf, i64)> {
    let mut out = Vec::new();
    for d in std::fs::read_dir(projects_dir()).into_iter().flatten().flatten() {
        for f in std::fs::read_dir(d.path()).into_iter().flatten().flatten() {
            let p = f.path();
            if p.extension().is_none_or(|x| x != "jsonl") {
                continue;
            }
            let Ok(m) = f.metadata() else { continue };
            let t = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
            if t >= since {
                out.push((p, t));
            }
        }
    }
    out
}

/// 기록 앞부분에서 처음 나온 작업 폴더 (처음 설정에서 저장소를 셀 때)
fn first_cwd(path: &Path) -> Option<String> {
    let f = File::open(path).ok()?;
    let mut r = BufReader::new(f);
    let mut buf = Vec::new();
    for _ in 0..60 {
        buf.clear();
        if r.read_until(b'\n', &mut buf).ok()? == 0 {
            break;
        }
        let line = String::from_utf8_lossy(&buf);
        let tail = &line[floor(&line, line.len().saturating_sub(3000))..];
        if let Some(c) = string_after(tail, "\"cwd\":", true) {
            return Some(c);
        }
    }
    None
}

fn floor(s: &str, mut i: usize) -> usize {
    i = i.min(s.len());
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// `key` 뒤의 JSON 글 하나. `last`면 마지막으로 나온 것 (맨 위 키는 줄 끝에 있다)
fn string_after(text: &str, key: &str, last: bool) -> Option<String> {
    let at = if last { text.rfind(key)? } else { text.find(key)? } + key.len();
    let rest = text[at..].trim_start();
    if !rest.starts_with('"') {
        return None;
    }
    serde_json::Deserializer::from_str(rest).into_iter::<String>().next()?.ok()
}

fn clip(text: &str, max: usize) -> String {
    let t = text.trim();
    match t.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &t[..i]),
        None => t.to_string(),
    }
}

fn is_prompt(text: &str) -> bool {
    let t = text.trim_start();
    !t.is_empty()
        && !t.starts_with('<')
        && !t.starts_with("This session is being continued")
        && !t.starts_with("[Request interrupted")
        && !t.starts_with("Caveat:")
}

/// `2026-12-01T05:05:08.446Z` → 유닉스 밀리초 (UTC만)
fn iso_ms(s: &str) -> Option<i64> {
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi, se) = (num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((mo + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000)
}

const EDITS: &[&str] = &["Edit", "Write", "MultiEdit", "NotebookEdit"];

/// git 명령에서 브랜치처럼 생긴 낱말 (`feat/x`, `origin/feat/x`, `HEAD:refs/heads/feat/x`)
/// 브랜치를 만들거나 올리는 명령만 본다 (log · diff로 들여다본 브랜치는 그 대화의 일이 아니다)
fn branch_words(cmd: &str, out: &mut Vec<String>) {
    const MAKES: &[&str] = &["git push", "git checkout", "git switch", "git worktree add", "git branch", "gh pr create"];
    for part in cmd.split(['\n', ';', '|', '&']) {
        if MAKES.iter().any(|m| part.contains(m)) {
            words_of(part, out);
        }
    }
}

fn words_of(cmd: &str, out: &mut Vec<String>) {
    for w in cmd.split(|c: char| c.is_whitespace() || "'\"`()<>=:,".contains(c)) {
        let w = w.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/").trim_start_matches("origin/");
        let ok = w.contains('/')
            && w.len() < 100
            && !w.starts_with(['/', '.', '~', '-', '$'])
            && !w.ends_with('/')
            && !w.contains("//")
            && w.chars().all(|c| c.is_ascii_alphanumeric() || "/._-".contains(c));
        if ok && out.len() < 300 && !out.iter().any(|x| x == w) {
            out.push(w.to_string());
        }
    }
}

fn add_file(s: &mut Sess, p: String) {
    if p.starts_with('/') && !s.files.contains(&p) && s.files.len() < 400 {
        s.files.push(p);
    }
}

/// 기록 한 줄을 요약에 더한다. 큰 줄(그림, 긴 파일 쓰기)은 앞 600바이트와 끝 3KB만 본다:
/// 사용자 줄은 `type`이 앞에, 답 줄은 끝에 있고, `cwd` · `gitBranch` · `timestamp`는 늘 끝에 있다.
fn absorb(s: &mut Sess, line: &str) {
    let head = &line[..floor(line, 600)];
    let tail = &line[floor(line, line.len().saturating_sub(3000))..];
    // 팀원(서브에이전트) 줄은 본 대화가 아니다
    if head.contains("\"isSidechain\":true") {
        return;
    }
    if head.starts_with("{\"type\":\"ai-title\"") {
        if let Some(t) = string_after(line, "\"aiTitle\":", false) {
            s.title = t;
        }
        return;
    }
    if head.starts_with("{\"type\":\"last-prompt\"") {
        if let Some(t) = string_after(line, "\"lastPrompt\":", false).filter(|t| is_prompt(t)) {
            s.last_prompt = clip(&t, 400);
        }
        return;
    }
    if head.starts_with("{\"type\":\"pr-link\"") {
        let repo = string_after(line, "\"prRepository\":", false).unwrap_or_default();
        let n = line.split("\"prNumber\":").nth(1).map(|r| r.chars().take_while(|c| c.is_ascii_digit()).collect::<String>());
        if let Some(n) = n.filter(|n| !n.is_empty() && !repo.is_empty()) {
            let pr = format!("{repo}#{n}");
            if !s.prs.contains(&pr) {
                s.prs.push(pr);
            }
        }
        return;
    }
    // 그 밖에 type이 맨 앞인 줄은 기록 관리용 (요청 모양, 파일 백업 …)
    if head.starts_with("{\"type\":") {
        return;
    }
    if let Some(ms) = string_after(tail, "\"timestamp\":", true).and_then(|t| iso_ms(&t)) {
        if s.first == 0 || ms < s.first {
            s.first = ms;
        }
        s.last = s.last.max(ms);
    }
    if let Some(c) = string_after(tail, "\"cwd\":", true) {
        if !s.cwds.contains(&c) && s.cwds.len() < 16 {
            s.cwds.push(c);
        }
    }
    if let Some(b) = string_after(tail, "\"gitBranch\":", true).filter(|b| !b.is_empty() && b != "HEAD") {
        if !s.branches.contains(&b) && s.branches.len() < 16 {
            s.branches.push(b.clone());
        }
        s.branch = b;
    }
    // 사용자 줄은 type 바로 뒤에 message, 답 줄은 type 바로 뒤에 uuid
    let user = head.contains("\"type\":\"user\",\"message\"");
    let assistant = !user && tail.contains("\"type\":\"assistant\",\"uuid\"");
    if user && line.len() < 200_000 && !line.contains("\"tool_result\"") {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        if v["isMeta"].as_bool() == Some(true) {
            return;
        }
        let c = &v["message"]["content"];
        let text = match c {
            Value::String(t) => t.clone(),
            Value::Array(a) => a.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join("\n"),
            _ => String::new(),
        };
        if is_prompt(&text) {
            let t = clip(&text, 400);
            if s.prompt.is_empty() {
                s.prompt = t.clone();
            }
            s.last_prompt = t;
        }
    } else if assistant {
        if line.len() < 400_000 {
            let Ok(v) = serde_json::from_str::<Value>(line) else { return };
            for c in v["message"]["content"].as_array().into_iter().flatten() {
                match c["type"].as_str() {
                    Some("text") => {
                        if let Some(t) = c["text"].as_str().filter(|t| !t.trim().is_empty()) {
                            s.reply = clip(t, 500);
                        }
                    }
                    Some("tool_use") if EDITS.contains(&c["name"].as_str().unwrap_or("")) => {
                        let p = c["input"]["file_path"].as_str().or(c["input"]["notebook_path"].as_str()).unwrap_or("");
                        add_file(s, p.to_string());
                    }
                    Some("tool_use") if c["name"] == "Bash" => {
                        branch_words(c["input"]["command"].as_str().unwrap_or(""), &mut s.refs);
                    }
                    _ => {}
                }
            }
        } else {
            // 큰 답(긴 파일 쓰기)은 읽지 않고 고친 파일만 찾는다
            for name in EDITS {
                let key = format!("\"name\":\"{name}\",\"input\":{{\"file_path\":");
                let mut rest = line;
                while let Some(i) = rest.find(&key) {
                    rest = &rest[i + key.len()..];
                    if let Some(p) = string_after(rest, "", false) {
                        add_file(s, p);
                    }
                }
            }
        }
    }
}

fn sessions_path() -> PathBuf {
    dir().join("ledger-sessions.json")
}

/// 지난 `days`일 대화 요약. 기록마다 읽은 곳을 기억해서 새로 붙은 줄만 읽는다
fn sessions(days: i64) -> Vec<Sess> {
    static CACHE: OnceLock<Mutex<Option<HashMap<String, Cached>>>> = OnceLock::new();
    let mut guard = CACHE.get_or_init(Default::default).lock().unwrap();
    let cache = guard.get_or_insert_with(|| {
        let f: CacheFile = std::fs::read_to_string(sessions_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        if f.v == CACHE_V { f.files } else { HashMap::new() }
    });
    let mut changed = false;
    let mut keep: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for (path, _) in transcripts(now_ms() - days * DAY_MS) {
        let key = path.to_string_lossy().to_string();
        keep.insert(key.clone());
        let len = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let id = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let entry = cache.entry(key).or_insert_with(|| Cached { offset: 0, s: Sess { id, ..Default::default() } });
        if len < entry.offset {
            *entry = Cached { offset: 0, s: Sess { id: entry.s.id.clone(), ..Default::default() } };
        }
        if len > entry.offset {
            if let Ok(mut f) = File::open(&path) {
                if f.seek(SeekFrom::Start(entry.offset)).is_ok() {
                    let mut r = BufReader::with_capacity(1 << 20, f);
                    let mut buf = Vec::new();
                    loop {
                        buf.clear();
                        let Ok(n) = r.read_until(b'\n', &mut buf) else { break };
                        // 아직 쓰는 중인 마지막 줄은 다음에
                        if n == 0 || buf.last() != Some(&b'\n') {
                            break;
                        }
                        entry.offset += n as u64;
                        if let Ok(line) = std::str::from_utf8(&buf) {
                            absorb(&mut entry.s, line.trim_end());
                        }
                    }
                    changed = true;
                }
            }
        }
        if entry.s.last > 0 {
            out.push(entry.s.clone());
        }
    }
    let before = cache.len();
    cache.retain(|k, _| keep.contains(k));
    if changed || cache.len() != before {
        let file = CacheFile { v: CACHE_V, files: std::mem::take(cache) };
        if let Ok(text) = serde_json::to_string(&file) {
            let _ = std::fs::create_dir_all(dir());
            let _ = std::fs::write(sessions_path(), text);
        }
        *cache = file.files;
    }
    out
}

// ───────────────────────── 장부 ─────────────────────────

#[derive(Serialize, Clone, Debug, Default)]
pub struct Ledger {
    /// 처음 설정을 마쳤다 (아니면 설정 화면)
    pub done: bool,
    pub checked_at: i64,
    pub repos: Vec<RepoView>,
    pub items: Vec<Item>,
    /// 기능: 저장소를 넘어 같이 나가야 하는 일 (조각 = items)
    pub features: Vec<Feature>,
    /// 여러 기능을 오간 긴 대화 (화면이 그 기능들을 접어 둔다)
    pub topics: Vec<Topic>,
    /// 손댈 것 수 (아이콘 배지) = 문제가 있는 기능 수
    pub need: u32,
    pub errors: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct RepoView {
    pub key: String,
    pub name: String,
    pub root: String,
    /// 개발계 · 운영 이름 (`test`, `release`, `앱스토어 2.23.2`). 모르면 없음
    pub dev: Option<String>,
    pub prod: Option<String>,
    /// 개발계 단계를 안 쓴다
    pub dev_skip: bool,
    /// 앱: 개발계가 없고 운영이 태그 · 앱스토어 (같은 기능의 다른 저장소가 먼저 운영에 있어야 내보낸다)
    pub app: bool,
    /// 운영이 마지막으로 움직인 때 (밀리초, 모르면 0)
    pub prod_at: i64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Talk {
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub last: i64,
    pub prompt: String,
    pub reply: String,
    pub files: u32,
    /// 지금 떠 있는 에이전트 (`agent` = 목록의 id)
    pub agent: Option<String>,
    /// 퇴근한 에이전트 (깨우기)
    pub sleeper: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Item {
    pub id: String,
    pub repo: String,
    /// 그 일의 작업 폴더 (작업 중이면 그 폴더, 아니면 저장소)
    pub root: String,
    pub branch: String,
    /// wip | branch | direct | merged
    pub kind: String,
    /// 짧은 이름 (커밋 제목의 앞부분, 없으면 대화 제목)
    pub title: String,
    /// 마지막 커밋 제목 그대로
    pub subject: String,
    /// 0 작업 중 · 1 커밋 · 2 올림 · 3 개발계 · 4 운영
    pub stage: u8,
    pub dirty: u32,
    pub unpushed: u32,
    pub upstream: bool,
    /// 그 일의 커밋 수, 개발계 · 운영에 없는 수 (모르면 없음)
    pub commits: u32,
    pub missing_dev: Option<u32>,
    pub missing_prod: Option<u32>,
    /// 마지막으로 움직인 때 (밀리초)
    pub last: i64,
    pub talks: Vec<Talk>,
    /// 손댈 까닭: dirty(오래 커밋 안 함) · unpushed(안 올림) · waiting(개발계에 안 들어감) · stale(개발계에만 이레째). 없으면 진행 중
    pub need: Option<String>,
    /// 오늘 운영에 나갔다 (이 맥이 단계가 바뀌는 것을 본 일만)
    pub shipped: bool,
    /// 지금 단계에 들어온 때 (밀리초, 모르면 0)
    pub since: i64,
    #[serde(skip)]
    files: Vec<String>,
    #[serde(skip)]
    sess: Vec<String>,
    /// 바로 한 커밋들의 (시각, 제목): 대화로 나눠 붙일 때
    #[serde(skip)]
    commits_at: Vec<(i64, String)>,
    /// 같은 제목의 커밋이 운영 줄에 들어온 때 (밀리초, 모르면 0): 처음 본 운영 일의 `since`
    #[serde(skip)]
    out_at: i64,
}

/// 기능 (2026-12-17 「연계되는 기능들이 맞는지도 부정확」): 같은 브랜치 이름 · 같은 작업 번호 · 그 일 하나만 다룬 대화로만 잇는다.
/// 여러 브랜치를 오간 긴 대화는 잇지 않고 `topic`으로 접어 둘 곳만 알린다
#[derive(Serialize, Clone, Debug)]
pub struct Feature {
    pub id: String,
    /// 이름 (조각 이름 가운데 가장 짧은 것, 커밋 안 한 변경보다 커밋 제목)
    pub title: String,
    /// 조각 (Item id)
    pub parts: Vec<String>,
    /// 이은 까닭 (「같은 브랜치 feat/x」 · 「같은 작업 번호 TASK-1」 · 「「제목」 대화가 이 일만 고쳤어요」)
    pub why: Vec<String>,
    /// 같이 접어 둘 긴 대화 (Topic id)
    pub topic: Option<String>,
    /// 문제: split(앱이 먼저 운영에 나갔는데 다른 저장소는 아직) · order(앱보다 다른 저장소가 먼저 운영에 있어야) · local(로컬에 묵음) · wait(개발계에서 오래 기다림)
    pub problem: Option<String>,
}

/// 여러 기능을 오간 긴 대화. 같이 나가야 한다는 뜻은 아니다
#[derive(Serialize, Clone, Debug)]
pub struct Topic {
    pub id: String,
    pub title: String,
}

fn last() -> &'static Mutex<Option<(Instant, Ledger)>> {
    static L: OnceLock<Mutex<Option<(Instant, Ledger)>>> = OnceLock::new();
    L.get_or_init(Default::default)
}

/// 살아 있는 에이전트 · 퇴근한 에이전트의 대화 (세션 → 목록 id · 퇴근 자리)
#[derive(Default, Clone)]
pub struct Alive {
    pub agents: HashMap<String, String>,
    pub sleepers: HashMap<String, String>,
}

/// 마지막 장부. `max_age`보다 오래됐으면 다시 만든다 (리모트 새로고침은 10분마다)
pub fn get(alive: &Alive, max_age: Duration) -> Ledger {
    static SCAN: Mutex<()> = Mutex::new(());
    if let Some((at, l)) = last().lock().unwrap().as_ref() {
        if at.elapsed() < max_age {
            return with_alive(l.clone(), alive);
        }
    }
    let _one = SCAN.lock().unwrap();
    // 기다리는 동안 다른 쪽이 만들었으면 그것을
    if let Some((at, l)) = last().lock().unwrap().as_ref() {
        if at.elapsed() < max_age {
            return with_alive(l.clone(), alive);
        }
    }
    let l = scan(alive);
    *last().lock().unwrap() = Some((Instant::now(), l.clone()));
    l
}

/// 장부를 만든 뒤 에이전트가 뜨거나 퇴근했을 수 있다: 대화마다 지금 상태를 다시 붙인다
fn with_alive(mut l: Ledger, alive: &Alive) -> Ledger {
    for i in &mut l.items {
        for t in &mut i.talks {
            t.agent = alive.agents.get(&t.id).cloned();
            t.sleeper = if t.agent.is_some() { None } else { alive.sleepers.get(&t.id).cloned() };
        }
    }
    l
}

/// `✨ 기능 : 패스 승인제 — 신청은 …` → `패스 승인제`, `feat(assistant): AI 부스터 …` → `AI 부스터 …`
fn short_subject(subject: &str) -> Option<String> {
    let t = subject.trim_start_matches(|c: char| !c.is_alphanumeric() && c != '[' && c != '「');
    // 앞말 (`feat(x):`, `기능 :`)
    let t = match t.split_once(':') {
        Some((head, rest)) if head.trim().chars().count() <= 20 && !head.contains(" — ") && !rest.trim().is_empty() => rest.trim(),
        _ => t.trim(),
    };
    let t = t.trim_start_matches(|c: char| !c.is_alphanumeric() && c != '[' && c != '「');
    let head = t.split(" — ").next().unwrap_or(t).trim();
    let out = if head.chars().count() >= 4 { head } else { t };
    (!out.is_empty()).then(|| clip(out, 80))
}

fn humanize(branch: &str) -> String {
    let b = branch.rsplit('/').next().unwrap_or(branch);
    b.replace(['-', '_'], " ")
}

/// 저장소 안의 일 찾기에 쓰는 것
struct Repo {
    key: String,
    name: String,
    root: String,
    trees: Vec<(String, String)>,
    me: String,
    dev_ref: Option<String>,
    dev_name: Option<String>,
    prod_ref: Option<String>,
    prod_label: Option<String>,
    /// 개발계 · 운영이 브랜치면 그 이름 (바로 한 커밋 · 머지를 그 줄에서 찾는다)
    dev_branch: Option<String>,
    prod_branch: Option<String>,
    /// 일의 갈라진 곳을 찾는 기준 (개발계, 없으면 가장 최근에 움직인 합치는 브랜치)
    base_ref: Option<String>,
    /// 운영이 마지막으로 움직인 때 (밀리초, 모르면 0)
    prod_at: i64,
    /// 개발계 · 운영의 최근 커밋 제목 (내용이 달라진 promote 커밋 맞추기)
    dev_subjects: HashMap<String, i64>,
    prod_subjects: HashMap<String, i64>,
}

fn fetch_due(root: &str) -> bool {
    static AT: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let mut m = AT.get_or_init(Default::default).lock().unwrap();
    match m.get(root) {
        Some(t) if t.elapsed() < FETCH_EVERY => false,
        _ => {
            m.insert(root.to_string(), Instant::now());
            true
        }
    }
}

fn branch_ref(root: &str, name: &str) -> Option<String> {
    let r = format!("refs/remotes/origin/{name}");
    if exists(root, &r) {
        return Some(r);
    }
    let l = format!("refs/heads/{name}");
    exists(root, &l).then_some(l)
}

fn latest_tag(all: &[(String, i64)], globs: &[String]) -> Option<String> {
    all.iter().find(|(t, _)| globs.iter().any(|g| glob(g, t))).map(|(t, _)| t.clone())
}

fn open_repo(cfg: &RepoConfig, errors: &mut Vec<String>) -> Option<Repo> {
    let root = cfg.root.clone();
    if !Path::new(&root).is_dir() {
        errors.push(format!("{} 폴더가 없어요: {root}", cfg.key));
        return None;
    }
    if fetch_due(&root) && git(&root, &["fetch", "--prune", "--quiet", "origin"]).is_none() {
        errors.push(format!("{}: 리모트를 새로고침하지 못했어요 (지난 상태로 봐요)", cfg.key));
    }
    let me = git1(&root, &["config", "user.email"]).unwrap_or_default();
    let all_tags = tags(&root);
    let (dev_ref, dev_name) = match &cfg.dev {
        Target::Branch { name } => (branch_ref(&root, name), Some(name.clone())),
        Target::Tag { globs } => {
            let t = latest_tag(&all_tags, globs);
            (t.clone(), t)
        }
        _ => (None, None),
    };
    let mut prod_at = 0;
    let (prod_ref, prod_label) = match &cfg.prod {
        Target::Branch { name } => (branch_ref(&root, name), Some(name.clone())),
        Target::Tag { globs } => {
            let mut g = globs.clone();
            g.extend(cfg.more_tags.iter().cloned());
            let t = latest_tag(&all_tags, &g);
            (t.clone(), t.map(|t| format!("태그 {t}")))
        }
        Target::Store { bundle } => match store(bundle) {
            Some(s) => {
                prod_at = iso_ms(&format!("{}T00:00:00", s.date)).unwrap_or(0);
                let t = [s.version.clone(), format!("v{}", s.version)].into_iter().find(|t| all_tags.iter().any(|(n, _)| n == t));
                match t {
                    Some(t) => (Some(t), Some(format!("앱스토어 {}", s.version))),
                    None => {
                        errors.push(format!("{}: 앱스토어 {} 버전의 태그가 없어요", cfg.key, s.version));
                        (None, Some(format!("앱스토어 {}", s.version)))
                    }
                }
            }
            None => {
                errors.push(format!("{}: 앱스토어를 조회하지 못했어요", cfg.key));
                (None, None)
            }
        },
        _ => (None, None),
    };
    if prod_at == 0 {
        if let Some(p) = &prod_ref {
            // 브랜치면 그 끝 커밋, 태그면 태그를 단 때
            let t = git1(&root, &["for-each-ref", "--format=%(creatordate:unix)", &format!("refs/tags/{p}")])
                .or_else(|| git1(&root, &["log", "-1", "--format=%ct", p]));
            prod_at = t.and_then(|t| t.parse::<i64>().ok()).unwrap_or(0) * 1000;
        }
    }
    // 갈라진 곳 기준: 개발계 브랜치, 없으면 가장 최근에 움직인 합치는 브랜치
    let base_ref = match &cfg.dev {
        Target::Branch { .. } => dev_ref.clone(),
        _ => {
            let rb = remote_branches(&root);
            ["develop", "dev", "test", "main", "master"]
                .iter()
                .filter_map(|b| rb.get(*b).map(|t| (*b, *t)))
                .max_by_key(|(_, t)| *t)
                .map(|(b, _)| format!("refs/remotes/origin/{b}"))
                .or_else(|| prod_ref.clone())
        }
    };
    let name = cfg.key.rsplit('/').next().unwrap_or(&cfg.key).to_string();
    let branch = |t: &Target, r: &Option<String>| match t {
        Target::Branch { name } if r.is_some() => Some(name.clone()),
        _ => None,
    };
    let (dev_branch, prod_branch) = (branch(&cfg.dev, &dev_ref), branch(&cfg.prod, &prod_ref));
    let (dev_subjects, prod_subjects) = (subjects(&root, dev_ref.as_deref()), subjects(&root, prod_ref.as_deref()));
    Some(Repo {
        key: cfg.key.clone(),
        name,
        trees: worktrees(&root),
        root,
        me,
        dev_ref,
        dev_name,
        prod_ref,
        prod_label,
        dev_branch,
        prod_branch,
        dev_subjects,
        prod_subjects,
        base_ref,
        prod_at,
    })
}

fn subjects(root: &str, rev: Option<&str>) -> HashMap<String, i64> {
    let Some(rev) = rev else { return HashMap::new() };
    let since = format!("--since={}.days", WINDOW_DAYS + 30);
    // 짧은 제목(「fix」, 「wip」)은 맞추지 않는다. 같은 제목이 여럿이면 처음 들어온 때 (promote 커밋은 그 줄에 들어온 때가 커밋 시각)
    let mut out = HashMap::new();
    for l in git(root, &["log", "--no-merges", &since, "--format=%ct%x09%s", rev]).unwrap_or_default().lines() {
        let Some((t, subj)) = l.split_once('\t') else { continue };
        if subj.chars().count() < 12 {
            continue;
        }
        let t = t.parse::<i64>().unwrap_or(0) * 1000;
        out.entry(subj.to_string()).and_modify(|v: &mut i64| *v = (*v).min(t)).or_insert(t);
    }
    out
}

/// `upstream`에 없는 `fork..tip` 커밋 수. 내용이 같은 커밋(체리픽 · promote)은 있는 것으로 친다.
/// 스쿼시로 합쳐서 하나하나는 없어도, 그 일이 고친 파일이 upstream과 똑같으면 있는 것으로
/// promote하며 충돌을 고쳐 내용이 달라진 커밋은 제목이 같으면 있는 것으로 (`subjects` = upstream의 최근 커밋 제목)
fn missing(root: &str, upstream: &str, tip: &str, fork: &str, subjects: &HashMap<String, i64>) -> u32 {
    let cherry = git(root, &["cherry", upstream, tip, fork]).unwrap_or_default();
    let plus: Vec<&str> = cherry.lines().filter_map(|l| l.strip_prefix("+ ")).collect();
    if plus.is_empty() {
        return 0;
    }
    let mut args = vec!["log", "--no-walk=unsorted", "--format=%s"];
    args.extend(plus.iter().copied());
    let n = git(root, &args).unwrap_or_default().lines().filter(|s| !subjects.contains_key(*s)).count() as u32;
    if n == 0 {
        return 0;
    }
    let files = git(root, &["diff", "--name-only", fork, tip]).unwrap_or_default();
    let files: Vec<&str> = files.lines().filter(|l| !l.is_empty()).take(300).collect();
    if !files.is_empty() {
        let mut args = vec!["diff", "--quiet", tip, upstream, "--"];
        args.extend(files.iter().copied());
        if Command::new("git").arg("-C").arg(root).args(&args).status().is_ok_and(|s| s.success()) {
            return 0;
        }
    }
    n
}

/// 1 커밋(안 올림) · 2 올림 · 3 개발계 · 4 운영. 운영에 있으면 개발계를 몰라도 4
/// (안 올린 커밋이 있어도 같은 내용이 이미 개발계 · 운영에 있으면 그쪽으로 친다)
fn stage_of(unpushed: u32, md: Option<u32>, mp: Option<u32>) -> u8 {
    match (md, mp) {
        (_, Some(0)) => 4,
        (Some(0), _) => 3,
        _ if unpushed > 0 => 1,
        _ => 2,
    }
}

/// 개발계 첫 부모 줄의 머지들: (머지, 첫 부모, 둘째 부모, 시각 초, 제목)
fn merges(r: &Repo, dev: &str) -> Vec<(String, String, String, i64, String)> {
    let since = format!("--since={}.days", WINDOW_DAYS + 16);
    git(&r.root, &["log", "--first-parent", "--merges", &since, "--format=%H%x09%P%x09%ct%x09%s", dev])
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let mut p = l.splitn(4, '\t');
            let (h, parents, t, s) = (p.next()?, p.next()?, p.next()?, p.next().unwrap_or(""));
            let mut ps = parents.split(' ');
            let (p1, p2) = (ps.next()?.to_string(), ps.next()?.to_string());
            Some((h.to_string(), p1, p2, t.parse().unwrap_or(0), s.to_string()))
        })
        .collect()
}

/// 일이 갈라진 곳. 기준 줄(개발계)에 이미 머지됐으면 그 머지의 첫 부모 (기준 줄의 첫 부모 줄에서 `tip`을 품은 가장 오래된 커밋),
/// 아니면 기준 줄 · 운영과의 merge-base 가운데 `tip`에 가까운 것 (운영에서 딴 promote · hotfix 브랜치)
fn fork_of(r: &Repo, tip: &str) -> Option<String> {
    let base = r.base_ref.as_deref()?;
    if is_ancestor(&r.root, tip, base) {
        let range = format!("{tip}..{base}");
        let m = git(&r.root, &["rev-list", "--first-parent", "--ancestry-path", &range])?.lines().last()?.to_string();
        return Some(format!("{m}^1"));
    }
    let mut forks: Vec<String> = [Some(base), r.prod_ref.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(|b| git1(&r.root, &["merge-base", tip, b]))
        .collect();
    forks.dedup();
    forks.into_iter().min_by_key(|f| count(&r.root, &["rev-list", "--count", &format!("{f}..{tip}")]))
}

/// 머지 제목에서 브랜치 이름: `Merge pull request #12 from org/feat/x`, `Merge branch 'feat/x' into test`
fn merged_branch(subject: &str) -> Option<String> {
    if let Some(rest) = subject.split(" from ").nth(1).filter(|_| subject.starts_with("Merge pull request")) {
        let b = rest.split_whitespace().next()?;
        return Some(b.split_once('/').map(|(_, b)| b).unwrap_or(b).to_string());
    }
    let q = subject.strip_prefix("Merge branch '").or_else(|| subject.strip_prefix("Merge remote-tracking branch '"))?;
    let b = q.split('\'').next()?;
    Some(b.strip_prefix("origin/").unwrap_or(b).to_string())
}

fn repo_items(r: &Repo) -> Vec<Item> {
    let now = now_ms();
    let since_s = (now - WINDOW_DAYS * DAY_MS) / 1000;
    let mut items = Vec::new();
    let new_item = |kind: &str, id: String, root: &str, branch: &str| Item {
        id,
        repo: r.key.clone(),
        root: root.to_string(),
        branch: branch.to_string(),
        kind: kind.to_string(),
        title: String::new(),
        subject: String::new(),
        stage: 0,
        dirty: 0,
        unpushed: 0,
        upstream: false,
        commits: 0,
        missing_dev: None,
        missing_prod: None,
        last: 0,
        talks: vec![],
        need: None,
        shipped: false,
        since: 0,
        files: vec![],
        sess: vec![],
        commits_at: vec![],
        out_at: 0,
    };

    // 1) 커밋 안 한 변경: 작업 폴더마다
    for (tree, branch) in &r.trees {
        let status = git(tree, &["status", "--porcelain", "--untracked-files=all"]).unwrap_or_default();
        let files: Vec<String> = status
            .lines()
            .filter(|l| l.len() > 3)
            .map(|l| {
                let p = &l[3..];
                let p = p.split(" -> ").last().unwrap_or(p).trim_matches('"');
                format!("{tree}/{p}")
            })
            .collect();
        if files.is_empty() {
            continue;
        }
        let last = files
            .iter()
            .take(300)
            .filter_map(|f| std::fs::metadata(f).ok()?.modified().ok())
            .filter_map(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .max()
            .unwrap_or(now);
        // 지난 14일 동안 손대지 않은 작업 폴더는 장부 밖
        if last < now - WINDOW_DAYS * DAY_MS {
            continue;
        }
        let mut it = new_item("wip", format!("wip:{tree}"), tree, branch);
        it.dirty = files.len() as u32;
        it.last = last;
        it.files = files;
        items.push(it);
    }
    if r.me.is_empty() {
        return items;
    }
    let author = format!("--author={}", r.me);

    // 2) 브랜치: 로컬과 origin, 지난 14일에 움직인 것, 내 커밋이 있는 것
    let refs = git(&r.root, &["for-each-ref", "--format=%(refname)%09%(committerdate:unix)%09%(upstream)", "refs/heads", "refs/remotes/origin"])
        .unwrap_or_default();
    let mut names: BTreeMap<String, (Option<String>, Option<String>, i64, bool)> = BTreeMap::new();
    for l in refs.lines() {
        let mut p = l.split('\t');
        let (full, t, up) = (p.next().unwrap_or(""), p.next().unwrap_or("0"), p.next().unwrap_or(""));
        let t: i64 = t.parse().unwrap_or(0);
        let (name, local) = if let Some(n) = full.strip_prefix("refs/heads/") {
            (n, true)
        } else if let Some(n) = full.strip_prefix("refs/remotes/origin/") {
            (n, false)
        } else {
            continue;
        };
        let mainline = MAINLINE.contains(&name) || Some(name) == r.dev_name.as_deref() || Some(name) == r.prod_branch.as_deref();
        if mainline {
            // 합치는 브랜치에 바로 커밋하고 아직 안 올린 것
            if local && !up.is_empty() && t >= since_s {
                let range = format!("{up}..{full}");
                let n = count(&r.root, &["rev-list", "--count", "--no-merges", &author, &range]);
                if n > 0 {
                    let mut it = new_item("branch", format!("up:{}:{name}", r.key), &r.root, name);
                    it.commits = n;
                    it.unpushed = n;
                    it.upstream = true;
                    it.stage = 1;
                    it.last = t * 1000;
                    it.subject = git1(&r.root, &["log", "-1", "--format=%s", full]).unwrap_or_default();
                    items.push(it);
                }
            }
            continue;
        }
        let e = names.entry(name.to_string()).or_insert((None, None, 0, false));
        if local {
            e.0 = Some(full.to_string());
            e.3 = !up.is_empty();
        } else {
            e.1 = Some(full.to_string());
        }
        e.2 = e.2.max(t);
    }
    for (name, (local, remote, t, upstream)) in names {
        if t < since_s {
            continue;
        }
        let tip = local.clone().or(remote.clone()).unwrap_or_default();
        let Some(fork) = fork_of(r, &tip) else { continue };
        let range = format!("{fork}..{tip}");
        if count(&r.root, &["rev-list", "--count", "--no-merges", &author, &range]) == 0 {
            continue;
        }
        let mut it = new_item("branch", format!("br:{}:{name}", r.key), &r.root, &name);
        it.commits = count(&r.root, &["rev-list", "--count", "--no-merges", &range]);
        it.upstream = upstream;
        if let Some(l) = &local {
            it.unpushed = count(&r.root, &["rev-list", "--count", l, "--not", "--remotes=origin"]);
        }
        it.missing_dev = r.dev_ref.as_deref().map(|d| missing(&r.root, d, &tip, &fork, &r.dev_subjects));
        it.missing_prod = r.prod_ref.as_deref().map(|p| missing(&r.root, p, &tip, &fork, &r.prod_subjects));
        it.stage = stage_of(it.unpushed, it.missing_dev, it.missing_prod);
        it.last = t * 1000;
        it.subject = git1(&r.root, &["log", "-1", "--no-merges", "--format=%s", &range]).unwrap_or_default();
        items.push(it);
    }

    // 3) 합치는 줄에 머지된 브랜치 (브랜치는 지워졌어도) · 바로 한 커밋.
    // 줄 = 개발계 브랜치, 없으면 운영 브랜치(다 운영), 그것도 아니면 기준 줄(main 같은, 운영은 태그로 본다)
    let line = match (&r.dev_branch, &r.dev_ref, &r.prod_branch, &r.prod_ref) {
        (Some(n), Some(d), ..) => Some((d.clone(), n.clone(), Line::Dev)),
        (_, _, Some(n), Some(p)) => Some((p.clone(), n.clone(), Line::Prod)),
        _ => r.base_ref.as_ref().map(|b| (b.clone(), b.rsplit('/').next().unwrap_or(b).to_string(), Line::Plain)),
    };
    let Some((lref, lname, kind)) = line else { return items };
    let have: HashSet<String> = items.iter().map(|i| i.branch.clone()).collect();
    for (m, p1, p2, t, subject) in &merges(r, &lref) {
        if *t < since_s {
            continue;
        }
        let Some(b) = merged_branch(subject) else { continue };
        if have.contains(&b) || MAINLINE.contains(&b.as_str()) {
            continue;
        }
        let range = format!("{p1}..{p2}");
        if count(&r.root, &["rev-list", "--count", "--no-merges", &author, &range]) == 0 {
            continue;
        }
        let mut it = new_item("merged", format!("mg:{}:{m}", r.key), &r.root, &b);
        it.commits = count(&r.root, &["rev-list", "--count", "--no-merges", &range]);
        match kind {
            Line::Dev => it.missing_dev = Some(0),
            Line::Prod => it.missing_prod = Some(0),
            Line::Plain => {}
        }
        if it.missing_prod.is_none() {
            it.missing_prod = r.prod_ref.as_deref().map(|p| missing(&r.root, p, p2, p1, &r.prod_subjects));
        }
        it.stage = stage_of(0, it.missing_dev, it.missing_prod);
        it.last = t * 1000;
        it.subject = git1(&r.root, &["log", "-1", "--no-merges", "--format=%s", &range]).unwrap_or_default();
        items.push(it);
    }
    // 바로 한 커밋: 그 줄 첫 부모의 내 커밋. 운영에 있는 것(내용이나 제목이 같은 커밋도)과 없는 것으로 나눈다
    let since = format!("--since={WINDOW_DAYS}.days");
    let direct = git(&r.root, &["log", "--first-parent", "--no-merges", &author, &since, "--format=%H%x09%ct%x09%s", &lref]).unwrap_or_default();
    if direct.trim().is_empty() {
        return items;
    }
    // 운영에 없는 커밋 (`+`). 운영에 같은 내용이 있으면 `=`
    let not_in_prod: Option<HashSet<String>> = match (kind, r.prod_ref.as_deref()) {
        (Line::Prod, _) => Some(HashSet::new()),
        (_, Some(p)) => {
            let both = format!("{p}...{lref}");
            let since = format!("--since={}.days", WINDOW_DAYS + 2);
            Some(
                git(&r.root, &["log", "--cherry-mark", "--right-only", "--no-merges", &since, "--format=%m%x09%H%x09%s", &both])
                    .unwrap_or_default()
                    .lines()
                    .filter_map(|l| l.strip_prefix("+\t"))
                    .filter_map(|l| l.split_once('\t'))
                    .filter(|(_, s)| !r.prod_subjects.contains_key(*s))
                    .map(|(h, _)| h.to_string())
                    .collect(),
            )
        }
        (_, None) => None,
    };
    let mut open = new_item("direct", format!("dc:{}:open", r.key), &r.root, &lname);
    let mut ship = new_item("direct", format!("dc:{}:ship", r.key), &r.root, &lname);
    for l in direct.lines() {
        let mut p = l.splitn(3, '\t');
        let (h, t, subj) = (p.next().unwrap_or(""), p.next().unwrap_or("0"), p.next().unwrap_or(""));
        let t = t.parse::<i64>().unwrap_or(0) * 1000;
        let in_prod = not_in_prod.as_ref().is_some_and(|set| !set.contains(h));
        let it = if in_prod { &mut ship } else { &mut open };
        it.commits += 1;
        it.last = it.last.max(t);
        it.commits_at.push((t, subj.to_string()));
    }
    if kind == Line::Dev {
        open.missing_dev = Some(0);
        ship.missing_dev = Some(0);
    }
    open.missing_prod = not_in_prod.as_ref().map(|_| open.commits);
    ship.missing_prod = Some(0);
    for mut it in [open, ship] {
        if it.commits > 0 {
            it.stage = stage_of(0, it.missing_dev, it.missing_prod);
            it.subject = it.commits_at.first().map(|(_, s)| s.clone()).unwrap_or_default();
            items.push(it);
        }
    }
    items
}

#[derive(Clone, Copy, PartialEq)]
enum Line {
    /// 개발계 브랜치: 바로 한 커밋은 개발계에 있다
    Dev,
    /// 운영 브랜치: 바로 한 커밋은 운영에 있다
    Prod,
    /// 개발계 · 운영이 아닌 합치는 브랜치 (운영은 태그 · 앱스토어로)
    Plain,
}

/// 대화가 어느 저장소 · 작업 폴더에서 일했는지 (폴더 머리로)
fn under(path: &str, dir: &str) -> bool {
    path == dir || path.strip_prefix(dir).is_some_and(|r| r.starts_with('/'))
}

fn talk(s: &Sess, alive: &Alive) -> Talk {
    let agent = alive.agents.get(&s.id).cloned();
    Talk {
        id: s.id.clone(),
        title: s.title.clone(),
        cwd: s.cwds.last().cloned().unwrap_or_default(),
        last: s.last,
        prompt: s.prompt.clone(),
        reply: s.reply.clone(),
        files: s.files.len() as u32,
        sleeper: if agent.is_some() { None } else { alive.sleepers.get(&s.id).cloned() },
        agent,
    }
}

pub fn scan(alive: &Alive) -> Ledger {
    let cfg = config();
    if !cfg.done {
        return Ledger::default();
    }
    let mut errors = Vec::new();
    // 저장소마다 따로 (리모트 새로고침 · git 명령), 그동안 대화 기록을 읽는다
    let (sess, opened) = std::thread::scope(|sc| {
        let jobs: Vec<_> = cfg
            .repos
            .iter()
            .filter(|c| c.on)
            .map(|c| {
                sc.spawn(move || {
                    let mut errs = Vec::new();
                    let r = open_repo(c, &mut errs);
                    let items = r.as_ref().map(repo_items).unwrap_or_default();
                    (r.map(|r| (r, c.dev == Target::Skip, items)), errs)
                })
            })
            .collect();
        let sess = sessions(WINDOW_DAYS);
        (sess, jobs.into_iter().filter_map(|j| j.join().ok()).collect::<Vec<_>>())
    });
    let now = now_ms();
    let mut repos = Vec::new();
    for (r, errs) in opened {
        errors.extend(errs);
        repos.extend(r);
    }

    // 앱: 개발계가 없고 운영이 태그 · 앱스토어인 저장소
    let apps: HashSet<String> = cfg
        .repos
        .iter()
        .filter(|c| c.dev == Target::Skip && matches!(c.prod, Target::Tag { .. } | Target::Store { .. }))
        .map(|c| c.key.clone())
        .collect();
    let mut items: Vec<Item> = Vec::new();
    let mut views = Vec::new();
    for (r, skip, list) in &mut repos {
        let mut list = std::mem::take(list);
        // 대화 붙이기: 그 저장소(작업 폴더 포함)에서 일했거나 그 안의 파일을 고친 대화
        let in_repo: Vec<&Sess> = sess
            .iter()
            .filter(|s| s.cwds.iter().chain(s.files.iter()).any(|p| r.trees.iter().any(|(t, _)| under(p, t))))
            .collect();
        let mut split = Vec::new();
        for it in &mut list {
            if it.kind != "direct" {
                continue;
            }
            // 바로 한 커밋: 그 시각에 그 브랜치에서 일한 대화끼리 나눈다
            let mut groups: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
            for (t, subj) in &it.commits_at {
                let s = in_repo
                    .iter()
                    .filter(|s| s.branches.contains(&it.branch) && *t >= s.first - 600_000 && *t <= s.last + 600_000)
                    .max_by_key(|s| s.last);
                // 대화가 안 붙은 커밋은 작업 번호끼리 (번호가 다른 커밋을 한 조각에 몰면 다른 기능끼리 이어진다)
                let key = match s {
                    Some(s) => s.id.clone(),
                    None => task_ids(subj).first().map(|t| format!("~{t}")).unwrap_or_default(),
                };
                groups.entry(key).or_default().push((*t, subj.clone()));
            }
            for (key, cs) in groups {
                let task = key.strip_prefix('~');
                let sid = if task.is_some() { String::new() } else { key.clone() };
                let mut g = it.clone();
                g.id = format!("{}:{}", it.id, task.unwrap_or(if sid.is_empty() { "etc" } else { &sid }));
                g.commits = cs.len() as u32;
                if g.missing_prod.is_some_and(|n| n > 0) {
                    g.missing_prod = Some(g.commits);
                }
                g.last = cs.iter().map(|(t, _)| *t).max().unwrap_or(0);
                g.subject = cs.iter().max_by_key(|(t, _)| *t).map(|(_, s)| s.clone()).unwrap_or_default();
                g.sess = if sid.is_empty() { vec![] } else { vec![sid] };
                g.commits_at = cs;
                split.push(g);
            }
        }
        list.retain(|i| i.kind != "direct");
        list.extend(split);
        for it in &mut list {
            let mut linked: Vec<&Sess> = match it.kind.as_str() {
                "wip" => {
                    let dirty: HashSet<&String> = it.files.iter().collect();
                    let mut l: Vec<&Sess> = in_repo.iter().copied().filter(|s| s.files.iter().any(|f| dirty.contains(f))).collect();
                    if l.is_empty() {
                        l = in_repo
                            .iter()
                            .copied()
                            .filter(|s| s.branch == it.branch && s.cwds.iter().any(|c| under(c, &it.root)) && s.last > now - 2 * DAY_MS)
                            .collect();
                    }
                    l
                }
                "direct" => it.sess.iter().filter_map(|id| in_repo.iter().copied().find(|s| &s.id == id)).collect(),
                _ => in_repo.iter().copied().filter(|s| s.branches.contains(&it.branch) || s.refs.contains(&it.branch)).collect(),
            };
            linked.sort_by_key(|s| std::cmp::Reverse(s.last));
            linked.truncate(4);
            it.sess = linked.iter().map(|s| s.id.clone()).collect();
            it.talks = linked.iter().map(|s| talk(s, alive)).collect();
            // 커밋이 있으면 커밋 제목 앞부분, 없으면 (커밋 안 한 변경) 대화 제목
            let talk_title = linked.iter().find(|s| !s.title.is_empty()).map(|s| s.title.clone());
            it.title = match short_subject(&it.subject) {
                Some(t) => t,
                None if it.kind == "wip" && talk_title.is_none() => {
                    format!("커밋 안 한 변경 · {}", if it.branch.is_empty() { base_name(&it.root) } else { it.branch.clone() })
                }
                None => talk_title.unwrap_or_else(|| humanize(&it.branch)),
            };
            // 운영에 있는 일이 운영 줄에 들어온 때 (같은 제목 커밋)
            if let Some(t) = r.prod_subjects.get(&it.subject).copied().or_else(|| it.commits_at.iter().filter_map(|(_, s)| r.prod_subjects.get(s)).max().copied()) {
                it.out_at = t;
            }
            if it.kind == "wip" {
                it.last = it.last.max(linked.first().map(|s| s.last).unwrap_or(0));
            }
        }
        views.push(RepoView {
            key: r.key.clone(),
            name: r.name.clone(),
            root: r.root.clone(),
            dev: r.dev_name.clone(),
            prod: r.prod_label.clone(),
            dev_skip: *skip,
            app: apps.contains(&r.key),
            prod_at: r.prod_at,
        });
        items.extend(list);
    }

    remember(&mut items, now);
    let today = today_start(now);
    for it in &mut items {
        // 처음 본 운영 일: 같은 제목 커밋이 운영 줄에 들어온 때, 모르면 마지막 커밋
        if it.stage == 4 && it.since == 0 {
            it.since = if it.out_at > 0 { it.out_at } else { it.last };
        }
        it.shipped = it.stage == 4 && it.since >= today;
    }
    // 운영에 나간 일도 지난 14일 것은 남긴다 (「이 기능이 지금 어디 있는지」, 2026-12-17)
    items.retain(|i| i.stage < 4 || i.since >= now - WINDOW_DAYS * DAY_MS || i.last >= now - WINDOW_DAYS * DAY_MS);
    judge(&mut items, now);
    let (features, topics) = features(&items, &sess, &apps);
    items.sort_by_key(|i| std::cmp::Reverse(i.last));
    let need = features.iter().filter(|f| f.problem.is_some()).count() as u32;
    Ledger { done: true, checked_at: now, repos: views, items, features, topics, need, errors }
}

/// 일마다 단계가 바뀐 때를 남긴다 (`ledger-state.json`): 「오늘 운영에 나감」, 개발계에서 며칠째인지
fn remember(items: &mut [Item], now: i64) {
    #[derive(Serialize, Deserialize, Clone, Copy)]
    struct Seen {
        stage: u8,
        since: i64,
        at: i64,
    }
    let path = dir().join("ledger-state.json");
    let mut m: HashMap<String, Seen> = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    for it in items.iter_mut() {
        let s = match m.get(&it.id) {
            Some(p) if p.stage == it.stage => Seen { at: now, ..*p },
            Some(_) => Seen { stage: it.stage, since: now, at: now },
            None => {
                // 바로 한 커밋이 운영에 나가면 아이디가 open → ship으로 바뀐다
                let was = it.id.contains(":ship").then(|| m.get(&it.id.replacen(":ship", ":open", 1))).flatten();
                let since = match was {
                    Some(p) if p.stage < it.stage => now,
                    // 처음 본 일: 운영에 이미 있던 것은 언제 나갔는지 모른다
                    _ if it.stage == 4 => 0,
                    _ => it.last,
                };
                Seen { stage: it.stage, since, at: now }
            }
        };
        it.since = s.since;
        m.insert(it.id.clone(), s);
    }
    m.retain(|_, s| now - s.at < 30 * DAY_MS);
    if let Ok(text) = serde_json::to_string(&m) {
        let _ = std::fs::create_dir_all(dir());
        let _ = std::fs::write(&path, text);
    }
}

/// 오늘 0시 (이 맥 시간대, 밀리초)
fn today_start(now: i64) -> i64 {
    let out = Command::new("date").arg("+%z").output().ok();
    let z = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    let sign = if z.starts_with('-') { -1 } else { 1 };
    let hm: i64 = z.trim_start_matches(['+', '-']).parse().unwrap_or(0);
    let offset = sign * ((hm / 100) * 60 + hm % 100) * 60_000;
    (now + offset).div_euclid(DAY_MS) * DAY_MS - offset
}

/// 손댈 까닭: 오래 커밋 안 함 · 안 올림 · 개발계를 오래 기다림 · 운영을 오래 기다림
fn judge(items: &mut [Item], now: i64) {
    for it in items {
        let idle = it.talks.iter().all(|t| t.agent.is_none());
        let since = if it.since > 0 { it.since } else { it.last };
        it.need = match it.stage {
            0 if idle && now - it.last > 30 * 60_000 => Some("dirty"),
            1 if now - it.last > 60 * 60_000 => Some("unpushed"),
            // 올린 지 사흘이 지나도 개발계에 안 들어갔다 (리뷰를 기다리거나 잊었다)
            2 if it.missing_dev.is_some() && now - since > 3 * DAY_MS => Some("waiting"),
            // 개발계에만 이레째 (운영에 골라 내보내는 저장소가 많아 운영 배포에서 빠졌다고는 안 본다)
            3 if it.missing_prod.is_some() && now - since > 7 * DAY_MS => Some("stale"),
            _ => None,
        }
        .map(String::from);
    }
}

/// 작업 번호 (`TASK-1788`, `CQ3-F2`는 아님): 대문자 둘 이상 + `-` + 숫자
fn task_ids(text: &str) -> Vec<String> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i].is_ascii_uppercase() && (i == 0 || !b[i - 1].is_ascii_alphanumeric()) {
            let s = i;
            while i < b.len() && b[i].is_ascii_uppercase() {
                i += 1;
            }
            if i - s >= 2 && i + 1 < b.len() && b[i] == b'-' && b[i + 1].is_ascii_digit() {
                let mut e = i + 1;
                while e < b.len() && b[e].is_ascii_digit() {
                    e += 1;
                }
                if e == b.len() || !b[e].is_ascii_alphanumeric() {
                    out.push(text[s..e].to_string());
                }
                i = e;
            }
        } else {
            i += 1;
        }
    }
    out
}

fn base_name(p: &str) -> String {
    Path::new(p).file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

/// 합치는 줄(브랜치 이름이 같다고 같은 일이 아닌 것): main · develop · test … 와 promote 브랜치
fn shared_branch(b: &str) -> bool {
    MAINLINE.contains(&b) || b.starts_with("promote/") || b.is_empty()
}

/// promote 브랜치의 줄기: `promote/monthly-attendance-release` → `monthly-attendance` (저장소마다 `-main` · `-release`로 끝이 다르다, 날짜 꼬리도 뗀다)
fn promote_stem(b: &str) -> Option<String> {
    let mut t = b.strip_prefix("promote/")?.to_string();
    loop {
        let before = t.clone();
        if let Some((head, tail)) = t.rsplit_once('-') {
            if tail.chars().all(|c| c.is_ascii_digit()) || MAINLINE.contains(&tail) || tail == "rel" {
                t = head.to_string();
            }
        }
        if t == before {
            break;
        }
    }
    (t.chars().count() >= 3).then_some(t)
}

/// 기능으로 묶기: 같은 브랜치 이름(합치는 줄 빼고) · 같은 작업 번호 · 브랜치를 하나만 다룬 대화.
/// 브랜치를 여럿 오간 대화는 잇지 않는다 (긴 대화 하나가 20개를 한 묶음으로 만들었다). 그 대화가 기능 셋 이상을 거쳤으면 `Topic`
fn features(items: &[Item], sess: &[Sess], apps: &HashSet<String>) -> (Vec<Feature>, Vec<Topic>) {
    let n = items.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(p: &mut [usize], x: usize) -> usize {
        if p[x] != x {
            let r = find(p, p[x]);
            p[x] = r;
        }
        p[x]
    }
    let mut why: Vec<(usize, String)> = Vec::new();
    let join = |p: &mut Vec<usize>, a: usize, b: usize| {
        let (ra, rb) = (find(p, a), find(p, b));
        if ra != rb {
            p[ra] = rb;
        }
    };
    // 같은 브랜치 이름
    let mut by_branch: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, it) in items.iter().enumerate() {
        if !shared_branch(&it.branch) {
            by_branch.entry(it.branch.as_str()).or_default().push(i);
        }
    }
    for (b, list) in &by_branch {
        for w in list.windows(2) {
            join(&mut parent, w[0], w[1]);
        }
        if list.iter().map(|&i| &items[i].repo).collect::<HashSet<_>>().len() > 1 {
            why.push((list[0], format!("같은 브랜치 {b}")));
        }
    }
    // 같은 작업 번호 (번호가 둘 이상 섞인 조각은 다리가 되니 잇지 않는다)
    let mut by_task: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, it) in items.iter().enumerate() {
        let mut ids: Vec<String> = task_ids(&it.subject);
        for (_, subj) in &it.commits_at {
            ids.extend(task_ids(subj));
        }
        ids.sort();
        ids.dedup();
        if let [id] = ids.as_slice() {
            by_task.entry(id.clone()).or_default().push(i);
        }
    }
    for (t, list) in &by_task {
        if list.len() < 2 {
            continue;
        }
        for w in list.windows(2) {
            join(&mut parent, w[0], w[1]);
        }
        why.push((list[0], format!("같은 작업 번호 {t}")));
    }
    // promote 브랜치: 줄기가 같으면 (저장소마다 `-main` · `-release`), 그 줄기 이름의 기능 브랜치(`feat/<줄기>`)와도
    let mut by_stem: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, it) in items.iter().enumerate() {
        let stem = promote_stem(&it.branch).or_else(|| (!shared_branch(&it.branch)).then(|| it.branch.rsplit('/').next().unwrap_or("").to_string()));
        if let Some(st) = stem.filter(|s| !s.is_empty()) {
            by_stem.entry(st).or_default().push(i);
        }
    }
    for (st, list) in &by_stem {
        if !list.iter().any(|&i| items[i].branch.starts_with("promote/")) || list.len() < 2 {
            continue;
        }
        for w in list.windows(2) {
            join(&mut parent, w[0], w[1]);
        }
        why.push((list[0], format!("같은 promote 이름 {st}")));
    }
    // 대화: 브랜치를 하나만(합치는 줄은 세지 않는다) 다룬 대화는, 그 대화만 붙은 합치는 줄 조각(develop에 바로 한 커밋 · 커밋 안 한 변경)을
    // 그 브랜치의 일에 붙인다. 여러 대화가 붙은 합치는 줄 조각은 다리가 되어 다른 기능끼리 잇게 되니 그대로 둔다
    let mut by_sess: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, it) in items.iter().enumerate() {
        for s in &it.sess {
            by_sess.entry(s.as_str()).or_default().push(i);
        }
    }
    let title_of = |id: &str| {
        sess.iter()
            .find(|s| s.id == id)
            .map(|s| if s.title.is_empty() { clip(&s.prompt, 40) } else { s.title.clone() })
            .unwrap_or_default()
    };
    let mut wide: Vec<&str> = Vec::new();
    // 브랜치 하나만 다룬 대화의 제목 (기능 이름 후보: 커밋 제목보다 그 일을 잘 말한다)
    let mut named: Vec<(usize, i64, String)> = Vec::new();
    for (s, list) in &by_sess {
        let branches: HashSet<&str> = list.iter().map(|&i| items[i].branch.as_str()).filter(|b| !shared_branch(b)).collect();
        if branches.len() >= 2 {
            wide.push(s);
            continue;
        }
        let Some(b) = branches.into_iter().next() else { continue };
        let Some(&anchor) = list.iter().find(|&&i| items[i].branch == b) else { continue };
        let t = title_of(s);
        // 여러 대화가 오간 긴 브랜치(feat/office-tauri 같은)는 마지막 대화 제목이 그 일 이름이 아니다
        if !t.is_empty() && items[anchor].sess.len() <= 2 {
            named.push((anchor, sess.iter().find(|x| x.id == *s).map(|x| x.last).unwrap_or(0), t));
        }
        let lone: Vec<usize> = list.iter().copied().filter(|&i| shared_branch(&items[i].branch) && items[i].sess.len() == 1).collect();
        for &i in &lone {
            join(&mut parent, anchor, i);
        }
        if !lone.is_empty() {
            let t = title_of(s);
            why.push((anchor, if t.is_empty() { format!("같은 대화가 {b}만 고쳤어요") } else { format!("「{t}」 대화가 {b}만 고쳤어요") }));
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..n {
        let r = find(&mut parent, i);
        groups.entry(r).or_default().push(i);
    }
    let root_of: Vec<usize> = (0..n).map(|i| find(&mut parent, i)).collect();
    // 긴 대화: 기능 셋 이상을 거쳤으면 접어 둘 묶음
    let mut topics = Vec::new();
    let mut topic_size: HashMap<&str, usize> = HashMap::new();
    for s in &wide {
        let feats: HashSet<usize> = by_sess[s].iter().map(|&i| root_of[i]).collect();
        if feats.len() >= 3 {
            topic_size.insert(s, feats.len());
            topics.push(Topic { id: format!("t:{s}"), title: title_of(s) });
        }
    }
    let mut out = Vec::new();
    for (root, members) in groups {
        let parts: Vec<&Item> = members.iter().map(|&i| &items[i]).collect();
        let mut reasons: Vec<String> = why.iter().filter(|(a, _)| root_of[*a] == root).map(|(_, w)| w.clone()).collect();
        reasons.sort();
        reasons.dedup();
        // 이름: 그 일만 다룬 대화의 제목(가장 최근), 없으면 커밋 제목 가운데 가장 짧은 것(넷 글자 이상), 없으면 첫 조각
        let title = named
            .iter()
            .filter(|(a, _, _)| root_of[*a] == root)
            .max_by_key(|(_, last, _)| *last)
            .map(|(_, _, t)| t.clone())
            .or_else(|| {
                parts
                    .iter()
                    .filter(|i| i.kind != "wip" && i.title.chars().count() >= 4)
                    .min_by_key(|i| i.title.chars().count())
                    .or_else(|| parts.iter().max_by_key(|i| i.last))
                    .map(|i| i.title.clone())
            })
            .unwrap_or_default();
        let topic = parts
            .iter()
            .flat_map(|i| i.sess.iter())
            .filter_map(|s| topic_size.get_key_value(s.as_str()))
            .max_by_key(|(_, n)| **n)
            .map(|(s, _)| format!("t:{s}"));
        out.push(Feature {
            id: format!("f:{}", items[members[0]].id),
            title,
            parts: parts.iter().map(|i| i.id.clone()).collect(),
            why: reasons,
            topic,
            problem: problem(&parts, apps).map(String::from),
        });
    }
    (out, topics)
}

/// 기능의 문제 (먼저 볼 것부터): 앱만 먼저 운영 → 앱보다 다른 저장소가 먼저 운영에 있어야 → 로컬에 묵음 → 개발계에서 오래 기다림
fn problem(parts: &[&Item], apps: &HashSet<String>) -> Option<&'static str> {
    let late = |i: &&&Item| i.stage < 4 && i.kind != "wip";
    // 앱이 먼저 운영에 나갔는데 서버 · 웹 조각이 아직 (서버가 먼저 나가고 앱이 아직인 건 맞는 차례)
    if parts.iter().any(|i| apps.contains(&i.repo) && i.stage == 4) && parts.iter().any(|i| !apps.contains(&i.repo) && late(&i)) {
        return Some("split");
    }
    let app = parts.iter().any(|i| apps.contains(&i.repo) && i.stage < 4);
    if app && parts.iter().any(|i| !apps.contains(&i.repo) && late(&i)) {
        return Some("order");
    }
    if parts.iter().any(|i| matches!(i.need.as_deref(), Some("dirty" | "unpushed"))) {
        return Some("local");
    }
    if parts.iter().any(|i| matches!(i.need.as_deref(), Some("waiting" | "stale"))) {
        return Some("wait");
    }
    None
}

/// 장부를 다시 만들게 한다 (설정을 바꿨을 때, 다시 확인 단추)
pub fn forget() {
    *last().lock().unwrap() = None;
}

/// 손댈 것 수만 (배지). 장부가 없으면 만든다
pub fn need(alive: &Alive) -> u32 {
    if !config().done {
        return 0;
    }
    get(alive, Duration::from_secs(9 * 60)).need
}

/// 짐작한 규칙 그대로의 설정 (`skein ledger-dump`가 처음 설정 없이 시험할 때)
fn guessed(f: &Found) -> RepoConfig {
    let pick = |id: &str| f.asks.iter().find(|a| a.id == id).and_then(|a| a.options.get(a.pick)).map(|o| o.target.clone());
    let more_tags = match pick("tags") {
        Some(Target::Tag { globs }) => globs,
        _ => vec![],
    };
    RepoConfig {
        key: f.key.clone(),
        root: f.root.clone(),
        on: true,
        dev: pick("dev").unwrap_or_default(),
        prod: pick("prod").unwrap_or_default(),
        android: pick("android").unwrap_or_default(),
        more_tags,
    }
}

fn print<T: Serialize>(v: &T) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
}

/// `skein ledger-dump [find|detect|sessions]`: 창 없이 장부를 만들어 JSON으로. 설정이 없으면 짐작한 그대로 저장한다
/// (사용자 설정을 건드리지 않으려면 `GGL_LEDGER_DIR=<임시 폴더>`)
pub fn dump(what: Option<&str>) {
    let t = Instant::now();
    let found = || -> Vec<Found> {
        let jobs: Vec<_> = candidates(&[])
            .into_iter()
            .filter(|c| c.talks > 0)
            .map(|c| std::thread::spawn(move || detect(&c.key, &c.root)))
            .collect();
        jobs.into_iter().filter_map(|j| j.join().ok()).collect()
    };
    match what {
        Some("find") => print(&candidates(&[])),
        Some("detect") => print(&found()),
        Some("sessions") => {
            let s = sessions(WINDOW_DAYS);
            eprintln!("대화 {}개", s.len());
            print(&s.iter().take(5).collect::<Vec<_>>());
        }
        _ => {
            if !config().done {
                let repos: Vec<RepoConfig> = found().iter().map(guessed).collect();
                if let Err(e) = save(repos) {
                    eprintln!("{e}");
                }
                eprintln!("짐작한 규칙으로 저장했어요 ({:?})", t.elapsed());
            }
            print(&get(&Alive::default(), Duration::ZERO));
        }
    }
    eprintln!("걸린 시간 {:?}", t.elapsed());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_and_family() {
        assert!(glob("v*", "v0.2.0"));
        assert!(!glob("v*", "skein-v0.2.1"));
        assert!(glob("skein-v*", "skein-v0.2.1"));
        assert_eq!(tag_family("skein-v0.2.1"), "skein-v*");
        assert_eq!(tag_family("2.23.2"), "*");
        assert!(is_version("2.23.2") && is_version("v1.2") && !is_version("skein-v0.2.1"));
    }

    #[test]
    fn workflow_reading() {
        let f = parse_flow(
            "deploy_freezz_prod.yml",
            "name: Deploy\non:\n  push:\n    branches:\n      - release\n  workflow_dispatch:\njobs:\n  deploy:\n    environment: production\n",
        );
        assert_eq!(f.branches, vec!["release"]);
        assert_eq!(f.kind, Some("prod"));
        assert!(f.deploy);
        let f = parse_flow("deploy-admin-test-client.yaml", "on:\n  push:\n    branches: [develop]\njobs:\n  build:\n    environment:\n      name: development\n");
        assert_eq!(f.branches, vec!["develop"]);
        assert_eq!(f.envs, vec!["development"]);
        assert_eq!(f.kind, Some("dev"));
        let f = parse_flow("release.yml", "on:\n  push:\n    tags: ['v*']\njobs:\n  release:\n    runs-on: macos\n");
        assert_eq!(f.tags, vec!["v*"]);
        assert_eq!(f.kind, Some("prod"));
        let f = parse_flow("deploy-docs.yaml", "on:\n  push:\n    branches:\n      - main\n");
        assert_eq!(f.kind, None);
        let f = parse_flow("playwright-e2e-test.yml", "on:\n  push:\n    branches: [develop]\n");
        assert!(!f.deploy);
    }

    #[test]
    fn branch_words_from_commands() {
        let mut out = vec![];
        branch_words("cd /r && git log origin/feat/a..HEAD && git push -u origin feat/b", &mut out);
        branch_words("git worktree add -b fix/c /tmp/wt origin/test; git diff origin/feat/d", &mut out);
        branch_words("git push origin HEAD:refs/heads/feat/e", &mut out);
        assert_eq!(out, vec!["feat/b", "fix/c", "/tmp/wt", "test", "feat/e"].into_iter().filter(|w| !w.starts_with('/') && *w != "test").collect::<Vec<_>>());
    }

    #[test]
    fn promote_stems() {
        assert_eq!(promote_stem("promote/monthly-attendance-release").as_deref(), Some("monthly-attendance"));
        assert_eq!(promote_stem("promote/monthly-attendance-main").as_deref(), Some("monthly-attendance"));
        assert_eq!(promote_stem("promote/next-16-5-1-main").as_deref(), Some("next"));
        assert_eq!(promote_stem("promote/station-notice-author-release").as_deref(), Some("station-notice-author"));
        assert_eq!(promote_stem("feat/x"), None);
    }

    #[test]
    fn task_numbers() {
        assert_eq!(task_ids("✨ 카모지 모서리 아이콘 (TASK-1788)"), vec!["TASK-1788"]);
        assert_eq!(task_ids("시즌3 여는 날짜 (TASK-1778) · CQ3-F2 · ab-12 · X-1"), vec!["TASK-1778"]);
        assert!(task_ids("feat(app-icon): 앱 아이콘").is_empty());
    }

    #[test]
    fn short_subjects() {
        let s = |t: &str| short_subject(t).unwrap_or_default();
        assert_eq!(s("✨ 기능 : 패스 승인제 — 신청은 승인 대기로"), "패스 승인제");
        assert_eq!(s("feat(assistant): AI 부스터 입력칸 위 경계를 페이드로 — 대화가"), "AI 부스터 입력칸 위 경계를 페이드로");
        assert_eq!(s("🔧 [운영 준비] 옛 상담 쓰기 동결 켬 — COUNSEL"), "[운영 준비] 옛 상담 쓰기 동결 켬");
        assert_eq!(s("🐛 패스형 거점 — 차가 이용 중이면"), "패스형 거점");
        assert_eq!(s(""), "");
    }

    #[test]
    fn merge_subjects() {
        assert_eq!(merged_branch("Merge pull request #12 from wegooli/feat/pass-station").as_deref(), Some("feat/pass-station"));
        assert_eq!(merged_branch("Merge branch 'feat/x' into test").as_deref(), Some("feat/x"));
        assert_eq!(merged_branch("Merge remote-tracking branch 'origin/fix/y'").as_deref(), Some("fix/y"));
        assert_eq!(merged_branch("feat: 무엇"), None);
    }

    #[test]
    fn line_reading() {
        let mut s = Sess::default();
        absorb(&mut s, r#"{"type":"ai-title","aiTitle":"등급별 프리즈 시간","sessionId":"x"}"#);
        absorb(
            &mut s,
            r#"{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":"연장하기 버튼 만들어줘"},"uuid":"u","timestamp":"2026-12-15T05:00:00.000Z","cwd":"/r/app","gitBranch":"develop"}"#,
        );
        absorb(
            &mut s,
            r#"{"parentUuid":"u","isSidechain":false,"message":{"content":[{"type":"text","text":"만들었어요"},{"type":"tool_use","name":"Edit","input":{"file_path":"/r/app/a.dart"}}]},"type":"assistant","uuid":"a","timestamp":"2026-12-15T05:10:00.000Z","cwd":"/r/app","gitBranch":"feat/x"}"#,
        );
        assert_eq!(s.title, "등급별 프리즈 시간");
        assert_eq!(s.prompt, "연장하기 버튼 만들어줘");
        assert_eq!(s.reply, "만들었어요");
        assert_eq!(s.files, vec!["/r/app/a.dart"]);
        assert_eq!(s.branches, vec!["develop", "feat/x"]);
        assert_eq!(s.cwds, vec!["/r/app"]);
        assert_eq!(s.last - s.first, 600_000);
    }
}
