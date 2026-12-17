//! Skein (예전 이름 ggl office): 편집기 옆에 키퍼(keep.rs)가 띄운 에이전트와 Claude 팀원을 보여 준다.
//! 화면은 바뀔 때만 다시 그린다. 키퍼 지켜보기와 파일 감시가 깨우고, 그 사이에는 아무것도 하지 않는다.
mod account;
mod activity;
mod chat;
mod prompt;
mod agents;
mod dock;
mod files;
mod git;
mod github;
mod graph;
mod detect;
mod disk;
mod hold_proto;
mod keep;
mod ledger;
mod lsp;
mod alert;
mod mobile;
mod relay;
mod office;
mod ops;
mod payroll;
mod models;
mod pick;
mod search;
mod sleep;
mod term;
mod usage;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Theme, WindowEvent};

struct Current(Mutex<office::Office>);
/// 사무실을 다시 만들라고 깨우는 신호
struct Kick(Mutex<Sender<()>>);
/// 퇴근 명부 파일
struct SleepersFile(PathBuf);
/// 편집기에 열린 파일을 지켜보는 감시자. 에이전트가 고치면 편집기에 알린다.
struct OpenFiles(Mutex<Option<notify::RecommendedWatcher>>);

/// 오래 걸릴 수 있는 일(git, 파일, 언어 서버)은 화면을 막지 않게 따로 돌린다
async fn blocking<T, F>(job: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(job).await.map_err(|e| e.to_string())?
}

impl Kick {
    fn send(&self) {
        let _ = self.0.lock().unwrap().send(());
    }
}

#[derive(Serialize)]
struct Outcome {
    pane: String,
    title: String,
    ok: bool,
    message: String,
    saved_mb: u32,
}

#[tauri::command]
fn office(current: tauri::State<Current>) -> office::Office {
    current.0.lock().unwrap().clone()
}

/// 아래 상태 줄의 저장공간: 이 맥 시동 디스크의 남은 양(Finder의 「사용 가능」)과 전체. 화면이 1분마다 묻는다.
/// macOS가 지울 수 있는 캐시를 셀 때 잠깐 걸릴 수 있어서 화면 스레드 밖에서
#[tauri::command]
async fn disk_free() -> Result<Option<disk::Disk>, String> {
    blocking(|| Ok(disk::disk())).await
}

/// 탭 줄의 + 단추: 키퍼(keep.rs)에 새 자리를 만들어 에이전트(Claude·Codex)나 셸(`agent`가 없을 때)을 띄우고 그 자리 id를 돌려준다.
/// Skein을 꺼도 키퍼 안에서 계속 돈다. 폴더를 안 주면 홈 폴더에서 연다.
#[tauri::command]
async fn new_tab(
    app: AppHandle,
    cwd: Option<String>,
    agent: Option<String>,
    args: Option<Vec<String>>,
    command: Option<String>,
    name: Option<String>,
    rules: Option<String>,
) -> Result<String, String> {
    blocking(move || {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        let cwd = cwd.filter(|c| std::path::Path::new(c).is_dir()).unwrap_or(home);
        let args = args.unwrap_or_default();
        let id = match agent.as_deref() {
            None => keep::spawn("shell", &cwd, &args)?,
            Some(k @ ("claude" | "codex")) => keep::spawn(k, &cwd, &args)?,
            // 목록의 다른 에이전트, 직접 추가한 에이전트 (명령을 같이 준다)
            Some(k) => keep::spawn_agent(k, &cwd, &args, command.as_deref(), name.as_deref(), rules.as_deref())?,
        };
        app.state::<Kick>().send();
        Ok(id)
    })
    .await
}

/// 띄울 수 있는 에이전트 목록과 이 맥에 설치됐는지 (설정의 에이전트 묶음, 처음 고르기 화면).
/// `extra`: 직접 추가한 에이전트들의 명령 첫 낱말 (설치됐는지 같이 본다)
#[tauri::command]
async fn agent_catalog(app: AppHandle, extra: Option<Vec<String>>, refresh: Option<bool>) -> Result<serde_json::Value, String> {
    let cache = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("skein")).join("agent-paths.json");
    blocking(move || {
        let (list, extra) = agents::installed(&extra.unwrap_or_default(), &cache, refresh.unwrap_or(false));
        Ok(serde_json::json!({ "agents": list, "extra": extra }))
    })
    .await
}

/// 프로젝트 추가: 폴더 고르기 창(여러 개를 한 번에 고를 수 있다)을 띄우고 고른 폴더들의 저장소 맨 위 폴더를 돌려준다.
/// git 저장소가 아닌 폴더는 그 폴더 그대로 노트 폴더로 더한다 (2026-12-17, 옵시디언 볼트).
/// `roots` = 더할 프로젝트 (같은 저장소는 한 번), `skipped` = 홈·맨 위처럼 너무 커서 못 더한 폴더. 그만두면 둘 다 비어 있다.
#[tauri::command]
async fn pick_projects(app: AppHandle, start: Option<String>) -> Result<serde_json::Value, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(pick::folders(start.as_deref()));
    })
    .map_err(|e| e.to_string())?;
    blocking(move || {
        let folders = rx.recv().map_err(|e| e.to_string())?;
        let (mut roots, mut skipped) = (Vec::<String>::new(), Vec::<String>::new());
        for folder in folders {
            match files::project_of(&folder) {
                Some(root) if !roots.contains(&root) => roots.push(root),
                Some(_) => {}
                None => skipped.push(folder),
            }
        }
        Ok(serde_json::json!({ "roots": roots, "skipped": skipped }))
    })
    .await
}

/// 프로젝트 추가 → GitHub에서 가져오기: 내 저장소 목록 (gh가 로그인돼 있을 때, 아니면 `problem`에 까닭)
#[tauri::command]
async fn github_repos() -> Result<github::Repos, String> {
    blocking(|| Ok(github::repos())).await
}

/// 넣은 글자(주소, owner/이름)에서 받을 주소와 폴더 이름. 모르면 null
#[tauri::command]
fn github_target(input: String) -> Option<github::Target> {
    github::target(&input)
}

