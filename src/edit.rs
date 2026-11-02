//! 파일 편집: 디스크에서 읽고, 고치고, 저장한다.
//! 편집을 시작한 뒤 다른 곳(편집기, git)에서 파일이 바뀌었으면 덮어쓰기 전에 묻는다.
//! 되돌리기는 VS Code처럼 이어서 친 글자를 한 단계로 묶는다 (커서만 움직인 것은 기록하지 않는다).

pub mod cmd;
pub mod marks;

use std::ops::Range;
use std::path::Path;

use eframe::egui;

use crate::git::{Diff, LineKind};
pub use cmd::{Change, Indent, Lang, Sel};
pub use marks::{Mark, Marks};

/// 이보다 큰 파일은 편집하지 않는다 (입력할 때마다 전체를 다시 배치해서 느려진다).
pub const MAX_BYTES: u64 = 512 * 1024;
/// 되돌리기 단계 수
const MAX_STEPS: usize = 1000;
/// 찾기 결과 수
pub const MAX_HITS: usize = 10_000;

/// 되돌리기 한 단계: `at`에서 `old`가 `new`로 바뀌었다.
struct Step {
    at: usize,
    old: String,
    new: String,
    before: Sel,
    after: Sel,
    /// 글자를 친 것 (이어서 친 글자와 합친다)
    typing: bool,
}

/// 편집기 위쪽에 띄우는 막대
pub enum Bar {
    Find(Find),
    /// 줄 번호로 가기 (⌃G). `focus`면 다음 프레임에 입력칸에 커서를 둔다.
    Goto { input: String, focus: bool },
}

/// 파일 안에서 찾기 (⌘F) · 바꾸기 (⌥⌘F)
#[derive(Default)]
pub struct Find {
    pub query: String,
    pub replace: String,
    /// 대소문자 구분
    pub case: bool,
    pub replacing: bool,
    /// 다음 프레임에 찾을 말 입력칸에 커서를 둔다
    pub focus: bool,
    /// 찾기를 연 곳. 찾을 말을 고치면 여기서부터 다시 찾는다.
    pub origin: usize,
    hits: Vec<Range<usize>>,
    /// `hits`를 찾은 조건 (찾을 말, 대소문자, 글 버전)
    key: Option<(String, bool, u64)>,
}

pub struct Editor {
    pub path: String,
    pub text: String,
    /// 마지막으로 저장한(또는 연) 내용. 이것과 다르면 저장 안 한 변경이 있다.
    saved: String,
    /// 그때 디스크에 있던 내용 (그사이 다른 곳에서 바뀌었는지 비교한다)
    disk: Vec<u8>,
    /// 줄바꿈이 모두 CRLF인 파일. 편집은 LF로 하고 저장할 때 되돌린다.
    crlf: bool,
    /// 저장 실패 사유
    pub error: Option<String>,
    /// 다른 곳에서 바뀐 파일을 덮어쓸지 묻는 중
    pub conflict: bool,
    /// 들여쓰기 단위 (파일에서 쓰던 것)
    pub indent: Indent,
    pub lang: Lang,
    /// 지금 선택 (지난 프레임 끝 기준)
    pub sel: Sel,
    /// 글이 바뀔 때마다 는다 (찾기 결과·변경 표시를 다시 계산할 때 본다).
    pub version: u64,
    undo: Vec<Step>,
    redo: Vec<Step>,
    /// 마지막으로 기록한 내용. 이것과 달라진 부분을 한 단계로 남긴다.
    shadow: String,
    /// 되돌린 직후에는 이어 친 글자를 앞 단계에 합치지 않는다.
    sealed: bool,
    /// 자동으로 넣은 닫는 괄호들. 글 끝에서 떨어진 바이트 수라서 그 앞을 고쳐도 그대로 맞다.
    pub closers: Vec<usize>,
    /// ⌘C·⌘X로 줄 전체를 복사한 글 (붙여넣으면 줄 위에 넣는다)
    pub line_clip: Option<String>,
    /// HEAD의 줄 값들 (변경 표시용). 모르면 None.
    head: Option<Vec<u64>>,
    marks: Marks,
    marks_version: Option<u64>,

