//! 홀더(`skein-hold`): Skein 키퍼가 자리 하나마다 띄우는 작은 프로세스. 그 자리의 가짜 터미널(PTY) master 끝을 쥐고,
//! 자리의 셸을 자식으로 띄운다. 키퍼가 바뀌거나 죽어도 홀더가 master를 쥐고 있으니 자리의 에이전트는 산다 (2026-12-10).
//!
//! herdr-core holder의 원칙 "No parsing, no policy"를 따른다. 하는 일은 이것뿐이다:
//! - 자리에서 나오는 글자를 늘 읽어서 최근 `TAIL`바이트를 꼬리로 남기고, 붙은 키퍼가 있으면 흘린다.
//!   아무도 안 읽으면 커널의 출력 칸(몇 KB)이 차서 프로그램이 글자를 못 쓰고 멈추니, 키퍼가 없어도 읽는다.
//! - 키퍼가 보낸 글자를 자리에 넣고, 크기를 바꾸고, 닫으라면 닫는다.
//! - 앞 프로세스 그룹(`tcgetpgrp`)이 바뀌면 알린다. master가 있어야 알 수 있는 일이라 사실만 전한다.
//! - 셸이 끝나면 종료 코드를 키퍼가 받을 때까지 쥐고 있다가 끝난다 (키퍼가 끝내 안 오면 `LINGER` 뒤에).
//! 화면 해석, 상태 감지, 기록 파일, 앱 연결, 다른 자리는 모두 키퍼 몫이다. 규약은 `hold_proto.rs`.
//!
//! 쓰는 법 (키퍼가 띄운다): `skein-hold --sock <소켓> --rows <줄> --cols <칸> --cwd <폴더> -- <셸> <인자…>`.
//! 셸의 환경 변수는 홀더가 받은 그대로다.
#[path = "../hold_proto.rs"]
mod proto;

use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// 꼬리 크기: 키퍼가 바뀌는 동안이나 죽었을 때 나온 글자를 이만큼 들고 있다가 새 키퍼에 준다
const TAIL: usize = 1 << 20;
/// 셸이 끝났는데 아무 키퍼도 종료를 받아 가지 않으면 이만큼 기다렸다가 끝난다
const LINGER: Duration = Duration::from_secs(10 * 60);
/// 붙은 키퍼에 보낼 틀을 쌓아 두는 수. 넘치면(키퍼가 안 읽는다) 그 연결을 끊는다. 키퍼는 다시 붙어서 받은 위치부터 받는다.
const CLIENT_QUEUE: usize = 1024;
/// 자리에 넣을 것을 쌓아 두는 수
const INPUT_QUEUE: usize = 256;

type Frame = (u8, Vec<u8>);

struct Client {
    id: u64,
    tx: mpsc::SyncSender<Frame>,
    stream: UnixStream,
    /// SUB를 받았다 (그 뒤로 나오는 글자를 흘린다)
    live: bool,
}

struct Shared {
    tail: VecDeque<u8>,
    /// 지금까지 나온 바이트 수 (꼬리 끝의 위치)
    end: u64,
    front: i32,
    rows: u16,
    cols: u16,
    meta: Vec<u8>,
    exit: i32,
    /// 종료를 붙은 키퍼에 보냈다
    exit_sent: bool,
    client: Option<Client>,
    next_client: u64,
}

struct Hold {
    master: File,
    pid: i32,
    build: String,
    shared: Mutex<Shared>,
    /// exit_sent가 바뀌면 깨운다
    bell: Condvar,
    input: mpsc::SyncSender<Vec<u8>>,
    /// 글자를 넣은 뒤 앞 그룹을 몇 번 다시 본다 (명령을 치면 글자 없이 앞 그룹만 바뀔 때가 있다: `sleep 100`)
    poke: mpsc::Sender<()>,
    killer: Mutex<Option<JoinHandle<()>>>,
}

trait LockOk<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T>;
}

