//! 깃 그래프에서 저장소를 바꾸는 작업: 체크아웃, 풀, 푸시, 리모트 새로고침, 머지, 체리픽, 태그, 멈춘 작업 취소.
//! 어떤 커밋에서 무엇을 할 수 있는지는 여기서 정하고 (egui 앱 src/ops.rs와 같은 규칙), 화면은 받은 메뉴를 보여 주기만 한다.
//! 강제 푸시나 리셋처럼 남의 커밋이나 내 변경을 지우는 작업은 없다.
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::git::git;

/// 네트워크를 쓰는 명령(fetch, pull, push)이 기다리는 최대 시간
const NETWORK_TIMEOUT: Duration = Duration::from_secs(120);

/// 충돌 등으로 중간에 멈춰 있는 작업
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InProgress {
    Merge,
    CherryPick,
    Rebase,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Op {
    /// 로컬 브랜치로 전환
    Checkout { branch: String },
    /// 리모트 브랜치(origin/x)를 따라가는 로컬 브랜치 x를 만들어 전환
    CheckoutRemote { remote: String },
    /// 리모트의 변경을 받아 현재 브랜치에 합침
    Pull,
    /// 로컬 브랜치를 리모트에 올림. `refspec`은 `main` 또는 `로컬:리모트`.
    /// `upstream`이면 리모트에 새 브랜치를 만들고 따라가게 설정한다. 강제 푸시는 하지 않는다.
    Push { remote: String, refspec: String, upstream: bool },
    /// 리모트 새로고침: 리모트 브랜치(origin/…)와 태그만 바뀌고 내 브랜치와 파일은 그대로다
    Fetch,
    /// 브랜치나 커밋을 현재 브랜치에 머지
    Merge { what: String },
    /// 커밋 하나를 현재 브랜치에 복사
    CherryPick { sha: String },
    /// 충돌로 멈춰 있는 머지·체리픽·리베이스를 취소
    Abort { state: InProgress },
    /// 커밋에 태그. 메시지가 있으면 주석 태그(`-a`), 없으면 가벼운 태그.
    Tag { name: String, sha: String, message: Option<String> },
    /// 태그를 리모트에 올림 (`refname`은 `refs/tags/v1`). 리모트의 같은 이름 태그는 덮어쓰지 않는다.
    PushTag { remote: String, refname: String },
}

impl Op {
    fn args(&self) -> Vec<&str> {
        match self {
            Op::Checkout { branch } => vec!["switch", branch],
            Op::CheckoutRemote { remote } => vec!["switch", "--track", remote],
            Op::Pull => vec!["pull"],
            Op::Push { remote, refspec, upstream } => {
                let mut args = vec!["push"];
                if *upstream {
                    args.push("--set-upstream");
                }
                args.extend([remote.as_str(), refspec.as_str()]);
                args
            }
            Op::Fetch => vec!["fetch", "--all", "--prune", "--quiet"],
            Op::Merge { what } => vec!["merge", "--no-edit", what],
            Op::CherryPick { sha } => vec!["cherry-pick", sha],
            Op::Abort { state: InProgress::Merge } => vec!["merge", "--abort"],
            Op::Abort { state: InProgress::CherryPick } => vec!["cherry-pick", "--abort"],
            Op::Abort { state: InProgress::Rebase } => vec!["rebase", "--abort"],
            Op::Tag { name, sha, message } => {
                let mut args = vec!["tag"];
                if let Some(message) = message {
                    args.extend(["-a", "-m", message.as_str()]);
                }
                args.extend([name.as_str(), sha.as_str()]);
                args
            }
            Op::PushTag { remote, refname } => vec!["push", remote, refname],
        }
    }

    /// 확인 창에 보여 줄 명령 (해시는 짧게)
    pub fn command(&self) -> String {
        let args: Vec<&str> = self.args().into_iter().map(short).collect();
        format!("git {}", args.join(" "))
    }

    /// 체크아웃·리모트 새로고침은 바로 하고, 커밋 기록이나 리모트를 바꾸는 작업은 먼저 묻는다.
    /// 태그 만들기는 이름을 넣는 창이 확인을 겸한다.
    fn needs_confirm(&self) -> bool {
        !matches!(self, Op::Checkout { .. } | Op::CheckoutRemote { .. } | Op::Fetch | Op::Tag { .. })
    }

    fn network(&self) -> bool {
        matches!(self, Op::Pull | Op::Push { .. } | Op::Fetch | Op::PushTag { .. })
    }

    fn progress(&self) -> &'static str {
        match self {
            Op::Checkout { .. } | Op::CheckoutRemote { .. } => "체크아웃하는 중…",
            Op::Pull => "풀 받는 중…",
            Op::Push { .. } => "푸시하는 중…",
            Op::Fetch => "리모트 가져오는 중…",
            Op::Merge { .. } => "머지하는 중…",
            Op::CherryPick { .. } => "체리픽하는 중…",
            Op::Abort { .. } => "취소하는 중…",
            Op::Tag { .. } => "태그 만드는 중…",
            Op::PushTag { .. } => "태그 푸시하는 중…",
        }
    }

    fn failed(&self) -> &'static str {
        match self {
            Op::Checkout { .. } | Op::CheckoutRemote { .. } => "체크아웃하지 못했어요",
            Op::Pull => "풀 받지 못했어요",
            Op::Push { .. } => "푸시하지 못했어요",
            Op::Fetch => "리모트를 가져오지 못했어요",
            Op::Merge { .. } => "머지하지 못했어요",
            Op::CherryPick { .. } => "체리픽하지 못했어요",
            Op::Abort { .. } => "취소하지 못했어요",
            Op::Tag { .. } => "태그를 만들지 못했어요",
            Op::PushTag { .. } => "태그를 푸시하지 못했어요",
        }
    }

    /// 확인 창의 설명
    fn hint(&self) -> Option<&'static str> {
        match self {
            Op::Pull => Some("리모트의 새 커밋을 받아서 현재 브랜치에 합쳐요."),
            Op::Push { upstream: true, .. } => {
                Some("리모트에 올리고, 앞으로 이 브랜치가 그 리모트 브랜치를 따라가게 설정해요. 리모트에 없으면 새로 만들어요.")
            }
            Op::Push { .. } => Some("로컬 커밋을 리모트에 올려요. 리모트에 내가 받지 않은 커밋이 있으면 덮어쓰지 않고 거절돼요."),
            Op::Merge { .. } => Some("충돌이 없으면 현재 브랜치에 바로 합쳐져요."),
            Op::CherryPick { .. } => Some("이 커밋의 변경만 현재 브랜치에 새 커밋으로 복사해요."),
            Op::Abort { .. } => Some("충돌을 해결하던 내용은 사라지고, 시작하기 전 상태로 돌아가요."),
            Op::PushTag { .. } => Some("태그를 리모트에 올려요. 리모트에 같은 이름의 다른 태그가 있으면 덮어쓰지 않고 거절돼요."),
            _ => None,
        }
    }
}

