//! 프로젝트 추가: macOS 폴더 고르기 창. 앱의 주 스레드에서만 띄울 수 있다.
use objc2::MainThreadMarker;
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
use objc2_foundation::{NSString, NSURL};

/// 폴더를 고르게 한다 (⌘·⇧로 여러 개를 한 번에 고를 수 있다). 그만두면 빈 목록.
pub fn folders(start: Option<&str>) -> Vec<String> {
    let Some(mtm) = MainThreadMarker::new() else { return Vec::new() };
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseFiles(false);
    panel.setCanChooseDirectories(true);
    panel.setAllowsMultipleSelection(true);
    panel.setCanCreateDirectories(false);
    panel.setPrompt(Some(&NSString::from_str("추가")));
    panel.setMessage(Some(&NSString::from_str(
        "프로젝트로 추가할 폴더를 고르세요. ⌘를 누른 채 누르면 여러 개를 한 번에 더해요",
    )));
    if let Some(dir) = start {
        panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(&NSString::from_str(dir))));
    }
    if panel.runModal() != NSModalResponseOK {
        return Vec::new();
    }
    panel.URLs().to_vec().iter().filter_map(|u| Some(u.path()?.to_string())).collect()
}
