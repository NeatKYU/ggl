//! 줄 번호 칸의 변경 표시: HEAD와 비교해서 추가(초록)·수정(파랑)·삭제(빨강 삼각형)를 단다.
//! 고칠 때마다 다시 비교하므로, 앞뒤의 같은 줄은 건너뛰고 가운데만 Myers 알고리즘으로 비교한다.

use std::hash::{DefaultHasher, Hash, Hasher};

/// 이보다 많이 다르면 가운데를 통째로 바뀐 것으로 본다 (비교 시간이 다른 줄 수에 비례해서).
const MAX_EDITS: usize = 300;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Added,
    Modified,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Marks {
    /// 지금 글의 줄마다
    pub lines: Vec<Option<Mark>>,
    /// 이 줄 바로 앞에서 줄이 지워졌다 (줄 수와 같으면 파일 끝). 작은 것부터.
    pub deleted: Vec<usize>,
}

/// 비교용 줄 값. git diff가 보여주는 줄과 맞추려고 탭은 공백 넷으로, 끝의 `\r`은 떼고 본다.
pub fn line_hash(line: &str) -> u64 {
    let line = line.strip_suffix('\r').unwrap_or(line);
    let mut h = DefaultHasher::new();
    if line.contains('\t') {
        line.replace('\t', "    ").hash(&mut h);
    } else {
        line.hash(&mut h);
    }
    h.finish()
}

/// 글의 줄 값들. 마지막 줄바꿈 뒤의 빈 줄은 뺀다.
pub fn text_hashes(text: &str) -> Vec<u64> {
    let text = text.strip_suffix('\n').unwrap_or(text);
    if text.is_empty() {
        return Vec::new();
    }
    text.split('\n').map(line_hash).collect()
}

/// `old`(HEAD)와 `new`(지금)를 비교한다.
pub fn compare(old: &[u64], new: &[u64]) -> Marks {
    let mut marks = Marks { lines: vec![None; new.len()], deleted: Vec::new() };
    let pre = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let suf = old[pre..].iter().rev().zip(new[pre..].iter().rev()).take_while(|(a, b)| a == b).count();
    let (a, b) = (&old[pre..old.len() - suf], &new[pre..new.len() - suf]);
    let same = myers(a, b, MAX_EDITS).unwrap_or_default();
    let (mut i, mut j) = (0, 0);
    for (si, sj) in same.into_iter().chain([(a.len(), b.len())]) {
        let at = pre + j;
        let mark = match (si - i, sj - j) {
            (0, 0) => None,
            (_, 0) => {
                marks.deleted.push(at);
                None
            }
            (0, _) => Some(Mark::Added),
            _ => Some(Mark::Modified),
        };
        marks.lines[at..pre + sj].fill(mark);
        (i, j) = (si + 1, sj + 1);
    }
    marks
}

/// 같은 줄 쌍 (a 번호, b 번호)을 앞에서부터. 다른 줄이 `limit`개보다 많으면 None.
/// <http://www.xmailserver.org/diff2.pdf>, 되짚기는 <https://blog.jcoglan.com/2017/02/15/the-myers-diff-algorithm-part-2/>
fn myers(a: &[u64], b: &[u64], limit: usize) -> Option<Vec<(usize, usize)>> {
    let (n, m) = (a.len() as isize, b.len() as isize);
    let limit = limit.min(a.len() + b.len()) as isize;
    let at = |k: isize| (k + limit + 1) as usize;
    let mut v = vec![0isize; 2 * limit as usize + 3];
    // 단계마다 그 단계를 시작할 때의 v
    let mut trace = Vec::new();
    for d in 0..=limit {
        trace.push(v.clone());
        for k in (-d..=d).step_by(2) {
            let down = k == -d || (k != d && v[at(k - 1)] < v[at(k + 1)]);
            let mut x = if down { v[at(k + 1)] } else { v[at(k - 1)] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                (x, y) = (x + 1, y + 1);
            }
            v[at(k)] = x;
            if x >= n && y >= m {
                return Some(backtrack(&trace, n, m, at));
            }
        }
    }
    None
}

fn backtrack(trace: &[Vec<isize>], n: isize, m: isize, at: impl Fn(isize) -> usize) -> Vec<(usize, usize)> {
    let (mut x, mut y) = (n, m);
    let mut same = Vec::new();
    for (d, v) in trace.iter().enumerate().rev() {
        let d = d as isize;
        let k = x - y;
        let prev_k = if k == -d || (k != d && v[at(k - 1)] < v[at(k + 1)]) { k + 1 } else { k - 1 };
        let prev_x = v[at(prev_k)];
        let prev_y = prev_x - prev_k;
        while x > prev_x && y > prev_y {
            (x, y) = (x - 1, y - 1);
            same.push((x as usize, y as usize));
        }
        (x, y) = (prev_x, prev_y);
    }
    same.reverse();
    same
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marks(old: &str, new: &str) -> Marks {
        compare(&text_hashes(old), &text_hashes(new))
    }

    #[test]
    fn marks_added_modified_and_deleted_lines() {
        use Mark::*;
        // c, d가 c2 한 줄로 바뀌면 수정이다.
        let m = marks("a\nb\nc\nd\n", "a\nx\nb\nc2\n");
        assert_eq!(m.lines, vec![None, Some(Added), None, Some(Modified)]);
        assert!(m.deleted.is_empty());

        let m = marks("a\nb\nc\n", "a\nc\n");
        assert_eq!(m.lines, vec![None, None]);
        assert_eq!(m.deleted, vec![1]);
        // 파일 끝에서 지운 줄
        assert_eq!(marks("a\nb\n", "a\n").deleted, vec![1]);

        let m = marks("", "a\nb");
        assert_eq!(m.lines, vec![Some(Added), Some(Added)]);
        assert_eq!(marks("a\n", "a\n"), Marks { lines: vec![None], deleted: vec![] });
    }

    #[test]
    fn treats_tabs_and_crlf_like_git_diff_lines() {
        // git diff에서 읽은 줄은 탭이 공백 넷으로 바뀌어 있다.
        assert_eq!(compare(&[line_hash("    x")], &text_hashes("\tx\r\n")).lines, vec![None]);
    }

    #[test]
    fn gives_up_on_huge_differences() {
        let old: Vec<u64> = (0..1000).collect();
        let new: Vec<u64> = (0..1000).map(|i| if i % 2 == 0 { i } else { i + 5000 }).collect();
        let m = compare(&old, &new);
        // 가운데를 통째로 수정으로 본다.
        assert_eq!(m.lines[0], None);
        assert!(m.lines[1..999].iter().all(|&l| l == Some(Mark::Modified)));
        assert_eq!(m.lines[999], Some(Mark::Modified));
    }
}