/// 메뉴·단추 하나: 보여 줄 말과 실행할 작업, 확인 창에 쓸 것
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub text: String,
    pub op: Op,
    /// 실행 전에 확인 창으로 묻는다
    pub confirm: bool,
    pub command: String,
    pub hint: Option<String>,
    pub progress: String,
    pub failed: String,
}

fn item(text: String, op: Op) -> Item {
    Item {
        confirm: op.needs_confirm(),
        command: op.command(),
        hint: op.hint().map(String::from),
        progress: op.progress().into(),
        failed: op.failed().into(),
        text,
        op,
    }
}

fn short(s: &str) -> &str {
    let is_hash = s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit());
    if is_hash { &s[..7] } else { s }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Branch,
    Remote,
    Tag,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Label {
    pub name: String,
    pub kind: Kind,
    /// 지금 있는 브랜치
    pub is_head: bool,
}

/// 메뉴를 정하는 데 드는 저장소 상태
#[derive(Debug, Default)]
pub struct State {
    pub head: Option<String>,
    pub head_branch: Option<String>,
    /// 현재 브랜치가 따라가는 리모트 브랜치 (origin/main). 없으면 풀을 할 수 없다.
    pub upstream: Option<String>,
    /// 로컬 브랜치 → 따라가는 브랜치
    pub upstreams: HashMap<String, String>,
    pub remotes: Vec<String>,
    /// 로컬 브랜치 이름
    pub branches: Vec<String>,
    /// 리모트 브랜치 (origin/main)
    pub remote_refs: Vec<String>,
    pub tags: Vec<String>,
    pub in_progress: Option<InProgress>,
    /// 커밋 → 그 커밋을 가리키는 라벨 (로컬 브랜치, 리모트, 태그 순)
    pub refs: HashMap<String, Vec<Label>>,
}

/// 저장소 상태를 읽는다 (git 명령 대여섯 번, 수십 ms)
pub fn state(root: &str) -> Result<State, String> {
    let mut s = State {
        remotes: git(root, &["remote"])?.lines().map(str::to_string).collect(),
        head: git(root, &["rev-parse", "-q", "--verify", "HEAD"]).ok().map(|h| h.trim().to_string()),
        head_branch: git(root, &["symbolic-ref", "-q", "--short", "HEAD"])
            .ok()
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty()),
        ..Default::default()
    };
    let format = "--format=%(objectname)%1f%(*objectname)%1f%(refname)%1f%(upstream:short)";
    let text = git(root, &["for-each-ref", format, "refs/heads", "refs/remotes", "refs/tags"])?;
    for line in text.lines() {
        let f: Vec<&str> = line.split('\x1f').collect();
        let [object, peeled, refname, upstream] = f[..] else { continue };
        let (sha, label) = if let Some(name) = refname.strip_prefix("refs/heads/") {
            s.branches.push(name.to_string());
            if !upstream.is_empty() {
                s.upstreams.insert(name.to_string(), upstream.to_string());
            }
            let is_head = s.head_branch.as_deref() == Some(name);
            (object, Label { name: name.into(), kind: Kind::Branch, is_head })
        } else if let Some(name) = refname.strip_prefix("refs/remotes/") {
            if name.ends_with("/HEAD") {
                continue;
            }
            s.remote_refs.push(name.to_string());
            (object, Label { name: name.into(), kind: Kind::Remote, is_head: false })
        } else if let Some(name) = refname.strip_prefix("refs/tags/") {
            s.tags.push(name.to_string());
            // 주석 태그는 태그 객체가 아니라 가리키는 커밋에 단다
            let sha = if peeled.is_empty() { object } else { peeled };
            (sha, Label { name: name.into(), kind: Kind::Tag, is_head: false })
        } else {
            continue;
        };
        s.refs.entry(sha.to_string()).or_default().push(label);
    }
    s.upstream = s.head_branch.as_ref().and_then(|b| s.upstreams.get(b)).cloned();
    s.in_progress = in_progress(root);
    Ok(s)
}

