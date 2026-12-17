//! 이 맥의 저장공간: 아래 상태 줄에 「남은 GB」를 띄운다 (2026-12-17 「이 맥의 저장공간을 좀 띄워줄 수 있나」).
//! 남은 양은 Finder·시스템 설정의 「사용 가능」과 같은 값(지울 수 있는 캐시까지 친 것)을 macOS에 묻는다.
//! 그 값을 못 읽으면 statfs의 빈 칸(캐시는 안 친 값)으로 대신한다.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
pub struct Disk {
    /// 남은 바이트 (Finder의 「사용 가능」)
    pub free: u64,
    /// 전체 바이트
    pub total: u64,
}

/// 시동 디스크(/)의 남은 양과 전체. 둘 다 못 읽으면 없음
pub fn disk() -> Option<Disk> {
    let raw = statfs("/");
    let free = important_free("/").or(raw.map(|d| d.free))?;
    let total = raw.map(|d| d.total).filter(|&t| t > 0)?;
    Some(Disk { free, total })
}

/// Finder와 같은 「사용 가능」: NSURLVolumeAvailableCapacityForImportantUsageKey
fn important_free(path: &str) -> Option<u64> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSNumber, NSString, NSURLVolumeAvailableCapacityForImportantUsageKey, NSURL};
    // 화면이 부르는 스레드(tokio)에는 autorelease pool이 없어서 Foundation이 미뤄 놓는 것을 여기서 바로 치운다
    objc2::rc::autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let mut value: Option<Retained<AnyObject>> = None;
        unsafe { url.getResourceValue_forKey_error(&mut value, NSURLVolumeAvailableCapacityForImportantUsageKey) }.ok()?;
        let n = value?.downcast::<NSNumber>().ok()?;
        u64::try_from(n.longLongValue()).ok().filter(|&b| b > 0)
    })
}

/// statfs의 빈 칸 (보통 사용자가 쓸 수 있는 칸)과 전체
fn statfs(path: &str) -> Option<Disk> {
    let c = std::ffi::CString::new(path).ok()?;
    let mut s: libc::statfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statfs(c.as_ptr(), &mut s) } != 0 {
        return None;
    }
    let block = s.f_bsize as u64;
    Some(Disk { free: s.f_bavail * block, total: s.f_blocks * block })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_this_macs_disk() {
        let d = disk().expect("시동 디스크를 못 읽음");
        assert!(d.total > 50_000_000_000, "맥 디스크가 50GB보다 작을 리 없다: {d:?}");
        assert!(d.free > 0 && d.free < d.total, "{d:?}");
    }

    /// 한 번 묻는 데 드는 시간: `cargo test --release measures_disk_reads -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn measures_disk_reads() {
        let first = std::time::Instant::now();
        disk().unwrap();
        let first = first.elapsed();
        let (n, start) = (50, std::time::Instant::now());
        for _ in 0..n {
            disk().unwrap();
        }
        let each = start.elapsed() / n;
        let raw = std::time::Instant::now();
        statfs("/").unwrap();
        println!("disk(): 처음 {first:?}, 그 뒤 한 번 {each:?} (statfs만 {:?})", raw.elapsed());
        // 오래 켜 두면 새는지: 1분에 한 번이니 2000번 ≈ 33시간. 화면처럼 따로 띄운 스레드에서 부른다
        // (스레드가 끝나기 전에 잰다: 끝나면 macOS가 그 스레드에 쌓인 것을 치워서 새는 게 가려진다)
        let me = std::process::id() as i32;
        let grew = std::thread::spawn(move || {
            let before = crate::payroll::footprint(me);
            (0..2000).for_each(|_| {
                std::hint::black_box(disk());
            });
            crate::payroll::footprint(me) as f64 - before as f64
        });
        println!("2000번 뒤 메모리 {:+.1}MB", grew.join().unwrap() / 1024.0 / 1024.0);
    }

    #[test]
    fn finder_value_counts_purgeable_space_too() {
        // Finder 값은 지울 수 있는 캐시까지 치니 statfs 빈 칸보다 작지 않다 (조금 흔들릴 수 있어 1GB 여유)
        let (finder, raw) = (important_free("/").unwrap(), statfs("/").unwrap().free);
        assert!(finder + 1_000_000_000 >= raw, "finder {finder} raw {raw}");
    }
}