impl<T> LockOk<T> for Mutex<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(|e| e.into_inner())
    }
}

impl Shared {
    fn start(&self) -> u64 {
        self.end - self.tail.len() as u64
    }

    /// 붙은 키퍼에 보낸다. 줄이 차 있으면 그 연결을 끊는다 (홀더가 막히면 자리의 프로그램까지 막힌다)
    fn send(&mut self, kind: u8, data: Vec<u8>) {
        let Some(c) = self.client.as_ref().filter(|c| c.live) else { return };
        if c.tx.try_send((kind, data)).is_err() {
            eprintln!("홀더 {}: 키퍼가 글자를 받지 않아서 연결을 끊어요", std::process::id());
            let _ = c.stream.shutdown(std::net::Shutdown::Both);
            self.client = None;
        }
    }
}

struct Args {
    sock: PathBuf,
    rows: u16,
    cols: u16,
    cwd: PathBuf,
    program: Vec<String>,
}

fn args() -> Result<Args, String> {
    let mut a = Args { sock: PathBuf::new(), rows: 40, cols: 120, cwd: PathBuf::from("/"), program: Vec::new() };
    let mut it = std::env::args().skip(1);
    while let Some(k) = it.next() {
        let mut val = || it.next().ok_or(format!("{k} 값이 없어요"));
        match k.as_str() {
            "--sock" => a.sock = PathBuf::from(val()?),
            "--rows" => a.rows = val()?.parse().map_err(|_| "줄 수가 이상해요")?,
            "--cols" => a.cols = val()?.parse().map_err(|_| "칸 수가 이상해요")?,
            "--cwd" => a.cwd = PathBuf::from(val()?),
            "--" => {
                a.program = it.collect();
                break;
            }
            other => return Err(format!("모르는 인자예요: {other}")),
        }
    }
    if a.sock.as_os_str().is_empty() || a.program.is_empty() {
        return Err("쓰는 법: skein-hold --sock <소켓> --rows <줄> --cols <칸> --cwd <폴더> -- <셸> <인자…>".into());
    }
    Ok(a)
}

fn openpty(rows: u16, cols: u16) -> std::io::Result<(OwnedFd, OwnedFd)> {
    let (mut master, mut slave) = (0, 0);
    let mut size = libc::winsize { ws_row: rows.max(2), ws_col: cols.max(10), ws_xpixel: 0, ws_ypixel: 0 };
    let ok =
        unsafe { libc::openpty(&mut master, &mut slave, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) };
    if ok != 0 {
        return Err(std::io::Error::last_os_error());
    }
    // 셸이 master를 물려받으면 홀더가 죽어도 자리가 안 끊겨서 아무도 안 읽는 터미널에 갇힌다
    unsafe {
        libc::fcntl(master, libc::F_SETFD, libc::FD_CLOEXEC);
        libc::fcntl(slave, libc::F_SETFD, libc::FD_CLOEXEC);
        Ok((OwnedFd::from_raw_fd(master), OwnedFd::from_raw_fd(slave)))
    }
}

