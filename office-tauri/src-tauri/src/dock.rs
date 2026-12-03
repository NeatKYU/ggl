//! Dock 아이콘을 macOS 화면 모드에 맞춘다: 다크 모드면 밤 바탕 매듭(src/assets/logo-dark.svg), 아니면 앱 아이콘(파랑 바탕 매듭).
//! 앱 번들의 아이콘(Finder·Launchpad, 꺼져 있을 때의 Dock)은 밝은 것 하나라서, 켜져 있는 동안 Dock 그림만 바꿔 끼운다.
use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSData;

/// scripts/make-icon.sh가 logo-dark.svg에 macOS 아이콘 여백과 그림자를 더해 찍은 512px 그림 (바이너리에 그대로 들어간다)
static DARK: &[u8] = include_bytes!("../icons/dock-dark.png");

/// 지금 macOS가 다크 모드인지. 앱이 다 뜬 뒤(RunEvent::Ready)에 묻는다
pub fn dark_now() -> bool {
    let Some(mtm) = MainThreadMarker::new() else { return false };
    NSApplication::sharedApplication(mtm).effectiveAppearance().name().to_string().contains("Dark")
}

/// 다크 모드면 밤 바탕 그림을 끼우고, 아니면 번들 아이콘으로 되돌린다 (메인 스레드에서만)
pub fn set(dark: bool) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let image = if dark { NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(DARK)) } else { None };
    // None을 주면 macOS가 번들 아이콘을 다시 쓴다
    unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(image.as_deref()) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dark_icon_is_a_valid_image() {
        let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(DARK)).expect("dock-dark.png를 읽지 못했어요");
        assert!(image.isValid());
    }
}