/// 끝나지 않은 머지·체리픽·리베이스 (git이 남겨 둔 표시 파일로 안다)
fn in_progress(root: &str) -> Option<InProgress> {
    let dir = PathBuf::from(git(root, &["rev-parse", "--absolute-git-dir"]).ok()?.trim());
    [
        ("MERGE_HEAD", InProgress::Merge),
        ("CHERRY_PICK_HEAD", InProgress::CherryPick),
        ("REBASE_HEAD", InProgress::Rebase),
        ("rebase-merge", InProgress::Rebase),
        ("rebase-apply", InProgress::Rebase),
    ]
    .into_iter()
    .find_map(|(file, state)| dir.join(file).exists().then_some(state))
}

fn labels<'a>(s: &'a State, sha: &str) -> &'a [Label] {
    s.refs.get(sha).map_or(&[], Vec::as_slice)
}

/// 라벨 하나를 체크아웃하는 작업. 이미 그 브랜치에 있거나 브랜치가 아니면 없음.
pub fn checkout(s: &State, label: &Label) -> Option<Item> {
    match label.kind {
        Kind::Branch if !label.is_head => {
            Some(item(format!("체크아웃: {}", label.name), Op::Checkout { branch: label.name.clone() }))
        }
        Kind::Remote => {
            let (_, branch) = label.name.split_once('/')?;
            if s.head_branch.as_deref() == Some(branch) {
                return None;
            }
            // 같은 이름의 로컬 브랜치가 (다른 커밋에) 이미 있으면 그쪽으로 간다
            Some(if s.branches.iter().any(|b| b == branch) {
                item(format!("체크아웃: {branch}"), Op::Checkout { branch: branch.to_string() })
            } else {
                let text = format!("체크아웃: {} (로컬 브랜치 {branch} 만들기)", label.name);
                item(text, Op::CheckoutRemote { remote: label.name.clone() })
            })
        }
        _ => None,
    }
}

/// 이 커밋에서 체크아웃할 수 있는 브랜치 (로컬 먼저, 그다음 리모트)
pub fn checkouts(s: &State, sha: &str) -> Vec<Item> {
    labels(s, sha).iter().filter_map(|l| checkout(s, l)).collect()
}

/// 이 커밋에 있는 브랜치 이름 (이름 복사 메뉴)
fn branch_names(s: &State, sha: &str) -> Vec<String> {
    labels(s, sha).iter().filter(|l| l.kind != Kind::Tag).map(|l| l.name.clone()).collect()
}

/// 로컬 브랜치를 푸시하는 줄. 따라가는 리모트 브랜치가 있으면 그쪽으로,
/// 없으면 리모트마다 올리면서 따라가게 설정하는 줄을 만든다.
pub fn pushes(s: &State, branch: &str) -> Vec<Item> {
    let Some(upstream) = s.upstreams.get(branch) else {
        return s
            .remotes
            .iter()
            .map(|remote| {
                let op = Op::Push { remote: remote.clone(), refspec: branch.to_string(), upstream: true };
                let target = format!("{remote}/{branch}");
                let text = if s.remote_refs.contains(&target) {
                    format!("푸시: {branch} → {target} (따라가게 설정)")
                } else {
                    format!("푸시: {branch} → {remote} (새 브랜치)")
                };
                item(text, op)
            })
            .collect();
    };
    // origin/main → (origin, main). 리모트 이름에 /가 있을 수 있어서 아는 리모트 이름으로 자른다.
    // 로컬 브랜치를 따라가면 (리모트가 아님) 올릴 곳이 없다.
    let split = s
        .remotes
        .iter()
        .filter_map(|r| Some((r, upstream.strip_prefix(r.as_str())?.strip_prefix('/')?)))
        .max_by_key(|(r, _)| r.len());
    let Some((remote, target)) = split else { return Vec::new() };
    let refspec = if target == branch { branch.to_string() } else { format!("{branch}:{target}") };
    vec![item(format!("푸시: {branch} → {upstream}"), Op::Push { remote: remote.clone(), refspec, upstream: false })]
}

fn tag_pushes(s: &State, sha: &str) -> Vec<Item> {
    if s.in_progress.is_some() {
        return Vec::new();
    }
    let tags = labels(s, sha).iter().filter(|l| l.kind == Kind::Tag);
    tags.flat_map(|tag| {
        s.remotes.iter().map(|remote| {
            let op = Op::PushTag { remote: remote.clone(), refname: format!("refs/tags/{}", tag.name) };
            item(format!("태그 푸시: {} → {remote}", tag.name), op)
        })
    })
    .collect()
}

