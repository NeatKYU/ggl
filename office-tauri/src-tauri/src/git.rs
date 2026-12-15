//! 저장소 읽기: 바뀐 파일, 커밋 그래프, 커밋 하나의 내용. 파일 내용은 편집기(files.rs)가 연다.
//! 화면이 부를 때만 git을 돌린다. 가만히 있을 때는 아무것도 하지 않는다.
use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Output};

use serde::Serialize;

use crate::graph::{self, OFFSCREEN};

const MAX_FILES: usize = 300;
/// 줄 수를 세는 새 파일의 최대 크기
const MAX_COUNT: u64 = 1024 * 1024;

#[derive(Serialize, Clone, Debug, Default)]
pub struct Project {
    pub root: String,
    pub branch: String,
    /// 올리지 않은 커밋 수 (upstream이 없으면 없음)
    pub ahead: Option<u32>,
    /// 받지 않은 커밋 수
    pub behind: Option<u32>,
    pub files: Vec<Changed>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Changed {
    pub path: String,
    /// M 고침 · A 새로 넣음 · D 지움 · R 이름 바꿈 · ? 아직 git에 없음
    pub status: String,
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub untracked: bool,
    /// 이름이 바뀐 파일의 옛 경로 (비교할 때 옛 내용을 거기서 읽는다)
    pub old_path: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Ref {
    pub name: String,
    /// head(지금 브랜치) | branch | remote | tag
    pub kind: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Row {
    /// 커밋 안 한 변경 줄은 비어 있다
    pub sha: String,
    pub short: String,
    pub subject: String,
    pub author: String,
    /// 유닉스 초
    pub time: i64,
    pub refs: Vec<Ref>,
    pub merge: bool,
    pub lane: usize,
    pub color: usize,
    /// 이 줄에서 다음 줄로 내려가는 선: [시작 레인, 끝 레인, 색, 점선이면 1]
    pub edges: Vec<[usize; 4]>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Graph {
    pub root: String,
    pub branch: String,
    pub rows: Vec<Row>,
    /// 가장 넓을 때의 레인 수
    pub lanes: usize,
    /// 더 오래된 커밋이 있는데 잘랐다
    pub more: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CommitInfo {
    pub sha: String,
    pub short: String,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub email: String,
    pub time: i64,
    /// 부모 커밋 번호 (첫 부모가 먼저)
    pub parents: Vec<String>,
    /// 첫 부모와 비교한 바뀐 파일
    pub files: Vec<Changed>,
}

fn run(dir: &str, args: &[&str]) -> Result<Output, String> {
    Command::new("git").arg("-C").arg(dir).args(args).output().map_err(|e| format!("git을 실행하지 못했어요: {e}"))
}

pub(crate) fn git(dir: &str, args: &[&str]) -> Result<String, String> {
    let out = run(dir, args)?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn toplevel(cwd: &str) -> Result<String, String> {
    let root = git(cwd, &["rev-parse", "--show-toplevel"]).map_err(|_| "git 저장소가 아니에요".to_string())?;
    Ok(root.trim().to_string())
}

fn current_branch(root: &str) -> String {
    git(root, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_default().trim().to_string()
}

pub fn project(cwd: &str) -> Result<Project, String> {
    let root = toplevel(cwd)?;
    let branch = current_branch(&root);
    let (behind, ahead) = match git(&root, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]) {
        Ok(text) => {
            let mut n = text.split_whitespace().map(|x| x.parse::<u32>().ok());
            (n.next().flatten(), n.next().flatten())
        }
        Err(_) => (None, None),
    };
    let files = working_changes(&root)?;
    Ok(Project { root, branch, ahead, behind, files })
}

fn working_changes(root: &str) -> Result<Vec<Changed>, String> {
    let status = git(root, &["status", "--porcelain=v1", "-z", "--untracked-files=all"])?;
    let numstat = git(root, &["diff", "HEAD", "--numstat", "-z"]).unwrap_or_default();
    let mut files = changed_files(&status, &numstat);
    for f in files.iter_mut().filter(|f| f.untracked) {
        f.added = count_lines(&Path::new(root).join(&f.path));
    }
    Ok(files)
}

/// 모든 브랜치의 커밋을 위상 순서로 `limit`개까지. 커밋 안 한 변경이 있으면 맨 위에 점선 줄을 하나 둔다.
pub fn graph(cwd: &str, limit: usize) -> Result<Graph, String> {
    let root = toplevel(cwd)?;
    let branch = current_branch(&root);
    let remotes: Vec<String> = git(&root, &["remote"]).unwrap_or_default().lines().map(str::to_string).collect();
    let n = (limit + 1).to_string();
    let format = "--format=%H%x1f%P%x1f%h%x1f%s%x1f%an%x1f%ct%x1f%D%x1e";
    // 커밋이 하나도 없는 저장소는 git log가 실패한다: 빈 그래프
    let text = git(&root, &["log", "--exclude=refs/stash", "--all", "--topo-order", "-n", &n, format]).unwrap_or_default();
    let mut commits = parse_graph_log(&text, &remotes);
    let more = commits.len() > limit;
    commits.truncate(limit);

    let head = git(&root, &["rev-parse", "HEAD"]).ok().map(|h| h.trim().to_string());
    let changes = if head.is_some() { working_changes(&root).map(|f| f.len()).unwrap_or(0) } else { 0 };
    let top = usize::from(changes > 0);
    let index: HashMap<&str, usize> = commits.iter().enumerate().map(|(i, c)| (c.sha.as_str(), i + top)).collect();
    let mut parents: Vec<Vec<usize>> = Vec::with_capacity(commits.len() + top);
    if top == 1 {
        let at = head.as_deref().and_then(|h| index.get(h)).copied().unwrap_or(OFFSCREEN);
        parents.push(vec![at]);
    }
    for c in &commits {
        parents.push(c.parents.iter().map(|p| index.get(p.as_str()).copied().unwrap_or(OFFSCREEN)).collect());
    }
    let layout = graph::layout(&parents, top == 1);

    let mut rows = Vec::with_capacity(parents.len());
    if top == 1 {
        rows.push(Row {
            sha: String::new(),
            short: String::new(),
            subject: format!("커밋 안 한 변경 {changes}개"),
            author: String::new(),
            time: 0,
            refs: Vec::new(),
            merge: false,
            lane: 0,
            color: 0,
            edges: Vec::new(),
        });
    }
    rows.extend(commits.into_iter().map(|c| Row {
        merge: c.parents.len() > 1,
        sha: c.sha,
        short: c.short,
        subject: c.subject,
        author: c.author,
        time: c.time,
        refs: c.refs,
        lane: 0,
        color: 0,
        edges: Vec::new(),
    }));
    for (i, row) in rows.iter_mut().enumerate() {
        row.lane = layout.nodes[i].lane;
        row.color = layout.nodes[i].color;
        row.edges = layout.edges[i].iter().map(|e| [e.from, e.to, e.color, usize::from(e.dashed)]).collect();
    }
    Ok(Graph { root, branch, rows, lanes: layout.lanes, more })
}

/// 저장소 안의 상대 경로만 (깃 명령에 넘기기 전에)
fn plain_path(p: &str) -> bool {
    !p.is_empty() && !p.starts_with('/') && !p.starts_with('-') && !p.split('/').any(|s| s == ".." || s == ".git")
}

/// 고른 파일의 커밋 안 한 변경을 버린다 (HEAD로 되돌린다, 2026-12-15 깃 그래프의 파일 되돌리기).
/// 새 파일(아직 git에 없거나 막 넣은 것)은 지우지 않고 휴지통으로. 상태는 화면이 준 것을 믿지 않고 지금 다시 읽는다. 되돌린 파일 수
pub fn discard(dir: &str, paths: &[String]) -> Result<usize, String> {
    if let Some(p) = paths.iter().find(|p| !plain_path(p)) {
        return Err(format!("이상한 경로예요: {p}"));
    }
    let now = working_changes(dir)?;
    let mut restore: Vec<String> = Vec::new();
    let mut unstage: Vec<String> = Vec::new();
    let mut trash: Vec<String> = Vec::new();
    let mut n = 0;
    for p in paths {
        let Some(f) = now.iter().find(|f| &f.path == p) else { continue };
        n += 1;
        if f.untracked {
            trash.push(f.path.clone());
            continue;
        }
        match f.status.as_str() {
            // HEAD에 없는 파일: 스테이지에서 빼고 휴지통으로
            "A" => {
                unstage.push(f.path.clone());
                trash.push(f.path.clone());
            }
            // 이름 바꿈: 새 이름은 위처럼, 옛 이름은 HEAD에서 되살린다
            "R" => {
                unstage.push(f.path.clone());
                trash.push(f.path.clone());
                restore.extend(f.old_path.clone());
            }
            _ => restore.push(f.path.clone()),
        }
    }
    let with = |head: &[&str], list: &[String]| -> Result<(), String> {
        if list.is_empty() {
            return Ok(());
        }
        let mut a: Vec<&str> = head.to_vec();
        a.extend(list.iter().map(String::as_str));
        git(dir, &a).map(|_| ())
    };
    with(&["rm", "--cached", "-q", "--ignore-unmatch", "--"], &unstage)?;
    let trash: Vec<String> = trash.into_iter().filter(|p| Path::new(dir).join(p).symlink_metadata().is_ok()).collect();
    if !trash.is_empty() {
        crate::files::trash(dir, &trash)?;
    }
    with(&["restore", "--source=HEAD", "--staged", "--worktree", "--"], &restore)?;
    Ok(n)
}

struct LogEntry {
    sha: String,
    parents: Vec<String>,
    short: String,
    subject: String,
    author: String,
    time: i64,
    refs: Vec<Ref>,
}

fn parse_graph_log(text: &str, remotes: &[String]) -> Vec<LogEntry> {
    text.split('\x1e')
        .filter_map(|record| {
            let mut f = record.trim_start_matches('\n').split('\x1f');
            let sha = f.next().filter(|s| !s.is_empty())?.to_string();
            let parents = f.next()?.split_whitespace().map(str::to_string).collect();
            let short = f.next()?.to_string();
            let subject = f.next()?.to_string();
            let author = f.next()?.to_string();
            let time = f.next()?.parse().unwrap_or(0);
            let refs = parse_refs(f.next().unwrap_or_default(), remotes);
            Some(LogEntry { sha, parents, short, subject, author, time, refs })
        })
        .collect()
}

/// `%D`: `HEAD -> main, origin/main, tag: v1, origin/HEAD`
fn parse_refs(text: &str, remotes: &[String]) -> Vec<Ref> {
    let mut refs = Vec::new();
    for r in text.split(", ").map(str::trim).filter(|r| !r.is_empty()) {
        let (name, kind) = if let Some(b) = r.strip_prefix("HEAD -> ") {
            (b, "head")
        } else if r == "HEAD" {
            ("HEAD", "head")
        } else if let Some(t) = r.strip_prefix("tag: ") {
            (t, "tag")
        } else if r.ends_with("/HEAD") {
            continue;
        } else if remotes.iter().any(|m| r.starts_with(&format!("{m}/"))) {
            (r, "remote")
        } else {
            (r, "branch")
        };
        refs.push(Ref { name: name.to_string(), kind: kind.to_string() });
    }
    refs
}

/// 커밋 하나: 메시지 전체와, 첫 부모와 비교해서 바뀐 파일 (첫 커밋은 빈 저장소와 비교)
pub fn commit(cwd: &str, sha: &str) -> Result<CommitInfo, String> {
    if sha.len() < 4 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("커밋 번호가 이상해요".into());
    }
    let root = toplevel(cwd)?;
    let text = git(&root, &["show", "-s", "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ct%x1f%P%x1f%s%x1f%b", sha])?;
    let f: Vec<&str> = text.splitn(8, '\x1f').collect();
    if f.len() < 8 {
        return Err("커밋을 읽지 못했어요".into());
    }
    let parents: Vec<String> = f[5].split_whitespace().map(str::to_string).collect();
    let (names, numstat) = match parents.first() {
        Some(p) => (
            git(&root, &["diff", "-M", "-z", "--name-status", p, sha])?,
            git(&root, &["diff", "-M", "-z", "--numstat", p, sha]).unwrap_or_default(),
        ),
        None => {
            let tree = ["diff-tree", "--root", "--no-commit-id", "-r", "-M", "-z"];
            (
                git(&root, &[&tree[..], &["--name-status", sha][..]].concat())?,
                git(&root, &[&tree[..], &["--numstat", sha][..]].concat()).unwrap_or_default(),
            )
        }
    };
    Ok(CommitInfo {
        sha: f[0].to_string(),
        short: f[1].to_string(),
        author: f[2].to_string(),
        email: f[3].to_string(),
        time: f[4].parse().unwrap_or(0),
        parents,
        subject: f[6].to_string(),
        body: f[7].trim().to_string(),
        files: name_status(&names, &numstat),
    })
}

/// `--numstat -z`: 파일마다 (더한 줄, 지운 줄). 이름이 바뀐 파일은 새 경로로.
fn numstat_counts(numstat: &str) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut counts = HashMap::new();
    let mut parts = numstat.split('\0');
    while let Some(entry) = parts.next() {
        let mut cols = entry.splitn(3, '\t');
        let (Some(a), Some(r), Some(path)) = (cols.next(), cols.next(), cols.next()) else { continue };
        // 이름이 바뀐 파일은 경로 칸이 비고, 옛 경로와 새 경로가 뒤따른다
        let path = if path.is_empty() {
            parts.next();
            parts.next().unwrap_or_default()
        } else {
            path
        };
        counts.insert(path.to_string(), (a.parse::<u32>().ok(), r.parse::<u32>().ok()));
    }
    counts
}

/// `git status --porcelain=v1 -z`와 `git diff HEAD --numstat -z`를 합친다.
fn changed_files(status: &str, numstat: &str) -> Vec<Changed> {
    let counts = numstat_counts(numstat);
    let mut files = Vec::new();
    let mut parts = status.split('\0');
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let (xy, path) = (&entry[..2], &entry[3..]);
        // 이름이 바뀌면 새 경로 다음에 옛 경로가 온다
        let old_path = if xy.contains('R') || xy.contains('C') { parts.next().map(str::to_string) } else { None };
        let untracked = xy == "??";
        let status = if untracked { "?".to_string() } else { xy.trim().chars().next().unwrap_or('M').to_string() };
        let (added, removed) = counts.get(path).copied().unwrap_or((None, None));
        files.push(Changed { path: path.to_string(), status, added, removed, untracked, old_path });
        if files.len() == MAX_FILES {
            break;
        }
    }
    files
}

/// `--name-status -z`: `M\0경로\0R087\0옛 경로\0새 경로\0`
fn name_status(names: &str, numstat: &str) -> Vec<Changed> {
    let counts = numstat_counts(numstat);
    let mut files = Vec::new();
    let mut parts = names.split('\0');
    while let Some(code) = parts.next() {
        let Some(status) = code.chars().next() else { continue };
        // 이름이 바뀌면 옛 경로가 먼저, 새 경로가 다음에 온다
        let old_path = if matches!(status, 'R' | 'C') { parts.next().map(str::to_string) } else { None };
        let Some(path) = parts.next() else { break };
        let (added, removed) = counts.get(path).copied().unwrap_or((None, None));
        files.push(Changed { path: path.to_string(), status: status.to_string(), added, removed, untracked: false, old_path });
        if files.len() == MAX_FILES {
            break;
        }
    }
    files
}

fn count_lines(path: &Path) -> Option<u32> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_COUNT {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    let lines = bytes.iter().filter(|b| **b == b'\n').count() + usize::from(!bytes.ends_with(b"\n") && !bytes.is_empty());
    Some(lines as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_status_and_line_counts() {
        let status = " M src/App.tsx\0?? src/git.rs\0R  new.rs\0old.rs\0D  gone.txt\0";
        let numstat = concat!("12\t3\tsrc/App.tsx\0", "4\t1\t\0old.rs\0new.rs\0", "-\t-\tlogo.png\0");
        let files = changed_files(status, numstat);
        let short: Vec<_> = files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.added, f.removed)).collect();
        assert_eq!(
            short,
            [
                ("src/App.tsx", "M", Some(12), Some(3)),
                ("src/git.rs", "?", None, None),
                ("new.rs", "R", Some(4), Some(1)),
                ("gone.txt", "D", None, None),
            ]
        );
        assert!(files[1].untracked);
        assert_eq!(files[2].old_path.as_deref(), Some("old.rs"));
        assert_eq!(files[0].old_path, None);
    }

    #[test]
    fn reads_name_status_with_renames() {
        let names = "M\0a.rs\0R087\0old.rs\0new.rs\0A\0b.rs\0";
        let numstat = concat!("2\t1\ta.rs\0", "4\t1\t\0old.rs\0new.rs\0", "9\t0\tb.rs\0");
        let files = name_status(names, numstat);
        let short: Vec<_> = files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.added)).collect();
        assert_eq!(short, [("a.rs", "M", Some(2)), ("new.rs", "R", Some(4)), ("b.rs", "A", Some(9))]);
        assert_eq!(files[1].old_path.as_deref(), Some("old.rs"));
    }