/// `input`을 `parent`(없으면 ~/dev, 그것도 없으면 홈) 아래로 받는다. 진행은 "clone-progress"로 알린다
#[tauri::command]
async fn github_clone(app: AppHandle, input: String, parent: Option<String>) -> Result<github::Cloned, String> {
    blocking(move || {
        let parent = github::parent_or_default(parent);
        let mut got = github::clone(&input, &parent, |p| {
            let _ = app.emit("clone-progress", p);
        })?;
        // 프로젝트 목록과 같은 모양으로 (pick_projects처럼 저장소 맨 위, 링크는 따라간 실제 폴더)
        if let Some(root) = files::roots(std::slice::from_ref(&got.root)).into_iter().next() {
            got.root = root;
        }
        Ok(got)
    })
    .await
}

/// 받기를 그만둔다 (반쯤 받은 폴더는 지운다)
#[tauri::command]
fn github_clone_cancel() {
    github::cancel();
}

/// 설정 → GitHub: gh 설치 · 로그인한 계정 · git 연결
#[tauri::command]
async fn github_status() -> Result<github::Status, String> {
    blocking(|| Ok(github::status())).await
}

/// GitHub 로그인 (기기 코드). 일회용 코드는 "gh-login-code"로 알리고, 승인되면 계정 이름을 돌려준다
#[tauri::command]
async fn github_login(app: AppHandle) -> Result<String, String> {
    blocking(move || {
        github::login(|c| {
            let _ = app.emit("gh-login-code", c);
        })
    })
    .await
}

#[tauri::command]
fn github_login_cancel() {
    github::cancel_login();
}

/// gh가 쓸 계정 바꾸기
#[tauri::command]
async fn github_switch(user: String) -> Result<(), String> {
    blocking(move || github::switch(&user)).await
}

/// 이 맥의 git도 gh 계정으로 GitHub에 로그인하게 하기 / 그 설정 걷기
#[tauri::command]
async fn github_git(on: bool) -> Result<(), String> {
    blocking(move || github::set_git(on)).await
}

/// GitHub에서 받을 곳: 지금 값(없으면 기본 자리)과, 고르기 창으로 바꾼 폴더 (그만두면 null)
#[tauri::command]
async fn clone_parent(app: AppHandle, start: Option<String>, pick: bool) -> Result<Option<String>, String> {
    let start = github::parent_or_default(start).to_string_lossy().into_owned();
    if !pick {
        return Ok(Some(start));
    }
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(pick::folder(&start));
    })
    .map_err(|e| e.to_string())?;
    blocking(move || rx.recv().map_err(|e| e.to_string())).await
}

/// 새 Claude·Codex의 모델 고르기: 지금 기본값(각자 설정 파일)과 Codex가 알려 준 모델 목록 (models.rs)
#[tauri::command]
async fn agent_models() -> Result<serde_json::Value, String> {
    blocking(|| Ok(models::read())).await
}

/// Skein에서 끝난 에이전트를 열었다: 키퍼에 봤다고 알려서 끝남(안 읽음)을 지운다
#[tauri::command]
async fn seen(pane: String) -> Result<(), String> {
    if !keep::is_keep(&pane) {
        return Ok(());
    }
    blocking(move || keep::seen(&pane)).await
}

/// 맥 알림 하나 (`alert.rs`). 언제 보낼지는 화면이 정한다 (창이 뒤에 있을 때, 여러 개면 묶어서)
#[tauri::command]
fn notify(title: String, body: String, pane: String, sound: Option<String>) -> Result<(), String> {
    alert::post(title, body, pane, sound.unwrap_or_default())
}

/// 고른 알림 소리를 미리 듣는다 (설정)
#[tauri::command]
fn notify_sound(name: String) {
    alert::play(name)
}

/// Dock 아이콘의 숫자 배지: 나를 기다리는 에이전트 수 (0이면 뗀다)
#[tauri::command]
fn dock_badge(count: u32) {
    alert::badge(count)
}

/// 에이전트 대화창을 연다 (키퍼 자리에 붙는다). 화면은 글자를 `term_next`로 가져간다.
/// `cwd`를 주면 키퍼 대신 Skein 안에서 그 폴더의 셸을 띄운다 (키퍼를 못 쓸 때의 새 터미널). 없는 폴더면 홈.
#[tauri::command]
fn term_open(
    terms: tauri::State<term::Terms>,
    id: u32,
    pane: String,
    rows: u16,
    cols: u16,
    cwd: Option<String>,
    dark: Option<bool>,
) -> Result<(), String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let dir = cwd.as_ref().map(|c| if std::path::Path::new(c).is_dir() { c.clone() } else { home.clone() });
    let target = match &dir {
        Some(d) => term::Target::Shell(d),
        None if keep::is_keep(&pane) => term::Target::Keep(&pane, dark.unwrap_or(true)),
        None => return Err(format!("에이전트 자리를 찾지 못했어요: {pane}")),
    };
    terms.open(id, target, rows, cols)
}

/// 대화창에 쌓인 글자를 가져간다: 있으면 바로, 없으면 생길 때까지 (20초 넘게 없으면 빈 답, 화면은 다시 부른다).
/// Tauri 알림(term-output)으로 보내던 것을 바꿨다: 알림은 조각마다 웹뷰에서 새 스크립트를 돌려 찌꺼기가 쌓였다 (`term.rs`의 `Pipe`).
/// 답은 바이트 그대로: 첫 바이트 0 = 뒤가 글자, 1 = 끝남 (더 오지 않는다), 2 = 닫힌 대화창.
#[tauri::command]
async fn term_next(app: AppHandle, id: u32) -> Result<tauri::ipc::Response, String> {
    blocking(move || {
        let reply = match app.state::<term::Terms>().next(id, Duration::from_secs(20)) {
            term::Next::Text(t) => [&[0], t.as_bytes()].concat(),
            term::Next::Ended => vec![1],
            term::Next::Closed => vec![2],
        };
        Ok(tauri::ipc::Response::new(reply))
    })
    .await
}

#[tauri::command]
fn term_write(terms: tauri::State<term::Terms>, id: u32, data: String) -> Result<(), String> {
    terms.write(id, &data)
}

#[tauri::command]
fn term_resize(terms: tauri::State<term::Terms>, id: u32, rows: u16, cols: u16) {
    terms.resize(id, rows, cols);
}

/// 폰 브리지 (mobile.rs)
struct Mobile(Arc<mobile::Bridge>);