    // 화면 상태
    /// 아직 화면에 그리지 않았다 (TextEdit 상태를 새로 만든다)
    pub fresh: bool,
    pub bar: Option<Bar>,
    /// 다음 프레임에 편집기에 커서를 둔다
    pub focus: bool,
    /// 다음 프레임에 이 선택으로 옮긴다
    pub set_sel: Option<Sel>,
    /// 이 위치가 보이게 스크롤한다 (true면 가운데로)
    pub scroll_to: Option<(usize, bool)>,
    /// 검색에서 연 줄 (0부터). 그 뒤로 고치지 않은 동안만 칠해 둔다.
    pub mark: Option<(usize, u64)>,
    /// 지난 프레임에 편집기나 막대에 커서가 있었다 (Esc로 파일을 닫지 않게)
    pub had_focus: bool,
    /// 한글 조합 중
    pub composing: bool,
    /// 다음 프레임으로 미룬 입력 (순서를 지키려고)
    pub deferred: Vec<egui::Event>,
}

impl Editor {
    pub fn open(repo: &Path, path: &str) -> Result<Self, String> {
        let full = repo.join(path);
        let meta = std::fs::metadata(&full).map_err(|e| format!("파일을 읽을 수 없어요: {e}"))?;
        if !meta.is_file() {
            return Err("파일이 아니에요".into());
        }
        if meta.len() > MAX_BYTES {
            return Err(format!("{}KB가 넘는 파일은 편집할 수 없어요", MAX_BYTES / 1024));
        }
        let disk = std::fs::read(&full).map_err(|e| format!("파일을 읽을 수 없어요: {e}"))?;
        let (text, crlf) = decode(&disk)?;
        Ok(Self {
            path: path.to_string(),
            saved: text.clone(),
            shadow: text.clone(),
            indent: Indent::detect(&text, path),
            lang: Lang::of(path),
            text,
            disk,
            crlf,
            error: None,
            conflict: false,
            sel: Sel::default(),
            version: 0,
            undo: Vec::new(),
            redo: Vec::new(),
            sealed: false,
            closers: Vec::new(),
            line_clip: None,
            head: None,
            marks: Marks::default(),
            marks_version: None,
            fresh: true,
            bar: None,
            focus: false,
            set_sel: None,
            scroll_to: None,
            mark: None,
            had_focus: false,
            composing: false,
            deferred: Vec::new(),
        })
    }

    pub fn dirty(&self) -> bool {
        self.text != self.saved
    }

    /// 저장한다. 편집하는 동안 디스크의 파일이 바뀌었으면 `force`가 아닌 한 저장하지 않고 false.
    pub fn save(&mut self, repo: &Path, force: bool) -> Result<bool, String> {
        let full = repo.join(&self.path);
        if !force && std::fs::read(&full).ok().as_deref() != Some(self.disk.as_slice()) {
            return Ok(false);
        }
        let out = if self.crlf { self.text.replace('\n', "\r\n") } else { self.text.clone() };
        std::fs::write(&full, &out).map_err(|e| format!("저장하지 못했어요: {e}"))?;
        self.disk = out.into_bytes();
        self.saved = self.text.clone();
        Ok(true)
    }

    /// 디스크의 파일이 바뀌었으면 다시 읽는다 (고친 게 없을 때 부른다). 되돌리기로 전 내용으로 돌아갈 수 있다.
    pub fn reload(&mut self, repo: &Path) -> bool {
        let Ok(disk) = std::fs::read(repo.join(&self.path)) else { return false };
        if disk == self.disk {
            return false;
        }
        let Ok((text, crlf)) = decode(&disk) else { return false };
        let before = self.sel;
        (self.text, self.saved, self.disk, self.crlf) = (text.clone(), text, disk, crlf);
        let clamp = |p: usize| floor_boundary(&self.text, p);
        let sel = Sel { anchor: clamp(before.anchor), head: clamp(before.head) };
        self.record(before, sel, false);
        (self.sel, self.set_sel) = (sel, Some(sel));
        self.closers.clear();
        true
    }

