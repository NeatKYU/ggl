//! VS Code처럼 고치는 동작들 (Tab, Enter, ⌘/, ⌥↑ …)
//! 글 전체와 선택 범위를 받아서 어디를 무엇으로 바꿀지 돌려준다. 화면과 상관없어서 시험하기 쉽다.
//! 위치는 모두 바이트 단위다.

use std::ops::Range;

/// 선택 범위. `head`가 커서 쪽이다 (Shift+화살표로 움직이는 쪽).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Sel {
    pub anchor: usize,
    pub head: usize,
}

impl Sel {
    pub fn at(i: usize) -> Self {
        Self { anchor: i, head: i }
    }

    pub fn start(self) -> usize {
        self.anchor.min(self.head)
    }

    pub fn end(self) -> usize {
        self.anchor.max(self.head)
    }

    pub fn is_empty(self) -> bool {
        self.anchor == self.head
    }

    fn shift(self, by: isize) -> Self {
        let f = |p: usize| p.saturating_add_signed(by);
        Self { anchor: f(self.anchor), head: f(self.head) }
    }
}

/// `range`를 `text`로 바꾸고 선택을 `sel`로 옮긴다. 둘 다 비어 있으면 선택만 옮긴다.
#[derive(Debug, PartialEq, Eq)]
pub struct Change {
    pub range: Range<usize>,
    pub text: String,
    pub sel: Sel,
}

/// 글은 그대로 두고 선택만 옮긴다.
pub fn select(sel: Sel) -> Change {
    Change { range: 0..0, text: String::new(), sel }
}

impl Change {
    pub fn apply(self, text: &mut String) -> Sel {
        if !(self.range.is_empty() && self.text.is_empty()) {
            text.replace_range(self.range, &self.text);
        }
        let clamp = |p: usize| p.min(text.len());
        Sel { anchor: clamp(self.sel.anchor), head: clamp(self.sel.head) }
    }
}

/// 탭 한 칸이 차지하는 칸 수
pub const TAB_WIDTH: usize = 4;

/// 들여쓰기 단위
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Indent {
    Tab,
    Spaces(usize),
}

impl Indent {
    pub fn unit(self) -> String {
        match self {
            Self::Tab => "\t".into(),
            Self::Spaces(n) => " ".repeat(n),
        }
    }

    fn width(self) -> usize {
        match self {
            Self::Tab => TAB_WIDTH,
            Self::Spaces(n) => n,
        }
    }

    /// 파일에서 쓰는 들여쓰기를 알아낸다. 들여쓴 줄이 없으면 확장자로 정한다.
    /// 공백이면 줄과 줄 사이에 늘고 준 폭 중 가장 흔한 것을 단위로 본다.
    pub fn detect(text: &str, path: &str) -> Self {
        let (mut tabs, mut spaces) = (0, 0);
        let mut steps = [0usize; 9];
        let mut prev = 0;
        for line in text.lines().take(10_000) {
            if line.trim().is_empty() {
                continue;
            }
            if line.starts_with('\t') {
                tabs += 1;
                continue;
            }
            let n = line.len() - line.trim_start_matches(' ').len();
            if n > 0 {
                spaces += 1;
            }
            let step = n.abs_diff(prev);
            if (2..=8).contains(&step) {
                steps[step] += 1;
            }
            prev = n;
        }
        if tabs > spaces {
            return Self::Tab;
        }
        if spaces == 0 {
            let name = path.rsplit('/').next().unwrap_or(path);
            return if name.ends_with(".go") || name == "Makefile" || name.ends_with(".mk") {
                Self::Tab
            } else {
                Self::Spaces(4)
            };
        }
        // 같으면 4 > 2 > 8 > 3 순서로 고른다.
        let best = [4, 2, 8, 3].into_iter().max_by_key(|&n| (steps[n], n == 4)).unwrap_or(4);
        Self::Spaces(if steps[best] == 0 { 4 } else { best })
    }
}