#[tauri::command]
fn mobile_status(m: tauri::State<Mobile>) -> mobile::Status {
    m.0.status()
}

#[tauri::command]
fn mobile_set(m: tauri::State<Mobile>, on: bool) -> Result<mobile::Status, String> {
    m.0.set(on)
}

/// 밖에서도 연결 (중계 서버): None = 기본 서버, 빈 글 = 끄기, 그 밖 = 그 주소
#[tauri::command]
fn mobile_relay(m: tauri::State<Mobile>, url: Option<String>) -> Result<mobile::Status, String> {
    m.0.set_relay(url)
}

/// 폰을 등록할 QR 내용 (5분 동안 한 번)
#[tauri::command]
fn mobile_pair(m: tauri::State<Mobile>) -> Result<String, String> {
    m.0.pair()
}

#[tauri::command]
fn mobile_forget(m: tauri::State<Mobile>, id: String) {
    m.0.forget(&id)
}

#[tauri::command]
fn term_close(terms: tauri::State<term::Terms>, id: u32) {
    terms.close(id);
}

/// 저장소의 브랜치와 바뀐 파일
#[tauri::command]
async fn project(cwd: String) -> Result<git::Project, String> {
    blocking(move || git::project(&cwd)).await
}

#[tauri::command]
async fn git_graph(root: String, limit: usize) -> Result<git::Graph, String> {
    blocking(move || git::graph(&root, limit.clamp(1, 5000))).await
}

/// 고른 파일의 커밋 안 한 변경을 버린다 (새 파일은 휴지통으로)
#[tauri::command]
async fn git_discard(dir: String, paths: Vec<String>) -> Result<usize, String> {
    blocking(move || git::discard(&dir, &paths)).await
}

/// 깃 그래프 머리의 단추 (풀, 푸시, 리모트 새로고침, 멈춘 작업 취소)
#[tauri::command]
async fn git_bar(root: String) -> Result<ops::Bar, String> {
    blocking(move || ops::bar(&root)).await
}

/// 커밋 줄의 오른쪽 클릭 메뉴. `sha`가 없으면 커밋 안 한 변경 줄.
#[tauri::command]
async fn git_menu(root: String, sha: Option<String>) -> Result<ops::Menu, String> {
    blocking(move || {
        let s = ops::state(&root)?;
        let parents = sha.as_deref().map_or(0, |h| ops::parents(&root, h));
        Ok(ops::menu(&s, sha.as_deref(), parents))
    })
    .await
}

/// 더블클릭으로 체크아웃할 브랜치. `label`이 있으면 그 라벨만.
#[tauri::command]
async fn git_checkouts(root: String, sha: String, label: Option<String>) -> Result<Vec<ops::Item>, String> {
    blocking(move || {
        let s = ops::state(&root)?;
        let all = ops::checkouts(&s, &sha);
        Ok(match label {
            Some(name) => s.refs.get(&sha).into_iter().flatten().filter(|l| l.name == name).filter_map(|l| ops::checkout(&s, l)).collect(),
            None => all,
        })
    })
    .await
}

/// 저장소를 바꾸는 작업 하나 (체크아웃, 풀, 푸시, 머지 …)
#[tauri::command]
async fn git_run(root: String, op: ops::Op) -> Result<(), String> {
    blocking(move || ops::run(&root, &op)).await
}

/// 새 태그 이름으로 쓸 수 없으면 그 까닭
#[tauri::command]
async fn git_tag_problem(root: String, name: String) -> Result<Option<String>, String> {
    blocking(move || Ok(ops::tag_problem(&name, &ops::state(&root)?.tags).map(String::from))).await
}

#[tauri::command]
async fn commit_detail(root: String, sha: String) -> Result<git::CommitInfo, String> {
    blocking(move || git::commit(&root, &sha)).await
}

/// 커밋 `rev`에 있던 파일 내용 (커밋의 바뀐 부분을 볼 때)
#[tauri::command]
async fn file_at(root: String, rev: String, path: String) -> Result<Option<String>, String> {
    blocking(move || files::text_at(&root, &rev, &path)).await
}

/// 커밋 `rev`에 있던 그림의 바이트 (그림 비교). 그 커밋에 없던 파일이면 `none` 오류
#[tauri::command]
async fn bytes_at(root: String, rev: String, path: String) -> Result<tauri::ipc::Response, String> {
    blocking(move || files::bytes_at(&root, &rev, &path)?.ok_or_else(|| "none".to_string()))
        .await
        .map(tauri::ipc::Response::new)
}

/// 에이전트가 최근에 시킨 일, 답, 도구 사용, 팀원. 대화 기록 끝부분만 읽는다.
#[tauri::command]
async fn agent_activity(current: tauri::State<'_, Current>, pane: String) -> Result<activity::Activity, String> {
    let lead = {
        let o = current.0.lock().unwrap();
        o.shared.iter().chain(o.rooms.iter().map(|r| &r.lead)).find(|d| d.pane.as_deref() == Some(&pane)).cloned()
    };
    let lead = lead.ok_or("에이전트를 찾지 못했어요")?;
    let Some(session) = lead.session else { return Ok(activity::Activity::default()) };
    blocking(move || Ok(activity::read(&session, &lead.cwd))).await
}

/// 자리의 에이전트 (팀장이나 혼자 일하는 에이전트)
fn lead_of(current: &Current, pane: &str) -> Result<office::Desk, String> {
    let o = current.0.lock().unwrap();
    let lead = o.shared.iter().chain(o.rooms.iter().map(|r| &r.lead)).find(|d| d.pane.as_deref() == Some(pane)).cloned();
    lead.ok_or_else(|| "에이전트를 찾지 못했어요".to_string())
}

/// 채팅 보기 (설정 › 실험실, `chat.rs`): 대화 기록을 말풍선 줄로. `have` = 화면이 가진 줄 수, `epoch` = 그 줄을 받은 따라 읽기
#[tauri::command]
async fn agent_chat(current: tauri::State<'_, Current>, pane: String, have: usize, epoch: u64) -> Result<chat::Chat, String> {
    let lead = lead_of(&current, &pane)?;
    let Some(session) = lead.session else { return Ok(chat::Chat::default()) };
    blocking(move || {
        Ok(if lead.kind == "codex" {
            chat::read_codex(&session, &lead.cwd, have, epoch)
        } else {
            chat::read(&session, &lead.cwd, have, epoch)
        })
    })
    .await
}

