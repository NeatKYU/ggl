//! 인건비: 에이전트가 쓰는 메모리. Activity Monitor의 "메모리"와 같은 값(phys_footprint)을 macOS에 직접 묻는다.
use crate::herdr;

/// 한 프로세스의 메모리 (바이트). 이미 끝난 프로세스면 0.
pub fn footprint(pid: i32) -> u64 {
    let mut info: libc::rusage_info_v2 = unsafe { std::mem::zeroed() };
    let ptr = &mut info as *mut libc::rusage_info_v2 as *mut libc::rusage_info_t;
    let rc = unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V2, ptr) };
    if rc == 0 { info.ri_phys_footprint } else { 0 }
}

/// 창에서 돌고 있는 에이전트 프로세스들의 메모리 합 (MB, 10MB 단위로 반올림해서 숫자가 덜 흔들리게)
pub fn agent_mb(pane: &str) -> Option<u32> {
    let info = herdr::process_info(pane).ok()?;
    if info.shell_in_front() {
        return None;
    }
    let bytes: u64 = info.foreground_processes.iter().map(|p| footprint(p.pid)).sum();
    Some(round_mb(bytes))
}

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
    fn measures_this_process() {
        assert!(footprint(std::process::id() as i32) > 0);
        assert_eq!(footprint(-1), 0);
    }
}
