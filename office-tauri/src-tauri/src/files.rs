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

/// git이 아는 파일과 아직 git에 없지만 무시하지 않는 파일 (.gitignore에 걸린 것은 뺀다)
pub fn list(root: &str) -> Result<Vec<String>, String> {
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

/// HEAD에 있는 그 파일 내용. HEAD에 없는 새 파일이면 없음.
pub fn head_text(root: &str, path: &str) -> Result<Option<String>, String> {
    text_at(root, "HEAD", path)
}

/// 커밋 `rev`(`HEAD`, 커밋 번호, 뒤에 `^`)에 있던 그 파일 내용. 그 커밋에 없던 파일이면 없음.
pub fn text_at(root: &str, rev: &str, path: &str) -> Result<Option<String>, String> {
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
    if !out.status.success() {
        return Ok(None);
    }
    if out.stdout.len() as u64 > MAX_OPEN {
        return Err(format!("{}MB가 넘는 파일은 열지 않아요", MAX_OPEN / 1024 / 1024));
    }
    if out.stdout.iter().take(8192).any(|b| *b == 0) {
        return Err("글자 파일이 아니에요".into());
    }
    Ok(Some(String::from_utf8_lossy(&out.stdout).into_owned()))
}

/// 에이전트들이 일하는 폴더마다 저장소 맨 위 폴더. 저장소가 아니면 뺀다.
pub fn roots(cwds: &[String]) -> Vec<String> {
    let mut roots: Vec<String> = cwds.iter().filter_map(|cwd| root_of(cwd)).collect();
    roots.sort();
    roots.dedup();
    roots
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

    fn temp_repo() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ggl-files-{}", std::process::id()));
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
        let dir = temp_repo();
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
    fn refuses_paths_outside_the_repository() {
        assert!(read("/tmp", "../etc/passwd").is_err());
        assert!(write("/tmp", "/etc/hosts", "x", None).is_err());
        assert!(head_text("/tmp", "a/../../b").is_err());
        assert!(text_at("/tmp", "--output=x", "a").is_err());
    }
}
