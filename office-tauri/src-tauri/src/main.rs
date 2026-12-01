//! ggl 사무실 시제품: herdr 에이전트와 Claude 도우미를 방과 책상으로 보여 준다.
//! 화면은 바뀔 때만 다시 그린다. herdr 구독과 파일 감시가 깨우고, 그 사이에는 아무것도 하지 않는다.
mod herdr;
mod office;

use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager};

struct Current(Mutex<office::Office>);

#[tauri::command]
fn office(current: tauri::State<Current>) -> office::Office {
    current.0.lock().unwrap().clone()
}

#[tauri::command]
fn focus(pane: String) -> Result<(), String> {
    herdr::focus(&pane)
}

/// 바뀐 신호를 모아서 사무실을 다시 만들고, 달라졌을 때만 화면에 알린다.
/// "조용함"은 시간이 지나야 생기므로 1분에 한 번은 다시 본다.
fn watch(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();

    let herdr_tx = tx.clone();
    std::thread::spawn(move || loop {
        let panes: Vec<String> = herdr::agents().unwrap_or_default().into_iter().map(|a| a.pane_id).collect();
        let changed = || {
            let _ = herdr_tx.send(());
        };
        if herdr::subscribe(&panes, &changed).is_err() {
            std::thread::sleep(Duration::from_secs(5));
        }
        let _ = herdr_tx.send(());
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
        let projects = std::path::PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".claude/projects");
        let _ = w.watch(&projects, RecursiveMode::Recursive);
    }

    loop {
        let _ = rx.recv_timeout(Duration::from_secs(60));
        // 한꺼번에 몰려오는 신호는 한 번으로 친다
        std::thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}
        let next = office::build();
        let state = app.state::<Current>();
        let mut current = state.0.lock().unwrap();
        if *current != next {
            *current = next.clone();
            drop(current);
            let _ = app.emit("office-changed", next);
        }
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Current(Mutex::new(office::build())));
            let handle = app.handle().clone();
            std::thread::spawn(move || watch(handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![office, focus])
        .run(tauri::generate_context!())
        .expect("ggl 사무실을 띄우지 못했어요");
}
