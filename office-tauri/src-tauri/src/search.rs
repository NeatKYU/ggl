//! 파일 내용 찾기 (⇧⌘F, 2026-12-15 「vscode에서 검색어로 전체파일 검색하는 기능 … cmd+shift+f 로」).
//! 찾는 파일은 파일 목록과 같다 (`files::list`: git이 아는 파일 + 무시하지 않는 새 파일, .gitignore에 걸린 것은 뺀다).
//! 여러 스레드가 파일을 하나씩 가져가 읽고, 맞는 파일이면 줄마다 찾는다. 바이너리(앞 8KB에 0 바이트)와 편집기로 못 여는
//! 큰 파일은 건너뛴다. 대소문자 · 단어 단위 · 정규식은 편집기 찾기 창과 같은 세 토글이다 (정규식은 Rust regex 문법).
//! 새로 찾기를 부르면 앞의 찾기는 그 자리에서 그만둔다 (`SEQ`: 글자를 칠 때마다 다시 찾으니).
use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

/// 맞은 곳이 이만큼 모이면 멈춘다 (화면 목록도 이 정도면 충분하다)
pub const MAX_HITS: usize = 2000;
/// 이보다 큰 파일은 건너뛴다 (편집기도 열지 않는 크기, `files.rs`의 MAX_OPEN)
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// 보여 줄 줄 조각의 글자 수
const PREVIEW: usize = 160;
/// 긴 줄이면 처음 맞은 곳 앞에 남길 글자 수
const BEFORE: usize = 30;
/// 한 줄에서 위치를 돌려줄 맞은 곳 수 (세기는 다 센다)
const LINE_HITS: usize = 50;

