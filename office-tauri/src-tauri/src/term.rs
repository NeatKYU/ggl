//! 에이전트 대화창: 키퍼(keep.rs)가 띄운 자리(`k3`)에 PTY 없이 키퍼 소켓으로 바로 붙어서, 나오는 글자를 화면(xterm.js)으로
//! 보낸다. 화면에서 친 키는 그대로 키퍼로 보낸다. 에이전트가 끝나도 끊기지 않고 그 자리의 셸이 그대로 보인다.
//! 탭을 닫으면 붙은 것만 끊는다. 에이전트는 키퍼 안에서 그대로 돈다.
//! 키퍼를 못 쓸 때의 새 터미널은 Skein이 연 가짜 터미널(PTY)에서 로그인 셸을 띄운다 (Skein을 끄면 같이 꺼진다).
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

/// 화면으로 보내기 전에 글자를 모으는 시간 (화면 한 장 = 초당 최대 약 60번 보낸다).
/// 30ms였을 때는 스크롤처럼 화면이 잇달아 바뀔 때 초당 33번으로 끊겨 보였다.
const BATCH: Duration = Duration::from_millis(16);

#[derive(Serialize, Clone)]
pub struct Output {
    pub id: u32,
    pub data: String,
}

enum Term {
    Pty { master: File, child: Child },
    Keep(crate::keep::Attached),
}

#[derive(Default)]
pub struct Terms {
    open: Mutex<HashMap<u32, Term>>,
}

fn winsize(rows: u16, cols: u16) -> libc::winsize {
    libc::winsize { ws_row: rows.max(2), ws_col: cols.max(10), ws_xpixel: 0, ws_ypixel: 0 }
}

/// 짝을 이룬 가짜 터미널 두 끝 (Skein 쪽, 셸 쪽). 둘 다 자식 프로세스로 새지 않게 닫힘 표시를 단다.
pub(crate) fn openpty(rows: u16, cols: u16) -> Result<(OwnedFd, OwnedFd), String> {
    let (mut master, mut slave) = (0, 0);
    let mut size = winsize(rows, cols);
    let ok = unsafe { libc::openpty(&mut master, &mut slave, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) };
    if ok != 0 {
        return Err(format!("가짜 터미널을 열지 못했어요: {}", std::io::Error::last_os_error()));
    }
    unsafe {
        libc::fcntl(master, libc::F_SETFD, libc::FD_CLOEXEC);
        libc::fcntl(slave, libc::F_SETFD, libc::FD_CLOEXEC);
        Ok((OwnedFd::from_raw_fd(master), OwnedFd::from_raw_fd(slave)))
    }
}

/// 받은 바이트를 글자로. 여러 바이트짜리 글자가 둘로 잘려 오면 뒷부분을 다음 번까지 남겨 둔다.
fn take_text(carry: &mut Vec<u8>) -> String {
    let valid = match std::str::from_utf8(carry) {
        Ok(_) => carry.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => carry.len(),
    };
    let text = String::from_utf8_lossy(&carry[..valid]).into_owned();
    carry.drain(..valid);
    text
}

