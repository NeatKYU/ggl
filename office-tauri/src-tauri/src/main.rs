//! Skein (예전 이름 ggl office): 편집기 옆에 herdr 에이전트와 Claude 도우미를 보여 준다.
//! 화면은 바뀔 때만 다시 그린다. herdr 구독과 파일 감시가 깨우고, 그 사이에는 아무것도 하지 않는다.
mod account;
mod activity;
mod agents;
mod dock;
mod files;
mod git;
mod graph;
mod detect;
mod herdr;
mod keep;
mod lsp;
mod office;
mod ops;
mod payroll;
mod pick;
mod sleep;
mod term;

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

#[tauri::command]
async fn focus(pane: String) -> Result<(), String> {
    if keep::is_keep(&pane) {
        return Err("Skein에서 띄운 에이전트라 herdr에는 없어요".into());
    }
    blocking(move || herdr::focus(&pane)).await
}

/// 탭 줄의 + 단추: 키퍼(keep.rs)에 새 창을 만들어 에이전트(Claude·Codex)나 셸(`agent`가 없을 때)을 띄우고 그 창 id를 돌려준다.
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

/// 프로젝트 추가: 폴더 고르기 창을 띄우고 고른 폴더의 저장소 맨 위 폴더를 돌려준다.
/// 그만두면 None, git 저장소가 아니면 에러.
#[tauri::command]
async fn pick_project(app: AppHandle, start: Option<String>) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(pick::folder(start.as_deref()));
    })
    .map_err(|e| e.to_string())?;
    blocking(move || {
        let Some(folder) = rx.recv().map_err(|e| e.to_string())? else { return Ok(None) };
        match files::roots(&[folder.clone()]).into_iter().next() {
            Some(root) => Ok(Some(root)),
            None => Err(format!("git 저장소가 아니에요: {folder}")),
        }
    })
    .await
}

/// ggl에서 끝난 에이전트를 열었다: herdr에도 봤다고 알려서 끝남(안 읽음)을 지운다
#[tauri::command]
async fn seen(pane: String) -> Result<(), String> {
    if keep::is_keep(&pane) {
        return blocking(move || keep::seen(&pane)).await;
    }
    blocking(move || herdr::mark_seen(&pane)).await
}

/// 에이전트 대화창을 연다 (`herdr agent attach`). 글자는 "term-output", 끝나면 "term-exit"로 알린다.
/// `cwd`를 주면 herdr에 붙는 대신 그 폴더에서 셸을 띄운다 (탭 줄 + → 새 터미널). 없는 폴더면 홈.
#[tauri::command]
fn term_open(
    app: AppHandle,
    terms: tauri::State<term::Terms>,
    id: u32,
    pane: String,
    rows: u16,
    cols: u16,
    cwd: Option<String>,
    dark: Option<bool>,
) -> Result<(), String> {
    let (out, end) = (app.clone(), app.clone());
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let dir = cwd.as_ref().map(|c| if std::path::Path::new(c).is_dir() { c.clone() } else { home.clone() });
    let target = match &dir {
        Some(d) => term::Target::Shell(d),
        None if keep::is_keep(&pane) => term::Target::Keep(&pane, dark.unwrap_or(true)),
        None => term::Target::Attach(&pane),
    };
    terms.open(
        id,
        target,
        rows,
        cols,
        move |o| {
            let _ = out.emit("term-output", o);
        },
        move |id| {
            let _ = end.emit("term-exit", id);
        },
    )
}

#[tauri::command]
fn term_write(terms: tauri::State<term::Terms>, id: u32, data: String) -> Result<(), String> {
    terms.write(id, &data)
}

