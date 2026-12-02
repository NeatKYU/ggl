//! 프로젝트 추가: macOS 폴더 고르기 창. 앱의 주 스레드에서만 띄울 수 있다.
use objc2::MainThreadMarker;
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
use objc2_foundation::{NSString, NSURL};

/// 폴더 하나를 고르게 한다. 그만두면 None.
pub fn folder(start: Option<&str>) -> Option<String> {
    let mtm = MainThreadMarker::new()?;
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseFiles(false);
    panel.setCanChooseDirectories(true);
    panel.setAllowsMultipleSelection(false);
    panel.setCanCreateDirectories(false);
    panel.setPrompt(Some(&NSString::from_str("추가")));
    panel.setMessage(Some(&NSString::from_str("깃 그래프와 파일 목록에 추가할 프로젝트 폴더를 고르세요")));
    if let Some(dir) = start {
        panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(&NSString::from_str(dir))));
    }
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    Some(panel.URL()?.path()?.to_string())
}
