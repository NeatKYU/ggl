//! 편집기용 파일 목록, 읽기, 쓰기. 저장소(root) 안의 파일만 다룬다.
//! 에이전트가 같은 파일을 고치고 있을 수 있으니, 저장할 때 연 뒤로 디스크에서 바뀌었는지 먼저 본다.
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use serde::Serialize;

/// 이보다 큰 파일은 편집기로 열지 않는다
const MAX_OPEN: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Debug)]
pub struct Opened {
    pub text: String,
    /// 디스크에서 마지막으로 바뀐 시각 (밀리초). 저장할 때 그대로 돌려준다.
    pub mtime: u64,
    /// UTF-8이 아니어서 고치면 깨질 수 있는 파일
    pub readonly: bool,
}

/// `root` 안의 `path`만 허락한다
fn resolve(root: &str, path: &str) -> Result<PathBuf, String> {
    if path.is_empty() || path.starts_with('/') || path.split('/').any(|p| p == "..") {
        return Err("저장소 밖의 파일은 열지 않아요".into());
    }
    Ok(Path::new(root).join(path))
}

fn mtime_ms(path: &Path) -> Result<u64, String> {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).map_err(|e| e.to_string())?;
    Ok(modified.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))
}

/// git이 아는 파일과 아직 git에 없지만 무시하지 않는 파일 (.gitignore에 걸린 것은 뺀다).
/// git 저장소가 아닌 프로젝트(노트 폴더, 옵시디언 볼트)는 폴더를 직접 훑는다 (`walk`).
pub fn list(root: &str) -> Result<Vec<String>, String> {
    if toplevel(root).is_none() {
        return walk(root);
    }
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["ls-files", "-co", "--exclude-standard", "-z"])
        .output()
        .map_err(|e| format!("git을 실행하지 못했어요: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let mut files: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .split('\0')
        .filter(|p| !p.is_empty())
        .map(str::to_string)
        .collect();
    files.sort();
    files.dedup();
    Ok(files)
}

/// 노트 폴더를 훑을 때 이보다 많으면 멈춘다 (너무 큰 폴더를 골라도 앱이 멈추지 않게)
const MAX_WALK: usize = 50_000;

/// git 저장소가 아닌 폴더의 파일 목록 (2026-12-17 「옵시디언을 여기서 내가 편집」). 숨은 것(`.obsidian`·`.trash`·`.git`,
/// iCloud가 아직 안 받은 `.이름.icloud`)과 `node_modules`는 뺀다. 폴더로 가는 링크는 따라가지 않는다 (돌고 돌 수 있어서).
fn walk(root: &str) -> Result<Vec<String>, String> {
    let top = Path::new(root);
    if !top.is_dir() {
        return Err(format!("폴더가 없어요: {root}"));
    }
    let mut files = Vec::new();
    let mut dirs = vec![top.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                dirs.push(path);
            } else if kind.is_file() || (kind.is_symlink() && path.is_file()) {
                files.push(relative(root, &path));
                if files.len() >= MAX_WALK {
                    files.sort();
                    return Ok(files);
                }
            }
        }
    }
    files.sort();
    Ok(files)
}

/// 새 파일 · 새 폴더 (파일 트리 오른쪽 클릭 · 머리의 + , 2026-12-17). 이미 있으면 거절한다. 사이 폴더는 만든다
pub fn create(root: &str, path: &str, folder: bool) -> Result<(), String> {
    if path.split('/').any(|p| p.is_empty() || p == ".") || path.split('/').next() == Some(".git") {
        return Err(format!("{path}은(는) 만들 수 없어요"));
    }
    let full = resolve(root, path)?;
    if std::fs::symlink_metadata(&full).is_ok() {
        return Err(format!("이미 있어요: {path}"));
    }
    if folder {
        return std::fs::create_dir_all(&full).map_err(|e| format!("만들지 못했어요: {e}"));
    }
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("만들지 못했어요: {e}"))?;
    }
    // create_new: 고르는 사이에 누가 만들었어도 덮어쓰지 않는다
    std::fs::OpenOptions::new().write(true).create_new(true).open(&full).map_err(|e| format!("만들지 못했어요: {e}"))?;
    Ok(())
}

pub fn read(root: &str, path: &str) -> Result<Opened, String> {
    let full = resolve(root, path)?;
    let meta = std::fs::metadata(&full).map_err(|_| "파일이 없어요".to_string())?;
    if meta.len() > MAX_OPEN {
        return Err(format!("{}MB가 넘는 파일은 열지 않아요", MAX_OPEN / 1024 / 1024));
    }
    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err("글자 파일이 아니에요".into());
    }
    let mtime = mtime_ms(&full)?;
    Ok(match String::from_utf8(bytes) {
        Ok(text) => Opened { text, mtime, readonly: false },
        Err(e) => Opened { text: String::from_utf8_lossy(e.as_bytes()).into_owned(), mtime, readonly: true },
    })
}

/// 이보다 큰 그림은 보여 주지 않는다
const MAX_IMAGE: u64 = 30 * 1024 * 1024;