/// 채팅 보기의 「앞 대화 더 보기」: 기록의 `before` 바이트 앞 2MB
#[tauri::command]
async fn agent_chat_older(current: tauri::State<'_, Current>, pane: String, before: u64) -> Result<chat::Older, String> {
    let lead = lead_of(&current, &pane)?;
    let Some(session) = lead.session else { return Ok(chat::Older::default()) };
    blocking(move || {
        Ok(if lead.kind == "codex" {
            chat::older_codex(&session, &lead.cwd, before)
        } else {
            chat::older(&session, &lead.cwd, before)
        })
    })
    .await
}

/// 채팅 보기의 입력칸: 글을 넣고 조금 뒤 Enter (폰 앱의 `say`와 같은 `prompt::send`). 글은 괄호 붙여넣기로 감싸서 줄바꿈이
/// 보내기가 되지 않고 그림 경로는 Claude가 [Image #N]으로 바꾼다. `/clear` 같은 명령과 `!` 셸 모드는 쳐야 먹어서 한 줄이면 그대로 친다.
/// Codex는 입력칸(›)이 보이고 비어 있을 때만, Claude는 터미널 입력칸에 남은 글을 비우고 보낸다 (`prompt::send`)
#[tauri::command]
async fn agent_send(current: tauri::State<'_, Current>, pane: String, text: String) -> Result<(), String> {
    if !keep::is_keep(&pane) {
        return Err("키퍼 자리에만 보낼 수 있어요".into());
    }
    let codex = lead_of(&current, &pane).is_ok_and(|d| d.kind == "codex");
    blocking(move || prompt::send(&pane, codex, &text, &[])).await
}

/// 터미널(Claude 입력칸)에 쓰던 글 (채팅으로 바꿀 때 채팅 입력칸에 옮긴다). 입력칸이 안 보이면 (허락 · 고르기 창) null
#[tauri::command]
async fn agent_draft(pane: String) -> Result<Option<prompt::Input>, String> {
    if !keep::is_keep(&pane) {
        return Ok(None);
    }
    blocking(move || prompt::input_of(&pane)).await
}

/// 채팅에서 쓰던 글을 터미널 입력칸에 넣는다 (있던 글은 바꾼다, Enter는 안 친다)
#[tauri::command]
async fn agent_type(pane: String, text: String) -> Result<(), String> {
    if !keep::is_keep(&pane) {
        return Err("키퍼 자리에만 넣을 수 있어요".into());
    }
    blocking(move || prompt::replace(&pane, &text.replace("\r\n", "\n"))).await
}

/// 채팅 보기의 멈추기 단추: Esc (대화창에서 Esc를 누른 것과 같다)
#[tauri::command]
async fn agent_stop(pane: String) -> Result<(), String> {
    if !keep::is_keep(&pane) {
        return Err("키퍼 자리만 멈출 수 있어요".into());
    }
    blocking(move || keep::write(&pane, "\x1b")).await
}

/// 채팅 보기의 허락 카드: 지금 떠 있는 허락 · 고르기 창의 보기들 (없으면 빈 목록)
#[tauri::command]
async fn agent_choices(pane: String) -> Result<Vec<prompt::Choice>, String> {
    if !keep::is_keep(&pane) {
        return Ok(vec![]);
    }
    blocking(move || prompt::choices_of(&pane)).await
}

/// 채팅 보기의 허락 단추: 보기 `n`(글이 `text`와 같을 때만)을 고르거나, `n`이 없으면 거절(Esc)
#[tauri::command]
async fn agent_answer(pane: String, n: Option<usize>, text: Option<String>) -> Result<(), String> {
    if !keep::is_keep(&pane) {
        return Err("키퍼 자리에만 답할 수 있어요".into());
    }
    blocking(move || match n {
        Some(n) => prompt::pick(&pane, n, text.as_deref().unwrap_or_default()),
        None => prompt::refuse(&pane),
    })
    .await
}

/// 일 장부: 지금 떠 있는 에이전트와 퇴근한 에이전트의 대화 번호 (장부의 「그 대화 이어서」)
fn alive(o: &office::Office) -> ledger::Alive {
    let mut a = ledger::Alive::default();
    for d in o.shared.iter().chain(o.rooms.iter().map(|r| &r.lead)) {
        if let Some(s) = &d.session {
            a.agents.insert(s.clone(), d.id.clone());
        }
    }
    for s in &o.sleepers {
        a.sleepers.entry(s.session.clone()).or_insert_with(|| s.pane.clone());
    }
    a
}

/// 일 장부 처음 설정: 지난 30일 동안 에이전트가 일한 저장소 + Skein의 프로젝트들
#[tauri::command]
async fn ledger_candidates(roots: Vec<String>) -> Result<Vec<ledger::Candidate>, String> {
    blocking(move || Ok(ledger::candidates(&roots))).await
}

/// 고른 저장소마다 배포 규칙 짐작 (워크플로 · 앱스토어 · 태그). 저장소마다 따로 돌린다
#[tauri::command]
async fn ledger_detect(repos: Vec<(String, String)>) -> Result<Vec<ledger::Found>, String> {
    blocking(move || {
        let jobs: Vec<_> = repos.into_iter().map(|(k, r)| std::thread::spawn(move || ledger::detect(&k, &r))).collect();
        Ok(jobs.into_iter().filter_map(|j| j.join().ok()).collect())
    })
    .await
}

#[tauri::command]
async fn ledger_save(app: AppHandle, repos: Vec<ledger::RepoConfig>) -> Result<(), String> {
    blocking(move || ledger::save(repos)).await?;
    let _ = app.emit("ledger-changed", ());
    Ok(())
}

/// 일 장부의 「그 대화 이어서」: 닫힌 Claude 대화를 키퍼에 같은 대화로 다시 띄우고 자리 id를 돌려준다
/// (`new_tab`은 `--resume`을 떼고 새 대화 번호를 붙여서 따로 둔다)
#[tauri::command]
async fn ledger_resume(kick: tauri::State<'_, Kick>, cwd: String, session: String, args: Vec<String>) -> Result<String, String> {
    let id = blocking(move || keep::spawn_with("claude", &cwd, &args, Some(&session), None)).await?;
    kick.send();
    Ok(id)
}

