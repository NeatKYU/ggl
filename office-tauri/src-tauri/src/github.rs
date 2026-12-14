//! 프로젝트 추가 → GitHub에서 가져오기 (2026-12-14 「파일 추가 시 github 레포지토리 연동 하는 기능」).
//! 내 저장소 목록은 gh(GitHub CLI)가 로그인돼 있으면 `gh api`로 읽고, 받기는 `git clone`으로 한다.
//! gh가 없어도 주소(https://github.com/…, git@github.com:…, owner/이름)를 넣으면 받는다.
//! 한 번에 하나만 받는다. 받는 동안 그만두면 git을 멈추고 반쯤 받은 폴더를 지운다.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// 목록의 저장소 한 개
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Repo {
    /// owner/이름
    pub full: String,
    pub desc: Option<String>,
    pub private: bool,
    pub fork: bool,
    pub archived: bool,
    /// 마지막 푸시 (ISO 시각)
    pub pushed: Option<String>,
    /// 받을 주소 (https)
    pub url: String,
}

/// 목록 읽기 결과. 못 읽었으면 `problem`에 까닭 (주소로 받기는 그래도 된다)
#[derive(Serialize, Debug)]
pub struct Repos {
    pub repos: Vec<Repo>,
    pub problem: Option<String>,
}

/// 넣은 글자에서 알아낸 받을 곳
#[derive(Serialize, Debug, PartialEq)]
pub struct Target {
    pub url: String,
    /// 받을 폴더 이름 (저장소 이름)
    pub name: String,
}

/// 받기 결과
#[derive(Serialize, Debug)]
pub struct Cloned {
    /// 받은 저장소 폴더
    pub root: String,
    /// 같은 저장소가 이미 그 자리에 있어서 받지 않았다
    pub existed: bool,
}

/// 받는 중 단계 (화면의 막대)
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Progress {
    pub label: String,
    pub pct: Option<u8>,
}

/// gh 실행 파일과 그걸 돌릴 PATH. Finder에서 켠 앱은 PATH에 Homebrew가 없어서 로그인 셸에 한 번 묻는다 (account.rs의 ccsw와 같다)
fn gh() -> Option<&'static (String, String)> {
    static FOUND: OnceLock<Option<(String, String)>> = OnceLock::new();
    FOUND
        .get_or_init(|| {
            let out = Command::new("/bin/zsh").args(["-lc", "printf '%s\\n%s' \"$(command -v gh)\" \"$PATH\""]).output().ok()?;
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            let mut lines = text.lines();
            let bin = lines.next().unwrap_or_default().trim().to_string();
            let path = lines.next().unwrap_or_default().trim().to_string();
            let bin = if bin.starts_with('/') {
                bin
            } else {
                ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"].into_iter().find(|p| Path::new(p).is_file())?.to_string()
            };
            Some((bin, path))
        })
        .as_ref()
}

/// 명령을 돌려 표준 출력을 받는다. `limit`가 지나면 멈춘다 (네트워크가 막혀 화면이 영영 기다리지 않게)
fn output(mut cmd: Command, limit: Duration) -> Result<String, String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = drain(child.stdout.take());
    let err = drain(child.stderr.take());
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if Instant::now() > deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("GitHub이 답하지 않아요 (네트워크를 확인해 주세요)".into());
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if status.success() { Ok(out) } else { Err(err.trim().to_string()) }
}