/// 새 태그 이름으로 쓸 수 없으면 그 이유 (`git check-ref-format` 규칙 + 이미 있는 태그).
/// `-`로 시작하는 이름은 git이 옵션으로 읽어서 막는다.
pub fn tag_problem(name: &str, existing: &[String]) -> Option<&'static str> {
    if name.is_empty() {
        return Some("태그 이름을 넣어 주세요");
    }
    let bad_char = |c: char| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c);
    if name.chars().any(bad_char) {
        return Some("빈칸이나 ~ ^ : ? * [ \\ 는 쓸 수 없어요");
    }
    let bad_part = |p: &str| p.is_empty() || p.starts_with('.') || p.ends_with(".lock");
    if name.starts_with('-')
        || name.ends_with('.')
        || name == "@"
        || name.contains("..")
        || name.contains("@{")
        || name.split('/').any(bad_part)
    {
        return Some("쓸 수 없는 태그 이름이에요");
    }
    existing.iter().any(|t| t == name).then_some("이미 있는 태그예요")
}

fn abort(state: InProgress) -> Item {
    let text = match state {
        InProgress::Merge => "머지 취소",
        InProgress::CherryPick => "체리픽 취소",
        InProgress::Rebase => "리베이스 취소",
    };
    item(text.to_string(), Op::Abort { state })
}

fn stalled(state: InProgress) -> &'static str {
    match state {
        InProgress::Merge => "머지가 끝나지 않았어요. 충돌을 해결해서 커밋하거나 취소할 수 있어요.",
        InProgress::CherryPick => "체리픽이 끝나지 않았어요. 충돌을 해결해서 커밋하거나 취소할 수 있어요.",
        InProgress::Rebase => "리베이스가 끝나지 않았어요. 충돌을 해결해서 이어 가거나 취소할 수 있어요.",
    }
}

/// 커밋 줄의 오른쪽 클릭 메뉴
#[derive(Serialize, Debug, Default)]
pub struct Menu {
    /// 묶음 사이에는 구분선
    pub groups: Vec<Vec<Item>>,
    /// 이 커밋에 태그를 달 수 있다 (이름을 묻는 창)
    pub tag: bool,
    pub tag_pushes: Vec<Item>,
    /// 복사할 수 있는 브랜치 이름
    pub names: Vec<String>,
}

/// `sha`가 없으면 커밋 안 한 변경 줄. `parents`는 그 커밋의 부모 수 (머지 커밋은 체리픽하지 않는다).
pub fn menu(s: &State, sha: Option<&str>, parents: usize) -> Menu {
    // 멈춘 작업이 있으면 다른 작업은 어차피 실패하니 취소만 보여 준다
    if let Some(state) = s.in_progress {
        return Menu { groups: vec![vec![abort(state)]], names: sha.map(|h| branch_names(s, h)).unwrap_or_default(), ..Default::default() };
    }
    let target = s.head_branch.as_deref().unwrap_or("HEAD");
    let mut groups = Vec::new();
    if let Some(sha) = sha {
        groups.push(checkouts(s, sha));
        if s.head.as_deref() != Some(sha) {
            let mut apply: Vec<Item> = labels(s, sha)
                .iter()
                .filter(|l| l.kind != Kind::Tag)
                .map(|l| item(format!("머지: {} → {target}", l.name), Op::Merge { what: l.name.clone() }))
                .collect();
            if apply.is_empty() {
                apply.push(item(format!("머지: {} → {target}", short(sha)), Op::Merge { what: sha.to_string() }));
            }
            // 머지 커밋은 어느 부모 기준인지 정해야 해서 체리픽 대상에서 뺀다
            if parents <= 1 {
                apply.push(item(format!("체리픽: {} → {target}", short(sha)), Op::CherryPick { sha: sha.to_string() }));
            }
            groups.push(apply);
        }
    }
    // 리모트와 주고받기: 현재 브랜치의 풀·푸시, 그리고 이 커밋의 다른 로컬 브랜치 푸시
    let mut sync = Vec::new();
    if let Some(upstream) = &s.upstream {
        sync.push(item(format!("풀: {upstream} → {target}"), Op::Pull));
    }
    if let Some(branch) = &s.head_branch {
        sync.extend(pushes(s, branch));
    }
    if let Some(sha) = sha {
        for label in labels(s, sha) {
            if label.kind == Kind::Branch && !label.is_head {
                sync.extend(pushes(s, &label.name));
            }
        }
    }
    groups.push(sync);
    groups.retain(|g| !g.is_empty());
    Menu {
        groups,
        tag: sha.is_some(),
        tag_pushes: sha.map(|h| tag_pushes(s, h)).unwrap_or_default(),
        names: sha.map(|h| branch_names(s, h)).unwrap_or_default(),
    }
}

/// 깃 그래프 머리의 단추들
#[derive(Serialize, Debug, Default)]
pub struct Bar {
    pub branch: Option<String>,
    pub upstream: Option<String>,
    /// 올리지 않은 커밋 수, 받지 않은 커밋 수 (리모트 새로고침 기준)
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    pub pull: Option<Item>,
    pub pushes: Vec<Item>,
    /// 푸시할 수 없는 까닭
    pub push_hint: Option<String>,
    pub fetch: Option<Item>,
    /// 멈춘 작업: 알리는 말과 취소
    pub stalled: Option<String>,
    pub abort: Option<Item>,
}