#[tauri::command]
fn ledger_config() -> ledger::Config {
    ledger::config()
}

/// 일 장부. `force`면 리모트까지 새로 본다 (다시 확인 단추), 아니면 1분 안에 만든 것을 그대로
#[tauri::command]
async fn ledger_get(current: tauri::State<'_, Current>, force: bool) -> Result<ledger::Ledger, String> {
    let a = alive(&current.0.lock().unwrap());
    blocking(move || {
        if force {
            ledger::forget();
        }
        Ok(ledger::get(&a, Duration::from_secs(60)))
    })
    .await
}

/// 빈 화면 시작 화면의 통계 (usage.rs). `max_age`초 안에 센 것이 있으면 그대로, 아니면 새로 붙은 기록만 읽어 다시 센다.
/// 처음 한 번은 대화 기록을 다 읽어서 몇 초 걸린다
#[tauri::command]
async fn usage_get(max_age: u64) -> Result<usage::Usage, String> {
    blocking(move || usage::get(Duration::from_secs(max_age))).await
}

/// 시작 화면의 폴더: 최근 30일 동안 Claude가 일한 폴더 4개 (usage.rs)
#[tauri::command]
async fn usage_folders() -> Result<Vec<usage::Folder>, String> {
    blocking(|| Ok(usage::folders(4))).await
}

#[tauri::command]
async fn list_files(root: String) -> Result<Vec<String>, String> {
    blocking(move || files::list(&root)).await
}

/// 파일 내용 찾기 (⇧⌘F). 새로 부르면 앞의 찾기는 그만두고 `stale`로 끝난다
#[tauri::command]
async fn search_files(root: String, query: search::Query) -> Result<search::Found, String> {
    blocking(move || search::search(&root, &query)).await
}

#[tauri::command]
async fn read_file(root: String, path: String) -> Result<files::Opened, String> {
    blocking(move || files::read(&root, &path)).await
}

/// 그림 파일 바이트 (JSON 배열이 아니라 ArrayBuffer로 건넨다)
#[tauri::command]
async fn read_bytes(root: String, path: String) -> Result<tauri::ipc::Response, String> {
    blocking(move || files::read_bytes(&root, &path)).await.map(tauri::ipc::Response::new)
}

/// 마크다운 미리보기의 바깥 링크를 기본 브라우저(메일 앱)로 연다. 웹·메일 주소만 받는다.
#[tauri::command]
async fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:")) {
        return Err("웹 주소만 열 수 있어요".into());
    }
    blocking(move || {
        let status = std::process::Command::new("open").arg(&url).status().map_err(|e| e.to_string())?;
        if status.success() { Ok(()) } else { Err(format!("열지 못했어요: {url}")) }
    })
    .await
}

#[tauri::command]
async fn write_file(root: String, path: String, text: String, expected: Option<u64>) -> Result<u64, String> {
    blocking(move || files::write(&root, &path, &text, expected)).await
}

/// 바깥(바탕화면·Finder)에서 파일 트리에 끌어 놓은 파일·폴더를 저장소의 그 폴더에 복사한다 (VS Code처럼, `files::copy_in`)
#[tauri::command]
async fn copy_in(root: String, dir: String, paths: Vec<String>, clash: String) -> Result<files::CopiedIn, String> {
    blocking(move || files::copy_in(&root, &dir, &paths, &clash)).await
}

/// 파일 트리의 새 파일 · 새 폴더 (`files::create`)
#[tauri::command]
async fn create_file(root: String, path: String, folder: bool) -> Result<(), String> {
    blocking(move || files::create(&root, &path, folder)).await
}

/// 파일 트리 오른쪽 클릭 → 휴지통으로 옮기기 (`files::trash`)
#[tauri::command]
async fn trash_files(root: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || files::trash(&root, &paths)).await
}

#[tauri::command]
async fn head_text(root: String, path: String) -> Result<Option<String>, String> {
    blocking(move || files::head_text(&root, &path)).await
}

/// 폴더들 → 저장소 맨 위 폴더. 저장소가 아니면 `folders`(더해 둔 프로젝트) 가운데 그 폴더를 품은 노트 폴더, 그것도 아니면 뺀다
#[tauri::command]
async fn project_roots(cwds: Vec<String>, folders: Option<Vec<String>>) -> Result<Vec<String>, String> {
    blocking(move || Ok(files::roots_in(&cwds, &folders.unwrap_or_default()))).await
}

/// 대화창에 보인 파일 경로들 → 편집기로 열 곳 (없는 파일·폴더는 null, ⌘+클릭으로 Skein에서 열기).
/// 찾는 곳: Claude 자리면 대화 기록에 남은 최근 작업 폴더들(새것부터, 홈에서 띄우고 다른 저장소에서 일하는 에이전트),
/// 그 자리의 폴더 (에이전트는 띄운 폴더, 셸은 `cd`한 지금 폴더), 키퍼 자리가 아니면 `cwd`(Skein 안 셸), 그것도 없으면 홈.
/// 폴더마다 그 저장소 맨 위도. 그래도 없으면 `roots`(Skein의 프로젝트들) 가운데 그 경로가 있는 곳이 하나뿐일 때 그 파일.
#[tauri::command]
async fn shown_files(
    pane: String,
    cwd: Option<String>,
    paths: Vec<String>,
    roots: Vec<String>,
) -> Result<Vec<Option<files::Shown>>, String> {
    blocking(move || {
        let home = PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()));
        let slot = keep::is_keep(&pane)
            .then(|| keep::list().ok()?.into_iter().find(|s| s.id == pane))
            .flatten();
        let mut cwds: Vec<String> = slot
            .as_ref()
            .filter(|s| s.kind == "claude")
            .and_then(|s| activity::transcript(s.session.as_deref()?))
            .map(|t| activity::recent_cwds(&t, 256 * 1024, 4))
            .unwrap_or_default();
        cwds.push(slot.map(|s| s.cwd).or(cwd).unwrap_or_else(|| home.to_string_lossy().into_owned()));
        let dirs = files::search_dirs(&cwds);
        Ok(paths.iter().map(|p| files::find_shown(&dirs, p, &home, &roots)).collect())
    })
    .await
}