fn main() {
    let a = match args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("skein-hold: {e}");
            std::process::exit(2);
        }
    };
    // 키퍼의 세션에서 나온다 (키퍼가 끝나도 같이 신호를 받지 않게)
    unsafe {
        libc::setsid();
        libc::signal(libc::SIGHUP, libc::SIG_IGN);
    }
    let (master, slave) = match openpty(a.rows, a.cols) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("skein-hold: 가짜 터미널을 열지 못했어요: {e}");
            std::process::exit(1);
        }
    };
    let mut cmd = Command::new(&a.program[0]);
    cmd.args(&a.program[1..]).current_dir(&a.cwd);
    let stdio = |f: &OwnedFd| f.try_clone().map(Stdio::from);
    match (stdio(&slave), stdio(&slave)) {
        (Ok(i), Ok(o)) => {
            cmd.stdin(i).stdout(o).stderr(Stdio::from(slave));
        }
        _ => {
            eprintln!("skein-hold: 터미널을 나누지 못했어요");
            std::process::exit(1);
        }
    }
    // 셸은 새 세션의 우두머리가 되고 이 PTY를 제어 터미널로 삼는다 (Ctrl+C, 크기 바뀜이 앞 프로그램에 가게)
    unsafe {
        cmd.pre_exec(|| {
            libc::signal(libc::SIGHUP, libc::SIG_DFL);
            if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("skein-hold: 셸을 켜지 못했어요: {e}");
            std::process::exit(1);
        }
    };
    drop(cmd);
    let master = File::from(master);
    let pid = child.id() as i32;

    let (input, inbox) = mpsc::sync_channel::<Vec<u8>>(INPUT_QUEUE);
    let (poke, pokes) = mpsc::channel::<()>();
    let build = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
    let hold = Arc::new(Hold {
        master: master.try_clone().expect("master"),
        pid,
        build,
        shared: Mutex::new(Shared {
            tail: VecDeque::new(),
            end: 0,
            front: pid,
            rows: a.rows,
            cols: a.cols,
            meta: Vec::new(),
            exit: proto::RUNNING,
            exit_sent: false,
            client: None,
            next_client: 0,
        }),
        bell: Condvar::new(),
        input,
        poke,
        killer: Mutex::new(None),
    });

    // 자리에 쓰는 스레드: 프로그램이 입력을 안 읽어 막혀도 이 스레드만 기다린다
    let mut out = master.try_clone().expect("master");
    std::thread::spawn(move || {
        while let Ok(data) = inbox.recv() {
            if out.write_all(&data).is_err() {
                break;
            }
        }
    });

    // 글자를 넣은 뒤 앞 그룹 다시 보기 (마지막으로 넣은 뒤 0.05초, 0.3초, 1.5초). 그 사이 또 넣으면 처음부터 다시 센다.
    let h = hold.clone();
    std::thread::spawn(move || {
        while pokes.recv().is_ok() {
            let waits = [50, 250, 1200];
            let mut i = 0;
            while i < waits.len() {
                match pokes.recv_timeout(Duration::from_millis(waits[i])) {
                    Ok(()) => i = 0,
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        let mut sh = h.shared.lock_ok();
                        h.check_front(&mut sh);
                        i += 1;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
        }
    });

    let _ = std::fs::remove_file(&a.sock);
    let listener = match UnixListener::bind(&a.sock) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("skein-hold: 소켓을 열지 못했어요 ({}): {e}", a.sock.display());
            hold.hangup();
            std::process::exit(1);
        }
    };
    if let Ok(c) = std::ffi::CString::new(a.sock.as_os_str().as_encoded_bytes()) {
        unsafe { libc::chmod(c.as_ptr(), 0o600) };
    }
    let h = hold.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let h = h.clone();
            std::thread::spawn(move || h.serve(stream));
        }
    });

    // 자리에서 나오는 글자를 읽는다. 셸과 그 아래 모두가 터미널을 놓으면 끝난다.
    let mut reader = master;
    let mut buf = vec![0u8; proto::CHUNK];
    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        let mut sh = hold.shared.lock_ok();
        let offset = sh.end;
        sh.tail.extend(&buf[..n]);
        if sh.tail.len() > TAIL {
            let cut = sh.tail.len() - TAIL;
            sh.tail.drain(..cut);
        }
        sh.end += n as u64;
        sh.send(proto::OUTPUT, proto::output(offset, &buf[..n]));
        hold.check_front(&mut sh);
    }
    let code = match child.wait() {
        Ok(s) => s.code().unwrap_or_else(|| 128 + std::os::unix::process::ExitStatusExt::signal(&s).unwrap_or(0)),
        Err(_) => -1,
    };
    {
        let mut sh = hold.shared.lock_ok();
        sh.exit = code;
        sh.send(proto::EXIT, code.to_be_bytes().to_vec());
    }
    // 종료를 키퍼가 받아 갈 때까지 (끝내 안 오면 LINGER 뒤에)
    let until = Instant::now() + LINGER;
    let mut sh = hold.shared.lock_ok();
    while !sh.exit_sent {
        let Some(left) = until.checked_duration_since(Instant::now()) else { break };
        sh = hold.bell.wait_timeout(sh, left).map(|(g, _)| g).unwrap_or_else(|e| e.into_inner().0);
    }
    drop(sh);
    // 닫기 중이면 남은 것에 TERM·KILL을 다 보낸 뒤에 끝난다
    if let Some(k) = hold.killer.lock_ok().take() {
        let _ = k.join();
    }
    let _ = std::fs::remove_file(&a.sock);
}