/// 마지막으로 부른 찾기 번호. 다르면 앞의 찾기는 그만둔다
static SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize, Default, Clone, Debug)]
pub struct Query {
    pub text: String,
    /// 대소문자 구분 (Aa)
    #[serde(default)]
    pub case: bool,
    /// 단어 단위로 (ab)
    #[serde(default)]
    pub word: bool,
    /// 정규식 (.*)
    #[serde(default)]
    pub regex: bool,
    /// 넣을 파일: 쉼표로 나눈 글로브 (`*.dart, lib/`). 비면 모두
    #[serde(default)]
    pub include: String,
    /// 뺄 파일: 같은 꼴
    #[serde(default)]
    pub exclude: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Line {
    /// 줄 번호 (1부터)
    pub line: u32,
    /// 보여 줄 조각: 앞 공백을 빼고, 긴 줄은 처음 맞은 곳 근처만
    pub text: String,
    /// `text`가 줄에서 시작하는 자리 (UTF-16, 편집기·JS 글자 자리와 같은 단위)
    pub cut: u32,
    /// 앞(공백 말고 글자)을 잘랐다 / 뒤를 잘랐다
    pub head: bool,
    pub tail: bool,
    /// 맞은 곳 [시작, 끝) — 줄 처음부터 UTF-16
    pub hits: Vec<[u32; 2]>,
    /// 이 줄에서 맞은 곳 수 (`hits`는 앞의 LINE_HITS개까지)
    pub count: u32,
}

#[derive(Serialize, Debug)]
pub struct FileHits {
    pub path: String,
    pub lines: Vec<Line>,
}

#[derive(Serialize, Debug, Default)]
pub struct Found {
    pub files: Vec<FileHits>,
    /// 맞은 곳 수 (잘렸으면 보이는 것만)
    pub count: usize,
    /// 너무 많아서 중간에 멈췄다
    pub truncated: bool,
    /// 찾은 파일 수 (건너뛴 것 빼고)
    pub searched: usize,
    /// 새 찾기가 와서 그만뒀다 (화면은 버린다)
    pub stale: bool,
}

/// 찾을 글 → 정규식. 틀린 정규식이면 한국어 까닭
pub fn pattern(q: &Query) -> Result<Regex, String> {
    let mut p = if q.regex { q.text.clone() } else { regex::escape(&q.text) };
    if q.word {
        p = format!(r"\b(?:{p})\b");
    }
    RegexBuilder::new(&p)
        .case_insensitive(!q.case)
        .multi_line(true)
        .crlf(true)
        .size_limit(20 << 20)
        .build()
        .map_err(|e| {
            let text = e.to_string();
            let why = text.lines().find_map(|l| l.trim().strip_prefix("error:")).unwrap_or(text.lines().last().unwrap_or(""));
            format!("정규식이 맞지 않아요: {}", why.trim())
        })
}

/// 글로브 하나 → 정규식 조각. `**` = 아무 폴더, `*` = `/` 빼고 아무 글, `?` = 한 글자, `{a,b}` = 둘 중 하나
fn glob_part(g: &str) -> String {
    let mut out = String::new();
    let cs: Vec<char> = g.chars().collect();
    let mut i = 0;
    let mut brace = 0;
    while i < cs.len() {
        let c = cs[i];
        match c {
            '*' if cs.get(i + 1) == Some(&'*') => {
                // `**/` = 폴더 0개 이상
                if cs.get(i + 2) == Some(&'/') {
                    out.push_str("(?:.*/)?");
                    i += 3;
                    continue;
                }
                out.push_str(".*");
                i += 2;
                continue;
            }
            '*' => out.push_str("[^/]*"),
            '?' => out.push_str("[^/]"),
            '{' => {
                brace += 1;
                out.push_str("(?:");
            }
            '}' if brace > 0 => {
                brace -= 1;
                out.push(')');
            }
            ',' if brace > 0 => out.push('|'),
            _ => out.push_str(&regex::escape(&c.to_string())),
        }
        i += 1;
    }
    out.push_str(&")".repeat(brace));
    out
}

/// 쉼표로 나눈 글로브들 → 경로에 맞추는 정규식 (비면 None).
/// `/`가 없는 글로브(`*.dart`, `test`)는 어느 폴더에서나 이름 하나에 맞고, `/`가 있으면(`lib/src`, `lib/**/*.dart`)
/// 저장소 맨 위부터 맞춘다. 폴더에 맞으면 그 안의 파일 모두. 대소문자는 가리지 않는다 (macOS 파일 시스템처럼)
pub fn globs(list: &str) -> Option<Regex> {
    let mut parts = Vec::new();
    let mut depth = 0;
    let mut cur = String::new();
    let mut push = |cur: &mut String| {
        let g = cur.trim().trim_start_matches("./").trim_start_matches('/').trim_end_matches('/').to_string();
        cur.clear();
        if g.is_empty() {
            return;
        }
        let body = glob_part(&g);
        parts.push(if g.contains('/') { format!("^{body}(?:/|$)") } else { format!("(?:^|/){body}(?:/|$)") });
    };
    for c in list.chars() {
        match c {
            '{' => depth += 1,
            '}' => depth -= 1,
            ',' if depth <= 0 => {
                push(&mut cur);
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    push(&mut cur);
    if parts.is_empty() {
        return None;
    }
    RegexBuilder::new(&parts.join("|")).case_insensitive(true).build().ok()
}

/// `s`의 바이트 자리 `b`까지 UTF-16 글자 수 (`from`·`at`에서 이어 센다)
fn utf16_from(s: &str, from: usize, at: usize, to: usize) -> usize {
    at + s[from..to].encode_utf16().count()
}

/// 맞은 줄 하나 → 보여 줄 조각과 UTF-16 자리
fn line_hit(no: usize, line: &str, found: &[(usize, usize)], count: usize) -> Line {
    let first = found[0].0;
    // 앞 공백은 빼되, 공백을 찾았으면 거기서부터
    let lead = line.len() - line.trim_start().len();
    let mut from = lead.min(first);
    // 앞이 길면 맞은 곳 앞 BEFORE 글자만 남긴다
    if line[from..first].chars().count() > BEFORE {
        from = line[..first].char_indices().rev().nth(BEFORE - 1).map(|(i, _)| i).unwrap_or(from);
    }
    let to = line[from..].char_indices().nth(PREVIEW).map(|(i, _)| from + i).unwrap_or(line.len());
    // 맞은 곳 자리를 차례로 UTF-16으로 (앞에서부터 이어 센다)
    let mut hits = Vec::with_capacity(found.len());
    let (mut b, mut u) = (0usize, 0usize);
    for &(s, e) in found {
        let us = utf16_from(line, b, u, s);
        let ue = utf16_from(line, s, us, e);
        hits.push([us as u32, ue as u32]);
        (b, u) = (e, ue);
    }
    Line {
        line: no as u32 + 1,
        text: line[from..to].to_string(),
        cut: line[..from].encode_utf16().count() as u32,
        head: from > lead,
        tail: to < line.len(),
        hits,
        count: count as u32,
    }
}

/// 파일 하나 (글). 맞은 줄들과 맞은 곳 수. 맞은 곳이 `limit`을 넘으면 거기서 멈춘다
fn search_text(text: &str, re: &Regex, limit: usize) -> (Vec<Line>, usize) {
    let mut lines = Vec::new();
    let mut total = 0;
    if !re.is_match(text) {
        return (lines, 0);
    }
    for (no, line) in text.lines().enumerate() {
        let mut found = Vec::new();
        let mut count = 0;
        for m in re.find_iter(line) {
            // 빈 글에 맞는 정규식(`a*`)은 아무 데나 맞으니 센 것으로 치지 않는다
            if m.start() == m.end() {
                continue;
            }
            count += 1;
            if found.len() < LINE_HITS {
                found.push((m.start(), m.end()));
            }
        }
        if count == 0 {
            continue;
        }
        lines.push(line_hit(no, line, &found, count));
        total += count;
        if total >= limit {
            break;
        }
    }
    (lines, total)
}

/// 파일 하나를 읽어 찾는다. 못 읽거나 건너뛸 파일이면 None
fn search_file(path: &Path, re: &Regex, limit: usize) -> Option<(Vec<Line>, usize)> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    if bytes[..bytes.len().min(8000)].contains(&0) {
        return None;
    }
    let text = String::from_utf8_lossy(&bytes);
    Some(search_text(&text, re, limit))
}

/// 파일 목록 `paths`(저장소 기준)에서 찾는다. 결과는 목록 차례 (경로 순)
pub fn search_in(root: &str, paths: &[String], q: &Query) -> Result<Found, String> {
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    if q.text.is_empty() {
        return Ok(Found::default());
    }
    let re = pattern(q)?;
    let include = globs(&q.include);
    let exclude = globs(&q.exclude);
    let paths: Vec<(usize, &String)> = paths
        .iter()
        .enumerate()
        .filter(|(_, p)| include.as_ref().is_none_or(|g| g.is_match(p)) && !exclude.as_ref().is_some_and(|g| g.is_match(p)))
        .collect();
    let next = AtomicUsize::new(0);
    let total = AtomicUsize::new(0);
    let searched = AtomicUsize::new(0);
    let out: Mutex<Vec<(usize, FileHits, usize)>> = Mutex::new(Vec::new());
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8);
    let stale = || SEQ.load(Ordering::SeqCst) != seq;
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| loop {
                // 넉넉히 모였거나 새 찾기가 왔으면 새 파일은 가져가지 않는다
                if total.load(Ordering::Relaxed) >= MAX_HITS || stale() {
                    break;
                }
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(&(at, path)) = paths.get(i) else { break };
                let Some((lines, n)) = search_file(&Path::new(root).join(path), &re, MAX_HITS) else { continue };
                searched.fetch_add(1, Ordering::Relaxed);
                if n == 0 {
                    continue;
                }
                total.fetch_add(n, Ordering::Relaxed);
                out.lock().unwrap().push((at, FileHits { path: path.clone(), lines }, n));
            });
        }
    });
    if stale() {
        return Ok(Found { stale: true, ..Found::default() });
    }
    let mut all = out.into_inner().unwrap();
    all.sort_by_key(|(at, ..)| *at);
    // 목록 차례로 MAX_HITS까지 (멈춘 자리 앞의 파일은 다 읽었다)
    let mut found = Found { searched: searched.into_inner(), ..Found::default() };
    for (_, mut file, n) in all {
        let room = MAX_HITS - found.count;
        if n > room {
            let mut kept = 0;
            file.lines.retain(|l| {
                let keep = kept < room;
                kept += l.count as usize;
                keep
            });
            found.count += file.lines.iter().map(|l| l.count as usize).sum::<usize>();
            found.files.push(file);
            found.truncated = true;
            break;
        }
        found.count += n;
        found.files.push(file);
    }
    // 한도에 닿았으면 (파일 안에서 멈췄거나 남은 파일을 안 읽었거나) 더 있을 수 있다
    found.truncated |= found.count >= MAX_HITS;
    Ok(found)
}