/// 열린 파일들만 지켜본다 (그 폴더만, 하위 폴더는 빼고)
#[tauri::command]
fn watch_files(app: AppHandle, state: tauri::State<OpenFiles>, paths: Vec<String>) -> Result<(), String> {
    let wanted: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let dirs: HashSet<PathBuf> = wanted.iter().filter_map(|p| p.parent().map(Path::to_path_buf)).collect();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        for p in event.paths.iter().filter(|p| wanted.contains(*p)) {
            let _ = app.emit("file-changed", p.to_string_lossy());
        }
    })
    .map_err(|e| e.to_string())?;
    for dir in &dirs {
        let _ = watcher.watch(dir, RecursiveMode::NonRecursive);
    }
    *state.0.lock().unwrap() = Some(watcher);
    Ok(())
}

#[tauri::command]
async fn lsp_sync(app: AppHandle, root: String, path: String, text: String) -> Result<bool, String> {
    blocking(move || app.state::<Arc<lsp::Lsp>>().sync(&root, &path, &text)).await
}

#[tauri::command]
async fn lsp_complete(
    app: AppHandle,
    root: String,
    path: String,
    text: String,
    line: u32,
    character: u32,
) -> Result<Vec<lsp::Item>, String> {
    blocking(move || app.state::<Arc<lsp::Lsp>>().complete(&root, &path, &text, line, character)).await
}

#[tauri::command]
fn lsp_close(lsp: tauri::State<Arc<lsp::Lsp>>, root: String, path: String) {
    lsp.close(&root, &path);
}

/// 화면 확인용: 앱을 켤 때 `GGL_OFFICE_OPEN="root=<저장소>&edit=<파일>&diff=1"`을 주면 그 파일을 연다 (나머지는 App.tsx)
#[tauri::command]
fn dev_query() -> String {
    std::env::var("GGL_OFFICE_OPEN").unwrap_or_default()
}