/// 그림 보기·마크다운 미리보기용 날 바이트
pub fn read_bytes(root: &str, path: &str) -> Result<Vec<u8>, String> {
    let full = resolve(root, path)?;
    let meta = std::fs::metadata(&full).map_err(|_| "파일이 없어요".to_string())?;
    if meta.len() > MAX_IMAGE {
        return Err(format!("{}MB가 넘는 그림은 열지 않아요", MAX_IMAGE / 1024 / 1024));
    }
    std::fs::read(&full).map_err(|e| e.to_string())
}

/// 저장한다. `expected`(연 때의 시각)와 디스크 시각이 다르면 덮어쓰지 않고 `changed`로 알린다.
/// 덮어쓰기를 고른 경우에만 `expected`를 비워서 부른다.
pub fn write(root: &str, path: &str, text: &str, expected: Option<u64>) -> Result<u64, String> {
    let full = resolve(root, path)?;
    if let Some(expected) = expected {
        if full.exists() && mtime_ms(&full)? != expected {
            return Err("changed".into());
        }
    }
    // 그 자리에 쓴다: 실행 권한 같은 파일 속성이 그대로 남는다
    std::fs::write(&full, text).map_err(|e| format!("저장하지 못했어요: {e}"))?;
    mtime_ms(&full)
}

/// 바깥에서 파일 트리에 끌어 놓은 것을 넣은 결과 (`copy_in`)
#[derive(Serialize, Debug, PartialEq)]
pub struct CopiedIn {
    /// 넣은 것 (저장소 기준 경로, 놓은 순서). 같은 이름이 있어 「둘 다 두기」로 넣었으면 바뀐 이름
    pub copied: Vec<String>,
    /// `clash`가 `ask`인데 그 폴더에 이미 있는 이름들 (폴더는 끝에 `/`). 하나라도 있으면 아무것도 넣지 않고 돌려준다
    pub taken: Vec<String>,
}

/// 바깥(바탕화면·Finder)에서 파일 트리로 끌어 놓은 파일·폴더를 저장소의 `dir`(맨 위면 "")에 복사한다
/// (2026-12-11 「바탕화면에서 파일을 왼쪽 파일트리에 끌어다 놓으면 파일이 생기도록 vscode처럼」).
/// 같은 이름이 있을 때 `clash`: `ask` = 넣지 않고 묻는다, `replace` = 덮어쓴다 (폴더는 안의 같은 이름 파일만, 나머지는 둔다),
/// `keep` = Finder처럼 `이름 2.확장자`로 둘 다 둔다.
pub fn copy_in(root: &str, dir: &str, sources: &[String], clash: &str) -> Result<CopiedIn, String> {
    let into = if dir.is_empty() { PathBuf::from(root) } else { resolve(root, dir)? };
    if !into.is_dir() {
        return Err("넣을 폴더가 없어요".into());
    }
    let mut plan = Vec::new();
    for src in sources {
        let src = Path::new(src);
        let name = src.file_name().ok_or_else(|| format!("이름이 없는 경로예요: {}", src.display()))?;
        let meta = std::fs::symlink_metadata(src).map_err(|_| format!("없는 파일이에요: {}", src.display()))?;
        if meta.is_dir() {
            if let (Ok(s), Ok(d)) = (src.canonicalize(), into.canonicalize()) {
                if d.starts_with(&s) {
                    return Err(format!("{} 폴더를 그 안으로 넣을 수는 없어요", name.to_string_lossy()));
                }
            }
        }
        plan.push((src, into.join(name)));
    }
    if clash == "ask" {
        let taken: Vec<String> = plan
            .iter()
            .filter_map(|(_, dest)| {
                let meta = std::fs::symlink_metadata(dest).ok()?;
                let name = dest.file_name()?.to_string_lossy().into_owned();
                Some(if meta.is_dir() { format!("{name}/") } else { name })
            })
            .collect();
        if !taken.is_empty() {
            return Ok(CopiedIn { copied: vec![], taken });
        }
    }
    let mut copied = Vec::new();
    for (src, mut dest) in plan {
        if std::fs::symlink_metadata(&dest).is_ok() {
            let same = matches!((src.canonicalize(), dest.canonicalize()), (Ok(a), Ok(b)) if a == b);
            // 덮어쓰기인데 원래 그 자리의 것이면 할 일이 없다 (제 자신에게 복사하면 비어 버린다)
            if same && clash == "replace" {
                copied.push(relative(root, &dest));
                continue;
            }
            // 폴더를 파일로(또는 그 반대로) 덮어쓰지 않고 둘 다 둔다. `ask`에서 여기 오는 건 같이 놓은 것끼리 이름이 같을 때
            let kinds_differ = src.is_dir() != dest.is_dir();
            if clash != "replace" || same || kinds_differ {
                dest = free_name(&dest, src.is_dir());
            }
        }
        copy_any(src, &dest).map_err(|e| format!("{}을(를) 넣지 못했어요: {e}", src.display()))?;
        copied.push(relative(root, &dest));
    }
    Ok(CopiedIn { copied, taken: vec![] })
}