    #[test]
    fn tells_branches_remotes_and_tags_apart() {
        let remotes = ["origin".to_string()];
        let refs = parse_refs("HEAD -> feat/x, origin/feat/x, tag: v1, origin/HEAD, main", &remotes);
        let short: Vec<_> = refs.iter().map(|r| (r.name.as_str(), r.kind.as_str())).collect();
        assert_eq!(short, [("feat/x", "head"), ("origin/feat/x", "remote"), ("v1", "tag"), ("main", "branch")]);
    }

    #[test]
    fn lays_out_this_repository() {
        let g = graph(env!("CARGO_MANIFEST_DIR"), 50).unwrap();
        assert!(g.root.ends_with("skein"));
        let commits: Vec<_> = g.rows.iter().filter(|r| !r.sha.is_empty()).collect();
        assert!(!commits.is_empty());
        assert!(g.lanes >= 1);
        let first = commits.last().unwrap();
        let info = commit(env!("CARGO_MANIFEST_DIR"), &first.sha).unwrap();
        assert_eq!(info.subject, first.subject);
    }

    fn temp_repo(name: &str) -> (std::path::PathBuf, impl Fn(&[&str]) -> String) {
        let dir = std::env::temp_dir().join(format!("skein-git-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.clone();
        let g = move |a: &[&str]| {
            let out = Command::new("git").arg("-C").arg(&d).args(a).output().unwrap();
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        g(&["init", "-q", "-b", "main"]);
        g(&["config", "user.email", "t@t"]);
        g(&["config", "user.name", "t"]);
        (dir, g)
    }

    /// 버리기: 고친 것·지운 것은 HEAD로 (새 파일은 휴지통이라 여기서는 안 본다), 이상한 경로는 거절
    #[test]
    fn discards_tracked_changes() {
        let (dir, g) = temp_repo("discard");
        let w = |p: &str, t: &str| std::fs::write(dir.join(p), t).unwrap();
        for p in ["a", "b", "c", "keep"] {
            w(p, p);
        }
        g(&["add", "."]);
        g(&["commit", "-qm", "init"]);
        w("a", "a2");
        w("keep", "k2");
        std::fs::remove_file(dir.join("b")).unwrap();
        let root = dir.to_string_lossy().to_string();
        let n = discard(&root, &["a".into(), "b".into(), "nothing".into()]).unwrap();
        assert_eq!(n, 2);
        assert_eq!(std::fs::read_to_string(dir.join("a")).unwrap(), "a");
        assert!(dir.join("b").exists());
        assert_eq!(g(&["status", "--porcelain"]).trim(), "M keep");
        assert!(discard(&root, &["../x".into()]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