/// 대화창에 무엇을 띄울지: 키퍼 자리에 붙기, 또는 Skein 안에서 셸 하나 (키퍼를 못 쓸 때의 새 터미널)
pub enum Target<'a> {
    /// 키퍼 자리 id와 대화창이 어두운 테마인지 (에이전트가 바탕 색을 물으면 그 색으로 답한다)
    Keep(&'a str, bool),
    /// 이 폴더에서 로그인 셸
    Shell(&'a str),
}

impl Terms {
    /// `id`는 화면이 정한다 (화면이 먼저 듣기 시작해야 첫 화면을 놓치지 않는다).
    pub fn open(
        &self,
        id: u32,
        target: Target,
        rows: u16,
        cols: u16,
        emit: impl Fn(Output) + Send + 'static,
        ended: impl Fn(u32) + Send + 'static,
    ) -> Result<(), String> {
        // 읽는 쪽은 받는 대로 넘기고, 보내는 쪽은 BATCH 동안 모아서 한 번에 보낸다.
        // Claude의 돌아가는 표시는 아주 잘게 나와서, 하나씩 보내면 화면이 그만큼 자주 다시 그린다.
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        let term = match target {
            Target::Keep(pane, dark) => {
                // 키퍼가 끝나거나 연결이 끊기면 보내는 쪽(tx)이 사라져서 아래 모으는 쪽이 `ended`를 부른다
                let out = move |data: Vec<u8>| {
                    let _ = tx.send(data);
                };
                Term::Keep(crate::keep::attach(pane, rows, cols, dark, out, || {})?)
            }
            Target::Shell(cwd) => self.spawn(cwd, rows, cols, tx)?,
        };
        std::thread::spawn(move || {
            let mut carry = Vec::new();
            let mut last = Instant::now() - BATCH;
            while let Ok(first) = rx.recv() {
                carry.extend_from_slice(&first);
                // 조용하다가 온 글자(친 키의 메아리)는 바로 보내고, 쏟아지는 동안에는 BATCH마다 모아서 보낸다
                let until = last + BATCH;
                while let Some(left) = until.checked_duration_since(Instant::now()) {
                    match rx.recv_timeout(left) {
                        Ok(more) => carry.extend_from_slice(&more),
                        Err(_) => break,
                    }
                }
                while let Ok(more) = rx.try_recv() {
                    carry.extend_from_slice(&more);
                }
                let data = take_text(&mut carry);
                if !data.is_empty() {
                    emit(Output { id, data });
                    last = Instant::now();
                }
            }
            ended(id);
        });
        self.open.lock().unwrap().insert(id, term);
        Ok(())
    }

    /// 이 폴더에서 로그인 셸을 PTY에 띄우고, 나오는 글자를 `tx`로 보낸다
    fn spawn(&self, cwd: &str, rows: u16, cols: u16, tx: mpsc::Sender<Vec<u8>>) -> Result<Term, String> {
        let (master, slave) = openpty(rows, cols)?;
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let mut cmd = Command::new(shell);
        cmd.arg("-l").current_dir(cwd);
        cmd.env("TERM", "xterm-256color")
            .env("COLORTERM", "truecolor")
            .stdin(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stdout(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(slave));
        // 새 세션을 만들고 가짜 터미널을 제어 터미널로 삼아야 셸이 크기 바뀜(SIGWINCH)을 받는다
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = cmd.spawn().map_err(|e| format!("셸을 켜지 못했어요: {e}"))?;
        drop(cmd);
        let master = File::from(master);
        let mut reader = master.try_clone().map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        Ok(Term::Pty { master, child })
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        let mut open = self.open.lock().unwrap();
        match open.get_mut(&id).ok_or("대화창이 닫혔어요")? {
            Term::Pty { master, .. } => master.write_all(data.as_bytes()).map_err(|e| e.to_string()),
            Term::Keep(k) => k.input(data.as_bytes()),
        }
    }

    pub fn resize(&self, id: u32, rows: u16, cols: u16) {
        match self.open.lock().unwrap().get_mut(&id) {
            Some(Term::Pty { master, .. }) => {
                let size = winsize(rows, cols);
                unsafe { libc::ioctl(master.as_raw_fd(), libc::TIOCSWINSZ, &size) };
            }
            Some(Term::Keep(k)) => k.resize(rows, cols),
            None => {}
        }
    }

    /// 대화창만 닫는다. 키퍼 자리는 연결만 끊어서 에이전트는 그대로다 (Skein 안의 셸은 끈다).
    pub fn close(&self, id: u32) {
        match self.open.lock().unwrap().remove(&id) {
            Some(Term::Pty { mut child, .. }) => {
                let _ = child.kill();
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
            }
            Some(Term::Keep(k)) => k.close(),
            None => {}
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<u32> = self.open.lock().unwrap().keys().copied().collect();
        for id in ids {
            self.close(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_cut_letter_for_the_next_read() {
        let mut carry = "가나".as_bytes().to_vec();
        carry.truncate(4); // "가" 3바이트 + "나"의 첫 바이트
        assert_eq!(take_text(&mut carry), "가");
        assert_eq!(carry.len(), 1);
        carry.extend_from_slice(&"나".as_bytes()[1..]);
        assert_eq!(take_text(&mut carry), "나");
        assert!(carry.is_empty());
    }

    #[test]
    fn runs_a_program_in_a_pseudo_terminal() {
        // 아무 프로그램이나: 터미널 크기를 물어서 우리가 준 크기인지 본다
        let (master, slave) = openpty(24, 77).unwrap();
        let status = Command::new("/bin/stty")
            .arg("size")
            .stdin(Stdio::from(slave.try_clone().unwrap()))
            .stdout(Stdio::from(slave.try_clone().unwrap()))
            .status()
            .unwrap();
        assert!(status.success());
        let mut f = File::from(master);
        let mut buf = [0u8; 64];
        let n = f.read(&mut buf).unwrap();
        drop(slave);
        assert_eq!(String::from_utf8_lossy(&buf[..n]).trim(), "24 77");
    }

    /// 새 터미널 (키퍼를 못 쓸 때): 폴더에서 로그인 셸을 띄우고 친 명령의 결과가 돌아온다
    #[test]
    fn opens_a_shell_in_a_folder() {
        let dir = std::env::temp_dir().join("ggl-shell-test");
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let terms = Terms::default();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let sink = seen.clone();
        terms
            .open(7, Target::Shell(dir.to_str().unwrap()), 24, 80, move |o| sink.lock().unwrap().push_str(&o.data), |_| {})
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        terms.write(7, "echo ggl-$((40+2)) && pwd\r").unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while std::time::Instant::now() < until && !seen.lock().unwrap().contains("ggl-42") {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let out = seen.lock().unwrap().clone();
        terms.close(7);
        assert!(out.contains("ggl-42"), "셸 출력에 결과가 없어요: {out:?}");
        assert!(out.contains(dir.to_str().unwrap()), "셸이 그 폴더에서 열리지 않았어요: {out:?}");
    }
}