pub fn bar(root: &str) -> Result<Bar, String> {
    let s = state(root)?;
    let (behind, ahead) = match git(root, &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]) {
        Ok(text) => {
            let mut n = text.split_whitespace().map(|x| x.parse::<u32>().ok());
            (n.next().flatten(), n.next().flatten())
        }
        Err(_) => (None, None),
    };
    let pushes = match (&s.head_branch, s.in_progress) {
        (Some(branch), None) => pushes(&s, branch),
        _ => Vec::new(),
    };
    let push_hint = if s.in_progress.is_some() {
        Some("멈춘 작업을 먼저 끝내거나 취소해 주세요")
    } else if s.remotes.is_empty() {
        Some("이 저장소에는 리모트가 없어요")
    } else if s.head_branch.is_none() {
        Some("브랜치에 있을 때만 푸시할 수 있어요 (지금은 특정 커밋을 보고 있어요)")
    } else if pushes.is_empty() {
        Some("이 브랜치는 리모트가 아니라 로컬 브랜치를 따라가요")
    } else {
        None
    };
    Ok(Bar {
        pull: s.upstream.as_ref().filter(|_| s.in_progress.is_none()).map(|u| {
            item(format!("풀: {u} → {}", s.head_branch.as_deref().unwrap_or("HEAD")), Op::Pull)
        }),
        fetch: (!s.remotes.is_empty()).then(|| item("리모트 새로고침".into(), Op::Fetch)),
        stalled: s.in_progress.map(|p| stalled(p).to_string()),
        abort: s.in_progress.map(abort),
        push_hint: push_hint.map(String::from),
        pushes,
        ahead,
        behind,
        branch: s.head_branch,
        upstream: s.upstream,
    })
}

/// 저장소를 바꾸는 명령을 실행한다. 비밀번호나 편집기를 기다리며 멈추지 않게 하고,
/// 네트워크 작업은 2분이 지나면 중단한다. 실패하면 git이 남긴 말을 돌려준다 (충돌 안내는 stdout으로 나온다).
pub fn run(root: &str, op: &Op) -> Result<(), String> {
    if let Op::CherryPick { sha } = op {
        // 이미 들어 있는 커밋을 체리픽하면 git이 "빈 커밋" 상태로 멈춰 버린다
        if git(root, &["merge-base", "--is-ancestor", sha, "HEAD"]).is_ok() {
            return Err("이미 현재 브랜치에 들어 있는 커밋이에요".into());
        }
    }
    if let Op::Tag { name, .. } = op {
        let s = state(root)?;
        if let Some(problem) = tag_problem(name, &s.tags) {
            return Err(problem.into());
        }
    }
    exec(root, &op.args(), op.network().then_some(NETWORK_TIMEOUT))
        .map_err(|e| if e.is_empty() { "git이 까닭을 알려 주지 않았어요".into() } else { e })
}

fn exec(root: &str, args: &[&str], timeout: Option<Duration>) -> Result<(), String> {
    let mut child = Command::new("git")
        .args(["-c", "color.ui=false", "-C", root])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_MERGE_AUTOEDIT", "no")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("git을 실행하지 못했어요: {e}"))?;
    // 출력이 길어도 파이프가 막히지 않게 따로 읽는다
    let out = drain(child.stdout.take());
    let err = drain(child.stderr.take());
    let deadline = timeout.map(|t| Instant::now() + t);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if deadline.is_some_and(|d| Instant::now() > d) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("2분이 지나도 끝나지 않아서 멈췄어요 (네트워크나 로그인을 확인해 주세요)".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(e.to_string()),
        }
    };
    if status.success() {
        return Ok(());
    }
    // git이 띄운 다른 프로세스(ssh 등)가 파이프를 쥐고 있을 수 있어서 오래 기다리지 않는다
    let text = |rx: Receiver<String>| rx.recv_timeout(Duration::from_secs(1)).unwrap_or_default();
    let (out, err) = (text(out), text(err));
    let parts: Vec<&str> = [out.trim(), err.trim()].into_iter().filter(|s| !s.is_empty()).collect();
    Err(parts.join("\n"))
}

fn drain(pipe: Option<impl Read + Send + 'static>) -> Receiver<String> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
    });
    rx
}