fn relative(root: &str, path: &Path) -> String {
    path.strip_prefix(root).unwrap_or(path).to_string_lossy().into_owned()
}

/// Finder의 「둘 다 두기」처럼 비어 있는 `이름 2.확장자`, `이름 3.확장자` … (폴더는 점이 있어도 끝에 `v1.2 2`)
fn free_name(dest: &Path, folder: bool) -> PathBuf {
    let name = dest.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let (stem, ext) = match dest.extension() {
        Some(e) if !folder => (name[..name.len() - e.len() - 1].to_string(), format!(".{}", e.to_string_lossy())),
        _ => (name, String::new()),
    };
    (2..)
        .map(|n| dest.with_file_name(format!("{stem} {n}{ext}")))
        .find(|p| std::fs::symlink_metadata(p).is_err())
        .unwrap()
}

/// 파일은 덮어써서, 폴더는 안을 하나씩 (이미 있는 폴더면 합친다), 링크는 링크 그대로 복사한다
fn copy_any(src: &Path, dest: &Path) -> std::io::Result<()> {
    let meta = std::fs::symlink_metadata(src)?;
    if meta.file_type().is_symlink() {
        if std::fs::symlink_metadata(dest).is_ok_and(|m| !m.is_dir()) {
            std::fs::remove_file(dest)?;
        }
        return std::os::unix::fs::symlink(std::fs::read_link(src)?, dest);
    }
    if meta.is_dir() {
        std::fs::create_dir_all(dest)?;
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            copy_any(&entry.path(), &dest.join(entry.file_name()))?;
        }
        return Ok(());
    }
    std::fs::copy(src, dest).map(|_| ())
}

/// 파일 트리에서 고른 파일·폴더를 macOS 휴지통으로 옮긴다 (2026-12-11 「삭제하는 기능도 만들어줘야지 파일트리에서 마우스 오른쪽 클릭하면」).
/// 바로 지우지 않아서 휴지통에서 꺼낼 수 있다. 저장소 맨 위·`.git`·저장소 밖은 거절한다.
pub fn trash(root: &str, paths: &[String]) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let mut full = Vec::new();
    for path in paths {
        // `resolve`는 `.`(= 저장소 맨 위)과 빈 칸을 거르지 않는다
        if path.split('/').any(|p| p.is_empty() || p == ".") || path.split('/').next() == Some(".git") {
            return Err(format!("{path}은(는) 지울 수 없어요"));
        }
        let file = resolve(root, path)?;
        std::fs::symlink_metadata(&file).map_err(|_| format!("없는 파일이에요: {path}"))?;
        full.push((path, file));
    }
    let manager = NSFileManager::defaultManager();
    for (path, file) in full {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
        manager
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("{path}을(를) 휴지통에 옮기지 못했어요: {}", e.localizedDescription()))?;
    }
    Ok(())
}

/// HEAD에 있는 그 파일 내용. HEAD에 없는 새 파일이면 없음.
pub fn head_text(root: &str, path: &str) -> Result<Option<String>, String> {
    text_at(root, "HEAD", path)
}

/// 커밋 `rev`(`HEAD`, 커밋 번호, 뒤에 `^`)에 있던 그 파일의 날 바이트. 그 커밋에 없던 파일이면 없음.
fn show_at(root: &str, rev: &str, path: &str) -> Result<Option<Vec<u8>>, String> {
    resolve(root, path)?;
    let plain = rev.chars().all(|c| c.is_ascii_alphanumeric() || "^~_./-".contains(c));
    if rev.is_empty() || rev.starts_with('-') || !plain {
        return Err("커밋 이름이 이상해요".into());
    }
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["show", &format!("{rev}:{path}")])
        .output()
        .map_err(|e| format!("git을 실행하지 못했어요: {e}"))?;
    Ok(out.status.success().then_some(out.stdout))
}

/// 커밋 `rev`(`HEAD`, 커밋 번호, 뒤에 `^`)에 있던 그 파일 내용. 그 커밋에 없던 파일이면 없음.
pub fn text_at(root: &str, rev: &str, path: &str) -> Result<Option<String>, String> {
    let Some(bytes) = show_at(root, rev, path)? else { return Ok(None) };
    if bytes.len() as u64 > MAX_OPEN {
        return Err(format!("{}MB가 넘는 파일은 열지 않아요", MAX_OPEN / 1024 / 1024));
    }
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err("글자 파일이 아니에요".into());
    }
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

/// 커밋 `rev`에 있던 그림의 날 바이트 (그림 비교, 2026-12-11). 그 커밋에 없던 파일이면 없음.
pub fn bytes_at(root: &str, rev: &str, path: &str) -> Result<Option<Vec<u8>>, String> {
    let bytes = show_at(root, rev, path)?;
    if bytes.as_ref().is_some_and(|b| b.len() as u64 > MAX_IMAGE) {
        return Err(format!("{}MB가 넘는 그림은 열지 않아요", MAX_IMAGE / 1024 / 1024));
    }
    Ok(bytes)
}