fn drain(pipe: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

/// 내가 볼 수 있는 저장소 (내 것, 함께 일하는 것, 속한 조직의 것), 최근에 푸시한 차례
pub fn repos() -> Repos {
    let Some((bin, path)) = gh() else {
        return Repos {
            repos: Vec::new(),
            problem: Some("gh(GitHub CLI)가 없어서 내 저장소 목록은 못 보여 드려요. 주소나 owner/이름을 넣으면 받아요".into()),
        };
    };
    let mut cmd = Command::new(bin);
    cmd.args([
        "api",
        "--paginate",
        "/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member",
        "--jq",
        ".[] | {full: .full_name, desc: .description, private, fork, archived, pushed: .pushed_at, url: .clone_url}",
    ])
    .env("PATH", path)
    .env("GH_PROMPT_DISABLED", "1")
    .env("NO_COLOR", "1");
    match output(cmd, Duration::from_secs(30)) {
        Ok(text) => {
            let mut repos: Vec<Repo> = text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
            // 쪽마다 차례는 맞지만 한 번 더 (보관된 것은 뒤로)
            repos.sort_by(|a, b| a.archived.cmp(&b.archived).then_with(|| b.pushed.cmp(&a.pushed)));
            Repos { repos, problem: None }
        }
        Err(e) => {
            let problem = if e.contains("auth login") || e.contains("not logged") || e.contains("401") {
                "gh에 로그인하지 않아서 내 저장소 목록을 못 읽었어요. 터미널에서 gh auth login 하면 보여요. 주소를 넣으면 지금도 받아요".into()
            } else {
                format!("내 저장소 목록을 못 읽었어요: {}", e.lines().last().unwrap_or("까닭 모름"))
            };
            Repos { repos: Vec::new(), problem: Some(problem) }
        }
    }
}

/// 설정 → GitHub의 계정 한 줄 (gh에 로그인한 github.com 계정)
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Account {
    pub user: String,
    /// gh가 다음에 쓸 계정 (목록 · 받기도 이 계정으로)
    pub active: bool,
    /// 로그인이 살아 있다 (만료·취소면 false)
    pub ok: bool,
    pub scopes: Vec<String>,
}

/// 설정 → GitHub 상태
#[derive(Serialize, Debug)]
pub struct Status {
    /// gh가 깔려 있다
    pub installed: bool,
    pub accounts: Vec<Account>,
    /// 이 맥의 git이 github.com에 로그인할 때 gh 계정을 쓴다 (`gh auth setup-git`)
    pub git: bool,
    /// 상태를 못 읽은 까닭
    pub problem: Option<String>,
}

/// 로그인 중 GitHub이 준 일회용 코드와 넣을 주소
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct LoginCode {
    pub code: String,
    pub url: String,
}

fn gh_cmd(bin: &str, path: &str) -> Command {
    let mut cmd = Command::new(bin);
    cmd.env("PATH", path).env("GH_PROMPT_DISABLED", "1").env("NO_COLOR", "1");
    cmd
}

/// `gh auth status --json hosts`의 github.com 계정들 (로그인한 계정이 없으면 빈 목록)
fn parse_accounts(text: &str) -> Vec<Account> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return Vec::new() };
    let list = v["hosts"]["github.com"].as_array().cloned().unwrap_or_default();
    list.iter()
        .filter_map(|a| {
            Some(Account {
                user: a["login"].as_str()?.to_string(),
                active: a["active"].as_bool().unwrap_or(false),
                ok: a["state"].as_str() == Some("success"),
                scopes: a["scopes"].as_str().unwrap_or("").split(',').map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect(),
            })
        })
        .collect()
}