    /// 마지막 기록 뒤로 바뀐 부분을 한 단계로 남긴다. `typing`이면 바로 앞에 친 글자와 합친다.
    pub fn record(&mut self, before: Sel, after: Sel, typing: bool) {
        if self.text == self.shadow {
            return;
        }
        let (at, old_end, new_end) = changed(&self.shadow, &self.text);
        let new = self.text[at..new_end].to_string();
        let step = Step { at, old: self.shadow[at..old_end].to_string(), new, before, after, typing };
        self.shadow.replace_range(at..old_end, &step.new);
        self.version += 1;
        self.redo.clear();
        let sealed = std::mem::take(&mut self.sealed);
        let last = self.undo.last_mut().filter(|l| typing && !sealed && l.typing && l.after == before);
        if !last.is_some_and(|l| merge(l, &step)) {
            self.undo.push(step);
            if self.undo.len() > MAX_STEPS {
                self.undo.remove(0);
            }
        }
    }

    /// 고치고 한 단계로 기록한다. `typing`이면 앞에 친 글자와 합칠 수 있다.
    pub fn apply(&mut self, change: Change, typing: bool) -> Sel {
        let before = self.sel;
        let sel = change.apply(&mut self.text);
        self.record(before, sel, typing);
        self.sel = sel;
        sel
    }

    /// 글은 그대로 두고 커서만 옮겼는데 이어 치기로 봐야 할 때 (자동으로 넣은 닫는 괄호를 건너뛸 때)
    pub fn step_over(&mut self, sel: Sel) {
        if let Some(last) = self.undo.last_mut().filter(|l| l.typing && l.after == self.sel) {
            last.after = sel;
        }
        self.sel = sel;
    }

    pub fn undo(&mut self) -> Option<Sel> {
        let step = self.undo.pop()?;
        self.replace_both(step.at..step.at + step.new.len(), &step.old);
        self.sel = step.before;
        self.redo.push(step);
        Some(self.sel)
    }

    pub fn redo(&mut self) -> Option<Sel> {
        let step = self.redo.pop()?;
        self.replace_both(step.at..step.at + step.old.len(), &step.new);
        self.sel = step.after;
        self.undo.push(step);
        Some(self.sel)
    }

    /// 되돌리기·다시 하기: 글과 기록을 같이 고친다.
    fn replace_both(&mut self, range: Range<usize>, with: &str) {
        self.text.replace_range(range.clone(), with);
        self.shadow.replace_range(range, with);
        self.version += 1;
        self.sealed = true;
        self.closers.clear();
    }

    /// git에서 읽은 파일 내용(HEAD와 비교한 것)으로 변경 표시의 기준을 정한다. 추적 안 되는 파일이면 표시하지 않는다.
    pub fn set_head(&mut self, diff: &Diff, untracked: bool) {
        self.head = (!untracked && !diff.truncated && !diff.binary).then(|| {
            let old = diff.lines.iter().filter(|l| matches!(l.kind, LineKind::Context | LineKind::Deleted));
            old.map(|l| marks::line_hash(&l.text)).collect()
        });
        self.marks_version = None;
    }

    /// 줄 번호 칸의 변경 표시 (글이 바뀌었으면 다시 비교한다)
    pub fn marks(&mut self) -> &Marks {
        if self.marks_version != Some(self.version) {
            self.marks = match &self.head {
                Some(head) => marks::compare(head, &marks::text_hashes(&self.text)),
                None => Marks::default(),
            };
            self.marks_version = Some(self.version);
        }
        &self.marks
    }