/// 언어마다 다른 것들
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lang {
    pub comment: Option<Comment>,
    /// 자동으로 닫는 따옴표
    pub quotes: &'static str,
    /// 줄 끝의 `:` 다음 줄을 들여쓴다 (Python, YAML)
    pub colon: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Comment {
    Line(&'static str),
    Block(&'static str, &'static str),
}

impl Lang {
    pub fn of(path: &str) -> Self {
        let name = path.rsplit('/').next().unwrap_or(path);
        let ext = name.rsplit_once('.').map_or("", |(_, e)| e).to_ascii_lowercase();
        let hash = Some(Comment::Line("#"));
        let comment = match ext.as_str() {
            _ if name.starts_with(".env") => hash,
            _ if matches!(name, "Makefile" | "Dockerfile" | "Gemfile" | "Podfile" | "Brewfile" | "Rakefile") => hash,
            "rs" | "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "m" | "mm" | "java" | "kt" | "kts" | "swift"
            | "go" | "dart" | "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "mts" | "cts" | "cs" | "scala" | "groovy"
            | "gradle" | "php" | "proto" | "zig" | "sol" | "jsonc" | "json5" | "scss" | "less" | "glsl" | "wgsl"
            | "hlsl" | "frag" | "vert" => Some(Comment::Line("//")),
            "py" | "pyi" | "sh" | "bash" | "zsh" | "fish" | "rb" | "pl" | "pm" | "r" | "yaml" | "yml" | "toml"
            | "conf" | "cfg" | "ini" | "properties" | "mk" | "cmake" | "nix" | "tf" | "hcl" | "ex" | "exs" | "jl"
            | "ps1" | "gitignore" | "dockerignore" | "gitattributes" | "editorconfig" | "env" | "gemspec"
            | "podspec" | "rake" | "graphql" | "gql" | "awk" => hash,
            "sql" | "lua" | "hs" | "elm" => Some(Comment::Line("--")),
            "lisp" | "clj" | "cljs" | "cljc" | "el" | "scm" | "rkt" | "asm" | "s" => Some(Comment::Line(";")),
            "tex" | "sty" | "erl" | "hrl" => Some(Comment::Line("%")),
            "vim" => Some(Comment::Line("\"")),
            "html" | "htm" | "xml" | "svg" | "xhtml" | "plist" | "vue" | "svelte" | "md" | "markdown" | "xaml"
            | "storyboard" | "xib" => Some(Comment::Block("<!--", "-->")),
            "css" => Some(Comment::Block("/*", "*/")),
            _ => None,
        };
        let quotes = match ext.as_str() {
            // Rust의 'a(수명), 글에서는 작은따옴표(don't)가 자주 홀로 쓰인다.
            "rs" => "\"",
            "md" | "markdown" => "`",
            _ if comment.is_some() || ext == "json" => "\"'`",
            _ => "",
        };
        let colon = matches!(ext.as_str(), "py" | "pyi" | "yaml" | "yml");
        Self { comment, quotes, colon }
    }
}

pub fn line_start(text: &str, i: usize) -> usize {
    text[..i].rfind('\n').map_or(0, |p| p + 1)
}

pub fn line_end(text: &str, i: usize) -> usize {
    text[i..].find('\n').map_or(text.len(), |p| i + p)
}

/// 줄 앞 공백(스페이스·탭)의 바이트 수
fn leading_ws(line: &str) -> usize {
    line.len() - line.trim_start_matches([' ', '\t']).len()
}

fn is_blank(line: &str) -> bool {
    line.trim().is_empty()
}

/// 선택이 걸친 줄들 (첫 줄 처음 ~ 마지막 줄 끝, 마지막 줄바꿈은 빼고).
/// 여러 줄을 골랐는데 끝이 줄 맨 앞이면 그 줄은 뺀다 (VS Code와 같다).
fn covered(text: &str, sel: Sel) -> (usize, usize) {
    let (s, mut e) = (sel.start(), sel.end());
    if e > s && line_start(text, e) == e {
        e -= 1;
    }
    (line_start(text, s), line_end(text, e))
}

/// 탭은 다음 탭 위치까지로 센 화면상의 열
fn column(s: &str) -> usize {
    s.chars().fold(0, |c, ch| if ch == '\t' { c + TAB_WIDTH - c % TAB_WIDTH } else { c + 1 })
}

/// 선택이 걸친 줄마다 한 군데씩 고친다. `f`는 줄 내용을 받아 (줄 안 위치, 지울 바이트 수, 넣을 글)을 돌려준다.
/// 선택은 고친 만큼 따라 움직인다. 다만 줄 맨 앞에서 시작한 선택은 맨 앞에 그대로 둔다 (줄 전체 선택이 유지되게).
fn edit_lines(text: &str, sel: Sel, f: impl Fn(&str) -> Option<(usize, usize, String)>) -> Option<Change> {
    let (a, b) = covered(text, sel);
    let mut out = String::with_capacity(b - a + 16);
    // (원래 글에서의 위치, 지운 바이트 수, 넣은 바이트 수)
    let mut edits = Vec::new();
    let mut pos = a;
    for (i, line) in text[a..b].split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        match f(line) {
            Some((col, del, ins)) => {
                out.push_str(&line[..col]);
                out.push_str(&ins);
                out.push_str(&line[col + del..]);
                edits.push((pos + col, del, ins.len()));
            }
            None => out.push_str(line),
        }
        pos += line.len() + 1;
    }
    if edits.is_empty() {
        return None;
    }
    let map = |p: usize, sticky: bool| {
        let mut shift = 0isize;
        for &(at, del, ins) in &edits {
            if p < at || (p == at && sticky) {
                break;
            }
            if p < at + del {
                // 지운 범위 안이면 고친 자리 뒤로
                return at.saturating_add_signed(shift) + ins;
            }
            shift += ins as isize - del as isize;
        }
        p.saturating_add_signed(shift)
    };
    let sticky = |p: usize, other: usize| p < other && line_start(text, p) == p;
    let (anchor, head) = (map(sel.anchor, sticky(sel.anchor, sel.head)), map(sel.head, sticky(sel.head, sel.anchor)));
    let sel = Sel { anchor, head };
    Some(Change { range: a..b, text: out, sel })
}

/// ⌘]: 걸친 줄을 한 단계 들여쓴다. 여러 줄이면 빈 줄은 건너뛴다.
pub fn indent(text: &str, sel: Sel, unit: Indent) -> Change {
    let (a, b) = covered(text, sel);
    let multi = text[a..b].contains('\n');
    let unit = unit.unit();
    edit_lines(text, sel, |line| (!multi || !line.is_empty()).then(|| (0, 0, unit.clone())))
        .unwrap_or(select(sel))
}

/// ⌘[, ⇧Tab: 걸친 줄을 한 단계 내어쓴다.
pub fn outdent(text: &str, sel: Sel, unit: Indent) -> Option<Change> {
    let w = unit.width();
    edit_lines(text, sel, |line| {
        let n = if line.starts_with('\t') { 1 } else { line.bytes().take(w).take_while(|&b| b == b' ').count() };
        (n > 0).then(|| (0, n, String::new()))
    })
}

/// Tab: 여러 줄(또는 한 줄 전체)을 골랐으면 들여쓰고, 아니면 선택을 지우고 다음 탭 위치까지 채운다.
pub fn tab(text: &str, sel: Sel, unit: Indent) -> Change {
    let (a, b) = covered(text, sel);
    let whole_line = !sel.is_empty() && sel.start() == a && sel.end() >= b;
    if text[a..b].contains('\n') || whole_line {
        return indent(text, sel, unit);
    }
    let s = sel.start();
    let ins = match unit {
        Indent::Tab => "\t".to_string(),
        Indent::Spaces(n) => " ".repeat(n - column(&text[line_start(text, s)..s]) % n),
    };
    Change { range: s..sel.end(), sel: Sel::at(s + ins.len()), text: ins }
}

/// 이 줄 다음 줄을 한 단계 더 들여써야 하나 (여는 괄호로 끝나면)
fn opens_block(line: &str, lang: &Lang) -> bool {
    match line.trim_end().chars().last() {
        Some('{' | '[' | '(') => true,
        Some(':') => lang.colon,
        _ => false,
    }
}

/// Enter: 윗줄 들여쓰기를 이어 간다. 여는 괄호 뒤면 한 단계 더, `{|}` 사이면 닫는 괄호를 한 줄 아래로 내린다.
pub fn newline(text: &str, sel: Sel, unit: Indent, lang: &Lang) -> Change {
    let (s, e) = (sel.start(), sel.end());
    let ls = line_start(text, s);
    let before = &text[ls..s];
    let after = &text[e..line_end(text, e)];
    if !before.is_empty() && is_blank(before) {
        // 줄 앞 공백에서 Enter: 그 공백은 새 줄로 옮기고 원래 줄은 비운다 (공백만 남은 줄을 만들지 않게).
        return Change { range: ls..e, text: format!("\n{before}"), sel: Sel::at(ls + 1 + before.len()) };
    }
    let ind = &before[..leading_ws(before)];
    let mut ins = format!("\n{ind}");
    let opens = opens_block(before, lang);
    if opens {
        ins.push_str(&unit.unit());
    }
    let cursor = s + ins.len();
    let rest = after.trim_start();
    let pair = matches!(
        (before.trim_end().chars().last(), rest.chars().next()),
        (Some('{'), Some('}')) | (Some('['), Some(']')) | (Some('('), Some(')'))
    );
    let mut end = e;
    if opens && pair {
        ins.push('\n');
        ins.push_str(ind);
        end += after.len() - rest.len();
    }
    Change { range: s..end, text: ins, sel: Sel::at(cursor) }
}

/// ⌘Enter: 커서가 있는 줄 아래에 새 줄을 넣고 거기로 간다.
pub fn line_below(text: &str, sel: Sel, unit: Indent, lang: &Lang) -> Change {
    let (ls, le) = (line_start(text, sel.head), line_end(text, sel.head));
    let line = &text[ls..le];
    let mut ins = format!("\n{}", &line[..leading_ws(line)]);
    if opens_block(line, lang) {
        ins.push_str(&unit.unit());
    }
    Change { range: le..le, sel: Sel::at(le + ins.len()), text: ins }
}

/// ⌘⇧Enter: 커서가 있는 줄 위에 새 줄을 넣고 거기로 간다.
pub fn line_above(text: &str, sel: Sel) -> Change {
    let (ls, le) = (line_start(text, sel.head), line_end(text, sel.head));
    let ind = &text[ls..ls + leading_ws(&text[ls..le])];
    Change { range: ls..ls, text: format!("{ind}\n"), sel: Sel::at(ls + ind.len()) }
}

/// ⌥↑ ⌥↓: 걸친 줄을 한 줄 위나 아래로 옮긴다.
pub fn move_lines(text: &str, sel: Sel, up: bool) -> Option<Change> {
    let (a, b) = covered(text, sel);
    let block = &text[a..b];
    if up {
        if a == 0 {
            return None;
        }
        let pa = line_start(text, a - 1);
        let prev = &text[pa..a - 1];
        Some(Change { range: pa..b, text: format!("{block}\n{prev}"), sel: sel.shift(-(prev.len() as isize + 1)) })
    } else {
        if b >= text.len() {
            return None;
        }
        let nb = line_end(text, b + 1);
        let next = &text[b + 1..nb];
        Some(Change { range: a..nb, text: format!("{next}\n{block}"), sel: sel.shift(next.len() as isize + 1) })
    }
}

/// ⇧⌥↑ ⇧⌥↓: 걸친 줄을 위나 아래에 복사한다. 커서는 복사본(↓면 아래쪽)에 둔다.
pub fn copy_lines(text: &str, sel: Sel, up: bool) -> Change {
    let (a, b) = covered(text, sel);
    let block = &text[a..b];
    if up {
        Change { range: a..a, text: format!("{block}\n"), sel }
    } else {
        Change { range: b..b, text: format!("\n{block}"), sel: sel.shift(block.len() as isize + 1) }
    }
}

/// ⌘⇧K: 걸친 줄을 지운다. 커서는 다음 줄(마지막 줄이었으면 윗줄)의 같은 열로.
pub fn delete_lines(text: &str, sel: Sel) -> Change {
    let (a, b) = covered(text, sel);
    let col = text[line_start(text, sel.head)..sel.head].chars().count();
    let place = |start: usize, line: &str| start + line.char_indices().nth(col).map_or(line.len(), |(i, _)| i);
    if b < text.len() {
        let next = &text[b + 1..line_end(text, b + 1)];
        Change { range: a..b + 1, text: String::new(), sel: Sel::at(place(a, next)) }
    } else if a > 0 {
        let pa = line_start(text, a - 1);
        Change { range: a - 1..b, text: String::new(), sel: Sel::at(place(pa, &text[pa..a - 1])) }
    } else {
        Change { range: a..b, text: String::new(), sel: Sel::at(a) }
    }
}

/// ⌘L: 커서가 있는 줄을 줄바꿈까지 고른다. 이미 줄 단위로 골랐으면 다음 줄까지 늘린다.
pub fn select_line(text: &str, sel: Sel) -> Sel {
    let (a, b) = covered(text, sel);
    let past = |i: usize| (i + 1).min(text.len());
    let whole = !sel.is_empty() && sel.start() == a && sel.end() == past(b);
    let end = if whole && b < text.len() { past(line_end(text, b + 1)) } else { past(b) };
    Sel { anchor: a, head: end }
}

/// ⌘/: 걸친 줄을 주석으로 만들거나 푼다.
pub fn toggle_comment(text: &str, sel: Sel, comment: Comment) -> Option<Change> {
    let (a, b) = covered(text, sel);
    match comment {
        Comment::Line(t) => {
            let lines: Vec<&str> = text[a..b].split('\n').collect();
            let all_blank = lines.iter().all(|l| is_blank(l));
            let targets = || lines.iter().filter(|l| all_blank || !is_blank(l));
            if !all_blank && targets().all(|l| l.trim_start().starts_with(t)) {
                return edit_lines(text, sel, |line| {
                    let ws = leading_ws(line);
                    let rest = line[ws..].strip_prefix(t)?;
                    Some((ws, t.len() + usize::from(rest.starts_with(' ')), String::new()))
                });
            }
            // 가장 덜 들여쓴 줄에 맞춰서 기호를 넣는다 (빈 줄은 건너뛴다).
            let col = targets().map(|l| leading_ws(l)).min().unwrap_or(0);
            let mark = format!("{t} ");
            edit_lines(text, sel, |line| (all_blank || !is_blank(line)).then(|| (col.min(line.len()), 0, mark.clone())))
        }
        Comment::Block(open, close) => {
            let region = &text[a..b];
            let start = a + leading_ws(region);
            let end = a + region.trim_end().len();
            if start >= end {
                let ins = format!("{open}  {close}");
                return Some(Change { range: b..b, sel: Sel::at(b + open.len() + 1), text: ins });
            }
            let inner = &text[start..end];
            let (body, front, back) = match inner.strip_prefix(open).and_then(|s| s.strip_suffix(close)) {
                // 이미 주석이면 벗긴다 (기호 옆 공백 하나씩도).
                Some(body) => {
                    let lead = usize::from(body.starts_with(' '));
                    let trail = usize::from(body.len() > lead && body.ends_with(' '));
                    let body = &body[lead..body.len() - trail];
                    (body.to_string(), -((open.len() + lead) as isize), -((inner.len() - body.len()) as isize))
                }
                None => {
                    let added = (open.len() + close.len()) as isize + 2;
                    (format!("{open} {inner} {close}"), open.len() as isize + 1, added)
                }
            };
            let new_len = body.len();
            let map = |p: usize| {
                if p <= start {
                    p
                } else if p >= end {
                    p.saturating_add_signed(back)
                } else {
                    p.saturating_add_signed(front).clamp(start, start + new_len)
                }
            };
            Some(Change { range: start..end, text: body, sel: Sel { anchor: map(sel.anchor), head: map(sel.head) } })
        }
    }
}

/// 여는 괄호·따옴표의 짝
pub fn closer(c: char) -> Option<char> {
    match c {
        '(' => Some(')'),
        '[' => Some(']'),
        '{' => Some('}'),
        '"' | '\'' | '`' => Some(c),
        _ => None,
    }
}

/// 여는 괄호나 따옴표를 쳤을 때: 선택이 있으면 그것을 감싸고, 뒤가 비어 있으면 닫는 짝도 넣는다.
pub fn open_pair(text: &str, sel: Sel, c: char, lang: &Lang) -> Option<Change> {
    let close = closer(c)?;
    let quote = c == close;
    if quote && !lang.quotes.contains(c) {
        return None;
    }
    let (s, e) = (sel.start(), sel.end());
    if s != e {
        let ins = format!("{c}{}{close}", &text[s..e]);
        return Some(Change { range: s..e, text: ins, sel: sel.shift(c.len_utf8() as isize) });
    }
    // 뒤에 글자가 붙어 있으면 닫지 않는다 (VS Code의 autoCloseBefore).
    if !text[s..].chars().next().is_none_or(|n| n.is_whitespace() || ";:.,=}])>".contains(n)) {
        return None;
    }
    // 단어 바로 뒤의 따옴표는 닫지 않는다 (don't).
    if quote && text[..s].chars().next_back().is_some_and(|p| p.is_alphanumeric() || p == '_' || p == c) {
        return None;
    }
    Some(Change { range: s..s, text: format!("{c}{close}"), sel: Sel::at(s + c.len_utf8()) })
}

/// 공백뿐인 줄에서 닫는 괄호를 치면 짝이 되는 여는 괄호의 줄에 맞춰 내어쓴다.
pub fn close_bracket(text: &str, sel: Sel, c: char) -> Option<Change> {
    let open = match c {
        '}' => '{',
        ']' => '[',
        ')' => '(',
        _ => return None,
    };
    let s = sel.start();
    let ls = line_start(text, s);
    let before = &text[ls..s];
    if !sel.is_empty() || before.is_empty() || !is_blank(before) {
        return None;
    }
    // 짝을 거꾸로 찾는다 (문자열·주석 안은 따지지 않는다).
    let mut depth = 0;
    let found = text[..ls].char_indices().rev().take(200_000).find(|&(_, ch)| {
        if ch == c {
            depth += 1;
        } else if ch == open {
            if depth == 0 {
                return true;
            }
            depth -= 1;
        }
        false
    })?;
    let ols = line_start(text, found.0);
    let ind = &text[ols..ols + leading_ws(&text[ols..])];
    if ind == before {
        return None;
    }
    Some(Change { range: ls..s, text: format!("{ind}{c}"), sel: Sel::at(ls + ind.len() + c.len_utf8()) })
}

/// 줄 앞 공백에서 Backspace: 이전 탭 위치까지 지운다.
pub fn backspace_indent(text: &str, sel: Sel, unit: Indent) -> Option<Change> {
    let Indent::Spaces(n) = unit else { return None };
    let s = sel.head;
    let before = &text[line_start(text, s)..s];
    if !sel.is_empty() || before.is_empty() || !before.bytes().all(|b| b == b' ') {
        return None;
    }
    let col = before.len();
    let del = col - (col - 1) / n * n;
    Some(Change { range: s - del..s, text: String::new(), sel: Sel::at(s - del) })
}

/// 짝 사이(`(|)`)에서 Backspace: 둘 다 지운다.
pub fn backspace_pair(text: &str, sel: Sel) -> Option<Change> {
    let s = sel.head;
    let prev = text[..s].chars().next_back()?;
    let next = text[s..].chars().next()?;
    (sel.is_empty() && closer(prev) == Some(next)).then(|| Change {
        range: s - prev.len_utf8()..s + next.len_utf8(),
        text: String::new(),
        sel: Sel::at(s - prev.len_utf8()),
    })
}

/// Home, ⌘←: 줄의 첫 글자로. 이미 거기 있으면 줄 맨 앞으로.
pub fn home(text: &str, sel: Sel, extend: bool) -> Sel {
    let ls = line_start(text, sel.head);
    let first = ls + leading_ws(&text[ls..]);
    let to = if sel.head == first { ls } else { first };
    if extend { Sel { anchor: sel.anchor, head: to } } else { Sel::at(to) }
}

/// 선택 없이 ⌘C·⌘X 할 때 복사할 줄 전체 (끝에 줄바꿈을 붙인다)
pub fn whole_line(text: &str, sel: Sel) -> String {
    let (ls, le) = (line_start(text, sel.head), line_end(text, sel.head));
    format!("{}\n", &text[ls..le])
}

/// 줄 전체를 복사한 것을 붙여넣으면 커서가 있는 줄 위에 넣는다.
pub fn paste_line(text: &str, sel: Sel, clip: &str) -> Change {
    let ls = line_start(text, sel.head);
    Change { range: ls..ls, text: clip.to_string(), sel: sel.shift(clip.len() as isize) }
}

/// 글에서 찾은 곳들. 대소문자를 무시할 때도 ASCII만 무시해서 위치가 바뀌지 않는다.
pub fn find_all(text: &str, query: &str, case: bool, limit: usize) -> Vec<Range<usize>> {
    if query.is_empty() {
        return Vec::new();
    }
    let hits = |hay: &str, needle: &str| hay.match_indices(needle).map(|(i, m)| i..i + m.len()).take(limit).collect();
    if case { hits(text, query) } else { hits(&text.to_ascii_lowercase(), &query.to_ascii_lowercase()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SP4: Indent = Indent::Spaces(4);

    /// "ab|c"처럼 `|`로 커서를, "a«bc»d"처럼 선택을 표시한 글을 읽는다 («가 anchor, »가 head).
    /// "a»bc«d"면 거꾸로 고른 것.
    fn parse(marked: &str) -> (String, Sel) {
        let mut text = String::new();
        let (mut open, mut close, mut bar) = (None, None, None);
        for c in marked.chars() {
            match c {
                '|' => bar = Some(text.len()),
                '«' => open = Some(text.len()),
                '»' => close = Some(text.len()),
                _ => text.push(c),
            }
        }
        let sel = match (bar, open, close) {
            (Some(i), _, _) => Sel::at(i),
            (_, Some(a), Some(h)) => Sel { anchor: a, head: h },
            _ => panic!("커서 표시가 없어요: {marked}"),
        };
        (text, sel)
    }

    fn show(text: &str, sel: Sel) -> String {
        let mut out = text.to_string();
        if sel.is_empty() {
            out.insert(sel.head, '|');
        } else {
            // 뒤쪽부터 넣어야 앞 위치가 안 바뀐다.
            let forward = sel.anchor < sel.head;
            out.insert(sel.end(), if forward { '»' } else { '«' });
            out.insert(sel.start(), if forward { '«' } else { '»' });
        }
        out
    }

    fn run(marked: &str, f: impl Fn(&str, Sel) -> Option<Change>) -> String {
        let (mut text, sel) = parse(marked);
        match f(&text, sel) {
            Some(c) => {
                let sel = c.apply(&mut text);
                show(&text, sel)
            }
            None => "없음".to_string(),
        }
    }

    #[test]
    fn enter_keeps_indent_and_opens_blocks() {
        let lang = Lang::of("a.rs");
        let enter = |m: &str| run(m, |t, s| Some(newline(t, s, SP4, &lang)));
        assert_eq!(enter("    let a = 1;|"), "    let a = 1;\n    |");
        assert_eq!(enter("fn main() {|"), "fn main() {\n    |");
        assert_eq!(enter("    if x {|}"), "    if x {\n        |\n    }");
        assert_eq!(enter("foo(|)"), "foo(\n    |\n)");
        // 공백뿐인 줄의 공백은 새 줄로 옮긴다.
        assert_eq!(enter("    |"), "\n    |");
        assert_eq!(enter("    |bar"), "\n    |bar");
        assert_eq!(enter("ab«cd»ef"), "ab\n|ef");
        let py = Lang::of("a.py");
        assert_eq!(run("def f():|", |t, s| Some(newline(t, s, SP4, &py))), "def f():\n    |");
        assert_eq!(enter("a:|"), "a:\n|");
    }

    #[test]
    fn tab_indents_or_fills_to_tab_stop() {
        let tab = |m: &str, unit| run(m, |t, s| Some(super::tab(t, s, unit)));
        assert_eq!(tab("ab|", SP4), "ab  |");
        assert_eq!(tab("|x", Indent::Spaces(2)), "  |x");
        assert_eq!(tab("a|b", Indent::Tab), "a\t|b");
        assert_eq!(tab("a«b»c", SP4), "a   |c");
        // 여러 줄이면 줄마다 들여쓰고 빈 줄은 건너뛴다. 맨 앞에서 시작한 선택은 맨 앞에 남는다.
        assert_eq!(tab("«a\n\nb»", SP4), "«    a\n\n    b»");
        assert_eq!(tab("x«a\nb»", SP4), "    x«a\n    b»");
        // 한 줄 전체를 골랐으면 들여쓴다.
        assert_eq!(tab("«abc»", SP4), "«    abc»");
    }

    #[test]
    fn outdent_removes_one_level() {
        let out = |m: &str| run(m, |t, s| outdent(t, s, SP4));
        assert_eq!(out("      a|"), "  a|");
        assert_eq!(out("  |a"), "|a");
        assert_eq!(out("\tb|"), "b|");
        assert_eq!(out("«    a\n  b\nc»"), "«a\nb\nc»");
        assert_eq!(out("a|"), "없음");
        assert_eq!(run("a|\nb", |t, s| Some(indent(t, s, SP4))), "    a|\nb");
    }

    #[test]
    fn moves_and_copies_lines() {
        let mv = |m: &str, up| run(m, |t, s| move_lines(t, s, up));
        assert_eq!(mv("a\nb|\nc", true), "b|\na\nc");
        assert_eq!(mv("a\nb|\nc", false), "a\nc\nb|");
        assert_eq!(mv("a|\nb", true), "없음");
        assert_eq!(mv("a\nb|", false), "없음");
        // 다음 줄 맨 앞까지 고른 것은 그 줄을 빼고 옮긴다.
        assert_eq!(mv("x\n«a\nb\n»c", false), "x\nc\n«a\nb»");
        assert_eq!(mv("x\n«a\nb\n»c", true), "«a\nb\n»x\nc");
        let cp = |m: &str, up| run(m, |t, s| Some(copy_lines(t, s, up)));
        assert_eq!(cp("a|b\nc", false), "ab\na|b\nc");
        assert_eq!(cp("a|b\nc", true), "a|b\nab\nc");
    }

    #[test]
    fn deletes_and_selects_lines() {
        let del = |m: &str| run(m, |t, s| Some(delete_lines(t, s)));
        assert_eq!(del("abc|\nde\nf"), "de|\nf");
        assert_eq!(del("a\nbc|"), "a|");
        assert_eq!(del("only|"), "|");
        assert_eq!(del("x\n«a\nb»\ny"), "x\ny|");
        let line = |m: &str| run(m, |t, s| Some(select(select_line(t, s))));
        assert_eq!(line("a|b\nc"), "«ab\n»c");
        assert_eq!(line("«ab\n»c\nd"), "«ab\nc\n»d");
        assert_eq!(line("a\nb|"), "a\n«b»");
    }

    #[test]
    fn toggles_line_comments() {
        let c = Comment::Line("//");
        let toggle = |m: &str| run(m, |t, s| toggle_comment(t, s, c));
        assert_eq!(toggle("    let a|;"), "    // let a|;");
        assert_eq!(toggle("    // let a|;"), "    let a|;");
        assert_eq!(toggle("    //let a|;"), "    let a|;");
        // 가장 덜 들여쓴 줄에 맞추고 빈 줄은 건너뛴다.
        assert_eq!(toggle("«  a\n\n    b»"), "«  // a\n\n  //   b»");
        assert_eq!(toggle("«  // a\n\n  //   b»"), "«  a\n\n    b»");
        // 섞여 있으면 모두 주석으로
        assert_eq!(toggle("«// a\nb»"), "«// // a\n// b»");
        assert_eq!(toggle("|"), "// |");
    }

    #[test]
    fn toggles_block_comments() {
        let c = Comment::Block("<!--", "-->");
        let toggle = |m: &str| run(m, |t, s| toggle_comment(t, s, c));
        assert_eq!(toggle("  <p>hi|</p>"), "  <!-- <p>hi|</p> -->");
        assert_eq!(toggle("  <!-- <p>hi|</p> -->"), "  <p>hi|</p>");
        assert_eq!(toggle("|"), "<!-- | -->");
    }

    #[test]
    fn auto_closes_pairs() {
        let lang = Lang::of("a.ts");
        let open = |m: &str, c| run(m, |t, s| open_pair(t, s, c, &lang));
        assert_eq!(open("f|", '('), "f(|)");
        assert_eq!(open("f|x", '('), "없음");
        assert_eq!(open("f| ", '['), "f[|] ");
        assert_eq!(open("a = |;", '"'), "a = \"|\";");
        assert_eq!(open("don|", '\''), "없음");
        assert_eq!(open("«abc»", '"'), "\"«abc»\"");
        assert_eq!(run("x|", |t, s| open_pair(t, s, '\'', &Lang::of("a.rs"))), "없음");
        assert_eq!(run("a(|)", backspace_pair), "a|");
        assert_eq!(run("a(|x", backspace_pair), "없음");
    }

    #[test]
    fn outdents_closing_brackets() {
        let close = |m: &str| run(m, |t, s| close_bracket(t, s, '}'));
        assert_eq!(close("  if a {\n    x\n      |"), "  if a {\n    x\n  }|");
        assert_eq!(close("{\n  {\n  }\n    |"), "{\n  {\n  }\n}|");
        assert_eq!(close("a {\n  x|"), "없음");
    }

    #[test]
    fn backspace_and_home() {
        let bs = |m: &str| run(m, |t, s| backspace_indent(t, s, SP4));
        assert_eq!(bs("        |x"), "    |x");
        assert_eq!(bs("      |"), "    |");
        assert_eq!(bs("  a |"), "없음");
        let home = |m: &str, extend| run(m, |t, s| Some(select(super::home(t, s, extend))));
        assert_eq!(home("    ab|c", false), "    |abc");
        assert_eq!(home("    |abc", false), "|    abc");
        assert_eq!(home("|    abc", false), "    |abc");
        assert_eq!(home("x\n  ab|c", true), "x\n  »ab«c");
    }

    #[test]
    fn line_clipboard() {
        let (text, sel) = parse("ab|c\nd");
        assert_eq!(whole_line(&text, sel), "abc\n");
        assert_eq!(run("x\ny|z", |t, s| Some(paste_line(t, s, "abc\n"))), "x\nabc\ny|z");
        assert_eq!(run("a|b", |t, s| Some(line_below(t, s, SP4, &Lang::of("a.rs")))), "ab\n|");
        assert_eq!(run("  a {|", |t, s| Some(line_below(t, s, SP4, &Lang::of("a.rs")))), "  a {\n      |");
        assert_eq!(run("  a|b", |t, s| Some(line_above(t, s))), "  |\n  ab");
    }

    #[test]
    fn detects_indent() {
        assert_eq!(Indent::detect("a\n  b\n    c\n  d\n", "x.ts"), Indent::Spaces(2));
        assert_eq!(Indent::detect("a\n    b\n        c\n", "x.rs"), Indent::Spaces(4));
        assert_eq!(Indent::detect("a\n\tb\n\t\tc\n", "x.c"), Indent::Tab);
        assert_eq!(Indent::detect("a\nb\n", "x.go"), Indent::Tab);
        assert_eq!(Indent::detect("a\nb\n", "x.py"), Indent::Spaces(4));
    }

    #[test]
    fn finds_ignoring_ascii_case() {
        assert_eq!(find_all("Ab ab 가ab", "AB", false, 10), vec![0..2, 3..5, 9..11]);
        assert_eq!(find_all("Ab ab", "ab", true, 10), vec![3..5]);
        assert_eq!(find_all("aaa", "a", true, 2), vec![0..1, 1..2]);
    }
}