/// 에이전트들이 일하는 폴더마다 저장소 맨 위 폴더. 저장소가 아니면 뺀다.
pub fn roots(cwds: &[String]) -> Vec<String> {
    let mut roots: Vec<String> = cwds.iter().filter_map(|cwd| root_of(cwd)).collect();
    roots.sort();
    roots.dedup();
    roots
}

/// `roots`와 같은데, 저장소가 아닌 곳은 프로젝트로 더해 둔 노트 폴더(`folders`, 옵시디언 볼트처럼 git이 아닌 폴더) 안이면
/// 그 폴더 (가장 깊은 것). 노트 폴더에서 일하는 에이전트도 그 프로젝트에 묶이고, 지난번에 고른 노트 폴더도 버리지 않는다.
pub fn roots_in(cwds: &[String], folders: &[String]) -> Vec<String> {
    let mut roots: Vec<String> = cwds
        .iter()
        .filter_map(|cwd| {
            root_of(cwd).or_else(|| {
                folders
                    .iter()
                    .filter(|f| Path::new(cwd).starts_with(f.as_str()) && Path::new(f.as_str()).is_dir())
                    .max_by_key(|f| f.len())
                    .cloned()
            })
        })
        .collect();
    roots.sort();
    roots.dedup();
    roots
}

/// 프로젝트 추가에서 고른 폴더 → 더할 프로젝트: 저장소면 그 맨 위, 아니면 그 폴더 그대로 (노트 폴더).
/// 홈과 맨 위(`/`)는 너무 커서 노트 폴더로 받지 않는다.
pub fn project_of(folder: &str) -> Option<String> {
    if let Some(root) = root_of(folder) {
        return Some(root);
    }
    let dir = std::fs::canonicalize(folder).ok().filter(|d| d.is_dir())?;
    let home = std::env::var_os("HOME").map(PathBuf::from).and_then(|h| std::fs::canonicalize(h).ok());
    if dir.parent().is_none() || Some(&dir) == home.as_ref() {
        return None;
    }
    Some(dir.to_string_lossy().into_owned())
}

/// 폴더 → 저장소 맨 위 폴더. 브랜치 하나를 따로 꺼내 둔 작업 폴더(git worktree, Claude Code의 `.claude/worktrees/<브랜치>`)는
/// 프로젝트가 아니라 그 저장소의 브랜치라서, 원래 저장소 폴더로 바꾼다.
fn root_of(cwd: &str) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut lines = text.lines();
    let top = lines.next()?.trim().to_string();
    // 공용 .git 폴더가 다른 저장소에 있으면 그 저장소가 원래 것 (서브모듈·bare 저장소는 .git 이름이 아니라 그대로 둔다)
    let main = lines.next().map(Path::new).filter(|c| c.file_name().is_some_and(|n| n == ".git")).and_then(Path::parent);
    Some(match main {
        Some(m) if m != Path::new(&top) && m.is_dir() => m.to_string_lossy().into_owned(),
        _ => top,
    })
}