#[tauri::command]
fn term_resize(terms: tauri::State<term::Terms>, id: u32, rows: u16, cols: u16) {
    terms.resize(id, rows, cols);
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

/// 에이전트가 최근에 시킨 일, 답, 도구 사용, 도우미. 대화 기록 끝부분만 읽는다.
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

#[tauri::command]
async fn list_files(root: String) -> Result<Vec<String>, String> {
    blocking(move || files::list(&root)).await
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

#[tauri::command]
async fn head_text(root: String, path: String) -> Result<Option<String>, String> {
    blocking(move || files::head_text(&root, &path)).await
}

#[tauri::command]
async fn project_roots(cwds: Vec<String>) -> Result<Vec<String>, String> {
    blocking(move || Ok(files::roots(&cwds))).await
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
        // 키퍼 창은 창째 닫는다 (셸과 에이전트에 SIGHUP)
        let result = if keep::is_keep(&pane) { keep::kill(&pane) } else { sleep::end_one(&pane) };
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
        if result.is_ok() || result.as_ref().is_err_and(|e| e.contains("이미 다른 창")) {
            list.retain(|x| x.session != s.session);
            sleep::save(&file, &list)?;
        }
        app.state::<Kick>().send();
        result
    });
    job.await.map_err(|e| e.to_string())?
}