impl Hold {
    fn check_front(&self, sh: &mut Shared) {
        let front = unsafe { libc::tcgetpgrp(self.master.as_raw_fd()) };
        if front > 0 && front != sh.front {
            sh.front = front;
            sh.send(proto::FRONT, front.to_be_bytes().to_vec());
        }
    }

    /// 붙은 키퍼 하나. 먼저 HELLO를 보내고, SUB를 받으면 그 위치부터 흘린다.
    fn serve(self: Arc<Self>, stream: UnixStream) {
        let Ok(mut writer) = stream.try_clone() else { return };
        let Ok(keep) = stream.try_clone() else { return };
        // 키퍼가 30초 동안 하나도 안 받으면 끊는다 (쓰는 스레드가 영원히 막혀 있지 않게)
        let _ = writer.set_write_timeout(Some(Duration::from_secs(30)));
        let (tx, rx) = mpsc::sync_channel::<Frame>(CLIENT_QUEUE);
        let me = {
            let mut sh = self.shared.lock_ok();
            // 새로 붙으면 앞에 붙어 있던 키퍼는 끊는다 (한 자리는 한 키퍼만 읽는다)
            if let Some(old) = sh.client.take() {
                let _ = old.stream.shutdown(std::net::Shutdown::Both);
            }
            sh.next_client += 1;
            let me = sh.next_client;
            let front = unsafe { libc::tcgetpgrp(self.master.as_raw_fd()) };
            if front > 0 {
                sh.front = front;
            }
            let hello = proto::Hello {
                proto: proto::PROTO,
                pid: self.pid,
                rows: sh.rows,
                cols: sh.cols,
                start: sh.start(),
                end: sh.end,
                front: sh.front,
                exit: sh.exit,
                meta: sh.meta.clone(),
                build: self.build.clone(),
            };
            let _ = tx.try_send((proto::HELLO, hello.encode()));
            sh.client = Some(Client { id: me, tx, stream: keep, live: false });
            me
        };
        let h = self.clone();
        std::thread::spawn(move || {
            while let Ok((kind, data)) = rx.recv() {
                if proto::write_frame(&mut writer, kind, &data).is_err() {
                    break;
                }
                if kind == proto::EXIT {
                    h.shared.lock_ok().exit_sent = true;
                    h.bell.notify_all();
                    break;
                }
            }
            let _ = writer.shutdown(std::net::Shutdown::Both);
        });
        let mut reader = stream;
        while let Ok((kind, data)) = proto::read_frame(&mut reader) {
            match kind {
                proto::SUB if data.len() >= 8 => {
                    let from = u64::from_be_bytes(data[..8].try_into().unwrap_or_default());
                    let mut sh = self.shared.lock_ok();
                    let Some(c) = sh.client.as_mut().filter(|c| c.id == me) else { break };
                    c.live = true;
                    let start = sh.start();
                    let skip = from.clamp(start, sh.end) - start;
                    let rest: Vec<u8> = sh.tail.iter().skip(skip as usize).copied().collect();
                    let mut at = start + skip;
                    for piece in rest.chunks(proto::CHUNK) {
                        sh.send(proto::OUTPUT, proto::output(at, piece));
                        at += piece.len() as u64;
                    }
                    let front = sh.front;
                    sh.send(proto::FRONT, front.to_be_bytes().to_vec());
                    if sh.exit != proto::RUNNING {
                        let code = sh.exit;
                        sh.send(proto::EXIT, code.to_be_bytes().to_vec());
                    }
                }
                proto::INPUT => {
                    self.put(data);
                    let _ = self.poke.send(());
                }
                proto::RESIZE => {
                    if let Some((rows, cols)) = proto::size(&data) {
                        let (rows, cols) = (rows.clamp(2, 500), cols.clamp(10, 1000));
                        let mut sh = self.shared.lock_ok();
                        sh.rows = rows;
                        sh.cols = cols;
                        let size = libc::winsize { ws_row: rows, ws_col: cols, ws_xpixel: 0, ws_ypixel: 0 };
                        unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ, &size) };
                    }
                }
                proto::KILL => self.hangup(),
                proto::META => self.shared.lock_ok().meta = data,
                _ => {}
            }
        }
        let mut sh = self.shared.lock_ok();
        if sh.client.as_ref().is_some_and(|c| c.id == me) {
            sh.client = None;
        }
    }

    /// 자리에 넣는다. 줄이 차 있으면(프로그램이 입력을 안 읽는다) 3초 기다려 보고 버린다.
    fn put(&self, mut data: Vec<u8>) {
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            match self.input.try_send(data) {
                Ok(()) => return,
                Err(mpsc::TrySendError::Full(back)) if Instant::now() < until => {
                    data = back;
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => return eprintln!("홀더 {}: 자리가 입력을 받지 않아서 버려요", std::process::id()),
            }
        }
    }

    /// 자리를 닫는다: 앞 그룹과 셸에 HUP. HUP을 무시하는 것(`trap '' HUP`, nohup으로 띄운 서버 …)이 남으면 2초 뒤 TERM,
    /// 그래도 남으면 KILL. 셸이 먼저 끝나 자리가 사라져도 그 세션에 남은 것은 끝낸다.
    fn hangup(&self) {
        let front = unsafe { libc::tcgetpgrp(self.master.as_raw_fd()) };
        unsafe {
            if front > 0 {
                libc::killpg(front, libc::SIGHUP);
                libc::killpg(front, libc::SIGCONT);
            }
            libc::killpg(self.pid, libc::SIGHUP);
            libc::killpg(self.pid, libc::SIGCONT);
        }
        let sid = self.pid;
        let mut left = session(sid);
        let mut killer = self.killer.lock_ok();
        if killer.is_some() {
            return;
        }
        *killer = Some(std::thread::spawn(move || {
            for sig in [libc::SIGTERM, libc::SIGKILL] {
                std::thread::sleep(Duration::from_secs(2));
                // 처음에 그 세션에 있던 것 가운데 아직 그 세션에 있는 것만 (번호를 다른 프로세스가 물려받았을 수 있다)
                left.retain(|p| unsafe { libc::getsid(*p) } == sid);
                if left.is_empty() {
                    return;
                }
                for p in &left {
                    unsafe {
                        libc::kill(*p, sig);
                        libc::kill(*p, libc::SIGCONT);
                    }
                }
            }
        }));
    }
}

/// 그 세션의 프로세스들 (자리의 셸이 우두머리인 세션 = 자리에서 띄운 모든 것, `setsid`로 나간 것 빼고)
fn session(sid: i32) -> Vec<i32> {
    const PROC_ALL_PIDS: u32 = 1;
    let mut pids = vec![0i32; 8192];
    let bytes = (pids.len() * std::mem::size_of::<i32>()) as i32;
    let n = unsafe { libc::proc_listpids(PROC_ALL_PIDS, 0, pids.as_mut_ptr().cast(), bytes) };
    pids.truncate((n.max(0) as usize) / std::mem::size_of::<i32>());
    let me = std::process::id() as i32;
    pids.retain(|p| *p > 0 && *p != me && unsafe { libc::getsid(*p) } == sid);
    pids
}