    /// `line`(1부터) 줄의 첫 글자에 커서를 두고 가운데로 스크롤한다.
    pub fn goto_line(&mut self, line: usize) {
        let start: usize = self.text.split_inclusive('\n').take(line.saturating_sub(1)).map(str::len).sum();
        let start = cmd::line_start(&self.text, start.min(self.text.len()));
        let sel = cmd::home(&self.text, Sel::at(start), false);
        self.select(sel, true);
        self.focus = true;
    }

    /// 선택을 옮기고 보이게 스크롤한다.
    pub fn select(&mut self, sel: Sel, center: bool) {
        (self.sel, self.set_sel, self.scroll_to) = (sel, Some(sel), Some((sel.head, center)));
    }

    pub fn line_count(&self) -> usize {
        self.text.matches('\n').count() + 1
    }

    /// ⌘F·⌥⌘F: 찾기 막대를 연다. 한 줄 안을 골라 두었으면 그것을 찾는다.
    pub fn open_find(&mut self, replacing: bool) {
        let picked = &self.text[self.sel.start()..self.sel.end()];
        let seed = (!picked.is_empty() && !picked.contains('\n')).then(|| picked.to_string());
        let origin = self.sel.start();
        match &mut self.bar {
            Some(Bar::Find(f)) => {
                if let Some(q) = seed {
                    f.query = q;
                }
                (f.replacing, f.focus, f.origin) = (replacing, true, origin);
            }
            _ => {
                let query = seed.unwrap_or_default();
                self.bar = Some(Bar::Find(Find { query, replacing, focus: true, origin, ..Default::default() }));
            }
        }
    }

    /// 찾은 곳들 (찾을 말이나 글이 바뀌었으면 다시 찾는다)
    pub fn hits(&mut self) -> &[Range<usize>] {
        let Some(Bar::Find(f)) = &mut self.bar else { return &[] };
        let key = (f.query.clone(), f.case, self.version);
        if f.key.as_ref() != Some(&key) {
            f.hits = cmd::find_all(&self.text, &f.query, f.case, MAX_HITS);
            f.key = Some(key);
        }
        &f.hits
    }

    /// 찾기 막대가 열려 있으면 찾은 곳들과 글
    pub fn find_view(&mut self) -> Option<(&[Range<usize>], &str)> {
        if !matches!(self.bar, Some(Bar::Find(_))) {
            return None;
        }
        self.hits();
        let Some(Bar::Find(f)) = &self.bar else { return None };
        Some((&f.hits, &self.text))
    }

    /// ⌃G: 줄 번호로 가기 막대를 연다.
    pub fn open_goto(&mut self) {
        self.bar = Some(Bar::Goto { input: String::new(), focus: true });
    }

    /// 지금 고른 것이 몇 번째 찾은 곳인지
    pub fn hit_index(&mut self) -> Option<usize> {
        let sel = self.sel;
        self.hits().iter().position(|h| h.start == sel.start() && h.end == sel.end())
    }

    /// 커서 뒤(`forward`가 아니면 앞)의 찾은 곳을 고른다. 끝에 닿으면 반대쪽 끝에서 이어 간다.
    pub fn find_next(&mut self, forward: bool) {
        let sel = self.sel;
        let hits = self.hits();
        let i = if forward {
            hits.iter().position(|h| h.start >= sel.end()).unwrap_or(0)
        } else {
            hits.iter().rposition(|h| h.end <= sel.start()).unwrap_or(hits.len().wrapping_sub(1))
        };
        if let Some(h) = hits.get(i).cloned() {
            self.select(Sel { anchor: h.start, head: h.end }, false);
        }
    }