/// 자가 시험 기록: 임시 폴더 안의 파일에만 덧붙인다 (`selftest` 주소 값을 줄 때만 쓴다)
#[tauri::command]
fn dev_log(path: String, text: String) -> Result<(), String> {
    use std::io::Write;
    let tmp = ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"];
    if !tmp.iter().any(|t| path.starts_with(t)) || path.contains("..") {
        return Err("임시 폴더 안에만 써요".into());
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
    writeln!(f, "{text}").map_err(|e| e.to_string())
}

#[tauri::command]
fn lsp_status(lsp: tauri::State<Arc<lsp::Lsp>>) -> Vec<lsp::Status> {
    lsp.status()
}

/// 고른 에이전트들을 차례로 퇴근시킨다. 하나가 실패해도 나머지는 계속한다.
#[tauri::command]
async fn sleep_agents(app: AppHandle, panes: Vec<String>) -> Vec<Outcome> {
    let job = tauri::async_runtime::spawn_blocking(move || {
        let file = app.state::<SleepersFile>().0.clone();
        let desks: Vec<office::Desk> = {
            let current = app.state::<Current>();
            let o = current.0.lock().unwrap();
            o.shared.iter().chain(o.rooms.iter().map(|r| &r.lead)).cloned().collect()
        };
        let mut out = Vec::new();
        for pane in panes {
            let desk = desks.iter().find(|d| d.pane.as_deref() == Some(pane.as_str()));
            let (title, project) = desk.map(|d| (d.title.clone(), d.project.clone())).unwrap_or_default();
            match sleep::sleep_one(&pane, &title, &project) {
                Ok(s) => {
                    let saved_mb = s.saved_mb;
                    let mut list = sleep::load(&file);
                    list.retain(|x| x.session != s.session);
                    list.push(s);
                    let message = match sleep::save(&file, &list) {
                        Ok(()) => "퇴근했어요".into(),
                        Err(e) => format!("퇴근했지만 명부에 적지 못했어요: {e}"),
                    };
                    out.push(Outcome { pane, title, ok: true, message, saved_mb });
                }
                Err(message) => out.push(Outcome { pane, title, ok: false, message, saved_mb: 0 }),
            }
            app.state::<Kick>().send();
        }
        out
    });
    job.await.unwrap_or_default()
}

/// 에이전트를 끝낸다 (일하는 중이어도). 퇴근과 달리 명부에 적지 않는다.
#[tauri::command]
async fn end_agent(app: AppHandle, pane: String) -> Result<(), String> {
    let job = tauri::async_runtime::spawn_blocking(move || {
        // 자리째 닫는다 (셸과 에이전트에 SIGHUP)
        let result = keep::kill(&pane);
        app.state::<Kick>().send();
        result
    });
    job.await.map_err(|e| e.to_string())?
}

/// 저장된 Claude 계정 (ccsw). ccsw가 없으면 None (화면에 계정 단추를 띄우지 않는다).
#[tauri::command]
async fn accounts() -> Result<Option<Vec<account::Account>>, String> {
    blocking(|| Ok(account::available().then(account::list))).await
}

/// 계정마다 사용량을 새로 확인하고 목록을 돌려준다 (몇 초 걸린다)
#[tauri::command]
async fn account_usage() -> Result<Vec<account::Account>, String> {
    blocking(account::refresh_usage).await
}

/// 이 계정으로 바꾼다. 떠 있는 Claude는 다음 요청부터 새 계정을 쓴다.
#[tauri::command]
async fn account_use(n: usize) -> Result<String, String> {
    blocking(move || account::switch(n)).await
}

/// 퇴근 명부에서 깨운다.
#[tauri::command]
async fn wake(app: AppHandle, pane: String) -> Result<(), String> {
    let job = tauri::async_runtime::spawn_blocking(move || {
        let file = app.state::<SleepersFile>().0.clone();
        let mut list = sleep::load(&file);
        let s = list.iter().find(|s| s.pane == pane).cloned().ok_or("퇴근 명부에 없어요")?;
        let result = sleep::wake(&s);
        if result.is_ok() || result.as_ref().is_err_and(|e| e.contains("이미 다른 자리") || e.contains("이미 다른 창")) {
            list.retain(|x| x.session != s.session);
            sleep::save(&file, &list)?;
        }
        app.state::<Kick>().send();
        result
    });
    job.await.map_err(|e| e.to_string())?
}

/// 퇴근 명부에서 뺀다 (왼쪽 목록 퇴근한 줄의 … 메뉴 「에이전트 종료」, 2026-12-17): 다시 깨울 수 없게 될 뿐 대화 기록은 남는다
#[tauri::command]
async fn sleeper_end(app: AppHandle, pane: String, session: String) -> Result<(), String> {
    let job = tauri::async_runtime::spawn_blocking(move || {
        let file = app.state::<SleepersFile>().0.clone();
        let mut list = sleep::load(&file);
        let before = list.len();
        list.retain(|s| !(s.pane == pane && s.session == session));
        if list.len() == before {
            return Err("퇴근 명부에 없어요".to_string());
        }
        sleep::save(&file, &list)?;
        app.state::<Kick>().send();
        Ok(())
    });
    job.await.map_err(|e| e.to_string())?
}

/// 일 장부를 켰는지 (설정 › 실험실 › 일 장부, 2026-12-16). 화면이 켤 때와 설정을 바꿀 때 `ledger_on`으로 알린다.
/// 알리기 전(창이 아직 안 떴다)과 꺼져 있을 때는 장부를 만들지 않는다 (git fetch도 안 한다)
static LEDGER_ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
fn ledger_on(on: bool) {
    LEDGER_ON.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// 일 장부를 10분마다 다시 만들어 손댈 것 수를 알린다 (아이콘 줄 배지). 켜고 20초 뒤에 처음.
/// 실험실에서 꺼져 있으면 5초마다 그 값만 보고, 다시 켜면 곧바로 센다
fn ledger_watch(app: AppHandle) {
    std::thread::sleep(Duration::from_secs(20));
    let mut last = None;
    let mut ran: Option<std::time::Instant> = None;
    loop {
        if !LEDGER_ON.load(std::sync::atomic::Ordering::Relaxed) {
            (last, ran) = (None, None);
        } else if ran.is_none_or(|t| t.elapsed() >= Duration::from_secs(10 * 60)) {
            let a = alive(&app.state::<Current>().0.lock().unwrap());
            let n = ledger::need(&a);
            if last != Some(n) {
                let _ = app.emit("ledger-need", n);
                last = Some(n);
            }
            ran = Some(std::time::Instant::now());
        }
        std::thread::sleep(Duration::from_secs(5));
    }
}

/// 바뀐 신호를 모아서 사무실을 다시 만들고, 달라졌을 때만 화면에 알린다.
/// "조용함"과 메모리는 시간이 지나며 바뀌므로 1분에 한 번은 다시 본다.
fn watch(app: AppHandle, tx: Sender<()>, rx: Receiver<()>) {
    // 키퍼 자리가 생기거나 끝나거나 제목이 바뀔 때. 키퍼가 아직 없으면 (에이전트를 띄운 적이 없으면) 가끔 다시 본다.
    // 켤 때 키퍼가 없는데 지난 키퍼의 에이전트 기록이 남아 있으면 (맥을 다시 켰다) 키퍼를 띄워서 복구한다.
    let keep_tx = tx.clone();
    std::thread::spawn(move || {
        if let Err(e) = keep::revive_if_needed() {
            eprintln!("키퍼 에이전트를 복구하지 못했어요: {e}");
        }
        loop {
            let changed = || {
                let _ = keep_tx.send(());
            };
            if keep::watch(&changed).is_err() {
                // 키퍼가 죽었으면 (기록이 남았거나 홀더가 살아 있으면) 새 키퍼를 띄워 홀더를 이어 받고 나머지는 복구한다.
                // 새 판으로 바뀐 것이면 (판 4부터, 자리는 그대로) 새 키퍼를 바로 다시 지켜본다.
                std::thread::sleep(Duration::from_millis(200));
                if let Err(e) = keep::revive_if_needed() {
                    eprintln!("키퍼를 다시 띄우지 못했어요: {e}");
                }
                if !keep::alive() {
                    std::thread::sleep(Duration::from_secs(5));
                }
            }
            let _ = keep_tx.send(());
        }
    });

    let fs_tx = tx.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if event.paths.iter().any(|p| p.to_string_lossy().contains("/subagents/")) {
            let _ = fs_tx.send(());
        }
    })
    .ok();
    if let Some(w) = watcher.as_mut() {
        let projects = PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects");
        let _ = w.watch(&projects, RecursiveMode::Recursive);
    }

    let file = app.state::<SleepersFile>().0.clone();
    loop {
        let _ = rx.recv_timeout(Duration::from_secs(60));
        // 한꺼번에 몰려오는 신호는 한 번으로 친다
        std::thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}
        let next = office::build(&file);
        let state = app.state::<Current>();
        let mut current = state.0.lock().unwrap();
        if *current != next {
            *current = next.clone();
            drop(current);
            let _ = app.emit("office-changed", next);
        }
    }
}

/// macOS 메뉴. 기본 메뉴의 "창 닫기"(⌘W)를 뺀다: 편집기에서 ⌘W는 탭을 닫는다.
/// 편집 메뉴는 남겨야 웹뷰에서 복사·붙여넣기 단축키가 돈다.
fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let sep = || PredefinedMenuItem::separator(app);
    let main = Submenu::with_items(
        app,
        "Skein",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "편집",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "창",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&main, &edit, &window])
}

