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
        assert!(bytes_at("/tmp", "--output=x", "a").is_err());
        assert!(bytes_at("/tmp", "HEAD", "../a.png").is_err());
    }

    #[test]
    fn reads_pictures_at_a_commit() {
        // temp_repo는 프로세스마다 한 폴더라 같이 도는 다른 시험과 겹친다: 따로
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
}
