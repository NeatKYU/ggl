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