fn main() {
    let context = tauri::generate_context!();
    if let Some(home) = std::env::var_os("HOME") {
        let dir = Path::new(&home).join("Library/Application Support").join(&context.config().identifier);
        keep::set_dir(dir.clone());
        usage::set_dir(dir.clone());
        ledger::set_dir(dir);
    }
    // `skein keep`: 창 없이 키퍼로만 돈다 (에이전트 터미널을 붙잡고 있는 프로세스, keep.rs)
    if std::env::args().nth(1).as_deref() == Some("keep") {
        return keep::serve();
    }
    // `skein bridge-test <폴더>`: 창 없이 브리지만 (폰 앱 시험용, mobile.rs의 serve_test)
    if std::env::args().nth(1).as_deref() == Some("bridge-test") {
        let dir = std::env::args().nth(2).map(std::path::PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("skein-bridge-test"));
        return mobile::serve_test(&dir);
    }
    // `skein usage-scan`: 창 없이 대화 기록을 처음부터 읽어 빈 화면 통계의 요약 파일을 쓴다 (usage.rs의 `scan_apart`가 띄운다)
    if std::env::args().nth(1).as_deref() == Some("usage-scan") {
        return usage::scan_here();
    }
    // `skein usage-dump`: 창 없이 앱처럼 시작 화면 통계를 세어 JSON으로 (터미널에서 시험, 처음이면 `usage-scan`을 띄우는 것까지)
    if std::env::args().nth(1).as_deref() == Some("usage-dump") {
        return usage::dump();
    }
    // `skein ledger-dump [find|detect]`: 창 없이 일 장부를 만들어 JSON으로 (터미널에서 시험)
    if std::env::args().nth(1).as_deref() == Some("ledger-dump") {
        return ledger::dump(std::env::args().nth(2).as_deref());
    }
    tauri::Builder::default()
        .setup(|app| {
            app.set_menu(menu(app.handle())?)?;
            let dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("skein"));
            let file = dir.join("sleepers.json");
            let (tx, rx) = mpsc::channel::<()>();
            app.manage(Current(Mutex::new(office::build(&file))));
            app.manage(SleepersFile(file));
            app.manage(Kick(Mutex::new(tx.clone())));
            app.manage(OpenFiles(Mutex::new(None)));
            app.manage(term::Terms::default());
            let handle = app.handle().clone();
            app.manage(lsp::Lsp::new(Arc::new(move |d: lsp::Diagnostics| {
                let _ = handle.emit("diagnostics", d);
            })));
            let handle = app.handle().clone();
            std::thread::spawn(move || watch(handle, tx, rx));
            let handle = app.handle().clone();
            std::thread::spawn(move || ledger_watch(handle));
            let (left, changed) = (app.handle().clone(), app.handle().clone());
            app.manage(Mobile(mobile::Bridge::new(
                dir.join("mobile"),
                move |pane| {
                    let _ = left.emit("mobile-left", pane);
                },
                move || {
                    let _ = changed.emit("mobile-changed", ());
                },
            )));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            office,
            disk_free,
            seen,
            notify,
            notify_sound,
            dock_badge,
            new_tab,
            agent_catalog,
            pick_projects,
            github_repos,
            github_target,
            github_clone,
            github_clone_cancel,
            github_status,
            github_login,
            github_login_cancel,
            github_switch,
            github_git,
            clone_parent,
            agent_models,
            sleep_agents,
            end_agent,
            accounts,
            account_usage,
            account_use,
            wake,
            sleeper_end,
            project,
            git_graph,
            git_discard,
            commit_detail,
            git_bar,
            git_menu,
            git_checkouts,
            git_run,
            git_tag_problem,
            file_at,
            agent_activity,
            agent_chat,
            agent_chat_older,
            agent_send,
            agent_draft,
            agent_type,
            agent_stop,
            agent_choices,
            agent_answer,
            term_open,
            term_next,
            term_write,
            term_resize,
            term_close,
            list_files,
            search_files,
            read_file,
            read_bytes,
            bytes_at,
            open_url,
            write_file,
            copy_in,
            create_file,
            trash_files,
            head_text,
            project_roots,
            shown_files,
            watch_files,
            lsp_sync,
            lsp_complete,
            lsp_close,
            lsp_status,
            dev_query,
            dev_log,
            mobile_status,
            mobile_set,
            mobile_pair,
            mobile_relay,
            mobile_forget,
            ledger_candidates,
            ledger_detect,
            ledger_save,
            ledger_config,
            ledger_get,
            usage_get,
            usage_folders,
            ledger_resume,
            ledger_on
        ])
        .build(context)
        .expect("Skein을 띄우지 못했어요")
        .run(|app, event| match event {
            // Dock 아이콘을 macOS 화면 모드에 맞춘다 (다크 모드면 밤 바탕 매듭)
            RunEvent::Ready => {
                dock::set(dock::dark_now());
                alert::setup(app);
            }
            RunEvent::WindowEvent { event: WindowEvent::ThemeChanged(theme), .. } => dock::set(theme == Theme::Dark),
            // 언어 서버와 대화창(attach)은 앱과 같이 끈다
            RunEvent::Exit => {
                app.state::<Arc<lsp::Lsp>>().stop_all();
                app.state::<term::Terms>().close_all();
            }
            _ => {}
        });
}

#[cfg(test)]
mod costs {
    use std::time::Instant;

    fn time<T>(label: &str, n: u32, mut f: impl FnMut() -> T) -> T {
        let mut out = f();
        let started = Instant::now();
        for _ in 0..n {
            out = f();
        }
        println!("{label}: {:.1}ms", started.elapsed().as_secs_f64() * 1000.0 / n as f64);
        out
    }

    /// 뒤에서 도는 일의 비용을 잰다: `GGL_COST_REPO=<큰 저장소> cargo test --release measures_background_costs -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn measures_background_costs() {
        let tmp = std::env::temp_dir().join("ggl-cost-sleepers.json");
        let office = time("에이전트 목록 만들기 (office::build)", 5, || crate::office::build(&tmp));
        let agents = office.shared.len() + office.rooms.len();
        println!("  에이전트 {agents}명");
        let projects = std::path::PathBuf::from(std::env::var("HOME").unwrap()).join(".claude/projects");
        println!("  Claude 프로젝트 폴더 {}개", std::fs::read_dir(&projects).map(|d| d.count()).unwrap_or(0));
        let _ = time("  키퍼 자리 목록 한 번", 5, || crate::keep::list().map(|l| l.len()));
        for repo in [std::env::var("GGL_COST_REPO").unwrap_or_default(), env!("CARGO_MANIFEST_DIR").to_string()] {
            if repo.is_empty() {
                continue;
            }
            println!("저장소 {repo}");
            let p = time("  바뀐 파일 (git status + diff)", 3, || crate::git::project(&repo));
            println!("    바뀐 파일 {}개", p.map(|p| p.files.len()).unwrap_or(0));
            let g = time("  깃 그래프 600개", 3, || crate::git::graph(&repo, 600));
            println!("    줄 {}개", g.map(|g| g.rows.len()).unwrap_or(0));
            let f = time("  파일 목록 (git ls-files)", 3, || crate::files::list(&repo));
            println!("    파일 {}개", f.map(|f| f.len()).unwrap_or(0));
        }
    }
}
