//! 에이전트가 사람을 부른다 (2026-12-15 페르소나 평가: 「창을 내리면 Skein이 나를 부르지 않는다」):
//! - 맥 알림: 허락을 기다리거나 일을 끝낸 에이전트. 누르면 Skein이 앞으로 오고 그 에이전트를 연다(`notify-open` 알림).
//!   언제 보낼지(창이 뒤에 있을 때, 여러 개면 묶어서)는 화면이 정한다. 여기는 보내기만 한다.
//! - Dock 숫자 배지: 나를 기다리는 에이전트 수 (허락 기다림 + 안 읽음).
//! - 고른 소리: 알림 소리 대신 macOS 소리(`/System/Library/Sounds`)를 직접 낸다 (알림 소리는 앱 번들 안 파일만 고를 수 있어서).
//! 앱 번들(.app)로 떴을 때만 알림을 보낸다. 번들이 없으면(개발 빌드) macOS 알림 센터가 앱을 멈춘다.
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSSound};
use objc2_foundation::{NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest, UNNotificationResponse,
    UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use tauri::{AppHandle, Emitter, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
/// 알림을 허락받았다 (한 번만 묻는다. 이미 정했으면 macOS가 바로 답한다)
static ASKED: AtomicBool = AtomicBool::new(false);
static SEQ: AtomicU64 = AtomicU64::new(0);

/// 앱 번들 안에서 떴나 (`…/Skein.app/Contents/MacOS/skein`)
fn bundled() -> bool {
    std::env::current_exe().is_ok_and(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"))
}

define_class!(
    /// 알림을 누르면 macOS가 부른다: 그 알림의 자리 번호를 화면에 알린다
    #[unsafe(super(NSObject))]
    #[name = "SkeinNotifyDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &block2::DynBlock<dyn Fn()>,
        ) {
            let id = response.notification().request().identifier().to_string();
            clicked(&id);
            done.call(());
        }
    }
);

impl Delegate {
    fn new() -> Retained<Self> {
        let this = Self::alloc().set_ivars(());
        unsafe { msg_send![super(this), init] }
    }
}

/// 앱이 다 뜬 뒤 메인 스레드에서 한 번: 알림을 누르면 받을 곳을 단다
pub fn setup(app: &AppHandle) {
    let _ = APP.set(app.clone());
    if !bundled() {
        return;
    }
    let delegate = Delegate::new();
    UNUserNotificationCenter::currentNotificationCenter().setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // 알림 센터는 받을 곳을 약하게 쥔다: 앱이 끝날 때까지 둔다
    std::mem::forget(delegate);
}

/// 알림 이름 `<자리 번호>#<차례>` → 자리 번호
fn pane_of(id: &str) -> &str {
    id.rsplit_once('#').map_or(id, |(p, _)| p)
}

fn clicked(id: &str) {
    let Some(app) = APP.get() else { return };
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    let _ = app.emit("notify-open", pane_of(id).to_string());
}

/// 알림 하나를 보낸다. `pane`은 누르면 열 에이전트 (여러 개를 묶은 알림은 첫 에이전트).
/// `sound`가 있으면 그 macOS 소리를 낸다 (빈 글이면 소리 없음)
pub fn post(title: String, body: String, pane: String, sound: String) -> Result<(), String> {
    if !bundled() {
        return Err("앱 번들로 뜬 Skein만 알림을 보낼 수 있어요".into());
    }
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let send = move || {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&title));
        content.setBody(&NSString::from_str(&body));
        // 같은 프로젝트의 알림끼리 알림 센터에서 묶인다
        content.setThreadIdentifier(&NSString::from_str("skein"));
        let id = NSString::from_str(&format!("{pane}#{n}"));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
        UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, None);
    };
    let center = UNUserNotificationCenter::currentNotificationCenter();
    if ASKED.swap(true, Ordering::SeqCst) {
        send();
    } else {
        // 처음 한 번: macOS가 「Skein에서 알림을 보내려고 해요」를 묻는다. 허락하면 이번 알림도 보낸다
        let block = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
            if granted.as_bool() {
                send();
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &block,
        );
    }
    if !sound.is_empty() {
        play(sound);
    }
    Ok(())
}

/// macOS 소리를 낸다 (이름: Glass, Ping, Tink …). 미리 듣기에도 쓴다
pub fn play(name: String) {
    let Some(app) = APP.get() else { return };
    let _ = app.run_on_main_thread(move || {
        if let Some(s) = NSSound::soundNamed(&NSString::from_str(&name)) {
            s.play();
        }
    });
}

/// Dock 아이콘의 숫자 배지. 0이면 뗀다
pub fn badge(count: u32) {
    let Some(app) = APP.get() else { return };
    let _ = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let label = (count > 0).then(|| NSString::from_str(&count.to_string()));
        NSApplication::sharedApplication(mtm).dockTile().setBadgeLabel(label.as_deref());
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_pane_from_the_notification_id() {
        assert_eq!(pane_of("k:7#12"), "k:7");
        assert_eq!(pane_of("w1:p1#0"), "w1:p1");
        assert_eq!(pane_of("plain"), "plain");
    }
}