/// git 전역 설정에 gh가 github.com 로그인 도우미로 들어 있다
fn git_uses_gh() -> bool {
    Command::new("git")
        .args(["config", "--global", "--get-all", "credential.https://github.com.helper"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains("gh auth git-credential"))
        .unwrap_or(false)
}

pub fn status() -> Status {
    let git = git_uses_gh();
    let Some((bin, path)) = gh() else { return Status { installed: false, accounts: Vec::new(), git, problem: None } };
    let mut cmd = gh_cmd(bin, path);
    // 로그인한 계정이 없으면 끝 코드가 1이어도 JSON은 나온다
    cmd.args(["auth", "status", "--json", "hosts", "--hostname", "github.com"]);
    let out = cmd.stdin(Stdio::null()).output();
    match out {
        Ok(o) => {
            let text = String::from_utf8_lossy(&o.stdout);
            let accounts = parse_accounts(&text);
            let problem = (accounts.is_empty() && !text.contains("hosts")).then(|| {
                let err = String::from_utf8_lossy(&o.stderr);
                format!("gh 상태를 못 읽었어요: {}", err.lines().last().unwrap_or("까닭 모름"))
            });
            Status { installed: true, accounts, git, problem }
        }
        Err(e) => Status { installed: true, accounts: Vec::new(), git, problem: Some(format!("gh를 켜지 못했어요: {e}")) },
    }
}

/// gh가 다음에 쓸 계정을 바꾼다 (목록 · 받기도 이 계정으로)
pub fn switch(user: &str) -> Result<(), String> {
    if !plain(user) {
        return Err("계정 이름이 이상해요".into());
    }
    let (bin, path) = gh().ok_or("gh가 없어요")?;
    let mut cmd = gh_cmd(bin, path);
    cmd.args(["auth", "switch", "--hostname", "github.com", "--user", user]);
    output(cmd, Duration::from_secs(15)).map(|_| ())
}

/// 이 맥의 git이 github.com에 로그인할 때 gh 계정을 쓰게 하거나(`gh auth setup-git`) 그 설정만 걷어 낸다
pub fn set_git(on: bool) -> Result<(), String> {
    if on {
        let (bin, path) = gh().ok_or("gh가 없어요")?;
        let mut cmd = gh_cmd(bin, path);
        cmd.args(["auth", "setup-git", "--hostname", "github.com"]);
        return output(cmd, Duration::from_secs(15)).map(|_| ());
    }
    // setup-git이 쓴 줄(빈 값 + gh 도우미)만 지운다. 사람이 직접 넣은 다른 도우미는 그대로
    for host in ["https://github.com", "https://gist.github.com"] {
        let st = Command::new("git")
            .args(["config", "--global", "--unset-all", &format!("credential.{host}.helper"), "^$|gh auth git-credential"])
            .status()
            .map_err(|e| e.to_string())?;
        // 5 = 지울 줄이 없음
        if !st.success() && st.code() != Some(5) {
            return Err("git 설정을 고치지 못했어요".into());
        }
    }
    Ok(())
}

/// 로그인 중인 gh의 pid
static LOGGING_IN: Mutex<Option<u32>> = Mutex::new(None);
static LOGIN_CANCELLED: AtomicBool = AtomicBool::new(false);

/// gh 출력 한 줄에서 일회용 코드·주소·로그인한 계정을 읽는다
fn login_line(line: &str, code: &mut Option<String>, url: &mut Option<String>, user: &mut Option<String>) {
    if let Some((_, c)) = line.split_once("one-time code:") {
        *code = Some(c.trim().to_string());
    } else if let Some(at) = line.find("https://") {
        if line.contains("browser") {
            *url = Some(line[at..].trim().to_string());
        }
    } else if let Some((_, u)) = line.split_once("Logged in as") {
        *user = Some(u.trim().trim_end_matches('.').to_string());
    }
}

/// GitHub 로그인 (기기 코드): gh가 받은 일회용 코드와 주소를 `on`으로 알리고, 사람이 브라우저에서 승인하면 그 계정 이름을 돌려준다.
/// 화면 없는 곳에서 부른 gh는 코드·주소만 쓰고 브라우저를 열지 않으며 git 설정도 건드리지 않는다 (cli/cli internal/authflow).
/// 이미 로그인한 계정이 있으면 계정이 하나 더 생기고 새 계정이 gh의 지금 계정이 된다
pub fn login(on: impl Fn(LoginCode)) -> Result<String, String> {
    login_in(None, on)
}

/// `config`: gh 설정 폴더를 따로 쓸 때 (시험)
fn login_in(config: Option<&Path>, on: impl Fn(LoginCode)) -> Result<String, String> {
    let (bin, path) = gh().ok_or("gh가 없어요. 터미널에서 brew install gh 로 깔아 주세요")?;
    let mut busy = LOGGING_IN.lock().unwrap();
    if busy.is_some() {
        return Err("이미 로그인하는 중이에요".into());
    }
    let mut cmd = gh_cmd(bin, path);
    cmd.args(["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https", "--skip-ssh-key"]);
    if let Some(dir) = config {
        cmd.env("GH_CONFIG_DIR", dir);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("gh를 켜지 못했어요: {e}"))?;
    *busy = Some(child.id());
    LOGIN_CANCELLED.store(false, Ordering::SeqCst);
    drop(busy);
    let out = drain(child.stdout.take());
    let mut err = child.stderr.take().ok_or("gh 출력을 못 읽었어요")?;
    let (mut code, mut url, mut user) = (None, None, None);
    let (mut text, mut line, mut told) = (String::new(), Vec::new(), false);
    let mut buf = [0u8; 1024];
    loop {
        let n = err.read(&mut buf).unwrap_or(0);
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b != b'\n' {
                line.push(b);
                continue;
            }
            let l = String::from_utf8_lossy(&line).into_owned();
            line.clear();
            login_line(&l, &mut code, &mut url, &mut user);
            text.push_str(&l);
            text.push('\n');
            if !told {
                if let (Some(c), Some(u)) = (&code, &url) {
                    on(LoginCode { code: c.clone(), url: u.clone() });
                    told = true;
                }
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string());
    *LOGGING_IN.lock().unwrap() = None;
    let cancelled = LOGIN_CANCELLED.swap(false, Ordering::SeqCst);
    let _ = out.join();
    if cancelled {
        return Err("그만뒀어요".into());
    }
    match status? {
        s if s.success() => Ok(user.unwrap_or_default()),
        _ => {
            let low = text.to_lowercase();
            Err(if low.contains("expired") {
                "코드 시간이 지났어요. 다시 눌러 주세요".into()
            } else if low.contains("denied") {
                "브라우저에서 거절했어요".into()
            } else {
                text.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("로그인하지 못했어요").to_string()
            })
        }
    }
}

/// 로그인 기다리기를 그만둔다
pub fn cancel_login() {
    if let Some(pid) = *LOGGING_IN.lock().unwrap() {
        LOGIN_CANCELLED.store(true, Ordering::SeqCst);
        unsafe { libc::kill(pid as i32, libc::SIGTERM) };
    }
}

/// 이름에 쓸 수 있는 글자 (GitHub 사용자·저장소 이름)
fn plain(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// 넣은 글자를 받을 주소로 바꾼다. GitHub 주소(뒤에 /tree/… 같은 것이 붙어도), git@…:…, ssh://…, 다른 곳의 …​.git 주소,
/// owner/이름을 알아본다. 모르면 None
pub fn target(input: &str) -> Option<Target> {
    let s = input.trim().trim_end_matches('/');
    if s.is_empty() || s.contains(char::is_whitespace) {
        return None;
    }
    let name_of = |path: &str| -> Option<String> {
        let last = path.trim_end_matches('/').rsplit(['/', ':']).next()?;
        let name = last.strip_suffix(".git").unwrap_or(last);
        plain(name).then(|| name.to_string())
    };
    // GitHub 웹 주소: 앞의 owner/이름만 쓴다
    for host in ["https://github.com/", "http://github.com/", "https://www.github.com/", "github.com/"] {
        if let Some(rest) = s.strip_prefix(host) {
            let mut parts = rest.split('/');
            let (owner, repo) = (parts.next()?, parts.next()?);
            let repo = repo.strip_suffix(".git").unwrap_or(repo);
            return (plain(owner) && plain(repo)).then(|| Target { url: format!("https://github.com/{owner}/{repo}.git"), name: repo.into() });
        }
    }
    if s.starts_with("https://") || s.starts_with("http://") || s.starts_with("ssh://") || s.starts_with("git://") {
        let after = s.split_once("://")?.1;
        let (_, path) = after.split_once('/')?;
        return Some(Target { url: s.into(), name: name_of(path)? });
    }
    // git@github.com:owner/이름(.git)
    if let Some((user_host, path)) = s.split_once(':') {
        if user_host.contains('@') && !path.is_empty() {
            return Some(Target { url: s.into(), name: name_of(path)? });
        }
        return None;
    }
    // owner/이름
    let (owner, repo) = s.split_once('/')?;
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    (plain(owner) && plain(repo) && !owner.starts_with('.')).then(|| Target { url: format!("https://github.com/{owner}/{repo}.git"), name: repo.into() })
}

/// 같은 저장소를 가리키는 주소인지 (https·ssh, .git 유무, 대소문자를 가리지 않는다)
fn same_repo(a: &str, b: &str) -> bool {
    let key = |u: &str| {
        let u = u.trim().trim_end_matches('/').to_lowercase();
        let u = u.strip_suffix(".git").unwrap_or(&u).to_string();
        let path = u.split_once("://").map(|(_, r)| r.to_string()).unwrap_or_else(|| u.replacen(':', "/", 1));
        // user@host/owner/repo → host/owner/repo
        path.rsplit_once('@').map(|(_, r)| r.to_string()).unwrap_or(path)
    };
    key(a) == key(b)
}

/// git clone의 진행 줄을 화면 말로 바꾼다
pub fn progress(line: &str) -> Option<Progress> {
    let line = line.trim().trim_start_matches("remote:").trim();
    let pct = || {
        let at = line.find('%')?;
        let digits: String = line[..at].chars().rev().take_while(char::is_ascii_digit).collect();
        digits.chars().rev().collect::<String>().parse::<u8>().ok()
    };
    let label = if line.starts_with("Cloning into") {
        "받기 시작하는 중"
    } else if line.starts_with("Enumerating objects") || line.starts_with("Counting objects") || line.starts_with("Compressing objects") {
        "GitHub이 준비하는 중"
    } else if line.starts_with("Receiving objects") {
        "받는 중"
    } else if line.starts_with("Resolving deltas") {
        "정리하는 중"
    } else if line.starts_with("Updating files") || line.starts_with("Checking out files") {
        "파일 쓰는 중"
    } else {
        return None;
    };
    Some(Progress { label: label.into(), pct: pct() })
}

/// git이 남긴 실패를 화면 말로 (모르는 것은 마지막 줄 그대로)
fn failure(text: &str) -> String {
    let low = text.to_lowercase();
    if low.contains("repository not found") || (low.contains("not found") && low.contains("repository")) {
        "저장소를 찾지 못했어요. 주소가 맞는지, 이 계정에 권한이 있는지 확인해 주세요".into()
    } else if low.contains("could not read username") || low.contains("authentication failed") || low.contains("terminal prompts disabled") {
        "GitHub 로그인이 필요해요. 터미널에서 gh auth login 하고 다시 해 주세요".into()
    } else if low.contains("permission denied (publickey)") || low.contains("host key verification failed") {
        "SSH 열쇠로 들어가지 못했어요. https 주소(https://github.com/…)로 받아 보세요".into()
    } else if low.contains("could not resolve host") {
        "GitHub에 닿지 못했어요. 네트워크를 확인해 주세요".into()
    } else {
        let last = text.lines().map(str::trim).filter(|l| !l.is_empty() && progress(l).is_none()).last();
        last.map(|l| l.trim_start_matches("fatal: ").to_string()).unwrap_or_else(|| "받지 못했어요".into())
    }
}

/// 지금 받는 git의 pid (한 번에 하나)
static CLONING: Mutex<Option<u32>> = Mutex::new(None);
/// 그만두기를 눌렀다
static CANCELLED: AtomicBool = AtomicBool::new(false);

/// 받기를 그만둔다 (git을 멈추면 받던 쪽에서 폴더를 지우고 끝난다)
pub fn cancel() {
    if let Some(pid) = *CLONING.lock().unwrap() {
        CANCELLED.store(true, Ordering::SeqCst);
        unsafe { libc::kill(pid as i32, libc::SIGTERM) };
    }
}

/// 받을 폴더의 부모가 없으면 홈의 dev, 그것도 없으면 홈
pub fn parent_or_default(parent: Option<String>) -> PathBuf {
    if let Some(p) = parent.filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
    let dev = home.join("dev");
    if dev.is_dir() { dev } else { home }
}

/// `input`(목록의 주소, 직접 넣은 주소·owner/이름)을 `parent` 아래 저장소 이름 폴더로 받는다.
/// 그 자리에 같은 저장소가 이미 있으면 받지 않고 그 폴더를 돌려준다. `on`에 진행 단계를 알린다.
pub fn clone(input: &str, parent: &Path, on: impl Fn(Progress)) -> Result<Cloned, String> {
    let t = target(input).ok_or("주소를 알아보지 못했어요. https://github.com/owner/이름 이나 owner/이름 으로 넣어 주세요")?;
    if !parent.is_dir() {
        return Err(format!("받을 곳 {}이 없어요", parent.display()));
    }
    let dest = parent.join(&t.name);
    if dest.exists() {
        let origin = Command::new("git")
            .args(["-C"])
            .arg(&dest)
            .args(["config", "--get", "remote.origin.url"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
        return match origin {
            Some(o) if same_repo(&o, &t.url) => Ok(Cloned { root: dest.to_string_lossy().into_owned(), existed: true }),
            _ => Err(format!("{}에 이미 {} 폴더가 있어요. 받을 곳을 바꿔 주세요", parent.display(), t.name)),
        };
    }

    let mut cmd = Command::new("git");
    cmd.args(["-c", "color.ui=false"]);
    // 열쇠고리에 GitHub 로그인이 없어도 gh가 로그인돼 있으면 그걸로 (gh auth setup-git과 같은 설정을 이번 한 번만)
    if let Some((bin, _)) = gh() {
        if t.url.starts_with("https://github.com/") {
            cmd.args(["-c", &format!("credential.https://github.com.helper=!'{bin}' auth git-credential")]);
        }
    }
    cmd.args(["clone", "--progress", "--"]).arg(&t.url).arg(&dest);
    cmd.env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", "never");
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        // 처음 보는 호스트를 묻거나 열쇠 암호를 기다리며 멈추지 않게
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    {
        let mut busy = CLONING.lock().unwrap();
        if busy.is_some() {
            return Err("다른 저장소를 받는 중이에요".into());
        }
        let child = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn();
        let mut child = child.map_err(|e| format!("git을 실행하지 못했어요: {e}"))?;
        *busy = Some(child.id());
        CANCELLED.store(false, Ordering::SeqCst);
        drop(busy);
        let result = follow(&mut child, &on);
        *CLONING.lock().unwrap() = None;
        let cancelled = CANCELLED.swap(false, Ordering::SeqCst);
        match result {
            Ok(()) if !cancelled => Ok(Cloned { root: dest.to_string_lossy().into_owned(), existed: false }),
            other => {
                // 받다 만 폴더 (없던 자리였다)
                if dest.exists() {
                    let _ = std::fs::remove_dir_all(&dest);
                }
                Err(if cancelled { "그만뒀어요".into() } else { other.err().unwrap_or_default() })
            }
        }
    }
}

/// git clone이 끝날 때까지 진행 줄(\r로 덮어 쓴다)을 읽어 알린다. 같은 단계·같은 %는 한 번만
fn follow(child: &mut std::process::Child, on: &impl Fn(Progress)) -> Result<(), String> {
    let mut err = child.stderr.take().ok_or("git 출력을 못 읽었어요")?;
    let mut text = String::new();
    let mut line = Vec::new();
    let mut last: Option<Progress> = None;
    let mut buf = [0u8; 4096];
    loop {
        let n = err.read(&mut buf).unwrap_or(0);
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if b != b'\r' && b != b'\n' {
                line.push(b);
                continue;
            }
            let l = String::from_utf8_lossy(&line).into_owned();
            line.clear();
            if let Some(p) = progress(&l) {
                if last.as_ref() != Some(&p) {
                    on(p.clone());
                    last = Some(p);
                }
            } else if !l.trim().is_empty() {
                text.push_str(&l);
                text.push('\n');
            }
        }
    }
    text.push_str(&String::from_utf8_lossy(&line));
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() { Ok(()) } else { Err(failure(&text)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 받기는 한 번에 하나라 진짜 받기 시험끼리는 차례로
    static REAL_CLONE: Mutex<()> = Mutex::new(());

    fn t(url: &str, name: &str) -> Option<Target> {
        Some(Target { url: url.into(), name: name.into() })
    }

    #[test]
    fn reads_what_people_paste() {
        let gh = "https://github.com/NeatKYU/ggl.git";
        assert_eq!(target("NeatKYU/ggl"), t(gh, "ggl"));
        assert_eq!(target("  https://github.com/NeatKYU/ggl  "), t(gh, "ggl"));
        assert_eq!(target("https://github.com/NeatKYU/ggl.git"), t(gh, "ggl"));
        assert_eq!(target("https://github.com/NeatKYU/ggl/tree/main/src"), t(gh, "ggl"));
        assert_eq!(target("github.com/NeatKYU/ggl/"), t(gh, "ggl"));
        assert_eq!(target("git@github.com:wegooli/freezz-igloo.git"), t("git@github.com:wegooli/freezz-igloo.git", "freezz-igloo"));
        assert_eq!(target("ssh://git@host.xz:22/team/app.git"), t("ssh://git@host.xz:22/team/app.git", "app"));
        assert_eq!(target("https://gitlab.com/group/sub/proj.git"), t("https://gitlab.com/group/sub/proj.git", "proj"));
    }

    #[test]
    fn refuses_what_is_not_a_repo() {
        for s in ["", "ggl", "hello world/x", "../etc", "a/..", "a/b/c", "https://github.com/NeatKYU", "C:stuff", "./x"] {
            assert_eq!(target(s), None, "{s}");
        }
    }

    #[test]
    fn knows_the_same_repo_in_other_spellings() {
        assert!(same_repo("https://github.com/NeatKYU/ggl.git", "git@github.com:neatkyu/ggl"));
        assert!(same_repo("https://github.com/NeatKYU/ggl", "ssh://git@github.com/NeatKYU/ggl.git"));
        assert!(!same_repo("https://github.com/NeatKYU/ggl.git", "https://github.com/NeatKYU/other.git"));
    }

    #[test]
    fn turns_git_progress_into_words() {
        assert_eq!(progress("Receiving objects:  45% (1234/2742), 1.20 MiB | 2.31 MiB/s"), Some(Progress { label: "받는 중".into(), pct: Some(45) }));
        assert_eq!(progress("remote: Compressing objects: 100% (80/80), done."), Some(Progress { label: "GitHub이 준비하는 중".into(), pct: Some(100) }));
        assert_eq!(progress("Cloning into '/tmp/x'..."), Some(Progress { label: "받기 시작하는 중".into(), pct: None }));
        assert_eq!(progress("warning: redirecting to https://github.com/a/b.git/"), None);
    }

    #[test]
    fn explains_failures() {
        assert!(failure("Cloning into 'x'...\nremote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found").starts_with("저장소를 찾지"));
        assert!(failure("fatal: could not read Username for 'https://github.com': terminal prompts disabled").contains("gh auth login"));
        assert_eq!(failure("fatal: something odd"), "something odd");
    }

    #[test]
    fn reads_gh_accounts() {
        let two = r#"{"hosts":{"github.com":[{"state":"success","active":true,"host":"github.com","login":"NeatKYU","tokenSource":"keyring","scopes":"gist, read:org, repo, workflow","gitProtocol":"https"},{"state":"error","active":false,"host":"github.com","login":"work-kyu","tokenSource":"keyring","scopes":"","gitProtocol":"https"}]}}"#;
        let a = parse_accounts(two);
        assert_eq!(a.len(), 2);
        assert_eq!(a[0], Account { user: "NeatKYU".into(), active: true, ok: true, scopes: vec!["gist".into(), "read:org".into(), "repo".into(), "workflow".into()] });
        assert!(!a[1].active && !a[1].ok && a[1].scopes.is_empty());
        assert!(parse_accounts(r#"{"hosts":{}}"#).is_empty());
        assert!(parse_accounts("not json").is_empty());
    }

    #[test]
    fn reads_the_login_lines() {
        let (mut code, mut url, mut user) = (None, None, None);
        for l in [
            "! First copy your one-time code: DF8D-979E",
            "Open this URL to continue in your web browser: https://github.com/login/device",
            "✓ Authentication complete.",
            "✓ Logged in as NeatKYU",
        ] {
            login_line(l, &mut code, &mut url, &mut user);
        }
        assert_eq!(code.as_deref(), Some("DF8D-979E"));
        assert_eq!(url.as_deref(), Some("https://github.com/login/device"));
        assert_eq!(user.as_deref(), Some("NeatKYU"));
    }

    /// 진짜 gh로 로그인을 시작해 코드가 오는지만 보고 그만둔다 (승인하지 않으니 아무것도 안 바뀐다. 따로 둔 GH_CONFIG_DIR에서)
    #[test]
    #[ignore]
    fn starts_a_real_login_and_cancels() {
        let dir = std::env::temp_dir().join(format!("skein-gh-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let got = Mutex::new(None);
        let started = Instant::now();
        let err = login_in(Some(&dir), |c| {
            *got.lock().unwrap() = Some(c);
            cancel_login();
        })
        .unwrap_err();
        println!("{:?} 뒤 {err}, 코드 {:?}", started.elapsed(), got.lock().unwrap());
        assert_eq!(err, "그만뒀어요");
        assert!(got.lock().unwrap().as_ref().is_some_and(|c| c.url.starts_with("https://github.com/") && c.code.len() >= 8));
        assert!(LOGGING_IN.lock().unwrap().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 이 맥의 진짜 gh 상태 (읽기만)
    #[test]
    #[ignore]
    fn reads_the_real_status() {
        println!("{:?}", status());
    }

    /// 이 맥의 진짜 저장소를 진짜로 받아 본다 (네트워크): 진행이 오고, 다시 받으면 이미 있다고, 그만두면 폴더가 없다
    #[test]
    #[ignore]
    fn clones_a_real_repo() {
        let _turn = REAL_CLONE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("skein-clone-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let url = std::env::var("GGL_CLONE_URL").unwrap_or_else(|_| "octocat/Hello-World".into());
        let seen = Mutex::new(Vec::new());
        let got = clone(&url, &dir, |p| seen.lock().unwrap().push(p)).unwrap();
        assert!(!got.existed && Path::new(&got.root).join(".git").is_dir(), "{got:?}");
        assert!(!seen.lock().unwrap().is_empty());
        println!("진행: {:?}", seen.lock().unwrap());
        assert!(clone(&url, &dir, |_| {}).unwrap().existed);
        assert!(clone("octocat/Spoon-Knife-nope-404", &dir, |_| {}).unwrap_err().starts_with("저장소를 찾지"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 큰 저장소를 받다가 그만두면 "그만뒀어요"와 함께 반쯤 받은 폴더가 없어진다 (네트워크, GGL_CLONE_BIG로 바꿀 수 있다)
    #[test]
    #[ignore]
    fn cancels_a_real_clone() {
        let _turn = REAL_CLONE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("skein-cancel-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let url = std::env::var("GGL_CLONE_BIG").unwrap_or_else(|_| "torvalds/linux".into());
        let name = target(&url).unwrap().name;
        let asked = AtomicBool::new(false);
        let started = Instant::now();
        let err = clone(&url, &dir, |p| {
            // 받기 시작하면 그만둔다 (따로 부르는 것처럼 바로 돌아온다)
            if p.label == "받는 중" && !asked.swap(true, Ordering::SeqCst) {
                cancel();
            }
        })
        .unwrap_err();
        println!("{:?} 뒤에 {err}", started.elapsed());
        assert_eq!(err, "그만뒀어요");
        assert!(!dir.join(&name).exists(), "반쯤 받은 폴더가 남았다");
        assert!(CLONING.lock().unwrap().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 목록을 진짜로 읽어 본다 (gh 로그인 필요)
    #[test]
    #[ignore]
    fn lists_real_repos() {
        let r = repos();
        println!("{}개, 문제 {:?}, 처음 {:?}", r.repos.len(), r.problem, r.repos.first());
        assert!(r.problem.is_none());
    }
}