    /// 찾을 말을 고쳤을 때: 찾기를 연 곳부터 다시 찾는다.
    pub fn find_from_origin(&mut self) {
        let Some(Bar::Find(f)) = &self.bar else { return };
        let origin = f.origin;
        let hits = self.hits();
        let h = hits.iter().find(|h| h.start >= origin).or(hits.first()).cloned();
        if let Some(h) = h {
            self.select(Sel { anchor: h.start, head: h.end }, false);
        }
    }

    /// 고른 곳이 찾은 곳이면 바꾸고 다음으로 간다.
    pub fn replace_one(&mut self) {
        let Some(Bar::Find(f)) = &self.bar else { return };
        let with = f.replace.clone();
        let sel = self.sel;
        if self.hit_index().is_some() {
            let at = sel.start();
            self.apply(Change { range: at..sel.end(), sel: Sel::at(at + with.len()), text: with }, false);
        }
        self.find_next(true);
    }

    /// 찾은 곳을 모두 바꾼다 (되돌리기 한 번으로 돌아간다). 바꾼 수를 돌려준다.
    pub fn replace_all(&mut self) -> usize {
        let Some(Bar::Find(f)) = &self.bar else { return 0 };
        let with = f.replace.clone();
        let hits = self.hits().to_vec();
        let (Some(first), Some(last)) = (hits.first(), hits.last()) else { return 0 };
        let mut out = String::new();
        let mut pos = first.start;
        for h in &hits {
            out.push_str(&self.text[pos..h.start]);
            out.push_str(&with);
            pos = h.end;
        }
        let range = first.start..last.end;
        let sel = Sel::at(first.start);
        self.apply(Change { range, text: out, sel }, false);
        self.select(sel, false);
        hits.len()
    }
}

/// 디스크의 바이트를 편집할 글로 바꾼다. CRLF만 쓰는 파일은 LF로 바꾸고 표시해 둔다.
fn decode(disk: &[u8]) -> Result<(String, bool), String> {
    if disk.contains(&0) {
        return Err("바이너리 파일은 편집할 수 없어요".into());
    }
    let text = String::from_utf8(disk.to_vec()).map_err(|_| "UTF-8이 아닌 파일은 편집할 수 없어요".to_string())?;
    // 줄바꿈이 섞여 있으면 바꾸지 않고 그대로 편집한다.
    let crlf = text.contains("\r\n") && !text.replace("\r\n", "").contains('\n');
    Ok(if crlf { (text.replace("\r\n", "\n"), true) } else { (text, false) })
}