/// 폴더가 든 저장소의 맨 위 폴더 (작업 폴더(worktree)면 그 작업 폴더)
fn toplevel(dir: &str) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(dir).args(["rev-parse", "--show-toplevel"]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// 대화창에 보인 파일을 편집기로 열 곳: 저장소(root)와 그 안의 경로
#[derive(Serialize, Debug, PartialEq)]
pub struct Shown {
    pub root: String,
    pub path: String,
}

/// 대화창에 보인 경로를 찾을 폴더들: 폴더마다 그 폴더에서 저장소 맨 위까지 한 칸씩 올라가며 (에이전트는 하위 폴더에
/// 있어도 저장소 기준 경로나 하위 프로젝트 기준 경로를 말한다: `office-tauri/src-tauri`에서 `src/App.tsx`).
/// 앞 것부터 찾는다. 요청마다 한 번 만들어 경로마다 git을 다시 부르지 않는다.
pub fn search_dirs(cwds: &[String]) -> Vec<String> {
    let mut dirs: Vec<String> = Vec::new();
    for cwd in cwds {
        let mut chain = vec![cwd.clone()];
        if let Some(top) = toplevel(cwd) {
            // 링크로 들어온 폴더는 git이 실제 경로로 답해서 위로 올라가도 못 만난다: 그때는 맨 위만
            if Path::new(cwd).starts_with(&top) {
                chain.extend(Path::new(cwd).ancestors().skip(1).take(8).map(|p| p.to_string_lossy().into_owned()));
                if let Some(at) = chain.iter().position(|d| *d == top) {
                    chain.truncate(at + 1);
                }
            }
            if !chain.contains(&top) {
                chain.push(top);
            }
        }
        for d in chain {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    dirs
}

/// 대화창에 보인 경로 `shown`을 찾는다 (⌘+클릭으로 Skein에서 열기, 2026-12-10). `~/`와 `/`로 시작하면 그대로,
/// 나머지는 `dirs`(`search_dirs`: 에이전트의 최근 작업 폴더들과 띄운 폴더, 그 저장소 맨 위)에서 앞 것부터 찾는다.
/// 그래도 없으면 Skein의 프로젝트들(`roots`) 가운데 그 경로가 있는 곳이 하나뿐일 때 그것 (둘 이상이면 어느 것인지 몰라서
/// 링크를 달지 않는다). 있는 파일만 (폴더는 뺀다). root는 프로젝트 목록과 같은 저장소 맨 위라서 옆 패널의 파일 목록이
/// 그 저장소로 따라온다. 저장소가 아닌 곳의 파일은 그 파일이 든 폴더를 root로 쓴다.
pub fn find_shown(dirs: &[String], shown: &str, home: &Path, roots: &[String]) -> Option<Shown> {
    let file = if let Some(rest) = shown.strip_prefix("~/") {
        home.join(rest)
    } else if shown.starts_with('/') {
        PathBuf::from(shown)
    } else if let Some(here) = dirs.iter().map(|d| Path::new(d).join(shown)).find(|f| f.is_file()) {
        here
    } else {
        let mut found = roots.iter().map(|r| Path::new(r).join(shown)).filter(|f| f.is_file());
        let one = found.next()?;
        if found.next().is_some() {
            return None;
        }
        one
    };
    if !file.is_file() {
        return None;
    }
    let file = std::fs::canonicalize(&file).ok()?;
    let dir = file.parent()?.to_string_lossy().into_owned();
    // 저장소 안의 작업 폴더도 원래 저장소의 파일로 (`root_of`), 저장소 밖의 작업 폴더는 그 작업 폴더의 파일로
    for root in [root_of(&dir), toplevel(&dir)].into_iter().flatten() {
        if let Ok(rel) = file.strip_prefix(&root) {
            return Some(Shown { root, path: rel.to_string_lossy().into_owned() });
        }
    }
    // 저장소 밖이면 그 파일을 품은 노트 폴더 프로젝트 (가장 깊은 것): 옆 패널이 볼트를 따라온다
    let note = roots.iter().filter(|r| file.starts_with(r.as_str())).max_by_key(|r| r.len());
    if let Some(root) = note {
        if let Ok(rel) = file.strip_prefix(root) {
            return Some(Shown { root: root.clone(), path: rel.to_string_lossy().into_owned() });
        }
    }
    let name = file.file_name()?.to_string_lossy().into_owned();
    Some(Shown { root: dir, path: name })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worktrees_belong_to_their_repository() {
        let dir = std::env::temp_dir().join(format!("ggl-roots-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("app/src")).unwrap();
        let dir = std::fs::canonicalize(&dir).unwrap();
        let main = dir.join("app");
        let git = |args: &[&str]| {
            let out = Command::new("git").arg("-C").arg(&main).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "첫"]);
        // Claude Code처럼 저장소 안에, 그리고 저장소 밖에 브랜치 작업 폴더를 만든다
        git(&["worktree", "add", "-q", "-b", "snow", ".claude/worktrees/snow"]);
        git(&["worktree", "add", "-q", "-b", "other", dir.join("other").to_str().unwrap()]);
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        let found = roots(&[s(main.join("src")), s(main.join(".claude/worktrees/snow")), s(dir.join("other"))]);
        assert_eq!(found, [s(main.clone())]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 시험마다 다른 `name`으로 (시험은 같은 프로세스에서 동시에 돈다)
    fn temp_repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ggl-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        let git = |args: &[&str]| Command::new("git").arg("-C").arg(&dir).args(args).output().unwrap();
        git(&["init", "-q"]);
        std::fs::write(dir.join("lib/main.dart"), "void main() {}\n").unwrap();
        std::fs::write(dir.join(".gitignore"), "build/\n").unwrap();
        std::fs::create_dir_all(dir.join("build")).unwrap();
        std::fs::write(dir.join("build/out.txt"), "x").unwrap();
        git(&["add", "."]);
        git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);
        std::fs::write(dir.join("new.txt"), "hello\n").unwrap();
        dir
    }

    #[test]
    fn lists_reads_and_saves_without_clobbering() {
        let dir = temp_repo("files");
        let root = dir.to_str().unwrap();
        assert_eq!(list(root).unwrap(), [".gitignore", "lib/main.dart", "new.txt"]);

        let opened = read(root, "lib/main.dart").unwrap();
        assert_eq!(opened.text, "void main() {}\n");
        assert!(!opened.readonly);
        assert_eq!(head_text(root, "lib/main.dart").unwrap().as_deref(), Some("void main() {}\n"));
        assert_eq!(head_text(root, "new.txt").unwrap(), None);

        // 다른 누군가가 먼저 바꾸면 덮어쓰지 않는다
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.join("lib/main.dart"), "void main() { agent(); }\n").unwrap();
        assert_eq!(write(root, "lib/main.dart", "mine", Some(opened.mtime)), Err("changed".into()));
        assert_eq!(std::fs::read_to_string(dir.join("lib/main.dart")).unwrap(), "void main() { agent(); }\n");

        let fresh = read(root, "lib/main.dart").unwrap();
        write(root, "lib/main.dart", "mine\n", Some(fresh.mtime)).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("lib/main.dart")).unwrap(), "mine\n");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copies_dropped_files_into_a_folder() {
        let dir = temp_repo("copy-in");
        let root = dir.to_str().unwrap();
        let outside = std::env::temp_dir().join(format!("ggl-drop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&outside);
        std::fs::create_dir_all(outside.join("pics/sub")).unwrap();
        std::fs::write(outside.join("shot.png"), "png").unwrap();
        std::fs::write(outside.join("main.dart"), "theirs").unwrap();
        std::fs::write(outside.join("pics/a.png"), "a").unwrap();
        std::fs::write(outside.join("pics/sub/b.png"), "b").unwrap();
        let src = |name: &str| outside.join(name).to_string_lossy().into_owned();

        // 새 파일과 폴더는 바로 넣는다 (폴더는 안까지)
        let got = copy_in(root, "lib", &[src("shot.png"), src("pics")], "ask").unwrap();
        assert_eq!(got, CopiedIn { copied: vec!["lib/shot.png".into(), "lib/pics".into()], taken: vec![] });
        assert_eq!(std::fs::read_to_string(dir.join("lib/pics/sub/b.png")).unwrap(), "b");
        assert!(list(root).unwrap().contains(&"lib/pics/sub/b.png".to_string()));

        // 같은 이름이 있으면 묻기만 하고 아무것도 넣지 않는다
        let got = copy_in(root, "lib", &[src("main.dart"), src("pics")], "ask").unwrap();
        assert_eq!(got.taken, ["main.dart", "pics/"]);
        assert!(got.copied.is_empty());
        assert_eq!(std::fs::read_to_string(dir.join("lib/main.dart")).unwrap(), "void main() {}\n");

        // 둘 다 두기 = Finder처럼 「이름 2」
        let got = copy_in(root, "lib", &[src("main.dart")], "keep").unwrap();
        assert_eq!(got.copied, ["lib/main 2.dart"]);
        std::fs::create_dir_all(outside.join("v1.2")).unwrap();
        copy_in(root, "lib", &[src("v1.2")], "keep").unwrap();
        assert_eq!(copy_in(root, "lib", &[src("v1.2")], "keep").unwrap().copied, ["lib/v1.2 2"]);
        assert_eq!(std::fs::read_to_string(dir.join("lib/main.dart")).unwrap(), "void main() {}\n");

        // 덮어쓰기: 파일은 바꾸고, 폴더는 같은 이름만 바꾸고 나머지는 둔다
        std::fs::write(dir.join("lib/pics/keep.txt"), "mine").unwrap();
        std::fs::write(outside.join("pics/a.png"), "a2").unwrap();
        copy_in(root, "lib", &[src("main.dart"), src("pics")], "replace").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("lib/main.dart")).unwrap(), "theirs");
        assert_eq!(std::fs::read_to_string(dir.join("lib/pics/a.png")).unwrap(), "a2");
        assert_eq!(std::fs::read_to_string(dir.join("lib/pics/keep.txt")).unwrap(), "mine");

        // 저장소 안의 파일을 그 자리에 다시 놓아 덮어쓰기를 골라도 비지 않는다
        let same = dir.join("new.txt").to_string_lossy().into_owned();
        assert_eq!(copy_in(root, "", &[same.clone()], "replace").unwrap().copied, ["new.txt"]);
        assert_eq!(std::fs::read_to_string(dir.join("new.txt")).unwrap(), "hello\n");
        assert_eq!(copy_in(root, "", &[same], "keep").unwrap().copied, ["new 2.txt"]);

        // 맨 위("")에도, 폴더를 제 안으로는 안 된다, 저장소 밖 폴더는 거절
        assert_eq!(copy_in(root, "", &[src("shot.png")], "ask").unwrap().copied, ["shot.png"]);
        let lib = dir.join("lib").to_string_lossy().into_owned();
        assert!(copy_in(root, "lib/pics", &[lib], "ask").is_err());
        assert!(copy_in(root, "../x", &[src("shot.png")], "ask").is_err());
        assert!(copy_in(root, "nope", &[src("shot.png")], "ask").is_err());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn moves_files_to_the_trash() {
        let dir = temp_repo("trash");
        let root = dir.to_str().unwrap();
        // 맨 위·.git·저장소 밖·없는 파일은 거절하고 아무것도 안 옮긴다
        for bad in [".", "", "lib/.", "lib//main.dart", ".git", ".git/config", "../x", "/etc/hosts", "nope.txt"] {
            assert!(trash(root, &[bad.into()]).is_err(), "{bad}");
        }
        assert!(trash(root, &["new.txt".into(), "nope.txt".into()]).is_err());
        assert!(dir.join("new.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 진짜 휴지통으로 옮긴다. 시험 파일(`ggl-trash-test-<번호>.txt`)이 사용자 휴지통에 남으니 따로 켠다
    /// (`~/.Trash`는 Skein·터미널에 폴더 허락이 없으면 읽지도 지우지도 못한다):
    /// `cargo test trashes_a_real_file -- --ignored`
    #[test]
    #[ignore]
    fn trashes_a_real_file() {
        let dir = temp_repo("trash-real");
        let root = dir.to_str().unwrap();
        let name = format!("ggl-trash-test-{}.txt", std::process::id());
        std::fs::write(dir.join(&name), "x").unwrap();
        let folder = format!("ggl-trash-test-{}-folder", std::process::id());
        std::fs::create_dir_all(dir.join(&folder).join("sub")).unwrap();
        std::fs::write(dir.join(&folder).join("sub/a.txt"), "a").unwrap();
        trash(root, &[name.clone(), folder.clone()]).unwrap();
        assert!(!dir.join(&name).exists());
        assert!(!dir.join(&folder).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_paths_outside_the_repository() {
        assert!(read("/tmp", "../etc/passwd").is_err());
        assert!(write("/tmp", "/etc/hosts", "x", None).is_err());
        assert!(head_text("/tmp", "a/../../b").is_err());
        assert!(text_at("/tmp", "--output=x", "a").is_err());
        assert!(bytes_at("/tmp", "--output=x", "a").is_err());
        assert!(bytes_at("/tmp", "HEAD", "../a.png").is_err());
    }

    #[test]
    fn reads_pictures_at_a_commit() {
        // temp_repo의 파일(lib/main.dart, new.txt)과 상관없이 그림 커밋만 있는 저장소를 따로
        let dir = std::env::temp_dir().join(format!("ggl-pictures-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_str().unwrap();
        let git = |args: &[&str]| Command::new("git").arg("-C").arg(&dir).args(args).output().unwrap();
        git(&["init", "-q"]);
        // 0이 든 날 바이트 (글자 파일이 아니다)
        let png = [0x89u8, b'P', b'N', b'G', 0, 1, 2, 0xff];
        std::fs::write(dir.join("logo.png"), png).unwrap();
        git(&["add", "logo.png"]);
        git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "logo"]);
        std::fs::write(dir.join("logo.png"), [1u8, 0, 2]).unwrap();
        assert_eq!(bytes_at(root, "HEAD", "logo.png").unwrap().as_deref(), Some(&png[..]));
        assert_eq!(bytes_at(root, "HEAD^", "logo.png").unwrap(), None);
        assert_eq!(text_at(root, "HEAD", "logo.png"), Err("글자 파일이 아니에요".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_files_shown_in_a_conversation() {
        let dir = std::env::temp_dir().join(format!("ggl-shown-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("app/lib/sub")).unwrap();
        std::fs::create_dir_all(dir.join("home/notes")).unwrap();
        let dir = std::fs::canonicalize(&dir).unwrap();
        let app = dir.join("app");
        Command::new("git").arg("-C").arg(&app).args(["init", "-q"]).output().unwrap();
        std::fs::write(app.join("lib/main.dart"), "").unwrap();
        std::fs::write(app.join("README.md"), "").unwrap();
        std::fs::write(dir.join("home/notes/설정.md"), "").unwrap();
        let web = dir.join("web");
        std::fs::create_dir_all(web.join("src")).unwrap();
        Command::new("git").arg("-C").arg(&web).args(["init", "-q"]).output().unwrap();
        std::fs::write(web.join("src/only.ts"), "").unwrap();
        std::fs::write(web.join("README.md"), "").unwrap();
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let home = dir.join("home");
        let at = |cwd: &Path, shown: &str| find_shown(&search_dirs(&[s(cwd)]), shown, &home, &[]);
        let projects = [s(&app), s(&web)];
        let anywhere = |cwd: &Path, shown: &str| find_shown(&search_dirs(&[s(cwd)]), shown, &home, &projects);
        let hit = |root: &Path, path: &str| Some(Shown { root: s(root), path: path.into() });

        // 그 폴더에서, 없으면 저장소 맨 위에서 (에이전트가 하위 폴더에 있어도 저장소 기준 경로를 말한다)
        assert_eq!(at(&app, "lib/main.dart"), hit(&app, "lib/main.dart"));
        assert_eq!(at(&app.join("lib/sub"), "README.md"), hit(&app, "README.md"));
        assert_eq!(at(&app.join("lib"), "./main.dart"), hit(&app, "lib/main.dart"));
        // 지금 폴더와 저장소 맨 위 사이 폴더 기준 (하위 프로젝트 기준 경로)
        assert_eq!(at(&app.join("lib/sub"), "main.dart"), hit(&app, "lib/main.dart"));
        // 저장소 밖으로는 올라가지 않는다
        assert_eq!(at(&app.join("lib/sub"), "home/notes/설정.md"), None);
        // 절대 경로, ~/, 저장소 밖 파일은 그 폴더가 root
        assert_eq!(at(&dir, &s(&app.join("lib/main.dart"))), hit(&app, "lib/main.dart"));
        assert_eq!(at(&dir, "~/notes/설정.md"), hit(&home.join("notes"), "설정.md"));
        // 없는 것, 폴더는 링크가 아니다
        assert_eq!(at(&app, "lib/none.dart"), None);
        assert_eq!(at(&app, "lib"), None);
        assert_eq!(at(&dir.join("home"), "main.dart"), None);
        // 홈 폴더의 에이전트가 말한 다른 저장소 경로: 그 경로가 있는 프로젝트가 하나뿐일 때만
        assert_eq!(at(&home, "src/only.ts"), None);
        assert_eq!(anywhere(&home, "src/only.ts"), hit(&web, "src/only.ts"));
        assert_eq!(anywhere(&home, "lib/main.dart"), hit(&app, "lib/main.dart"));
        assert_eq!(anywhere(&home, "README.md"), None);
        // 그 폴더·저장소에 있으면 프로젝트보다 먼저
        assert_eq!(anywhere(&web, "README.md"), hit(&web, "README.md"));
        // 홈에서 띄웠어도 최근 작업 폴더(대화 기록의 cwd)가 앞이면 거기서: 새것부터
        let worked = search_dirs(&[s(&web.join("src")), s(&app.join("lib/sub")), s(&home)]);
        assert_eq!(worked, [s(&web.join("src")), s(&web), s(&app.join("lib/sub")), s(&app.join("lib")), s(&app), s(&home)]);
        assert_eq!(find_shown(&worked, "README.md", &home, &[]), hit(&web, "README.md"));
        assert_eq!(find_shown(&worked, "main.dart", &home, &[]), hit(&app, "lib/main.dart"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 진짜 노트 폴더 훑는 시간: `GGL_NOTES_ROOT=<볼트> cargo test --release lists_a_real_note_folder -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn lists_a_real_note_folder() {
        let root = std::env::var("GGL_NOTES_ROOT").expect("GGL_NOTES_ROOT");
        let at = std::time::Instant::now();
        let files = list(&root).unwrap();
        let md = files.iter().filter(|f| f.ends_with(".md")).count();
        println!("파일 {}개 (노트 {md}개) {:?}", files.len(), at.elapsed());
    }

    /// git이 아닌 노트 폴더(옵시디언 볼트): 파일 목록은 폴더를 훑고, 새 파일·폴더를 만들고, 그 안의 에이전트·파일은 그 프로젝트로
    #[test]
    fn lists_and_creates_in_note_folders() {
        let dir = std::env::temp_dir().join(format!("ggl-notes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let vault = dir.join("볼트");
        for d in [".obsidian/plugins", ".trash", "에러밭/깊은 곳", "node_modules/x"] {
            std::fs::create_dir_all(vault.join(d)).unwrap();
        }
        let vault = std::fs::canonicalize(&vault).unwrap();
        for f in ["첫 노트.md", "에러밭/iOS 빌드.md", "에러밭/깊은 곳/그림.png", ".obsidian/app.json", ".trash/버린.md",
            ".안받음.md.icloud", "node_modules/x/a.js"] {
            std::fs::write(vault.join(f), "").unwrap();
        }
        let root = vault.to_string_lossy().into_owned();
        assert_eq!(list(&root).unwrap(), ["에러밭/iOS 빌드.md", "에러밭/깊은 곳/그림.png", "첫 노트.md"]);

        // 새 파일은 사이 폴더까지 만들고, 있는 것·저장소 밖·.git은 거절
        create(&root, "새 폴더/새 노트.md", false).unwrap();
        assert!(vault.join("새 폴더/새 노트.md").is_file());
        create(&root, "빈 폴더", true).unwrap();
        assert!(vault.join("빈 폴더").is_dir());
        assert!(create(&root, "첫 노트.md", false).unwrap_err().contains("이미 있어요"));
        assert!(create(&root, "../밖.md", false).is_err());
        assert!(create(&root, ".git/x", false).is_err());
        assert!(create(&root, "", false).is_err());

        // 프로젝트로 더하기: 노트 폴더는 그대로, 홈은 안 받는다
        assert_eq!(project_of(&root), Some(root.clone()));
        assert_eq!(project_of(&std::env::var("HOME").unwrap()), None);
        // 노트 폴더 안의 에이전트는 그 프로젝트로 (더해 둔 폴더일 때만)
        let inside = vault.join("에러밭").to_string_lossy().into_owned();
        assert_eq!(roots_in(&[inside.clone()], &[root.clone()]), [root.clone()]);
        assert!(roots_in(&[inside], &[]).is_empty());
        // 대화창에 보인 볼트 안 파일은 볼트 기준 경로로
        let shown = find_shown(&[], &vault.join("에러밭/iOS 빌드.md").to_string_lossy(), &dir, &[root.clone()]);
        assert_eq!(shown, Some(Shown { root, path: "에러밭/iOS 빌드.md".into() }));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