/// 저장소 `root`의 파일 목록에서 찾는다
pub fn search(root: &str, q: &Query) -> Result<Found, String> {
    if q.text.is_empty() {
        SEQ.fetch_add(1, Ordering::SeqCst);
        return Ok(Found::default());
    }
    // 정규식이 틀렸으면 파일 목록을 읽기 전에 알린다
    pattern(q)?;
    let paths = crate::files::list(root)?;
    search_in(root, &paths, q)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn q(text: &str) -> Query {
        Query { text: text.into(), ..Query::default() }
    }

    fn texts(found: &Found) -> Vec<(String, u32, String)> {
        found.files.iter().flat_map(|f| f.lines.iter().map(|l| (f.path.clone(), l.line, l.text.clone()))).collect()
    }

    #[test]
    fn matches_with_the_three_toggles() {
        let text = "let Foo = 1;\nfoo_bar(foo);\n  // FOO\n";
        let lines = |q: &Query| search_text(text, &pattern(q).unwrap(), MAX_HITS).0.iter().map(|l| l.line).collect::<Vec<_>>();
        // 기본은 대소문자를 가리지 않는다
        assert_eq!(lines(&q("foo")), [1, 2, 3]);
        assert_eq!(lines(&Query { case: true, ..q("foo") }), [2]);
        // 단어 단위면 foo_bar의 foo는 아니다
        let word = Query { word: true, case: true, ..q("foo") };
        let (found, n) = search_text(text, &pattern(&word).unwrap(), MAX_HITS);
        assert_eq!((found.len(), n), (1, 1));
        assert_eq!(found[0].hits, [[8, 11]]);
        // 글자 그대로면 . 은 점, 정규식이면 아무 글자
        assert_eq!(lines(&q("o.")), Vec::<u32>::new());
        assert_eq!(lines(&Query { regex: true, ..q(r"^\s*//") }), [3]);
        assert_eq!(lines(&Query { regex: true, ..q("o+_") }), [2]);
        // 빈 글에 맞는 정규식은 세지 않는다
        assert_eq!(lines(&Query { regex: true, ..q("x*") }), Vec::<u32>::new());
    }

    #[test]
    fn explains_a_bad_regex() {
        let err = pattern(&Query { regex: true, ..q("(foo") }).unwrap_err();
        assert!(err.starts_with("정규식이 맞지 않아요: "), "{err}");
        assert!(!err.contains('\n'), "{err}");
        // 정규식이 아니면 괄호도 글자다
        assert!(pattern(&q("(foo")).is_ok());
    }

    #[test]
    fn gives_positions_in_utf16() {
        // 한글은 한 칸, 이모지는 두 칸 (JS 글자 자리)
        let text = "\t😀 안녕 hello 안녕\r\n";
        let (lines, n) = search_text(text, &pattern(&q("안녕")).unwrap(), MAX_HITS);
        assert_eq!(n, 2);
        let l = &lines[0];
        assert_eq!(l.text, "😀 안녕 hello 안녕");
        assert_eq!(l.cut, 1);
        assert!(!l.head && !l.tail);
        assert_eq!(l.hits, [[4, 6], [13, 15]]);
        // 줄 끝의 \r은 줄에 넣지 않는다
        let (lines, _) = search_text(text, &pattern(&Query { regex: true, ..q("안녕$") }).unwrap(), MAX_HITS);
        assert_eq!(lines[0].hits, [[13, 15]]);
    }

    #[test]
    fn clips_long_lines_around_the_hit() {
        let line = format!("{}needle{}", "가".repeat(500), "b".repeat(500));
        let (lines, _) = search_text(&line, &pattern(&q("needle")).unwrap(), MAX_HITS);
        let l = &lines[0];
        assert!(l.head && l.tail);
        assert_eq!(l.cut, 500 - BEFORE as u32);
        assert_eq!(l.text.chars().count(), PREVIEW);
        assert!(l.text.starts_with(&"가".repeat(BEFORE)));
        assert_eq!(l.hits, [[500, 506]]);
    }

    #[test]
    fn filters_paths_with_globs() {
        let g = |list: &str, path: &str| globs(list).is_some_and(|r| r.is_match(path));
        assert!(globs(" , ").is_none());
        assert!(g("*.dart", "lib/a/main.dart"));
        assert!(!g("*.dart", "lib/main.dart.bak"));
        assert!(g("*.{ts,tsx}", "src/App.tsx") && g("*.{ts,tsx}", "x.ts") && !g("*.{ts,tsx}", "x.js"));
        // 폴더 이름 하나면 어디 있든 그 안 모두
        assert!(g("test", "packages/a/test/x_test.dart"));
        assert!(!g("test", "lib/latest.dart"));
        // `/`가 있으면 맨 위부터
        assert!(g("lib/src", "lib/src/a.dart") && !g("lib/src", "pkg/lib/src/a.dart"));
        assert!(g("lib/**/*.dart", "lib/a.dart") && g("lib/**/*.dart", "lib/a/b/c.dart"));
        assert!(g("./src/", "src/main.rs"));
        assert!(g("*.g.dart, *.lock", "Cargo.lock") && g("*.g.dart, *.lock", "lib/x.g.dart"));
        assert!(g("README.md", "readme.md"));
    }

    #[test]
    fn searches_a_repo_like_the_file_list() {
        let dir = std::env::temp_dir().join(format!("ggl-search-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::create_dir_all(dir.join("build")).unwrap();
        let git = |args: &[&str]| Command::new("git").arg("-C").arg(&dir).args(args).output().unwrap();
        git(&["init", "-q"]);
        std::fs::write(dir.join(".gitignore"), "build/\n").unwrap();
        std::fs::write(dir.join("lib/a.dart"), "// TODO a\nvoid main() {}\n").unwrap();
        std::fs::write(dir.join("lib/b.dart"), "x\nx\n// todo b\n").unwrap();
        std::fs::write(dir.join("build/out.txt"), "TODO ignored\n").unwrap();
        std::fs::write(dir.join("bin.dat"), b"TODO\0binary").unwrap();
        git(&["add", "."]);
        // 아직 git에 없는 새 파일도 찾는다
        std::fs::write(dir.join("new.md"), "TODO new\n").unwrap();
        let root = dir.to_str().unwrap();

        let found = search(root, &q("todo")).unwrap();
        assert_eq!(
            texts(&found),
            [
                ("lib/a.dart".to_string(), 1, "// TODO a".to_string()),
                ("lib/b.dart".to_string(), 3, "// todo b".to_string()),
                ("new.md".to_string(), 1, "TODO new".to_string()),
            ]
        );
        assert_eq!((found.count, found.truncated), (3, false));
        let only = search(root, &Query { include: "lib".into(), exclude: "b.dart".into(), ..q("todo") }).unwrap();
        assert_eq!(texts(&only).len(), 1);
        assert_eq!(search(root, &q("")).unwrap().files.len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 진짜 저장소에서 걸리는 시간 (파일은 안 바꾼다):
    /// `GGL_SEARCH_ROOT=<저장소> GGL_SEARCH_TEXT=<글> cargo test --release measures_a_real_search -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn measures_a_real_search() {
        let root = std::env::var("GGL_SEARCH_ROOT").expect("GGL_SEARCH_ROOT");
        let text = std::env::var("GGL_SEARCH_TEXT").unwrap_or("TODO".into());
        let t = std::time::Instant::now();
        let paths = crate::files::list(&root).unwrap();
        let listed = t.elapsed();
        for (name, query) in [("글자", q(&text)), ("단어", Query { word: true, ..q(&text) }), ("정규식", Query { regex: true, ..q(&text) })] {
            let t = std::time::Instant::now();
            let found = search_in(&root, &paths, &query).unwrap();
            println!(
                "{name}: 파일 {}개 중 {}개에서 {}곳{} · 목록 {:?} + 찾기 {:?}",
                paths.len(),
                found.files.len(),
                found.count,
                if found.truncated { " (잘림)" } else { "" },
                listed,
                t.elapsed()
            );
        }
    }

    #[test]
    fn stops_at_the_limit_in_path_order() {
        let dir = std::env::temp_dir().join(format!("ggl-search-many-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut paths = Vec::new();
        for i in 0..30 {
            let name = format!("f{i:02}.txt");
            std::fs::write(dir.join(&name), "hit\n".repeat(150)).unwrap();
            paths.push(name);
        }
        let found = search_in(dir.to_str().unwrap(), &paths, &q("hit")).unwrap();
        assert!(found.truncated);
        assert_eq!(found.count, MAX_HITS);
        let names: Vec<&str> = found.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(names.len(), MAX_HITS.div_ceil(150));
        assert_eq!(names[0], "f00.txt");
        assert!(names.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(found.files.iter().map(|f| f.lines.len()).sum::<usize>(), MAX_HITS);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