fn floor_boundary(text: &str, mut i: usize) -> usize {
    i = i.min(text.len());
    while !text.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// 두 글에서 달라진 곳: (시작, `old`에서의 끝, `new`에서의 끝)
fn changed(old: &str, new: &str) -> (usize, usize, usize) {
    let (a, b) = (old.as_bytes(), new.as_bytes());
    let mut p = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    while !(old.is_char_boundary(p) && new.is_char_boundary(p)) {
        p -= 1;
    }
    let mut s = a[p..].iter().rev().zip(b[p..].iter().rev()).take_while(|(x, y)| x == y).count();
    while !(old.is_char_boundary(a.len() - s) && new.is_char_boundary(b.len() - s)) {
        s -= 1;
    }
    (p, a.len() - s, b.len() - s)
}

/// 이어서 친(지운) 것이면 앞 단계에 합친다.
fn merge(last: &mut Step, s: &Step) -> bool {
    if s.new.contains('\n') || last.new.contains('\n') {
        return false;
    }
    let end = last.at + last.new.len();
    if !last.new.is_empty() && s.at >= last.at && s.at + s.old.len() <= end {
        // 방금 친 글 안에서 고쳤다 (이어 치기, 그 글자 지우기, 한글 조합)
        let r = s.at - last.at;
        last.new.replace_range(r..r + s.old.len(), &s.new);
    } else if last.new.is_empty() && s.new.is_empty() && s.at + s.old.len() == last.at {
        // 이어서 Backspace
        last.old.insert_str(0, &s.old);
        last.at = s.at;
    } else if last.new.is_empty() && s.new.is_empty() && s.at == last.at {
        // 이어서 Delete
        last.old.push_str(&s.old);
    } else {
        return false;
    }
    last.after = s.after;
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_repo(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("ggl-edit-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn saves_and_keeps_crlf() {
        let repo = temp_repo("crlf");
        std::fs::write(repo.join("a.txt"), "하나\r\n둘\r\n").unwrap();
        let mut ed = Editor::open(&repo, "a.txt").unwrap();
        assert_eq!(ed.text, "하나\n둘\n");
        assert!(!ed.dirty());
        ed.text.push_str("셋\n");
        assert!(ed.dirty());
        assert_eq!(ed.save(&repo, false), Ok(true));
        assert!(!ed.dirty());
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap(), "하나\r\n둘\r\n셋\r\n");
    }

    #[test]
    fn asks_before_overwriting_outside_changes() {
        let repo = temp_repo("conflict");
        std::fs::write(repo.join("a.txt"), "old\n").unwrap();
        let mut ed = Editor::open(&repo, "a.txt").unwrap();
        ed.text = "mine\n".into();
        std::fs::write(repo.join("a.txt"), "theirs\n").unwrap();
        assert_eq!(ed.save(&repo, false), Ok(false));
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap(), "theirs\n");
        assert_eq!(ed.save(&repo, true), Ok(true));
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap(), "mine\n");
        // 저장한 뒤에는 그 내용이 기준이 된다.
        ed.text = "again\n".into();
        assert_eq!(ed.save(&repo, false), Ok(true));
    }

    #[test]
    fn refuses_files_it_cannot_edit() {
        let repo = temp_repo("refuse");
        std::fs::write(repo.join("bin"), [0u8, 1, 2]).unwrap();
        std::fs::write(repo.join("latin1"), [0xe9u8, b'\n']).unwrap();
        std::fs::write(repo.join("mixed"), "a\r\nb\n").unwrap();
        assert!(Editor::open(&repo, "bin").is_err());
        assert!(Editor::open(&repo, "latin1").is_err());
        assert!(Editor::open(&repo, "missing").is_err());
        assert_eq!(Editor::open(&repo, "mixed").unwrap().text, "a\r\nb\n");
    }

    #[test]
    fn reloads_outside_changes_when_clean() {
        let repo = temp_repo("reload");
        std::fs::write(repo.join("a.txt"), "old text\n").unwrap();
        let mut ed = Editor::open(&repo, "a.txt").unwrap();
        ed.sel = Sel::at(8);
        assert!(!ed.reload(&repo));
        std::fs::write(repo.join("a.txt"), "new\n").unwrap();
        assert!(ed.reload(&repo));
        assert_eq!(ed.text, "new\n");
        assert!(!ed.dirty());
        // 커서는 새 글 안으로
        assert_eq!(ed.sel, Sel::at(4));
        // 되돌리면 전 내용
        ed.undo();
        assert_eq!(ed.text, "old text\n");
    }

    /// 글자 하나씩 친 것처럼 기록한다.
    fn type_text(ed: &mut Editor, s: &str) {
        for c in s.chars() {
            let at = ed.sel.head;
            ed.text.insert(at, c);
            let after = Sel::at(at + c.len_utf8());
            ed.record(ed.sel, after, true);
            ed.sel = after;
        }
    }

    fn editor(text: &str) -> Editor {
        // 시험이 동시에 돌아서 폴더를 따로 쓴다.
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let repo = temp_repo(&format!("undo{}", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        std::fs::write(repo.join("a.rs"), text).unwrap();
        Editor::open(&repo, "a.rs").unwrap()
    }

    #[test]
    fn undo_groups_typing() {
        let mut ed = editor("fn x\n");
        ed.sel = Sel::at(4);
        type_text(&mut ed, "yz 한글");
        // 커서를 옮겼다 돌아와서 친 것은 따로
        ed.sel = Sel::at(0);
        type_text(&mut ed, "pub ");
        assert_eq!(ed.text, "pub fn xyz 한글\n");
        assert_eq!(ed.undo(), Some(Sel::at(0)));
        assert_eq!(ed.text, "fn xyz 한글\n");
        assert_eq!(ed.undo(), Some(Sel::at(4)));
        assert_eq!(ed.text, "fn x\n");
        assert_eq!(ed.undo(), None);
        assert_eq!(ed.redo(), Some(Sel::at(13)));
        assert_eq!(ed.text, "fn xyz 한글\n");
        // 되돌린 뒤에 친 것은 앞 단계와 합치지 않는다.
        type_text(&mut ed, "!");
        ed.undo();
        assert_eq!(ed.text, "fn xyz 한글\n");
    }

    #[test]
    fn commands_are_separate_steps() {
        let mut ed = editor("a\nb\n");
        ed.sel = Sel::at(1);
        type_text(&mut ed, "x");
        let change = cmd::move_lines(&ed.text, ed.sel, false).unwrap();
        ed.apply(change, false);
        assert_eq!(ed.text, "b\nax\n");
        ed.undo();
        assert_eq!(ed.text, "ax\nb\n");
        ed.undo();
        assert_eq!(ed.text, "a\nb\n");
    }

    #[test]
    fn groups_backspaces_and_ime_composition() {
        let mut ed = editor("abcd");
        ed.sel = Sel::at(4);
        for i in (2..4).rev() {
            ed.text.remove(i);
            ed.record(Sel::at(i + 1), Sel::at(i), true);
            ed.sel = Sel::at(i);
        }
        assert_eq!(ed.text, "ab");
        ed.undo();
        assert_eq!(ed.text, "abcd");

        // 조합 중인 글자는 계속 바뀐다: ㅎ → 하 → 한
        let mut ed = editor("");
        let mut prev = Sel::at(0);
        for s in ["ㅎ", "하", "한"] {
            ed.text = s.to_string();
            let after = Sel { anchor: 0, head: s.len() };
            ed.record(prev, after, true);
            prev = after;
        }
        ed.undo();
        assert_eq!(ed.text, "");
    }

    #[test]
    fn finds_and_replaces() {
        let mut ed = editor("foo bar foo\nfoo");
        ed.sel = Sel::at(5);
        ed.open_find(true);
        if let Some(Bar::Find(f)) = &mut ed.bar {
            f.query = "foo".into();
            f.replace = "x".into();
        }
        ed.find_from_origin();
        assert_eq!(ed.sel, Sel { anchor: 8, head: 11 });
        assert_eq!(ed.hit_index(), Some(1));
        ed.find_next(true);
        assert_eq!(ed.sel, Sel { anchor: 12, head: 15 });
        ed.find_next(true);
        assert_eq!(ed.sel, Sel { anchor: 0, head: 3 });
        ed.find_next(false);
        assert_eq!(ed.sel, Sel { anchor: 12, head: 15 });
        ed.replace_one();
        assert_eq!(ed.text, "foo bar foo\nx");
        assert_eq!(ed.replace_all(), 2);
        assert_eq!(ed.text, "x bar x\nx");
        ed.undo();
        assert_eq!(ed.text, "foo bar foo\nx");
    }

    #[test]
    fn goes_to_line() {
        let mut ed = editor("a\n  b\nc");
        ed.goto_line(2);
        assert_eq!(ed.sel, Sel::at(4));
        ed.goto_line(99);
        assert_eq!(ed.sel, Sel::at(6));
    }

    #[test]
    fn diff_range() {
        assert_eq!(changed("abc", "abXc"), (2, 2, 3));
        assert_eq!(changed("하나", "하늘"), (3, 6, 6));
        assert_eq!(changed("aaa", "aa"), (2, 3, 2));
    }
}
