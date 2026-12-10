//! 인건비: 에이전트가 쓰는 메모리. Activity Monitor의 "메모리"와 같은 값(phys_footprint)을 macOS에 직접 묻는다.

/// 한 프로세스의 메모리 (바이트). 이미 끝난 프로세스면 0.
pub fn footprint(pid: i32) -> u64 {
    let mut info: libc::rusage_info_v2 = unsafe { std::mem::zeroed() };
    let ptr = &mut info as *mut libc::rusage_info_v2 as *mut libc::rusage_info_t;
    let rc = unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V2, ptr) };
    if rc == 0 { info.ri_phys_footprint } else { 0 }
}

/// 이 맥의 메모리 (MB, `sysctl hw.memsize`). 한 번만 묻는다. 못 읽으면 0
pub fn ram_mb() -> u32 {
    static RAM: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    *RAM.get_or_init(|| {
        let mut bytes: u64 = 0;
        let mut len = std::mem::size_of::<u64>();
        let rc = unsafe {
            libc::sysctlbyname(c"hw.memsize".as_ptr(), &mut bytes as *mut u64 as *mut libc::c_void, &mut len, std::ptr::null_mut(), 0)
        };
        if rc == 0 { (bytes / 1024 / 1024) as u32 } else { 0 }
    })
}

/// 바이트 → MB, 10MB 단위로 반올림해서 숫자가 덜 흔들리게
pub fn round_mb(bytes: u64) -> u32 {
    let mb = bytes as f64 / 1024.0 / 1024.0;
    ((mb / 10.0).round() * 10.0) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_to_tens_of_megabytes() {
        assert_eq!(round_mb(414 * 1024 * 1024), 410);
        assert_eq!(round_mb(416 * 1024 * 1024), 420);
        assert_eq!(round_mb(0), 0);
    }

    #[test]
    fn knows_this_macs_memory() {
        // 맥은 4GB보다 작지 않다
        assert!(ram_mb() >= 4096);
    }

    #[test]
    fn measures_this_process() {
        assert!(footprint(std::process::id() as i32) > 0);
        assert_eq!(footprint(-1), 0);
    }
}
