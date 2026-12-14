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

/// 셸(키퍼 자리의 홀더, Skein 안의 셸)에 물려주는 환경 변수. 이것만 남기고 나머지는 셸이 로그인하며
/// `.zprofile`·`.zshrc`에서 다시 채운다 (`launchctl setenv`로 넣은 값도 빠지니 셸 설정에 둔다).
/// 전에는 Skein을 띄운 쪽의 환경이 셸까지 그대로 내려갔다. `open`은 부른 쪽의 환경을 앱에 넘겨서, Claude가 다시 깔고 켠
/// Skein이면 Claude Code가 제 명령에 붙이는 `GIT_EDITOR=true`·`AI_AGENT` 같은 값이 사용자 셸에 남았다 (2026-12-14:
/// Skein 터미널에서 `git commit`이 편집기 없이 「Aborting commit due to empty commit message」로 끝났다).
/// `ZDOTDIR`은 zsh 설정 폴더라 남긴다 (시험은 이걸로 셸 기록을 임시 폴더에 둔다, `private_history`).
pub(crate) fn shell_env(name: &str) -> bool {
    const KEEP: &[&str] = &[
        "HOME", "USER", "LOGNAME", "SHELL", "PATH", "TMPDIR", "LANG", "SSH_AUTH_SOCK", "ZDOTDIR",
        "__CF_USER_TEXT_ENCODING", "XPC_FLAGS", "XPC_SERVICE_NAME", "COMMAND_MODE",
    ];
    KEEP.contains(&name) || name.starts_with("LC_")
}

/// 셸을 띄울 명령의 환경을 `shell_env`에 드는 것만으로 비운다 (TERM 같은 것은 부르는 쪽이 따로 넣는다)
pub(crate) fn clean_env(cmd: &mut Command) {
    cmd.env_clear();
    for (name, value) in std::env::vars_os() {
        if name.to_str().is_some_and(shell_env) {
            cmd.env(name, value);
        }
    }
}

/// 시험이 띄우는 셸은 기록을 사용자 `~/.zsh_history`가 아닌 임시 폴더에 쓴다 (2026-12-14: 시험이 남긴
/// `echo ggl-$((40+2)) && pwd`·`sleep 8888` 같은 줄이 85개 쌓여 ↑에 섞여 나왔다). `HISTFILE`만 주면 macOS의
/// `/etc/zshrc`가 `${ZDOTDIR:-$HOME}/.zsh_history`로 덮어써서, zsh 설정 폴더(`ZDOTDIR`)를 임시 폴더로 바꾼다.
/// 그 폴더의 설정 파일은 사용자 것을 그대로 불러오고 기록 파일만 다시 정한다. 키퍼를 띄우기 전에 부른다 (키퍼 → 홀더 → 셸로 물려 간다).
/// cargo 시험과 폰 앱 시험이 쓰는 `skein bridge-test`(`mobile.rs`의 `serve_test`)만 부른다.
pub(crate) fn private_history() {
    static DONE: std::sync::Once = std::sync::Once::new();
    DONE.call_once(|| {
        let dir = std::env::temp_dir().join(format!("skein-test-zdotdir-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let load = |f: &str| format!("[ -f \"$HOME/{f}\" ] && . \"$HOME/{f}\"\n");
        std::fs::write(dir.join(".zshenv"), load(".zshenv")).unwrap();
        std::fs::write(dir.join(".zprofile"), load(".zprofile")).unwrap();
        std::fs::write(dir.join(".zshrc"), load(".zshrc") + "HISTFILE=\"$ZDOTDIR/.zsh_history\"\n").unwrap();
        std::fs::write(dir.join(".zlogin"), load(".zlogin")).unwrap();
        std::env::set_var("ZDOTDIR", &dir);
    });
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
        clean_env(&mut cmd);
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
        private_history();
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

    #[test]
    fn passes_only_the_basic_env_to_shells() {
        for name in ["HOME", "PATH", "LANG", "LC_ALL", "LC_CTYPE", "SHELL", "ZDOTDIR", "SSH_AUTH_SOCK"] {
            assert!(shell_env(name), "{name}");
        }
        for name in ["GIT_EDITOR", "AI_AGENT", "CLAUDECODE", "CLAUDE_CONFIG_DIR", "PAGER", "OLDPWD", "SHLVL", "TERM_PROGRAM"] {
            assert!(!shell_env(name), "{name}");
        }
    }

    /// 띄운 쪽의 환경은 셸에 안 가고, 친 명령은 사용자 기록이 아닌 시험 기록에 남는다
    #[test]
    fn leaves_the_launchers_env_and_the_users_history_alone() {
        private_history();
        std::env::set_var("SKEIN_TEST_LAUNCHER_ENV", "leaked");
        let terms = Terms::default();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let sink = seen.clone();
        let home = std::env::var("HOME").unwrap();
        terms.open(8, Target::Shell(&home), 24, 80, move |o| sink.lock().unwrap().push_str(&o.data), |_| {}).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let mark = format!("skein-env-{}", std::process::id());
        terms.write(8, &format!("echo {mark}-[${{SKEIN_TEST_LAUNCHER_ENV:-gone}}\\|${{HOME:+home}}\\|$TERM]\r")).unwrap();
        let want = format!("{mark}-[gone|home|xterm-256color]");
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while std::time::Instant::now() < until && !seen.lock().unwrap().contains(&want) {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let out = seen.lock().unwrap().clone();
        terms.close(8);
        assert!(out.contains(&want), "셸 환경이 달라요: {out:?}");
        let mine = std::path::Path::new(&std::env::var("ZDOTDIR").unwrap()).join(".zsh_history");
        let kept = std::fs::read(&mine).unwrap_or_default();
        assert!(String::from_utf8_lossy(&kept).contains(&mark), "시험 기록에 명령이 없어요: {mine:?}");
    }
}