/// 바뀐 신호를 모아서 사무실을 다시 만들고, 달라졌을 때만 화면에 알린다.
/// "조용함"과 메모리는 시간이 지나며 바뀌므로 1분에 한 번은 다시 본다.
fn watch(app: AppHandle, tx: Sender<()>, rx: Receiver<()>) {
    // herdr: 떠 있으면 창·상태가 바뀔 때 알림을 받는다. 없으면 (지웠거나 서버가 꺼져 있으면) 5초에서 1분까지 점점 드물게 다시 보고,
    // 사무실은 herdr가 켜지거나 꺼질 때만 다시 만든다 (예전에는 herdr가 없어도 5초마다 다시 만들었다)
    let herdr_tx = tx.clone();
    std::thread::spawn(move || {
        let mut wait = Duration::from_secs(5);
        let mut was_on = false;
        loop {
            let on = herdr::reachable();
            if on {
                wait = Duration::from_secs(5);
                let panes: Vec<String> = herdr::agents().unwrap_or_default().into_iter().map(|a| a.pane_id).collect();
                let changed = || {
                    let _ = herdr_tx.send(());
                };
                let broke = herdr::subscribe(&panes, &changed).is_err();
                let _ = herdr_tx.send(());
                if broke {
                    std::thread::sleep(wait);
                }
            } else {
                if was_on {
                    let _ = herdr_tx.send(());
                }
                std::thread::sleep(wait);
                wait = (wait * 2).min(Duration::from_secs(60));
            }
            was_on = on;
        }
    });

    // 키퍼 창이 생기거나 끝나거나 제목이 바뀔 때. 키퍼가 아직 없으면 (에이전트를 띄운 적이 없으면) 가끔 다시 본다.
    // 켤 때 키퍼가 없는데 지난 키퍼의 에이전트 기록이 남아 있으면 (맥을 다시 켰다) 키퍼를 띄워서 되살린다.
    let keep_tx = tx.clone();
    std::thread::spawn(move || {
        if let Err(e) = keep::revive_if_needed() {
            eprintln!("키퍼 에이전트를 되살리지 못했어요: {e}");
        }
        loop {
            let changed = || {
                let _ = keep_tx.send(());
            };
            if keep::watch(&changed).is_err() {
                // 키퍼가 죽었으면 (기록이 남아 있으면) 새 키퍼를 띄워 같은 번호·대화로 되살린다
                if let Err(e) = keep::revive_if_needed() {
                    eprintln!("키퍼를 다시 띄우지 못했어요: {e}");
                }
                std::thread::sleep(Duration::from_secs(5));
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

/// 이름을 ggl office에서 Skein으로 바꾸며 번들 식별자도 바뀌었다 (com.neatkyu.ggl.office → com.neatkyu.skein).
/// macOS는 식별자마다 따로 저장하니, 새 자리가 아직 없으면 예전 자리를 한 번 통째로 복사해 온다:
/// 웹뷰 저장소(`~/Library/WebKit`: localStorage의 프로젝트·테마·칸 크기·설정)와 퇴근 명부(`Application Support`의 sleepers.json).
/// 웹뷰가 저장소를 열기 전이어야 해서 창을 만들기 전(main 맨 앞)에 부른다. 예전 자리는 지우지 않는다.
fn carry_over_old_name(home: &Path, id: &str) {
    const OLD_ID: &str = "com.neatkyu.ggl.office";
    for base in ["Library/WebKit", "Library/Application Support"] {
        let (old, new) = (home.join(base).join(OLD_ID), home.join(base).join(id));
        if id != OLD_ID && old.is_dir() && !new.exists() {
            let _ = std::process::Command::new("/usr/bin/ditto").arg(&old).arg(&new).status();
        }
    }
}

fn main() {
    let context = tauri::generate_context!();
    if let Some(home) = std::env::var_os("HOME") {
        carry_over_old_name(Path::new(&home), &context.config().identifier);
        keep::set_dir(Path::new(&home).join("Library/Application Support").join(&context.config().identifier));
    }
    // `skein keep`: 창 없이 키퍼로만 돈다 (에이전트 터미널을 붙잡고 있는 프로세스, keep.rs)
    if std::env::args().nth(1).as_deref() == Some("keep") {
        return keep::serve();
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            office,
            focus,
            seen,
            new_tab,
            agent_catalog,
            pick_project,
            sleep_agents,
            end_agent,
            accounts,
            account_usage,
            account_use,
            wake,
            project,
            git_graph,
            commit_detail,
            git_bar,
            git_menu,
            git_checkouts,
            git_run,
            git_tag_problem,
            file_at,
            agent_activity,
            term_open,
            term_write,
            term_resize,
            term_close,
            list_files,
            read_file,
            read_bytes,
            open_url,
            write_file,
            head_text,
            project_roots,
            watch_files,
            lsp_sync,
            lsp_complete,
            lsp_close,
            lsp_status,
            dev_query,
            dev_log
        ])
        .build(context)
        .expect("Skein을 띄우지 못했어요")
        .run(|app, event| match event {
            // Dock 아이콘을 macOS 화면 모드에 맞춘다 (다크 모드면 밤 바탕 매듭)
            RunEvent::Ready => dock::set(dock::dark_now()),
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
        let _ = time("  herdr 에이전트 목록 한 번", 5, || crate::herdr::agents().map(|a| a.len()));
        let pane = office.shared.first().map(|d| d.id.clone()).unwrap_or_default();
        time("  에이전트 하나의 메모리 (payroll)", 5, || crate::payroll::agent_mb(&pane));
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

#[cfg(test)]
mod rename {
    /// 예전 이름(ggl office)의 웹뷰 저장소와 퇴근 명부를 새 식별자 자리로 옮기고, 새 자리가 있으면 건드리지 않는다
    #[test]
    fn carries_over_ggl_office_data_once() {
        let home = std::env::temp_dir().join(format!("skein-carry-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let old = home.join("Library/WebKit/com.neatkyu.ggl.office/WebsiteData/LocalStorage");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("localstorage.sqlite3"), "예전").unwrap();
        let support = home.join("Library/Application Support/com.neatkyu.ggl.office");
        std::fs::create_dir_all(&support).unwrap();
        std::fs::write(support.join("sleepers.json"), "[]").unwrap();

        super::carry_over_old_name(&home, "com.neatkyu.skein");
        let new = home.join("Library/WebKit/com.neatkyu.skein/WebsiteData/LocalStorage/localstorage.sqlite3");
        assert_eq!(std::fs::read_to_string(&new).unwrap(), "예전");
        let sleepers = home.join("Library/Application Support/com.neatkyu.skein/sleepers.json");
        assert_eq!(std::fs::read_to_string(sleepers).unwrap(), "[]");

        // 두 번째로 켤 때는 새 자리를 그대로 둔다 (예전 앱에서 바뀐 값으로 덮어쓰지 않는다)
        std::fs::write(&new, "새것").unwrap();
        std::fs::write(old.join("localstorage.sqlite3"), "다시 예전").unwrap();
        super::carry_over_old_name(&home, "com.neatkyu.skein");
        assert_eq!(std::fs::read_to_string(&new).unwrap(), "새것");
        std::fs::remove_dir_all(&home).unwrap();
    }
}