/// 커밋의 부모 수 (메뉴에서 머지 커밋을 가린다)
pub fn parents(root: &str, sha: &str) -> usize {
    git(root, &["show", "-s", "--format=%P", sha]).map(|p| p.split_whitespace().count()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const C: &str = "cccccccccccccccccccccccccccccccccccccccc";

    fn label(name: &str, kind: Kind, is_head: bool) -> Label {
        Label { name: name.to_string(), kind, is_head }
    }

    /// c(feature, origin/topic, origin/dev) → b(main=HEAD, other, v1) → a
    fn state() -> State {
        let mut s = State {
            head: Some(B.into()),
            head_branch: Some("main".into()),
            upstream: Some("origin/main".into()),
            branches: ["main", "dev", "feature", "other"].map(String::from).to_vec(),
            ..Default::default()
        };
        s.refs.insert(
            C.into(),
            vec![label("feature", Kind::Branch, false), label("origin/topic", Kind::Remote, false), label("origin/dev", Kind::Remote, false)],
        );
        s.refs.insert(B.into(), vec![label("main", Kind::Branch, true), label("other", Kind::Branch, false), label("v1", Kind::Tag, false)]);
        s
    }

    fn ops(items: &[Item]) -> Vec<Op> {
        items.iter().map(|i| i.op.clone()).collect()
    }

    fn texts(m: Menu) -> Vec<Vec<String>> {
        m.groups.into_iter().map(|g| g.into_iter().map(|i| i.text).collect()).collect()
    }

    #[test]
    fn checkout_targets() {
        let s = state();
        // 로컬 브랜치, 로컬이 없는 리모트(새로 만듦), 로컬이 다른 곳에 있는 리모트(그 로컬로)
        assert_eq!(
            ops(&checkouts(&s, C)),
            vec![
                Op::Checkout { branch: "feature".into() },
                Op::CheckoutRemote { remote: "origin/topic".into() },
                Op::Checkout { branch: "dev".into() }
            ]
        );
        // 지금 있는 브랜치와 태그는 대상이 아니다
        assert_eq!(ops(&checkouts(&s, B)), vec![Op::Checkout { branch: "other".into() }]);
        assert!(checkouts(&s, A).is_empty());
        assert_eq!(checkout(&s, &label("origin/main", Kind::Remote, false)), None);
        assert!(!checkouts(&s, C)[0].confirm);
    }

    #[test]
    fn menu_per_commit() {
        let s = state();
        assert_eq!(
            texts(menu(&s, Some(C), 1)),
            vec![
                vec!["체크아웃: feature".to_string(), "체크아웃: origin/topic (로컬 브랜치 topic 만들기)".into(), "체크아웃: dev".into()],
                vec![
                    "머지: feature → main".into(),
                    "머지: origin/topic → main".into(),
                    "머지: origin/dev → main".into(),
                    "체리픽: ccccccc → main".into()
                ],
                vec!["풀: origin/main → main".into()],
            ]
        );
        // HEAD 커밋에는 머지·체리픽이 없다
        assert_eq!(texts(menu(&s, Some(B), 1)), vec![vec!["체크아웃: other".to_string()], vec!["풀: origin/main → main".into()]]);
        // 브랜치가 없는 커밋은 해시로 머지한다. 머지 커밋은 체리픽하지 않는다.
        assert_eq!(texts(menu(&s, Some(A), 1)), vec![vec!["머지: aaaaaaa → main".to_string(), "체리픽: aaaaaaa → main".into()], vec!["풀: origin/main → main".into()]]);
        assert!(menu(&s, Some(A), 2).groups.concat().iter().all(|i| !matches!(i.op, Op::CherryPick { .. })));
        // 커밋 안 한 변경 줄: 풀·푸시만, 태그는 못 단다
        let wip = menu(&s, None, 0);
        assert_eq!(texts(wip), vec![vec!["풀: origin/main → main".to_string()]]);
        // 이름 복사: 로컬 먼저, 태그는 빠진다
        assert_eq!(menu(&s, Some(C), 1).names, ["feature", "origin/topic", "origin/dev"]);
        assert_eq!(menu(&s, Some(B), 1).names, ["main", "other"]);
    }

    #[test]
    fn stalled_work_only_offers_abort() {
        let mut s = state();
        s.in_progress = Some(InProgress::Merge);
        let m = menu(&s, Some(C), 1);
        assert_eq!(ops(&m.groups.concat()), vec![Op::Abort { state: InProgress::Merge }]);
        assert!(!m.tag && m.tag_pushes.is_empty());
        assert_eq!(Op::Abort { state: InProgress::Merge }.command(), "git merge --abort");
        assert_eq!(Op::CherryPick { sha: C.into() }.command(), "git cherry-pick ccccccc");
    }

    #[test]
    fn push_targets() {
        let mut s = state();
        s.remotes = vec!["origin".into(), "fork".into()];
        s.upstreams.insert("main".into(), "origin/main".into());
        s.upstreams.insert("other".into(), "fork/renamed".into());
        let push = |remote: &str, refspec: &str, upstream| Op::Push { remote: remote.into(), refspec: refspec.into(), upstream };
        assert_eq!(ops(&pushes(&s, "main")), vec![push("origin", "main", false)]);
        assert_eq!(ops(&pushes(&s, "other")), vec![push("fork", "other:renamed", false)]);
        let names: Vec<String> = pushes(&s, "feature").into_iter().map(|i| i.text).collect();
        assert_eq!(names, ["푸시: feature → origin (새 브랜치)", "푸시: feature → fork (새 브랜치)"]);
        assert_eq!(push("origin", "feature", true).command(), "git push --set-upstream origin feature");
        s.remote_refs.push("fork/feature".into());
        let names: Vec<String> = pushes(&s, "feature").into_iter().map(|i| i.text).collect();
        assert_eq!(names, ["푸시: feature → origin (새 브랜치)", "푸시: feature → fork/feature (따라가게 설정)"]);
        // 로컬 브랜치를 따라가면 올릴 곳이 없다. 리모트 이름에 /가 있어도 아는 이름으로 자른다.
        s.upstreams.insert("dev".into(), "main".into());
        assert!(pushes(&s, "dev").is_empty());
        s.remotes.push("team/a".into());
        s.upstreams.insert("x".into(), "team/a/x".into());
        assert_eq!(ops(&pushes(&s, "x")), vec![push("team/a", "x", false)]);
        let sync: Vec<String> = menu(&s, Some(B), 1).groups.pop().unwrap().into_iter().map(|i| i.text).collect();
        assert_eq!(sync, ["풀: origin/main → main", "푸시: main → origin/main", "푸시: other → fork/renamed"]);
        assert!(pushes(&s, "main")[0].confirm);
    }

    #[test]
    fn tags_and_names() {
        let mut s = state();
        s.remotes = vec!["origin".into()];
        s.tags = vec!["v1".into()];
        let m = menu(&s, Some(B), 1);
        assert!(m.tag);
        assert_eq!(m.tag_pushes.iter().map(|i| i.text.as_str()).collect::<Vec<_>>(), ["태그 푸시: v1 → origin"]);
        let tag = |message: Option<&str>| Op::Tag { name: "v2".into(), sha: C.into(), message: message.map(Into::into) };
        assert_eq!(tag(None).command(), "git tag v2 ccccccc");
        assert_eq!(tag(Some("릴리스")).command(), "git tag -a -m 릴리스 v2 ccccccc");
        for ok in ["v2", "v1.2.0", "release/2026-12-03", "한글태그"] {
            assert_eq!(tag_problem(ok, &s.tags), None, "{ok}");
        }
        for bad in ["", "v 1", "-v1", "v1.", "a..b", ".hidden", "x/.y", "v1.lock", "a//b", "a/", "@", "a@{b", "a:b", "a~1"] {
            assert!(tag_problem(bad, &s.tags).is_some(), "{bad}");
        }
        assert_eq!(tag_problem("v1", &s.tags), Some("이미 있는 태그예요"));
    }

    #[test]
    fn ops_cross_the_bridge_as_tagged_json() {
        let op: Op = serde_json::from_str(r#"{"kind":"push","remote":"origin","refspec":"main","upstream":false}"#).unwrap();
        assert_eq!(op, Op::Push { remote: "origin".into(), refspec: "main".into(), upstream: false });
        let abort = serde_json::to_string(&Op::Abort { state: InProgress::CherryPick }).unwrap();
        assert_eq!(abort, r#"{"kind":"abort","state":"cherryPick"}"#);
    }

    /// 임시 폴더에 진짜 git 저장소를 만들어 작업을 돌려 본다
    struct Repo(String);

    impl Repo {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ggl-office-ops-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let repo = Self(std::fs::canonicalize(&dir).unwrap().to_string_lossy().into_owned());
            repo.git(&["init", "-q", "-b", "main"]);
            for (key, value) in
                [("user.name", "t"), ("user.email", "t@t"), ("commit.gpgsign", "false"), ("pull.rebase", "false"), ("core.hooksPath", "/dev/null")]
            {
                repo.git(&["config", key, value]);
            }
            repo
        }

        fn git(&self, args: &[&str]) -> String {
            git(&self.0, args).unwrap_or_else(|e| panic!("git {args:?}: {e}")).trim().to_string()
        }

        fn commit(&self, file: &str, content: &str) -> String {
            std::fs::write(format!("{}/{file}", self.0), content).unwrap();
            self.git(&["add", "-A"]);
            self.git(&["commit", "-q", "-m", &format!("{file}: {content}")]);
            self.git(&["rev-parse", "HEAD"])
        }

        fn branch(&self) -> String {
            self.git(&["symbolic-ref", "--short", "HEAD"])
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_real_state() {
        let repo = Repo::new("state");
        let first = repo.commit("a.txt", "1");
        repo.git(&["tag", "-a", "-m", "첫", "v1"]);
        repo.git(&["switch", "-q", "-c", "feature"]);
        let tip = repo.commit("b.txt", "1");
        repo.git(&["switch", "-q", "main"]);
        let s = super::state(&repo.0).unwrap();
        assert_eq!(s.head.as_deref(), Some(first.as_str()));
        assert_eq!(s.head_branch.as_deref(), Some("main"));
        assert_eq!(s.branches, ["feature", "main"]);
        // 주석 태그는 커밋에 붙는다
        let on_first: Vec<_> = s.refs[&first].iter().map(|l| (l.name.as_str(), l.kind, l.is_head)).collect();
        assert_eq!(on_first, [("main", Kind::Branch, true), ("v1", Kind::Tag, false)]);
        assert_eq!(ops(&checkouts(&s, &tip)), vec![Op::Checkout { branch: "feature".into() }]);
        assert_eq!(s.in_progress, None);
        let b = bar(&repo.0).unwrap();
        assert_eq!(b.branch.as_deref(), Some("main"));
        assert!(b.pull.is_none() && b.fetch.is_none() && b.pushes.is_empty());
        assert_eq!(b.push_hint.as_deref(), Some("이 저장소에는 리모트가 없어요"));
    }

    #[test]
    fn checkout_merge_cherry_pick_and_abort() {
        let repo = Repo::new("basic");
        let base = repo.commit("a.txt", "base");
        repo.git(&["switch", "-q", "-c", "feature"]);
        repo.commit("b.txt", "1");
        let tip = repo.commit("c.txt", "1");

        run(&repo.0, &Op::Checkout { branch: "main".into() }).unwrap();
        assert_eq!(repo.branch(), "main");
        run(&repo.0, &Op::CherryPick { sha: tip.clone() }).unwrap();
        assert!(std::path::Path::new(&format!("{}/c.txt", repo.0)).exists());
        // 이미 들어 있는 커밋은 멈추지 않고 바로 거절한다
        assert!(run(&repo.0, &Op::CherryPick { sha: base }).unwrap_err().contains("이미"));
        run(&repo.0, &Op::Merge { what: "feature".into() }).unwrap();
        assert!(std::path::Path::new(&format!("{}/b.txt", repo.0)).exists());

        // 충돌하면 멈춘 상태가 되고, 취소하면 원래대로
        repo.git(&["switch", "-q", "-c", "other"]);
        repo.commit("a.txt", "theirs");
        repo.git(&["switch", "-q", "main"]);
        let ours = repo.commit("a.txt", "ours");
        let err = run(&repo.0, &Op::Merge { what: "other".into() }).unwrap_err();
        assert!(err.contains("a.txt"), "{err}");
        assert_eq!(super::state(&repo.0).unwrap().in_progress, Some(InProgress::Merge));
        let b = bar(&repo.0).unwrap();
        assert_eq!(b.abort.map(|i| i.op), Some(Op::Abort { state: InProgress::Merge }));
        run(&repo.0, &Op::Abort { state: InProgress::Merge }).unwrap();
        assert_eq!(super::state(&repo.0).unwrap().in_progress, None);
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), ours);

        // 커밋 안 한 변경을 덮어쓰게 되면 git이 거절하고 파일은 그대로다
        std::fs::write(format!("{}/a.txt", repo.0), "not committed").unwrap();
        assert!(run(&repo.0, &Op::Checkout { branch: "other".into() }).is_err());
        assert_eq!(repo.branch(), "main");
        assert_eq!(std::fs::read_to_string(format!("{}/a.txt", repo.0)).unwrap(), "not committed");
    }

    #[test]
    fn push_pull_fetch_and_tags_with_a_remote() {
        let origin = Repo::new("origin");
        origin.commit("a.txt", "1");
        origin.git(&["config", "receive.denyCurrentBranch", "updateInstead"]);
        origin.git(&["switch", "-q", "-c", "topic"]);
        origin.commit("t.txt", "1");
        origin.git(&["switch", "-q", "main"]);

        let repo = Repo::new("clone");
        repo.git(&["remote", "add", "origin", &origin.0]);
        run(&repo.0, &Op::Fetch).unwrap();
        repo.git(&["reset", "-q", "--hard", "origin/main"]);
        repo.git(&["branch", "-q", "--set-upstream-to", "origin/main"]);

        // 리모트 브랜치 → 따라가는 로컬 브랜치
        let s = super::state(&repo.0).unwrap();
        let topic = s.refs.iter().find(|(_, ls)| ls.iter().any(|l| l.name == "origin/topic")).unwrap().0.clone();
        let item = checkouts(&s, &topic).remove(0);
        assert_eq!(item.op, Op::CheckoutRemote { remote: "origin/topic".into() });
        run(&repo.0, &item.op).unwrap();
        assert_eq!(repo.branch(), "topic");
        run(&repo.0, &Op::Checkout { branch: "main".into() }).unwrap();

        // 푸시: 따라가는 브랜치로, 그다음 새 브랜치는 리모트에 만들고 따라가게
        let mine = repo.commit("b.txt", "1");
        let b = bar(&repo.0).unwrap();
        assert_eq!((b.ahead, b.behind), (Some(1), Some(0)));
        run(&repo.0, &b.pushes[0].op).unwrap();
        assert_eq!(origin.git(&["rev-parse", "main"]), mine);
        repo.git(&["switch", "-q", "-c", "feature"]);
        repo.commit("c.txt", "1");
        let b = bar(&repo.0).unwrap();
        assert!(matches!(b.pushes[0].op, Op::Push { upstream: true, .. }));
        run(&repo.0, &b.pushes[0].op).unwrap();
        assert_eq!(super::state(&repo.0).unwrap().upstream.as_deref(), Some("origin/feature"));

        // 풀
        repo.git(&["switch", "-q", "main"]);
        let newer = origin.commit("a.txt", "2");
        run(&repo.0, &Op::Pull).unwrap();
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), newer);

        // 태그를 달고 올린다. 이름이 이상하거나 이미 있으면 git을 부르기 전에 거절한다.
        let tag = Op::Tag { name: "v1".into(), sha: newer.clone(), message: Some("첫 릴리스".into()) };
        run(&repo.0, &tag).unwrap();
        assert_eq!(run(&repo.0, &tag).unwrap_err(), "이미 있는 태그예요");
        assert!(run(&repo.0, &Op::Tag { name: "-x".into(), sha: newer.clone(), message: None }).is_err());
        let s = super::state(&repo.0).unwrap();
        let m = menu(&s, Some(&newer), 1);
        run(&repo.0, &m.tag_pushes[0].op).unwrap();
        assert_eq!(origin.git(&["rev-parse", "v1^{commit}"]), newer);

        // 리모트가 앞서 있으면 푸시가 거절되고 리모트 커밋은 그대로다
        let theirs = origin.commit("a.txt", "3");
        repo.commit("d.txt", "1");
        let err = run(&repo.0, &bar(&repo.0).unwrap().pushes[0].op).unwrap_err();
        assert!(err.contains("rejected"), "{err}");
        assert_eq!(origin.git(&["rev-parse", "main"]), theirs);
    }
}
