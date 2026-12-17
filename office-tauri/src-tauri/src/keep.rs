//! 키퍼(keep): Skein 창을 꺼도 에이전트가 계속 돌게, 에이전트의 가짜 터미널(PTY)을 따로 떠 있는 프로세스가 붙잡고 있는다.
//! herdr 없이 에이전트를 띄우려고 만들었다 (2026-12-08). 같은 실행 파일을 `skein keep`으로 띄운다:
//! Skein이 처음 필요할 때 띄우고(`ensure`), 새 세션(setsid)이라 Skein을 꺼도 남는다.
//!
//! - 말하는 법: 유닉스 소켓(`<앱 데이터 폴더>/keep.sock`)에 연결 하나당 요청 하나. JSON 한 줄을 보내고 JSON 한 줄을 받는다.
//!   붙기(`attach`)는 답 다음부터 틀(frame)을 주고받는다: [종류 1바이트][길이 4바이트, 큰 끝][내용].
//!   지켜보기(`watch`)는 자리가 생기거나 끝나거나 제목·앞 프로그램이 바뀔 때마다 한 줄씩 받는다.
//! - 화면: 자리마다 터미널 해석기(vt100)가 나온 글자를 모두 읽어 둔다. 다시 붙으면 지금 화면(셸이면 위로 넘어간 줄도)을
//!   그려 보내고, 그 뒤로는 나오는 글자를 그대로 흘린다. Claude·Codex는 대체 화면(1049)에 다 그려서 화면 하나면 된다.
//! - 터미널에 묻는 말(커서 위치, 터미널 종류, 글자·바탕 색)은 키퍼가 답한다. 아무도 붙어 있지 않아도 에이전트가
//!   기다리지 않게. 그래서 붙은 화면(xterm.js)은 같은 물음에 답하지 않는다 (`AgentTerminal.tsx`의 `muteQueries`).
//! - 에이전트는 로그인 셸 안에서 띄우고, 에이전트가 끝나면 그 자리에 셸이 남는다 (herdr 창처럼). 셸이 끝나면 자리도 없어진다.
//! - 상태(일함·허락·쉼)는 화면이 바뀔 때 터미널 제목과 화면 아래쪽으로 매긴다 (`detect.rs`). 일하다 쉬면 끝남(done)이고,
//!   Skein에서 그 에이전트를 보면(`seen`) 쉼이 된다. Claude는 켤 때 그 실행에만 SessionStart 훅을 붙여서(`--settings`)
//!   `/clear`·이어 하기로 대화 번호가 바뀌면 키퍼에 알린다 (`report`). Codex는 대화 기록 파일(`~/.codex/sessions`)에서 찾는다.
//! - 복구: 띄운 에이전트(자리 번호, 종류, 폴더, 실행 옵션, 대화 번호)를 `slots.json`에 적어 둔다. 키퍼가 새로 뜰 때
//!   (맥을 다시 켰거나 키퍼가 죽었을 때) 남은 기록이 있으면 같은 자리 번호로 같은 대화를 이어서 띄운다.
//!   셸 자리(탭 줄 + → 새 터미널)는 안에서 돌던 프로그램은 복구할 수 없어서, 같은 자리 번호로 마지막 폴더에 새 셸을 띄운다.
//! - 홀더 (판 4, 2026-12-10): PTY는 키퍼가 아니라 자리마다 하나씩 뜨는 홀더(`skein-hold`, `src/bin/skein-hold.rs`)가 쥔다.
//!   키퍼는 홀더 소켓(`holders/<자리 번호>.sock`, 규약 `hold_proto.rs`)에 붙어 글자를 받고 넣는다. 그래서 키퍼를 바꾸거나
//!   키퍼가 죽어도 에이전트는 산다. 새 판 Skein이 키퍼를 보면 물러나라고 하고(`retire`), 옛 키퍼는 자리마다 화면 사진과
//!   "몇 번째 바이트까지 반영했나"를 `holders/<자리 번호>.snap`에 남기고 끝난다. 새 키퍼는 켜질 때 살아 있는 홀더마다 붙어
//!   (`adopt`) 사진을 불러오고 그 뒤의 꼬리만 받아 잇는다. 사진이 없으면(키퍼가 죽었다) 꼬리 1MB를 통째로 다시 읽고
//!   자리 크기를 한 번 흔들어 다시 그리게 한다. 붙어 있던 화면(`attach`)은 키퍼가 바뀌면 저절로 다시 붙는다.
//!   키퍼는 전처럼 Skein이 setsid로 바로 띄운다 (launchd로 띄우면 macOS 개인정보 보호가 키퍼를 Skein 소속으로 보지 않을 수 있다).
//!   홀더는 키퍼의 자식이라 같은 소속이고, 키퍼가 먼저 끝나면 launchd(1번)가 부모를 맡는다.
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::num::NonZeroU16;
use std::os::fd::AsRawFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::hold_proto as proto;

/// 말하는 법이 바뀌면 올린다.
/// 2: 같은 대화·같은 자리 번호로 띄우기(`spawn`의 session·id), 복구 기록(slots.json)
/// 3: 목록의 다른 에이전트, 직접 추가한 에이전트
/// 4: PTY를 홀더가 쥔다. 판 4부터는 키퍼를 바꿔도 에이전트가 안 꺼져서, 판이 오르거나 실행 파일이 새것이면 바로 바꾼다.
///    판 3까지(PTY를 키퍼가 쥔다)는 안에 도는 에이전트가 없을 때만 새 판으로 바꾼다 (`ensure`).
pub const VERSION: u32 = 4;
/// 홀더를 쓰는 첫 판
const HOLDERS: u32 = 4;
/// 셸 화면에서 위로 넘어간 줄을 이만큼 기억한다 (다시 붙어도 올려 볼 수 있게). 한 줄 = 칸 수 × 32바이트.
const SCROLLBACK: usize = 500;
/// 화면이 바뀐 자리의 상태를 이만큼마다 다시 매긴다 (일하는 동안 Claude는 계속 그려서 매번 매기면 낭비다)
const DETECT_EVERY: Duration = Duration::from_millis(250);
/// 자리도 없고 지켜보는 Skein도 없으면 이만큼 뒤에 스스로 끝난다
const IDLE_EXIT: Duration = Duration::from_secs(10 * 60);
/// 틀 하나의 가장 큰 길이 (그보다 크면 말이 어긋난 것)
const MAX_FRAME: usize = 16 << 20;

// 틀 종류. 키퍼 → Skein
const OUTPUT: u8 = 1;
const EXIT: u8 = 2;
// Skein → 키퍼
const INPUT: u8 = 1;
const RESIZE: u8 = 3;

// ── 어디에 ──

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// 소켓과 기록을 둘 폴더 (앱 데이터 폴더). `main`이 자리를 만들기 전에 정한다.
pub fn set_dir(dir: PathBuf) {
    let _ = DIR.set(dir);
}

/// 시험은 `GGL_KEEP_DIR`로 따로 둔다 (진짜 키퍼와 섞이지 않게)
fn dir() -> PathBuf {
    if let Some(d) = std::env::var_os("GGL_KEEP_DIR") {
        return PathBuf::from(d);
    }
    DIR.get().cloned().unwrap_or_else(|| {
        let home = std::env::var_os("HOME").unwrap_or_default();
        PathBuf::from(home).join("Library/Application Support/com.neatkyu.skein")
    })
}

fn sock() -> PathBuf {
    dir().join("keep.sock")
}

/// 홀더 소켓·화면 사진·홀더 실행 파일 복사본을 두는 곳
fn holders_dir() -> PathBuf {
    dir().join("holders")
}

fn hold_sock(id: &str) -> PathBuf {
    holders_dir().join(format!("{id}.sock"))
}

/// 물러나는 키퍼가 남기는 그 자리의 화면 사진 (`Snap`)
fn snap_file(id: &str) -> PathBuf {
    holders_dir().join(format!("{id}.snap"))
}

/// 짧은 해시 (FNV-1a 64). 홀더 실행 파일 복사본의 폴더 이름에 쓴다.
fn fnv(bytes: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// 홀더 실행 파일. 앱 안의 `skein-hold`(시험은 `GGL_HOLD_BIN`)를 판마다 따로 복사해 둔 곳(`holders/bin/<규약>-<해시>/`)에서
/// 돌린다: 앱을 새로 깔며 앱 안의 파일을 덮어써도 돌던 홀더가 흔들리지 않게 (hide의 `~/.hide/holders/v<규약>-<해시>`처럼).
/// 키퍼가 켜질 때 한 번 정한다 (키퍼가 도는 동안 앱이 새로 깔리면 앱 안의 파일은 새 판이다).
fn hold_bin() -> Result<PathBuf, String> {
    static BIN: OnceLock<Result<PathBuf, String>> = OnceLock::new();
    BIN.get_or_init(|| {
        let src = match std::env::var_os("GGL_HOLD_BIN") {
            Some(p) => PathBuf::from(p),
            None => std::env::current_exe().map_err(|e| e.to_string())?.with_file_name("skein-hold"),
        };
        let bytes = std::fs::read(&src).map_err(|e| format!("홀더 실행 파일을 읽지 못했어요 ({}): {e}", src.display()))?;
        let bins = holders_dir().join("bin");
        let here = bins.join(format!("{}-{:016x}", proto::PROTO, fnv(&bytes)));
        let dest = here.join("skein-hold");
        if std::fs::metadata(&dest).map(|m| m.len()).ok() != Some(bytes.len() as u64) {
            use std::os::unix::fs::PermissionsExt;
            std::fs::create_dir_all(&here).map_err(|e| format!("홀더 폴더를 만들지 못했어요: {e}"))?;
            let tmp = here.join(format!("skein-hold.{}.tmp", std::process::id()));
            std::fs::write(&tmp, &bytes).map_err(|e| format!("홀더를 복사하지 못했어요: {e}"))?;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
            std::fs::rename(&tmp, &dest).map_err(|e| format!("홀더를 복사하지 못했어요: {e}"))?;
        }
        // 다른 판 복사본은 지운다. 그 판으로 도는 홀더는 지운 파일로도 계속 돈다 (덮어쓰지만 않으면 된다).
        for e in std::fs::read_dir(&bins).into_iter().flatten().flatten() {
            if e.path() != here {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
        Ok(dest)
    })
    .clone()
}

/// 실행 파일을 만든 때 (고친 시각, 유닉스 초). 떠 있는 키퍼보다 새 실행 파일이면 키퍼를 바꾼다 (`needs_swap`).
fn built_at(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs())
}

/// 이 키퍼 실행 파일을 만든 때 (켜질 때 한 번 본다. 그 뒤 앱이 새로 깔리면 파일은 새것이다)
fn my_build() -> u64 {
    static BUILD: OnceLock<u64> = OnceLock::new();
    *BUILD.get_or_init(|| std::env::current_exe().map(|p| built_at(&p)).unwrap_or(0))
}

/// 물러나는 중이다: 홀더 연결이 끊겨도 자리가 끝난 것으로 치지 않는다
static RETIRING: AtomicBool = AtomicBool::new(false);

/// 키퍼가 맡은 자리 id인가 (`k3`). Skein 안의 셸 탭(`term:…`)이나 예전 herdr 창(`w1:p3`)이 아니다.
pub fn is_keep(id: &str) -> bool {
    id.strip_prefix('k').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

// ── 자리 하나의 정보 (list의 답) ──

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Info {
    pub id: String,
    /// claude | codex | shell (띄운 것)
    pub kind: String,
    /// 에이전트는 띄운 폴더, 셸(셸 자리나 에이전트가 끝나고 남은 셸)은 지금 셸이 있는 폴더 (`cd`를 따라간다)
    pub cwd: String,
    /// 프로그램이 정한 터미널 제목 (Claude는 대화 제목)
    pub title: String,
    /// 띄운 시각 (유닉스 초)
    pub started: u64,
    /// 셸 앞에 다른 프로그램(에이전트)이 떠 있다
    pub busy: bool,
    /// 앞에 떠 있는 프로그램들 (메모리를 잴 때)
    pub procs: Vec<i32>,
    /// Claude 대화 번호 (띄울 때 정해 준 것, `/clear`하면 훅이 알려 준 새 번호)
    pub session: Option<String>,
    /// working | blocked | done | idle | unknown (`detect.rs`)
    pub status: String,
    /// 사람이 준 실행 옵션 (대화 번호·키퍼 설정은 뺀 것). 퇴근·복구 때 그대로 붙인다.
    #[serde(default)]
    pub args: Vec<String>,
    /// 셸 앞에서 돌고 있는 프로그램 이름 (claude, npm, cargo …). 셸만 있으면 없음.
    #[serde(default)]
    pub program: Option<String>,
    /// 에이전트 이름 (목록의 이름이나 직접 추가할 때 정한 이름). 셸은 없음.
    #[serde(default)]
    pub name: Option<String>,
    /// 직접 추가한 에이전트의 명령
    #[serde(default)]
    pub command: Option<String>,
    /// 상태를 읽은 규칙 (직접 추가한 에이전트가 고른 것)
    #[serde(default)]
    pub rules: Option<String>,
    /// 뒤에서 도는 일의 수 (Claude의 뒤로 돌린 명령 · Monitor, Codex의 background terminal. `detect::background`, 2026-12-17).
    /// 예전 키퍼는 안 보내서 0 (판은 그대로)
    #[serde(default)]
    pub bg: u32,
}

// ── 틀 ──

fn write_frame(w: &mut impl Write, kind: u8, data: &[u8]) -> std::io::Result<()> {
    let mut head = [0u8; 5];
    head[0] = kind;
    head[1..].copy_from_slice(&(data.len() as u32).to_be_bytes());
    w.write_all(&head)?;
    w.write_all(data)?;
    w.flush()
}

fn read_frame(r: &mut impl Read) -> std::io::Result<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    r.read_exact(&mut head)?;
    let len = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if len > MAX_FRAME {
        return Err(std::io::Error::other("틀이 너무 커요"));
    }
    let mut data = vec![0u8; len];
    r.read_exact(&mut data)?;
    Ok((head[0], data))
}

// ── 키퍼 쪽 ──

/// 잠금을 쥔 스레드가 panic해도 잠금은 계속 쓴다 (`lock().unwrap()`이면 그 뒤 모든 요청이 panic해서
/// 자리 하나의 문제로 키퍼 전체가 답하지 않았다, 2026-12-09 시험)
trait LockOk<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T>;
}

impl<T> LockOk<T> for Mutex<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// 돌아가는 표시로 쓰는 글자: 점자 ⠋, 반원 ◐, Claude의 ✳·✻, 모래시계 ⏳, 막대 / | \\ -
fn spinner_glyph(c: char) -> bool {
    ('\u{2800}'..='\u{28FF}').contains(&c) || ('\u{25D0}'..='\u{25D3}').contains(&c) || "✳✶✻✽✢·*⏳⌛/|\\-".contains(c)
}

/// 제목에서 돌아가는 표시(그 글자 하나뿐인 낱말)를 뺀 것. 이것이 바뀔 때만 제목이 바뀐 것으로 친다.
fn title_key(title: &str) -> String {
    title
        .split_whitespace()
        .filter(|w| {
            let mut cs = w.chars().filter(|c| !matches!(c, '\u{FE0E}' | '\u{FE0F}'));
            !matches!((cs.next(), cs.next()), (Some(c), None) if spinner_glyph(c))
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// 자리 크기 한도 (화면 해석기 메모리 = 줄 × 칸 × 셀. 65535×65535를 달라는 요청에 수십 GB를 잡으려 했다)
const MAX_ROWS: u16 = 500;
const MAX_COLS: u16 = 1000;

fn clamp_size(rows: u64, cols: u64) -> (u16, u16) {
    (rows.clamp(2, MAX_ROWS as u64) as u16, cols.clamp(10, MAX_COLS as u64) as u16)
}

/// 붙은 화면 하나에 쌓아 둘 수 있는 조각 수 (조각은 64KB까지). 화면이 읽지 않아 넘치면 그 화면을 끊는다
/// (다시 붙으면 지금 화면부터 받는다). 끝없이 쌓으면 키퍼 메모리가 초당 수 MB씩 늘었다.
const CLIENT_QUEUE: usize = 512;
/// 자리에 넣을 것(사람이 친 것, 물음에 대한 답)을 쌓아 둘 수 있는 조각 수
const INPUT_QUEUE: usize = 256;

/// 해석기가 모르는 것 가운데 챙기는 것: 묻는 말에 답하기, 자리 제목, 포커스 알림(1004)
#[derive(Default)]
struct Answers {
    replies: Vec<u8>,
    title: String,
    /// 마지막 진행 표시 (OSC 9;4의 `4;…` 부분). 몇몇 에이전트는 이걸로 일함·쉼을 알린다 (`agents.rs`의 osc_progress).
    progress: String,
    title_changed: bool,
    focus_events: bool,
    /// 붙은 화면이 어두운 테마다 (색을 물으면 그 색으로 답한다)
    dark: bool,
}

/// 대화창(`AgentTerminal.tsx`)의 글자·바탕 색 [글자, 바탕]
fn colors(dark: bool) -> [&'static str; 2] {
    if dark {
        ["rgb:cdcd/d6d6/f4f4", "rgb:2c2c/2d2d/3131"]
    } else {
        ["rgb:4c4c/4f4f/6969", "rgb:ffff/ffff/ffff"]
    }
}

impl vt100::Callbacks for Answers {
    fn set_window_title(&mut self, _: &mut vt100::Screen, title: &[u8]) {
        let title = String::from_utf8_lossy(title).into_owned();
        if title != self.title {
            // 돌아가는 글자만 바뀐 것(Codex·Amp·Grok·Letta·Kiro는 일하는 동안 초당 10번쯤)은 Skein에 알리지 않는다.
            // 상태가 바뀌면 상태를 매기는 쪽(detect)이 따로 알린다.
            if title_key(&title) != title_key(&self.title) {
                self.title_changed = true;
            }
            self.title = title;
        }
    }

    fn unhandled_csi(&mut self, screen: &mut vt100::Screen, i1: Option<u8>, _: Option<u8>, params: &[&[u16]], c: char) {
        let first = params.first().and_then(|p| p.first()).copied().unwrap_or(0);
        let (row, col) = screen.cursor_position();
        match (i1, c, first) {
            // 터미널 종류 (xterm.js와 같은 답). Claude·Codex는 키보드 방식을 물은 뒤 이 답을 끝 표시로 쓴다
            (None, 'c', 0) => self.replies.extend_from_slice(b"\x1b[?1;2c"),
            (Some(b'>'), 'c', 0) => self.replies.extend_from_slice(b"\x1b[>0;276;0c"),
            (None, 'n', 5) => self.replies.extend_from_slice(b"\x1b[0n"),
            // 커서 위치 (Codex는 크기가 바뀔 때마다 묻는다)
            (None, 'n', 6) => self.replies.extend_from_slice(format!("\x1b[{};{}R", row + 1, col + 1).as_bytes()),
            (Some(b'?'), 'n', 6) => self.replies.extend_from_slice(format!("\x1b[?{};{}R", row + 1, col + 1).as_bytes()),
            (Some(b'?'), 'h' | 'l', _) => {
                if params.iter().any(|p| p.first() == Some(&1004)) {
                    self.focus_events = c == 'h';
                }
            }
            _ => {}
        }
    }

    /// `OSC 10;?` 글자 색, `OSC 11;?` 바탕 색. `OSC 10;?;?`처럼 이어 물으면 10, 11 차례로 답한다.
    fn unhandled_osc(&mut self, _: &mut vt100::Screen, params: &[&[u8]]) {
        let Some(n) = params.first().and_then(|p| std::str::from_utf8(p).ok()?.parse::<usize>().ok()) else { return };
        if n == 9 && params.get(1) == Some(&&b"4"[..]) {
            let parts: Vec<String> = params[1..].iter().take(8).map(|p| String::from_utf8_lossy(p).into_owned()).collect();
            self.progress = parts.join(";");
            return;
        }
        for (i, p) in params[1..].iter().enumerate() {
            let which = n + i;
            if *p != b"?" || !(10..=11).contains(&which) {
                return;
            }
            let color = colors(self.dark)[which - 10];
            self.replies.extend_from_slice(format!("\x1b]{which};{color}\x1b\\").as_bytes());
        }
    }
}

type Frame = (u8, Vec<u8>);

struct State {
    vt: vt100::Parser<Answers>,
    /// 붙어 있는 화면들 (번호, 보낼 곳)
    clients: Vec<(u64, mpsc::SyncSender<Frame>)>,
    /// 마지막으로 본 앞 프로세스 그룹 (바뀌면 지켜보는 쪽에 알린다)
    front: i32,
    session: Option<String>,
    status: String,
    /// 마지막으로 상태를 매긴 뒤 화면이 바뀌었다
    dirty: bool,
    /// 에이전트가 한 번이라도 앞에 떴다 (그 뒤 셸이 앞이면 에이전트가 끝난 것: 복구하지 않는다)
    agent_seen: bool,
    /// 사람이 Enter로 일을 시켰다 (일하다 쉬면 끝남으로 친다). Codex는 켤 때도 잠깐 일하는 표시를 띄워서,
    /// 이것 없이 매기면 막 띄운 에이전트가 끝남이 됐다.
    asked: bool,
    /// 끝냈는데 사람이 아직 안 봤다 (Skein에서 보거나 Enter를 치면 지운다). 상태와 따로 둬서, 안 읽은 채 에이전트가 스스로 다시
    /// 일하고(Monitor 알림, 뒤의 일이 끝남) 쉬어도 안 읽음이 남는다. 복구 기록과 화면 사진에도 적어서 키퍼가 바뀌거나 죽어도 남는다
    /// (2026-12-15 페르소나 평가: 「안 읽음이 조용히 사라진다」)
    unseen: bool,
    /// 화면 아래 줄로 본 뒤에서 도는 일의 수 (`detect::background`). 화면에서 다시 읽으니 기록 · 사진에는 안 남긴다
    bg: u32,
    /// 마지막으로 자리에서 글자가 나온 때 (규칙이 없는 에이전트는 이것으로만 일함·쉼을 본다)
    last_out: Instant,
    /// 해석기에 넣은 바이트 수 (홀더의 바이트 위치와 같은 셈. 다시 붙거나 키퍼가 바뀌면 여기부터 받는다)
    offset: u64,
    /// 여기까지는 물음에 답하지 않는다: 키퍼가 죽은 뒤 꼬리를 다시 읽을 때 (지난 키퍼가 이미 답했다)
    quiet_until: u64,
    /// 홀더에 마지막으로 맡긴 글 (`Meta`)
    meta_sent: Vec<u8>,
}

/// 홀더에 맡겨 두는 자리 정보. 키퍼가 죽거나 바뀐 뒤 새 키퍼가 이것으로 자리를 다시 세운다 (`adopt`).
#[derive(Serialize, Deserialize, Default, Clone, PartialEq)]
struct Meta {
    kind: String,
    cwd: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    started: u64,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    rules: Option<String>,
    #[serde(default)]
    session: Option<String>,
}

/// 물러나는 키퍼가 남기는 화면 사진 (`holders/<자리 번호>.snap`). `offset`까지 반영한 화면이라, 새 키퍼는 그 뒤만 받는다.
#[derive(Serialize, Deserialize)]
struct Snap {
    offset: u64,
    /// `restore`가 만든 글자 (새 해석기에 넣으면 같은 화면이 된다)
    screen: String,
    title: String,
    progress: String,
    focus: bool,
    dark: bool,
    status: String,
    asked: bool,
    #[serde(default)]
    unseen: bool,
    agent_seen: bool,
}

struct Slot {
    id: String,
    /// claude | codex | shell | 목록(`agents.rs`)의 다른 에이전트 | 직접 추가한 에이전트 (`custom-…`)
    kind: String,
    /// 직접 추가한 에이전트의 명령 (셸이 그대로 읽는다). 목록에 있는 에이전트는 없음.
    command: Option<String>,
    /// 화면에 보일 이름 (직접 추가한 에이전트)
    name: Option<String>,
    /// 상태를 읽을 규칙 (목록의 에이전트 id). 없으면 종류와 같은 규칙.
    rules: Option<String>,
    cwd: String,
    /// 사람이 준 실행 옵션 (Info.args)
    args: Vec<String>,
    started: u64,
    /// 셸 (새 세션의 우두머리)
    pid: i32,
    /// 홀더와 이은 소켓 (쓰는 쪽). 읽는 쪽은 `pump`가 들고 있다. 다시 붙으면 바뀐다.
    link: Mutex<Option<UnixStream>>,
    /// 자리에 쓸 것은 이 줄로 보낸다 (쓰는 스레드 하나가 홀더에 보낸다). 홀더가 늦게 받아도
    /// 글자를 읽는 쪽(pump)과 요청 스레드는 멈추지 않는다 (예전에는 둘 다 막혀서 자리가 영원히 멈추고 끌 수도 없었다)
    writer: mpsc::SyncSender<Vec<u8>>,
    state: Mutex<State>,
}

impl Slot {
    /// 홀더에 틀 하나를 보낸다 (5초 안에 못 보내면 실패)
    fn send(&self, kind: u8, data: &[u8]) -> Result<(), String> {
        let mut link = self.link.lock_ok();
        let s = link.as_mut().ok_or_else(|| format!("{} 자리의 홀더와 끊겼어요", self.id))?;
        proto::write_frame(s, kind, data).map_err(|e| format!("{} 자리의 홀더에 보내지 못했어요: {e}", self.id))
    }

    /// 홀더에 맡겨 둘 자리 정보
    fn meta(&self, st: &State) -> Vec<u8> {
        let m = Meta {
            kind: self.kind.clone(),
            cwd: self.cwd.clone(),
            args: self.args.clone(),
            started: self.started,
            command: self.command.clone(),
            name: self.name.clone(),
            rules: self.rules.clone(),
            session: st.session.clone(),
        };
        serde_json::to_vec(&m).unwrap_or_default()
    }

    /// 맡겨 둔 자리 정보가 바뀌었으면 (대화 번호) 홀더에 다시 맡긴다
    fn send_meta(&self) {
        let mut st = self.state.lock_ok();
        let meta = self.meta(&st);
        if meta != st.meta_sent && self.send(proto::META, &meta).is_ok() {
            st.meta_sent = meta;
        }
    }

    fn info(&self) -> Info {
        let st = self.state.lock_ok();
        let front = st.front;
        let busy = front > 0 && front != self.pid;
        let cwd = if self.kind != "shell" && busy { self.cwd.clone() } else { self.shell_cwd() };
        Info {
            id: self.id.clone(),
            kind: self.kind.clone(),
            cwd,
            title: st.vt.callbacks().title.clone(),
            started: self.started,
            busy,
            procs: if busy { group(front) } else { Vec::new() },
            session: st.session.clone(),
            status: if busy { st.status.clone() } else { "unknown".into() },
            args: self.args.clone(),
            program: if busy { program(front) } else { None },
            name: self.name.clone().or_else(|| crate::agents::name_of(&self.kind).map(str::to_string)),
            command: self.command.clone(),
            rules: self.rules.clone(),
            bg: if busy { st.bg } else { 0 },
        }
    }

    /// 상태를 읽을 규칙 이름
    fn rules_id(&self) -> &str {
        self.rules.as_deref().unwrap_or(&self.kind)
    }

    /// 셸이 지금 있는 폴더 (모르면 띄운 폴더)
    fn shell_cwd(&self) -> String {
        cwd_of(self.pid).unwrap_or_else(|| self.cwd.clone())
    }

    /// 복구할 에이전트인가: 아직 뜨기 전이거나 앞에 떠 있다 (끝나고 셸만 남았으면 아니다)
    fn agent_alive(&self, st: &State) -> bool {
        self.kind != "shell" && (!st.agent_seen || (st.front > 0 && st.front != self.pid))
    }

    /// 화면이 바뀌었으면 상태를 다시 매긴다. 바뀌었으면 참.
    fn detect(&self) -> bool {
        let mut st = self.state.lock_ok();
        // 규칙이 없는 에이전트는 화면이 그대로여도 매번 본다 (조용해진 지 얼마나 됐나)
        let by_rules = crate::agents::has_rules(self.rules_id());
        if !st.dirty && (by_rules || self.kind == "shell") {
            return false;
        }
        st.dirty = false;
        let front = st.front;
        let mut bg = 0;
        let next = if front > 0 && front != self.pid {
            let seen = if self.kind == "shell" {
                None
            } else if by_rules {
                let screen = st.vt.screen().contents();
                let cb = st.vt.callbacks();
                bg = crate::detect::background(self.rules_id(), &screen);
                crate::detect::read(self.rules_id(), &cb.title, &cb.progress, &screen)
            } else {
                activity(&st)
            };
            let next = settle(&st.status, seen, st.asked, st.unseen);
            if next != st.status && matches!(next.as_str(), "done" | "idle") {
                st.asked = false;
            }
            next
        } else {
            // 에이전트가 끝나고 셸만 남았다
            "unknown".to_string()
        };
        let changed = next != st.status || bg != st.bg;
        st.bg = bg;
        let fresh = next == "done" && !st.unseen;
        if fresh {
            st.unseen = true;
        }
        st.status = next;
        drop(st);
        // 안 읽음은 복구 기록에도 남긴다 (키퍼가 죽거나 맥을 다시 켜도 남게)
        if fresh {
            record();
        }
        changed
    }

    /// 사람이 봤다 (Skein에서 그 탭을 봤거나 그 자리에 Enter를 쳤다): 안 읽음을 지운다. 지웠으면 참
    fn mark_seen(&self) -> bool {
        let mut st = self.state.lock_ok();
        let was = st.unseen || st.status == "done";
        st.unseen = false;
        if st.status == "done" {
            st.status = "idle".into();
        }
        drop(st);
        if was {
            record();
        }
        was
    }

    /// 화면(사람)이 친 것을 자리에 넣는다. Enter면 일을 시킨 것으로 친다.
    fn input(&self, data: &[u8]) -> Result<(), String> {
        if data.contains(&b'\r') {
            let mut st = self.state.lock_ok();
            st.asked = true;
            // 답했으면 본 것이다 (끝남 표시는 다음 상태 매기기가 바꾼다)
            let was = st.unseen;
            st.unseen = false;
            drop(st);
            if was {
                record();
            }
        }
        // 사람이 친 것은 잠깐(3초) 기다려 본다. 그래도 줄이 차 있으면 프로그램이 입력을 안 읽는 것: 버린다
        let mut data = data.to_vec();
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            match self.writer.try_send(data) {
                Ok(()) => return Ok(()),
                Err(mpsc::TrySendError::Full(back)) if Instant::now() < until => {
                    data = back;
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => return Err(format!("{} 자리가 입력을 받지 않아요", self.id)),
            }
        }
    }

    fn resize(&self, st: &mut State, rows: u16, cols: u16) {
        let (rows, cols) = clamp_size(rows as u64, cols as u64);
        let (r, c) = st.vt.screen().size();
        if (r.get(), c.get()) == (rows, cols) {
            return;
        }
        st.vt.set_size(NonZeroU16::new(rows).unwrap(), NonZeroU16::new(cols).unwrap());
        let mut size = rows.to_be_bytes().to_vec();
        size.extend_from_slice(&cols.to_be_bytes());
        let _ = self.send(proto::RESIZE, &size);
    }

    /// 홀더에서 온 글자 (`at`번째 바이트부터): 해석기에 먹이고, 물음에 답하고, 붙은 화면들에 흘린다.
    /// 다시 붙어서 이미 넣은 부분이 또 오면 그 부분은 건너뛴다.
    fn output(&self, at: u64, bytes: &[u8]) {
        let (replies, titled) = {
            let mut st = self.state.lock_ok();
            let end = at + bytes.len() as u64;
            if end <= st.offset {
                return;
            }
            if at > st.offset {
                eprintln!("{} 자리에서 글자 {}바이트를 놓쳤어요 (홀더 꼬리보다 늦게 붙었다)", self.id, at - st.offset);
            }
            let chunk = &bytes[st.offset.saturating_sub(at) as usize..];
            st.offset = end;
            // 해석기(vt100)가 panic하면 그 자리의 해석기만 새로 만든다 (화면은 비지만 자리와 프로그램은 산다)
            let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| st.vt.process(chunk)));
            if parsed.is_err() {
                eprintln!("{} 자리의 화면을 읽다 멈춰서 화면 해석기를 새로 만들어요", self.id);
                let (rows, cols) = st.vt.screen().size();
                let dark = st.vt.callbacks().dark;
                st.vt = vt100::Parser::new_with_callbacks(rows, cols, SCROLLBACK, Answers { dark, ..Default::default() });
            }
            st.dirty = true;
            st.last_out = Instant::now();
            let quiet = end <= st.quiet_until;
            let cb = st.vt.callbacks_mut();
            let replies = std::mem::take(&mut cb.replies);
            let titled = std::mem::take(&mut cb.title_changed);
            let id = &self.id;
            st.clients.retain(|(_, tx)| match tx.try_send((OUTPUT, chunk.to_vec())) {
                Ok(()) => true,
                Err(mpsc::TrySendError::Full(_)) => {
                    eprintln!("{id} 자리를 읽지 않는 화면을 끊었어요");
                    false
                }
                Err(_) => false,
            });
            (if quiet { Vec::new() } else { replies }, titled)
        };
        // 물음에 대한 답: 줄이 차 있으면(프로그램이 입력을 안 읽는다) 버린다
        if !replies.is_empty() {
            let _ = self.writer.try_send(replies);
        }
        if titled {
            keep().changed();
        }
    }

    /// 앞 프로세스 그룹이 바뀌었다 (홀더가 알려 준다)
    fn front_moved(&self, front: i32) {
        let (moved, was_alive, alive) = {
            let mut st = self.state.lock_ok();
            let was_alive = self.agent_alive(&st);
            let moved = front != st.front;
            st.front = front;
            if front > 0 && front != self.pid {
                st.agent_seen = true;
            }
            if moved {
                self.clear_leftovers(&mut st);
            }
            (moved, was_alive, self.agent_alive(&st))
        };
        if moved {
            keep().changed();
        }
        // 복구 기록은 에이전트가 뜨거나 나갈 때만 고친다 (셸에서 명령을 칠 때마다 다시 쓰지 않는다).
        // 나간 것은 늦게 적는다: 로그아웃처럼 에이전트가 키퍼보다 먼저 꺼지면 "떠 있었다"는 기록이 남아야 복구한다.
        if alive && !was_alive {
            record();
        } else if was_alive && !alive {
            record_soon();
        }
    }

    /// 앞이 셸로 돌아왔는데 끝난 프로그램이 켜 둔 마우스·포커스 알림이 남아 있으면 끈다 (커서를 숨긴 채 끝났으면 보이게).
    /// 프로그램이 죽으면 이것들을 끄지 못하고 끝난다. 2026-12-17 Claude(bun)가 segmentation fault로 죽자 마우스 추적(1003·1006)이
    /// 남아서, 남은 셸에서 마우스를 움직일 때마다 `35;43;28M…`이 프롬프트에 줄줄이 들어갔다. 셸 프롬프트는 이 알림을 쓰지 않는다.
    /// 해석기에도 넣어서 다시 붙는 화면도 꺼진 채로 받는다. 대체 화면은 그대로 둔다 (나가면 셸이 막 그린 프롬프트가 가려진다).
    fn clear_leftovers(&self, st: &mut State) {
        if st.front != self.pid {
            return;
        }
        let screen = st.vt.screen();
        let mouse = screen.mouse_protocol_mode() != vt100::MouseProtocolMode::None;
        let hidden = screen.hide_cursor();
        if !mouse && !st.vt.callbacks().focus_events {
            return;
        }
        let mut reset = b"\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1005l\x1b[?1006l\x1b[?1015l\x1b[?1004l".to_vec();
        if hidden {
            reset.extend_from_slice(b"\x1b[?25h");
        }
        st.vt.process(&reset);
        // 밀린 화면은 끊는다 (`output`과 같다): 다시 붙으면 꺼진 채로 받는다
        let id = &self.id;
        st.clients.retain(|(_, tx)| match tx.try_send((OUTPUT, reset.clone())) {
            Ok(()) => true,
            Err(mpsc::TrySendError::Full(_)) => {
                eprintln!("{id} 자리를 읽지 않는 화면을 끊었어요");
                false
            }
            Err(_) => false,
        });
        eprintln!("{id} 자리: 끝난 프로그램이 남긴 마우스·포커스 알림을 껐어요");
    }

    /// 홀더와 끊겼을 때: 홀더가 살아 있으면 다시 붙어서 넣은 위치부터 받는다 (홀더는 못 따라오는 키퍼를 끊는다)
    fn relink(&self) -> Option<UnixStream> {
        for _ in 0..3 {
            if let Ok((stream, hello)) = dial(&hold_sock(&self.id)) {
                if hello.pid != self.pid {
                    return None;
                }
                let mut w = stream.try_clone().ok()?;
                let _ = w.set_write_timeout(Some(Duration::from_secs(5)));
                let offset = self.state.lock_ok().offset;
                proto::write_frame(&mut w, proto::SUB, &offset.to_be_bytes()).ok()?;
                *self.link.lock_ok() = Some(w);
                eprintln!("{} 자리의 홀더에 다시 붙었어요", self.id);
                return Some(stream);
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        None
    }
}

/// 홀더 소켓에 붙어서 HELLO를 받는다
fn dial(path: &Path) -> Result<(UnixStream, proto::Hello), String> {
    let mut s = UnixStream::connect(path).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(Duration::from_secs(3))).ok();
    let (kind, data) = proto::read_frame(&mut s).map_err(|e| e.to_string())?;
    let hello = (kind == proto::HELLO).then(|| proto::Hello::decode(&data)).flatten().ok_or("홀더 인사가 이상해요")?;
    s.set_read_timeout(None).ok();
    Ok((s, hello))
}

/// 프로세스 그룹의 프로세스들
fn group(pgid: i32) -> Vec<i32> {
    const PROC_PGRP_ONLY: u32 = 2;
    let mut pids = vec![0i32; 256];
    let bytes = (pids.len() * std::mem::size_of::<i32>()) as i32;
    let n = unsafe { libc::proc_listpids(PROC_PGRP_ONLY, pgid as u32, pids.as_mut_ptr().cast(), bytes) };
    pids.truncate((n.max(0) as usize) / std::mem::size_of::<i32>());
    pids.retain(|p| *p > 0);
    pids
}

/// 프로세스의 지금 폴더 (macOS `proc_pidinfo` PROC_PIDVNODEPATHINFO)
fn cwd_of(pid: i32) -> Option<String> {
    let mut info: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_vnodepathinfo>() as i32;
    let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDVNODEPATHINFO, 0, (&mut info as *mut libc::proc_vnodepathinfo).cast(), size) };
    if n != size {
        return None;
    }
    // 경로는 c_char 1024개 (libc가 [[c_char; 32]; 32]로 쪼개 둔 것)
    let bytes: Vec<u8> = info.pvi_cdir.vip_path.iter().flatten().map(|&c| c as u8).take_while(|&b| b != 0).collect();
    String::from_utf8(bytes).ok().filter(|p| p.starts_with('/'))
}

/// 앞에서 도는 프로그램 이름: 프로세스 그룹 우두머리의 실행 인자 첫 낱말 (`node …/codex`면 codex, 로그인 셸의 `-`는 뗀다)
fn program(pgid: i32) -> Option<String> {
    let argv = crate::sleep::argv(pgid);
    let base = |a: &String| a.rsplit('/').next().unwrap_or(a).trim_start_matches('-').to_string();
    let first = base(argv.first()?);
    match (first.as_str(), argv.get(1)) {
        ("node" | "bun" | "python3" | "python", Some(script)) if !script.starts_with('-') => Some(base(script)),
        _ => Some(first).filter(|n| !n.is_empty()),
    }
}

/// 다시 붙은 화면에 보낼 것: 처음으로 되돌리고(RIS), 셸이면 위로 넘어간 줄, 지금 화면, 입력 방식(마우스, 붙여넣기 …)
fn restore(vt: &mut vt100::Parser<Answers>) -> Vec<u8> {
    let focus = vt.callbacks().focus_events;
    let screen = vt.screen_mut();
    let (rows, cols) = screen.size();
    let mut out = String::from("\x1bc");
    if screen.alternate_screen() {
        // 대체 화면 뒤의 셸 화면은 해석기가 꺼내 주지 않는다. 에이전트가 끝나면 셸이 새로 그린다.
        out.push_str("\x1b[?1049h");
    } else {
        // 위로 넘어간 줄: 오래된 것부터 한 줄씩 쓰고, 화면에 남은 줄까지 아래로 밀어 올려서 xterm의 스크롤에 넣는다
        let total = screen.scrollback_len();
        let mut lines = Vec::with_capacity(total);
        for back in (1..=total).rev() {
            screen.set_scrollback(back);
            lines.extend(screen.rows_formatted(0, cols.get()).next());
        }
        screen.set_scrollback(0);
        for (i, line) in lines.iter().enumerate() {
            if i > 0 {
                out.push_str("\r\n");
            }
            out.push_str("\x1b[m");
            out.push_str(line);
        }
        if !lines.is_empty() {
            out.push_str(&format!("\x1b[m\x1b[{};1H", rows.get()));
            out.push_str(&"\n".repeat(lines.len().min(rows.get() as usize)));
        }
    }
    out.push_str(&vt.screen().state_formatted());
    if focus {
        out.push_str("\x1b[?1004h");
    }
    out.into_bytes()
}

#[derive(Default)]
struct Keep {
    slots: Mutex<Vec<Arc<Slot>>>,
    /// 띄우는 중인 자리 번호 (확인과 넣기 사이에 같은 번호로 둘이 뜨지 않게)
    reserved: Mutex<HashSet<String>>,
    next_slot: Mutex<u32>,
    next_client: Mutex<u64>,
    /// 지켜보는 연결 (번호, 알릴 곳). 연결이 끊기면 그 연결의 스레드가 뺀다.
    watchers: Mutex<Vec<(u64, mpsc::SyncSender<()>)>>,
    /// 마지막으로 자리가 있거나 누가 지켜보던 때
    busy_at: Mutex<Option<Instant>>,
}

fn keep() -> &'static Keep {
    static KEEP: OnceLock<Keep> = OnceLock::new();
    KEEP.get_or_init(Keep::default)
}

impl Keep {
    fn find(&self, id: &str) -> Result<Arc<Slot>, String> {
        self.slots.lock_ok().iter().find(|p| p.id == id).cloned().ok_or_else(|| format!("{id} 자리가 없어요"))
    }

    fn changed(&self) {
        // 줄이 차 있으면 이미 알릴 것이 있다
        self.watchers.lock_ok().retain(|(_, w)| !matches!(w.try_send(()), Err(mpsc::TrySendError::Disconnected(_))));
    }

    fn next_client(&self) -> u64 {
        let mut n = self.next_client.lock_ok();
        *n += 1;
        *n
    }
}

/// 에이전트에게 넘기지 않을 환경 변수: herdr 창, 이 Claude 세션(시험을 Claude 안에서 돌릴 때), Skein 시험 값
fn foreign_env(name: &str) -> bool {
    name.starts_with("HERDR_")
        || name.starts_with("CLAUDE_CODE_")
        || name.starts_with("CODEX_COMPANION_")
        || name.starts_with("GGL_")
        || matches!(name, "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT" | "CLAUDE_PLUGIN_DATA")
}

/// 셸에 넘길 글: 작은따옴표로 감싼다
fn quote(s: &str) -> String {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./=:,@+".contains(&b)) {
        return s.to_string();
    }
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Claude 대화 번호를 새로 만든다 (UUID 4판). `--session-id`로 넘겨서 띄우자마자 대화 기록을 찾는다.
fn new_session_id() -> String {
    let mut b = [0u8; 16];
    if File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_err() {
        let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        b = (t ^ (std::process::id() as u128) << 64).to_le_bytes();
    }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

/// 사람이 준 실행 옵션에서 키퍼가 붙이는 것(대화 번호, 이어 하기, 키퍼 설정)을 뺀다
fn base_args(args: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let name = a.split('=').next().unwrap_or(a);
        match name {
            "--resume" | "-r" | "--session-id" | "--settings" => {
                if !a.contains('=') {
                    it.next();
                }
            }
            "--continue" => {}
            _ => out.push(a.clone()),
        }
    }
    out
}

/// 복구 기록 하나 (`slots.json`)
#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Record {
    id: String,
    kind: String,
    #[serde(default)]
    cwd: String,
    #[serde(default)]
    args: Vec<String>,
    session: Option<String>,
    /// 에이전트가 떠 있었다 (끝나고 셸만 남은 자리는 복구하지 않는다)
    #[serde(default)]
    agent: bool,
    /// 셸 자리다 (같은 번호로 마지막 폴더에 새 셸을 띄운다)
    #[serde(default)]
    shell: bool,
    /// 직접 추가한 에이전트 (`Slot`의 같은 이름)
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    rules: Option<String>,
    /// 끝냈는데 아직 안 봤다 (`State.unseen`): 복구한 뒤에도 안 읽음으로
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    unseen: bool,
}

impl Record {
    /// 새 키퍼가 다시 띄울 자리인가. Claude·Codex는 같은 대화로 잇는다 (대화 번호를 모르면 복구하지 않는다).
    /// 다른 에이전트는 대화 번호를 몰라서 같은 폴더에 새로 띄운다 (그 에이전트의 이어 하기로 지난 대화를 고를 수 있다). 셸 자리는 늘.
    /// 판 2 키퍼의 기록에는 `shell`이 없어서 종류로도 본다 (2026-12-10 판 4로 옮길 때 셸 자리 3개가 안 돌아왔다).
    fn wanted(&self) -> bool {
        self.shell || self.kind == "shell" || (self.agent && (self.session.is_some() || !matches!(self.kind.as_str(), "claude" | "codex" | "shell")))
    }
}

impl Record {
    /// 이 기록대로 같은 자리 번호로 다시 띄우는 요청 (복구)
    fn into_req(self) -> SpawnReq {
        SpawnReq {
            kind: self.kind,
            cwd: self.cwd,
            args: self.args,
            command: self.command,
            name: self.name,
            rules: self.rules,
            session: self.session,
            id: Some(self.id),
            rows: default_rows(),
            cols: default_cols(),
            revive: true,
            unseen: self.unseen,
        }
    }
}

/// 자리 하나의 복구 기록
fn slot_record(p: &Slot, st: &State) -> Record {
    Record {
        id: p.id.clone(),
        kind: p.kind.clone(),
        cwd: if p.kind == "shell" { p.shell_cwd() } else { p.cwd.clone() },
        args: p.args.clone(),
        session: st.session.clone(),
        agent: p.agent_alive(st),
        shell: p.kind == "shell",
        command: p.command.clone(),
        name: p.name.clone(),
        rules: p.rules.clone(),
        unseen: st.unseen,
    }
}

fn records_file() -> PathBuf {
    dir().join("slots.json")
}

/// 2026-12-10 이름을 바꾸기 전의 기록 파일. 새 파일이 없을 때만 읽고, 새 파일을 쓰면 지운다.
fn old_records_file() -> PathBuf {
    dir().join("panes.json")
}

/// 지금 자리들을 `slots.json`에 적는다 (자리가 생기거나 끝나거나, 에이전트가 뜨거나 나가거나, 대화 번호가 바뀔 때).
/// 바뀐 자리 정보(대화 번호)는 홀더에도 다시 맡긴다.
fn record() {
    if RETIRING.load(Ordering::SeqCst) {
        return;
    }
    let slots: Vec<Arc<Slot>> = keep().slots.lock_ok().clone();
    for p in &slots {
        p.send_meta();
    }
    let list: Vec<Record> = slots.iter().map(|p| slot_record(p, &p.state.lock_ok())).collect();
    let Ok(text) = serde_json::to_string_pretty(&list) else { return };
    // 반쯤 쓴 파일이 남지 않게 옆에 쓰고 바꿔 끼운다
    let tmp = dir().join("slots.json.tmp");
    if std::fs::write(&tmp, text).is_ok() && std::fs::rename(&tmp, records_file()).is_ok() {
        let _ = std::fs::remove_file(old_records_file());
    }
}

/// 복구 기록을 읽는다. 하나가 망가져도 나머지는 살린다 (예전에는 하나 때문에 다 버리고, 다음 기록이 그 파일을 덮었다).
/// `keep`이면 통째로 못 읽은 파일을 옆에 `slots.json.bad`로 남긴다.
fn read_records(keep_bad: bool) -> Option<Vec<Record>> {
    let file = if records_file().exists() { records_file() } else { old_records_file() };
    let text = std::fs::read_to_string(&file).ok()?;
    match serde_json::from_str::<Vec<Value>>(&text) {
        Ok(list) => Some(
            list.into_iter()
                .filter_map(|v| serde_json::from_value::<Record>(v).map_err(|e| eprintln!("복구 기록 하나를 못 읽었어요: {e}")).ok())
                .collect(),
        ),
        Err(e) => {
            if keep_bad {
                eprintln!("복구 기록을 못 읽어서 slots.json.bad로 남겨요: {e}");
                let _ = std::fs::copy(&file, dir().join("slots.json.bad"));
            }
            None
        }
    }
}

/// 키퍼가 새로 떴을 때: 지난 키퍼가 남긴 기록에서 떠 있던 에이전트를 같은 자리 번호, 같은 대화로 다시 띄운다.
/// 홀더가 살아 있던 자리(`held`, 이어 받은 자리)는 빼고 (맥을 다시 켰거나 판 3 키퍼에서 왔을 때만 복구할 게 있다).
fn revive(records: Option<Vec<Record>>, held: &HashSet<String>) {
    let Some(list) = records else {
        if !held.is_empty() {
            record();
        }
        return;
    };
    // 새 자리 번호는 지난 번호 다음부터 (열려 있던 탭이 다른 에이전트를 가리키지 않게)
    let top = list.iter().filter_map(|r| slot_number(&r.id)).max().unwrap_or(0);
    {
        let mut n = keep().next_slot.lock_ok();
        *n = (*n).max(top);
    }
    let mut back = 0;
    for r in list {
        if !r.wanted() || held.contains(&r.id) {
            continue;
        }
        let id = r.id.clone();
        match spawn_slot(r.into_req()) {
            Ok(_) => back += 1,
            Err(e) => eprintln!("{id} 자리를 복구하지 못했어요: {e}"),
        }
    }
    if back > 0 {
        eprintln!("지난 키퍼의 에이전트 {back}개를 복구했어요");
    }
    record();
}

impl Slot {
    /// Codex 대화 번호: 이 자리 폴더에서 이 자리를 띄운 뒤 생긴 대화 기록(`~/.codex/sessions/년/월/일/rollout-*.jsonl`) 가운데
    /// 다른 자리가 쓰지 않는 것, 가장 최근에 쓴 것. 기록 첫 줄(session_meta)에 대화 번호와 폴더가 있다.
    fn find_codex_session(&self, slots: &[Arc<Slot>]) {
        let taken: Vec<String> = slots
            .iter()
            .filter(|p| p.id != self.id)
            .filter_map(|p| p.state.lock_ok().session.clone())
            .collect();
        let found = codex_session(&self.cwd, self.started, &taken);
        if found.is_some() {
            let mut st = self.state.lock_ok();
            if st.session != found {
                st.session = found;
                drop(st);
                record();
            }
        }
    }
}

fn codex_session(cwd: &str, since: u64, taken: &[String]) -> Option<String> {
    let home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".codex"));
    // 가장 최근 날짜 폴더 둘 (자정을 넘긴 대화)
    let sorted = |dir: &std::path::Path| {
        let mut v: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        v.sort();
        v
    };
    let mut days = Vec::new();
    for year in sorted(&home.join("sessions")).into_iter().rev().take(2) {
        for month in sorted(&year).into_iter().rev().take(2) {
            days.extend(sorted(&month).into_iter().rev().take(2));
        }
    }
    days.sort();
    let since = UNIX_EPOCH + Duration::from_secs(since.saturating_sub(5));
    let mut best: Option<(SystemTime, String)> = None;
    for day in days.iter().rev().take(2) {
        for file in sorted(day) {
            let Ok(modified) = std::fs::metadata(&file).and_then(|m| m.modified()) else { continue };
            if modified < since || !file.extension().is_some_and(|e| e == "jsonl") {
                continue;
            }
            let Ok(f) = File::open(&file) else { continue };
            let mut first = String::new();
            if BufReader::new(f).read_line(&mut first).is_err() {
                continue;
            }
            let meta: Value = serde_json::from_str(&first).unwrap_or_default();
            let payload = &meta["payload"];
            let (Some(id), Some(dir)) = (payload["id"].as_str(), payload["cwd"].as_str()) else { continue };
            if dir != cwd || taken.iter().any(|t| t == id) {
                continue;
            }
            if best.as_ref().is_none_or(|(t, _)| modified > *t) {
                best = Some((modified, id.to_string()));
            }
        }
    }
    best.map(|(_, id)| id)
}

/// 셸 자리의 지금 폴더가 지난번과 다르면 복구 기록을 고치고 지켜보는 쪽에 알린다 (`dirs`: 자리 번호 → 지난번 폴더)
fn follow_dirs(dirs: &mut HashMap<String, String>) {
    let shells: Vec<Arc<Slot>> = keep().slots.lock_ok().iter().filter(|p| p.kind == "shell").cloned().collect();
    let mut moved = false;
    for p in &shells {
        let now = p.shell_cwd();
        // 처음 보는 자리는 띄운 폴더와 견준다 (뜨자마자 `cd`한 것도 기록되게)
        let before = dirs.get(&p.id).unwrap_or(&p.cwd);
        if *before != now {
            moved = true;
            dirs.insert(p.id.clone(), now);
        } else if !dirs.contains_key(&p.id) {
            dirs.insert(p.id.clone(), now);
        }
    }
    dirs.retain(|id, _| shells.iter().any(|p| &p.id == id));
    if moved {
        record();
        keep().changed();
    }
}

/// 종류 이름: 영문 소문자·숫자·`-`만, 40자까지 (기록 파일과 목록에 그대로 들어간다)
fn valid_kind(kind: &str) -> bool {
    !kind.is_empty() && kind.len() <= 40 && kind.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// 이만큼 글자가 안 나오면 규칙이 없는 에이전트는 쉬는 것으로 본다
const QUIET: Duration = Duration::from_secs(2);

/// 규칙이 없는 에이전트(OMP, 직접 추가한 것 …): 일을 시킨 뒤 글자가 계속 나오면 일함, 조용해지면 쉼.
/// 시키기 전에 나오는 글자(켜질 때, 치는 글자 되돌려 보이기)는 상태를 바꾸지 않는다.
fn activity(st: &State) -> Option<crate::detect::Seen> {
    use crate::detect::Seen;
    if st.last_out.elapsed() < QUIET {
        (st.asked || st.status == "working").then_some(Seen::Working)
    } else {
        Some(Seen::Idle)
    }
}

/// 감지한 것으로 다음 상태를 정한다. 사람이 시킨 일을 하다(허락 기다리다가 아니라) 쉬면 끝남: Skein에서 볼 때까지 남는다.
/// 아직 안 본 끝남(`unseen`)이 있으면, 그 뒤 에이전트가 스스로 다시 일하고 쉬어도(Monitor 알림) 끝남으로 남는다.
fn settle(prev: &str, seen: Option<crate::detect::Seen>, asked: bool, unseen: bool) -> String {
    use crate::detect::Seen;
    match seen {
        None => prev,
        Some(Seen::Working) => "working",
        Some(Seen::Blocked) => "blocked",
        Some(Seen::Idle) if prev == "done" || unseen || (prev == "working" && asked) => "done",
        Some(Seen::Idle) => "idle",
    }
    .to_string()
}

/// 키퍼가 띄운 Claude에만 붙이는 설정 (`--settings <파일>`): SessionStart 훅이 새 대화 번호를 키퍼에 알린다.
/// 사용자 설정의 훅은 그대로 돈다 (설정 파일들의 훅은 합쳐진다). 훅은 nc로 소켓에 두 줄을 보낸다: 요청, 훅이 받은 JSON.
fn claude_settings() -> Result<String, String> {
    let dir = dir();
    let hook = dir.join("claude-hook.sh");
    let script = "#!/bin/sh\n\
        # Skein 키퍼가 띄운 Claude의 훅 (keep.rs가 만든다). 훅이 받은 JSON을 키퍼에 알린다.\n\
        [ -n \"${SKEIN_PANE:-}\" ] && [ -S \"${SKEIN_KEEP:-}\" ] || { cat >/dev/null; exit 0; }\n\
        { printf '{\"op\":\"report\",\"id\":\"%s\"}\\n' \"$SKEIN_PANE\"; tr -d '\\n'; echo; } | /usr/bin/nc -U \"$SKEIN_KEEP\" >/dev/null 2>&1\n\
        exit 0\n";
    if std::fs::read_to_string(&hook).ok().as_deref() != Some(script) {
        std::fs::write(&hook, script).map_err(|e| format!("훅을 쓰지 못했어요: {e}"))?;
    }
    let command = format!("/bin/sh {}", quote(&hook.to_string_lossy()));
    let settings = json!({ "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": command, "timeout": 5 }] }] } });
    let file = dir.join("claude-settings.json");
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    if std::fs::read_to_string(&file).ok().as_deref() != Some(text.as_str()) {
        std::fs::write(&file, text).map_err(|e| format!("Claude 설정을 쓰지 못했어요: {e}"))?;
    }
    Ok(file.to_string_lossy().into_owned())
}

#[derive(Deserialize)]
struct SpawnReq {
    kind: String,
    cwd: String,
    #[serde(default)]
    args: Vec<String>,
    /// 직접 추가한 에이전트의 명령 (`Slot.command`)
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    rules: Option<String>,
    /// 이 대화를 이어서 연다 (Claude `--resume`, Codex `resume`)
    #[serde(default)]
    session: Option<String>,
    /// 이 자리 번호로 (깨우기·복구: 열려 있던 탭이 그대로 이어지게). 비어 있어야 한다.
    #[serde(default)]
    id: Option<String>,
    #[serde(default = "default_rows")]
    rows: u16,
    #[serde(default = "default_cols")]
    cols: u16,
    /// 복구: 폴더가 없어졌으면 집 폴더에서 띄운다 (요청으로 오는 것은 폴더가 없으면 거절)
    #[serde(skip)]
    revive: bool,
    /// 복구: 안 읽음이던 자리 (`Record.unseen`)
    #[serde(skip)]
    unseen: bool,
}

/// 자리 번호를 잡는다: 이미 있거나 다른 요청이 띄우는 중이면 거절. 다 띄우면(또는 실패하면) `Reserved`가 놓는다.
struct Reserved(String);

impl Drop for Reserved {
    fn drop(&mut self) {
        keep().reserved.lock_ok().remove(&self.0);
    }
}

fn reserve(want: Option<&str>) -> Result<Reserved, String> {
    let k = keep();
    // 자리 목록 → 잡아 둔 번호 순서로만 잠근다
    let slots = k.slots.lock_ok();
    let mut reserved = k.reserved.lock_ok();
    let taken = |id: &str| slots.iter().any(|p| p.id == id) || reserved.contains(id);
    let id = match want {
        Some(want) => {
            let Some(n) = slot_number(want) else { return Err(format!("자리 번호가 이상해요: {want}")) };
            if taken(want) {
                return Err(format!("{want} 자리가 이미 있어요"));
            }
            let mut next = k.next_slot.lock_ok();
            *next = (*next).max(n);
            want.to_string()
        }
        None => {
            let mut next = k.next_slot.lock_ok();
            loop {
                *next = next.checked_add(1).ok_or("자리 번호를 다 썼어요")?;
                let id = format!("k{next}");
                if !taken(&id) {
                    break id;
                }
            }
        }
    };
    reserved.insert(id.clone());
    Ok(Reserved(id))
}

/// 자리 번호의 숫자: `k` + 0으로 시작하지 않는 숫자, 10억 아래 (k050과 k50이 같이 있거나, 번호가 넘쳐 새 자리를 못 띄우지 않게)
fn slot_number(id: &str) -> Option<u32> {
    id.strip_prefix('k').and_then(|n| n.parse::<u32>().ok()).filter(|n| *n < 1_000_000_000 && id == format!("k{n}"))
}

/// 대화 번호: 영문·숫자·`-`, `-`로 시작하지 않는다 (명령의 옵션으로 읽히지 않게. Claude·Codex 모두 UUID)
fn valid_session(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && !s.starts_with('-') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn default_rows() -> u16 {
    40
}

fn default_cols() -> u16 {
    120
}

fn spawn_slot(req: SpawnReq) -> Result<Arc<Slot>, String> {
    let k = keep();
    // 대화 번호·키퍼 설정을 빼는 건 Claude·Codex만 (다른 에이전트의 `-r` 같은 옵션은 뜻이 다르다)
    let base = if matches!(req.kind.as_str(), "claude" | "codex") { base_args(&req.args) } else { req.args.clone() };
    let command = req.command.as_deref().map(str::trim).filter(|c| !c.is_empty()).map(str::to_string);
    let program = match req.kind.as_str() {
        "shell" | "claude" | "codex" => None,
        kind if !valid_kind(kind) => return Err(format!("에이전트 이름이 이상해요: {kind}")),
        kind => match (&command, crate::agents::find(kind)) {
            (Some(c), _) => Some(c.clone()),
            (None, Some(a)) => Some(a.cmd.to_string()),
            (None, None) => return Err(format!("모르는 에이전트예요: {kind}")),
        },
    };
    if let Some(s) = req.session.as_deref().filter(|s| !valid_session(s)) {
        return Err(format!("대화 번호가 이상해요: {s}"));
    }
    // 폴더: 절대 경로인 폴더만. 없으면 거절한다 (예전에는 말없이 집 폴더에서 띄워서 Claude가 집 폴더를 믿을지 물었다)
    let cwd = if req.cwd.starts_with('/') && std::path::Path::new(&req.cwd).is_dir() {
        req.cwd.clone()
    } else if req.revive {
        eprintln!("{} 폴더가 없어서 집 폴더에서 띄워요", req.cwd);
        std::env::var("HOME").unwrap_or("/".into())
    } else {
        return Err(format!("폴더가 없어요: {}", req.cwd));
    };
    let held = reserve(req.id.as_deref())?;
    let id = held.0.clone();
    let (rows, cols) = clamp_size(req.rows as u64, req.cols as u64);
    let shell = std::env::var("SHELL").ok().filter(|s| s.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
    let mut session = req.session.clone();
    // 자리의 셸에 줄 인자 (홀더가 이대로 띄운다)
    let mut line_args: Vec<String> = Vec::new();
    match req.kind.as_str() {
        "shell" => {
            line_args.push("-l".into());
        }
        kind @ ("claude" | "codex") => {
            let mut args = base.clone();
            match (kind, session.clone()) {
                ("claude", Some(s)) => args.extend(["--resume".to_string(), s]),
                ("claude", None) => {
                    let s = new_session_id();
                    args.extend(["--session-id".to_string(), s.clone()]);
                    session = Some(s);
                }
                // `codex resume <옵션> <대화 번호>`
                (_, Some(s)) => {
                    args.insert(0, "resume".to_string());
                    args.push(s);
                }
                _ => {}
            }
            if kind == "claude" {
                args.extend(["--settings".to_string(), claude_settings()?]);
            }
            let line: Vec<String> = std::iter::once(kind.to_string()).chain(args.iter().map(|a| quote(a))).collect();
            // 에이전트가 끝나면 그 자리에 로그인 셸을 남긴다
            line_args.extend(["-l".into(), "-i".into(), "-c".into(), format!("{}; exec {} -l", line.join(" "), quote(&shell))]);
        }
        // 목록의 다른 에이전트, 직접 추가한 에이전트: 명령은 셸이 그대로 읽는다 (사람이 적은 그대로 `aider --model x`처럼)
        _ => {
            let program = program.as_deref().unwrap_or_default();
            let line: Vec<String> = std::iter::once(program.to_string()).chain(base.iter().map(|a| quote(a))).collect();
            line_args.extend(["-l".into(), "-i".into(), "-c".into(), format!("{}; exec {} -l", line.join(" "), quote(&shell))]);
        }
    }
    let program = std::iter::once(shell.clone()).chain(line_args).collect::<Vec<_>>();
    let hold = start_holder(&id, &cwd, rows, cols, &program)?;
    let (stream, hello) = hold;
    let custom = !matches!(req.kind.as_str(), "shell" | "claude" | "codex") && crate::agents::find(&req.kind).is_none();
    let slot = new_slot(
        id,
        Meta {
            kind: req.kind,
            command: if custom { command } else { None },
            name: req.name.filter(|n| custom && !n.trim().is_empty()),
            rules: req.rules.filter(|r| custom && crate::agents::find(r).is_some()),
            cwd,
            args: base,
            started: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
            session,
        },
        &hello,
        &stream,
    )?;
    {
        let mut st = slot.state.lock_ok();
        st.agent_seen = false;
        st.unseen = req.unseen;
        let meta = slot.meta(&st);
        slot.send(proto::META, &meta)?;
        st.meta_sent = meta;
    }
    slot.send(proto::SUB, &0u64.to_be_bytes())?;
    k.slots.lock_ok().push(slot.clone());
    drop(held);
    let p = slot.clone();
    std::thread::spawn(move || pump(p, stream));
    k.changed();
    record();
    Ok(slot)
}

/// 자리 하나의 홀더를 띄우고 붙는다. 홀더가 셸을 띄우고 PTY를 쥔다. 셸의 환경 변수는 홀더가 받은 그대로다 (기본 환경만, `term::shell_env`).
fn start_holder(id: &str, cwd: &str, rows: u16, cols: u16, program: &[String]) -> Result<(UnixStream, proto::Hello), String> {
    let path = hold_sock(id);
    std::fs::create_dir_all(holders_dir()).map_err(|e| format!("홀더 폴더를 만들지 못했어요: {e}"))?;
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(snap_file(id));
    let mut cmd = Command::new(hold_bin()?);
    cmd.arg("--sock")
        .arg(&path)
        .args(["--rows", &rows.to_string(), "--cols", &cols.to_string(), "--cwd", cwd, "--"])
        .args(program);
    // 셸에는 기본 환경만 (키퍼를 띄운 쪽의 GIT_EDITOR=true·AI_AGENT 같은 값이 사용자 셸에 남지 않게, `term::shell_env`)
    crate::term::clean_env(&mut cmd);
    cmd.current_dir("/")
        .env("TERM", "xterm-256color")
        .env("COLORTERM", "truecolor")
        .env("SKEIN_PANE", id)
        .env("SKEIN_KEEP", sock())
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| format!("홀더를 켜지 못했어요: {e}"))?;
    let until = Instant::now() + Duration::from_secs(5);
    let linked = loop {
        if let Ok(linked) = dial(&path) {
            break linked;
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("홀더가 바로 끝났어요 ({status})"));
        }
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err("홀더가 답하지 않아요".into());
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    // 홀더는 이 키퍼의 자식이다 (키퍼가 먼저 끝나면 1번 launchd가 부모를 맡는다)
    std::thread::spawn(move || child.wait());
    Ok(linked)
}

/// 홀더에 붙은 자리 하나를 만든다 (아직 목록에 넣지 않는다)
fn new_slot(id: String, m: Meta, hello: &proto::Hello, stream: &UnixStream) -> Result<Arc<Slot>, String> {
    let (rows, cols) = clamp_size(hello.rows as u64, hello.cols as u64);
    let vt = vt100::Parser::new_with_callbacks(
        NonZeroU16::new(rows).unwrap(),
        NonZeroU16::new(cols).unwrap(),
        SCROLLBACK,
        Answers { dark: true, ..Default::default() },
    );
    let link = stream.try_clone().map_err(|e| e.to_string())?;
    let _ = link.set_write_timeout(Some(Duration::from_secs(5)));
    let (writer, inbox) = mpsc::sync_channel::<Vec<u8>>(INPUT_QUEUE);
    let slot = Arc::new(Slot {
        id,
        kind: m.kind,
        command: m.command,
        name: m.name,
        rules: m.rules,
        cwd: m.cwd,
        args: m.args,
        started: m.started,
        pid: hello.pid,
        link: Mutex::new(Some(link)),
        writer,
        state: Mutex::new(State {
            vt,
            clients: Vec::new(),
            front: hello.front,
            session: m.session,
            status: "unknown".into(),
            dirty: true,
            agent_seen: hello.front > 0 && hello.front != hello.pid,
            asked: false,
            unseen: false,
            bg: 0,
            last_out: Instant::now(),
            offset: 0,
            quiet_until: 0,
            meta_sent: hello.meta.clone(),
        }),
    });
    // 자리에 쓰는 스레드: 홀더에 INPUT으로 보낸다. 자리가 없어지면(마지막 Arc가 사라지면) 줄이 닫혀 끝난다.
    let weak: Weak<Slot> = Arc::downgrade(&slot);
    std::thread::spawn(move || {
        while let Ok(data) = inbox.recv() {
            let Some(p) = weak.upgrade() else { break };
            let _ = p.send(proto::INPUT, &data);
        }
    });
    Ok(slot)
}

/// 홀더에서 오는 틀을 받는다. 셸이 끝나면(EXIT) 자리를 치운다. 홀더가 사라졌으면(죽었다) 자리를 치우고,
/// 에이전트가 떠 있던 자리면 같은 번호·같은 대화로 다시 띄운다.
fn pump(slot: Arc<Slot>, mut reader: UnixStream) {
    let mut exited = false;
    loop {
        let (kind, data) = match proto::read_frame(&mut reader) {
            Ok(f) => f,
            Err(_) => {
                // 물러나는 키퍼는 자리를 그대로 둔다 (새 키퍼가 이어 받는다)
                if RETIRING.load(Ordering::SeqCst) {
                    return;
                }
                match slot.relink() {
                    Some(r) => {
                        reader = r;
                        continue;
                    }
                    None => break,
                }
            }
        };
        if RETIRING.load(Ordering::SeqCst) {
            return;
        }
        match kind {
            proto::OUTPUT => {
                if let Some((at, bytes)) = proto::split_output(&data) {
                    slot.output(at, bytes);
                }
            }
            proto::FRONT => {
                if let Some(front) = proto::int(&data) {
                    slot.front_moved(front);
                }
            }
            proto::EXIT => {
                exited = true;
                break;
            }
            _ => {}
        }
    }
    // 홀더가 끝났다고 알리지 않고 사라졌으면(죽었다) 맥을 다시 켰을 때처럼 복구한다 (`Record::wanted`: 에이전트는 같은 대화,
    // 셸 자리는 늘). 셸은 홀더와 함께 SIGHUP으로 끝났을 수 있어서, 폴더는 지켜보다(`follow_dirs`) 적어 둔 마지막 폴더로 한다.
    let recorded_cwd = if exited || slot.kind != "shell" {
        None
    } else {
        read_records(false).and_then(|list| list.into_iter().find(|r| r.id == slot.id)).map(|r| r.cwd)
    };
    let k = keep();
    k.slots.lock_ok().retain(|p| p.id != slot.id);
    *slot.link.lock_ok() = None;
    let (revive, clients) = {
        let mut st = slot.state.lock_ok();
        let revive = (!exited).then(|| slot_record(&slot, &st)).map(|mut r| {
            if let Some(cwd) = recorded_cwd.filter(|_| cwd_of(slot.pid).is_none()) {
                r.cwd = cwd;
            }
            r
        });
        (revive, std::mem::take(&mut st.clients))
    };
    for (_, tx) in clients {
        let _ = tx.try_send((EXIT, Vec::new()));
    }
    k.changed();
    let _ = std::fs::remove_file(snap_file(&slot.id));
    // 홀더가 정말 사라졌을 때만 다시 띄운다: 셸이 아직 살아 있으면 홀더도 살아 있을 수 있다 (같은 번호 홀더가 둘이 되지 않게).
    // 홀더가 죽으면 PTY가 닫혀 셸이 SIGHUP을 받고 곧 끝난다.
    let gone = wait_gone(slot.pid, 2);
    if !gone {
        eprintln!("{} 자리의 홀더에 붙지 못했는데 셸({})은 살아 있어서 그대로 둬요", slot.id, slot.pid);
    }
    if let Some(r) = revive.filter(|r| gone && r.wanted()) {
        eprintln!("{} 자리의 홀더가 사라져서 같은 번호로 다시 띄워요", r.id);
        let _ = std::fs::remove_file(hold_sock(&r.id));
        if let Err(e) = spawn_slot(r.into_req()) {
            eprintln!("다시 띄우지 못했어요: {e}");
        }
    }
    record_soon();
}

/// 조금 뒤(3초)에 기록한다. 그 사이 키퍼가 꺼지면(로그아웃, 맥 끄기) 지난 기록이 남는다. 잇달아 불러도 한 번만.
fn record_soon() {
    static PENDING: AtomicBool = AtomicBool::new(false);
    if !PENDING.swap(true, Ordering::SeqCst) {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(3));
            PENDING.store(false, Ordering::SeqCst);
            record();
        });
    }
}

/// 자리를 닫는다: 홀더가 앞 그룹과 셸에 HUP, 남은 것에 TERM·KILL을 보낸다. 홀더와 끊겼으면 셸 그룹에 바로 HUP.
fn kill_slot(slot: &Arc<Slot>) {
    if slot.send(proto::KILL, &[]).is_err() {
        unsafe {
            libc::killpg(slot.pid, libc::SIGHUP);
            libc::killpg(slot.pid, libc::SIGCONT);
        }
    }
}

/// 붙기: 지금 화면을 보내고, 그 뒤로는 나오는 글자를 흘린다. 화면이 보낸 키는 자리에 넣는다.
fn serve_attach(mut reader: BufReader<UnixStream>, slot: Arc<Slot>, rows: u16, cols: u16, dark: bool) {
    let Ok(mut writer) = reader.get_ref().try_clone() else { return };
    // 화면이 30초 동안 하나도 받지 않으면 끊는다 (이 스레드가 영원히 쓰기에 막혀 있지 않게)
    let _ = writer.set_write_timeout(Some(Duration::from_secs(30)));
    let me = keep().next_client();
    let (tx, rx) = mpsc::sync_channel::<Frame>(CLIENT_QUEUE);
    {
        let mut st = slot.state.lock_ok();
        slot.resize(&mut st, rows, cols);
        st.vt.callbacks_mut().dark = dark;
        let first = restore(&mut st.vt);
        let _ = tx.try_send((OUTPUT, first));
        st.clients.push((me, tx));
    }
    std::thread::spawn(move || {
        while let Ok((kind, data)) = rx.recv() {
            if write_frame(&mut writer, kind, &data).is_err() || kind == EXIT {
                break;
            }
        }
        let _ = writer.shutdown(std::net::Shutdown::Both);
    });
    while let Ok((kind, data)) = read_frame(&mut reader) {
        match kind {
            INPUT => {
                let _ = slot.input(&data);
            }
            RESIZE if data.len() == 4 => {
                let rows = u16::from_be_bytes([data[0], data[1]]);
                let cols = u16::from_be_bytes([data[2], data[3]]);
                let mut st = slot.state.lock_ok();
                slot.resize(&mut st, rows, cols);
            }
            _ => {}
        }
    }
    slot.state.lock_ok().clients.retain(|(id, _)| *id != me);
}

fn reply(stream: &mut UnixStream, v: Value) {
    let _ = writeln!(stream, "{v}");
}

fn handle(stream: UnixStream) {
    // 첫 줄은 10초 안에 (연결만 하고 말이 없는 것이 스레드와 파일을 영원히 쥐고 있지 않게)
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let mut reader = BufReader::new(stream);
    let mut raw = Vec::new();
    if reader.by_ref().take(64 << 20).read_until(b'\n', &mut raw).unwrap_or(0) == 0 {
        return;
    }
    let line = String::from_utf8_lossy(&raw).into_owned();
    let _ = reader.get_ref().set_read_timeout(None);
    let Ok(mut out) = reader.get_ref().try_clone() else { return };
    let req: Value = match serde_json::from_str(&line) {
        Ok(v) => v,
        Err(e) => return reply(&mut out, json!({ "error": format!("요청을 읽지 못했어요: {e}") })),
    };
    let k = keep();
    let id = req["id"].as_str().unwrap_or_default();
    let result: Result<Value, String> = match req["op"].as_str().unwrap_or_default() {
        "hello" => Ok(json!({ "version": VERSION, "pid": std::process::id(), "build": my_build() })),
        // 새 판 Skein이 물러나라고 한다: 자리마다 화면 사진을 남기고 홀더와 끊은 뒤 끝난다 (에이전트는 홀더 안에서 그대로)
        "retire" => {
            retire_now();
            reply(&mut out, json!({ "ok": true }));
            let _ = std::fs::remove_file(sock());
            eprintln!("키퍼 {} 물러남 (새 판이 이어 받는다)", std::process::id());
            std::process::exit(0);
        }
        "list" => {
            let slots: Vec<Info> = k.slots.lock_ok().iter().map(|p| p.info()).collect();
            // 옛 이름 `panes`도 같이: 판 4까지의 Skein(시험용 빌드 포함)이 읽는다
            Ok(json!({ "slots": slots, "panes": slots }))
        }
        "spawn" => serde_json::from_value::<SpawnReq>(req.clone())
            .map_err(|e| e.to_string())
            .and_then(spawn_slot)
            .map(|p| json!({ "id": p.id, "session": p.state.lock_ok().session })),
        "write" => k.find(id).and_then(|p| p.input(req["data"].as_str().unwrap_or_default().as_bytes()).map(|_| json!({}))),
        "screen" => k.find(id).map(|p| {
            let st = p.state.lock_ok();
            let s = st.vt.screen();
            let text = if req["ansi"].as_bool() == Some(true) { s.contents_formatted() } else { s.contents() };
            json!({ "text": text })
        }),
        // Skein에서 그 에이전트를 봤다: 끝남 → 쉼
        "seen" => k.find(id).map(|p| {
            if p.mark_seen() {
                k.changed();
            }
            json!({})
        }),
        // Claude 훅: 다음 줄에 훅이 받은 JSON (claude-hook.sh)
        "report" => k.find(id).map(|p| {
            reader.get_ref().set_read_timeout(Some(Duration::from_secs(2))).ok();
            let mut data = String::new();
            let _ = reader.read_line(&mut data);
            let hook: Value = serde_json::from_str(&data).unwrap_or_default();
            let session = hook["session_id"].as_str().filter(|s| valid_session(s));
            if let (Some("SessionStart"), Some(session)) = (hook["hook_event_name"].as_str(), session) {
                let mut st = p.state.lock_ok();
                if st.session.as_deref() != Some(session) {
                    st.session = Some(session.to_string());
                    drop(st);
                    k.changed();
                    record();
                }
            }
            json!({})
        }),
        "kill" => k.find(id).map(|p| {
            kill_slot(&p);
            json!({})
        }),
        "attach" => match k.find(id) {
            Ok(p) => {
                reply(&mut out, json!({ "ok": true }));
                let (rows, cols) = clamp_size(req["rows"].as_u64().unwrap_or(40), req["cols"].as_u64().unwrap_or(120));
                let dark = req["dark"].as_bool().unwrap_or(true);
                return serve_attach(reader, p, rows, cols, dark);
            }
            Err(e) => Err(e),
        },
        "watch" => {
            reply(&mut out, json!({ "ok": true }));
            let me = k.next_client();
            let (tx, rx) = mpsc::sync_channel(1);
            k.watchers.lock_ok().push((me, tx));
            // 연결이 끊기면 바로 뺀다 (예전에는 다음 변화 때 알게 돼서, 아무것도 안 바뀌면 키퍼가 끝나지 않았다)
            std::thread::spawn(move || {
                let mut buf = [0u8; 256];
                while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
                keep().watchers.lock_ok().retain(|(id, _)| *id != me);
            });
            let _ = out.set_write_timeout(Some(Duration::from_secs(30)));
            // 잇달아 바뀌면 한 번만 알린다
            while rx.recv().is_ok() {
                while rx.recv_timeout(Duration::from_millis(50)).is_ok() {}
                if writeln!(out, "changed").is_err() {
                    break;
                }
            }
            keep().watchers.lock_ok().retain(|(id, _)| *id != me);
            return;
        }
        other => Err(format!("모르는 요청이에요: {other}")),
    };
    match result {
        Ok(mut v) => {
            v["ok"] = json!(true);
            reply(&mut out, v);
        }
        Err(e) => reply(&mut out, json!({ "error": e })),
    }
}

/// 물러나기: 자리마다 화면 사진(`Snap`)을 남기고 홀더와 끊는다. 홀더는 그동안 나온 글자를 꼬리에 쌓아 두었다가
/// 새 키퍼에 사진의 위치 뒤부터 준다. 사진을 찍는 동안 그 자리의 잠금을 쥐고 있어서 사진과 위치가 어긋나지 않는다.
fn retire_now() {
    RETIRING.store(true, Ordering::SeqCst);
    let slots: Vec<Arc<Slot>> = keep().slots.lock_ok().clone();
    for p in slots {
        let mut st = p.state.lock_ok();
        let cb = st.vt.callbacks();
        let (title, progress, focus, dark) = (cb.title.clone(), cb.progress.clone(), cb.focus_events, cb.dark);
        let screen = String::from_utf8_lossy(&restore(&mut st.vt)).into_owned();
        let snap = Snap {
            offset: st.offset,
            screen,
            title,
            progress,
            focus,
            dark,
            status: st.status.clone(),
            asked: st.asked,
            unseen: st.unseen,
            agent_seen: st.agent_seen,
        };
        if let Ok(text) = serde_json::to_vec(&snap) {
            let tmp = holders_dir().join(format!("{}.snap.tmp", p.id));
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, snap_file(&p.id));
            }
        }
        if let Some(s) = p.link.lock_ok().take() {
            let _ = s.shutdown(std::net::Shutdown::Both);
        }
        drop(st);
    }
}

/// 키퍼가 떠 있다
pub fn alive() -> bool {
    running().is_some()
}

/// 남은 화면 사진을 꺼낸다 (한 번 쓰면 지운다)
fn take_snap(id: &str) -> Option<Snap> {
    let file = snap_file(id);
    let text = std::fs::read(&file).ok()?;
    let _ = std::fs::remove_file(&file);
    serde_json::from_slice(&text).ok()
}

/// 키퍼가 켜질 때: 살아 있는 홀더마다 붙어서 자리를 다시 세운다 (키퍼가 바뀌었거나 죽었다). 이어 받은 자리 번호를 돌려준다.
/// 자리 정보는 홀더에 맡겨 둔 것(`Meta`)으로, 없으면 복구 기록으로 세운다.
/// 돌려주는 것은 홀더가 살아 있던 자리 번호 전부다 (이어 받지 못했거나 그사이 끝난 자리도): 복구가 그 자리를 또 띄우면
/// 같은 대화의 에이전트가 둘이 된다.
fn adopt(records: &[Record]) -> HashSet<String> {
    let mut adopted = HashSet::new();
    let mut held = HashSet::new();
    let mut socks: Vec<PathBuf> = std::fs::read_dir(holders_dir())
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "sock"))
        .collect();
    socks.sort();
    for path in socks {
        let Some(id) = path.file_stem().and_then(|s| s.to_str()).filter(|s| slot_number(s).is_some()) else { continue };
        let id = id.to_string();
        let snap = take_snap(&id);
        let (stream, hello) = match dial(&path) {
            Ok(x) => x,
            // 죽은 홀더가 남긴 소켓
            Err(_) => {
                let _ = std::fs::remove_file(&path);
                continue;
            }
        };
        held.insert(id.clone());
        if hello.proto != proto::PROTO {
            eprintln!("{id} 자리의 홀더는 말하는 법이 달라서(규약 {}) 이어 받지 못해요", hello.proto);
            continue;
        }
        if hello.exit != proto::RUNNING {
            // 키퍼가 없는 동안 끝난 자리: 종료를 받아 가야 홀더가 끝난다
            take_exit(stream, hello.end);
            continue;
        }
        let meta = serde_json::from_slice::<Meta>(&hello.meta).ok().or_else(|| {
            records.iter().find(|r| r.id == id).map(|r| Meta {
                kind: r.kind.clone(),
                cwd: r.cwd.clone(),
                args: r.args.clone(),
                started: 0,
                command: r.command.clone(),
                name: r.name.clone(),
                rules: r.rules.clone(),
                session: r.session.clone(),
            })
        });
        let meta = meta.unwrap_or_else(|| Meta {
            kind: "shell".into(),
            cwd: std::env::var("HOME").unwrap_or("/".into()),
            ..Default::default()
        });
        let unseen = records.iter().any(|r| r.id == id && r.unseen);
        match adopt_one(id.clone(), meta, &hello, stream, snap, unseen) {
            Ok(()) => {
                adopted.insert(id);
            }
            Err(e) => eprintln!("{id} 자리의 홀더를 이어 받지 못했어요: {e}"),
        }
    }
    if !adopted.is_empty() {
        eprintln!("살아 있는 홀더 {}개를 이어 받았어요", adopted.len());
    }
    // 홀더가 없는 화면 사진은 버린다
    for e in std::fs::read_dir(holders_dir()).into_iter().flatten().flatten() {
        if e.path().extension().is_some_and(|x| x == "snap") {
            let _ = std::fs::remove_file(e.path());
        }
    }
    held
}

/// 끝난 자리의 홀더에서 종료를 받아 간다 (그래야 홀더도 끝난다)
fn take_exit(mut stream: UnixStream, end: u64) {
    let _ = proto::write_frame(&mut stream, proto::SUB, &end.to_be_bytes());
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    while let Ok((kind, _)) = proto::read_frame(&mut stream) {
        if kind == proto::EXIT {
            break;
        }
    }
}

/// 홀더 하나를 이어 받는다. 사진이 있으면(물러난 키퍼) 사진을 불러오고 그 뒤만 받는다. 없으면(키퍼가 죽었다)
/// 꼬리 전체를 다시 읽고 자리 크기를 한 번 흔들어 프로그램이 화면을 새로 그리게 한다 (꼬리보다 앞에 정한 화면 상태를 맞추려고).
/// 지금까지 나온 것을 다 읽은 뒤에 목록에 넣는다 (그 사이 붙는 화면이 반쯤 그린 화면을 받지 않게).
fn adopt_one(
    id: String,
    meta: Meta,
    hello: &proto::Hello,
    stream: UnixStream,
    snap: Option<Snap>,
    unseen: bool,
) -> Result<(), String> {
    let slot = new_slot(id, meta, hello, &stream)?;
    let fresh = {
        let mut st = slot.state.lock_ok();
        match snap.filter(|s| s.offset >= hello.start && s.offset <= hello.end) {
            Some(s) => {
                st.vt.process(s.screen.as_bytes());
                let cb = st.vt.callbacks_mut();
                cb.replies.clear();
                cb.title = s.title;
                cb.progress = s.progress;
                cb.focus_events = s.focus;
                cb.dark = s.dark;
                st.status = s.status;
                st.asked = s.asked;
                st.unseen = s.unseen || st.status == "done";
                st.agent_seen = s.agent_seen;
                st.offset = s.offset;
                false
            }
            None => {
                // 지난 키퍼가 이미 답한 물음에는 다시 답하지 않는다
                st.offset = hello.start;
                st.quiet_until = hello.end;
                // 키퍼가 죽었다: 상태는 화면으로 다시 매기고, 안 읽음만 복구 기록에서
                st.unseen = unseen;
                true
            }
        }
    };
    let from = slot.state.lock_ok().offset;
    slot.send(proto::SUB, &from.to_be_bytes())?;
    let mut reader = stream;
    reader.set_read_timeout(Some(Duration::from_secs(5))).ok();
    while slot.state.lock_ok().offset < hello.end {
        let (kind, data) = proto::read_frame(&mut reader).map_err(|e| format!("꼬리를 받지 못했어요: {e}"))?;
        match kind {
            proto::OUTPUT => {
                if let Some((at, bytes)) = proto::split_output(&data) {
                    slot.output(at, bytes);
                }
            }
            // 기록(record)은 다 이어 받은 뒤에 한다
            proto::FRONT => {
                if let Some(front) = proto::int(&data) {
                    slot.state.lock_ok().front = front;
                }
            }
            proto::EXIT => return Err("이어 받는 사이에 자리가 끝났어요".into()),
            _ => {}
        }
    }
    reader.set_read_timeout(None).ok();
    {
        let mut st = slot.state.lock_ok();
        st.vt.callbacks_mut().title_changed = false;
        st.dirty = true;
        // 지난 키퍼 때 끝난 프로그램이 남긴 마우스 알림 (이 고침 전 키퍼에서 넘어온 자리도)
        slot.clear_leftovers(&mut st);
        if fresh && slot.kind != "shell" {
            let (rows, cols) = st.vt.screen().size();
            drop(st);
            for c in [cols.get().saturating_sub(1).max(10), cols.get()] {
                let mut size = rows.get().to_be_bytes().to_vec();
                size.extend_from_slice(&c.to_be_bytes());
                let _ = slot.send(proto::RESIZE, &size);
            }
        }
    }
    let k = keep();
    if let Some(n) = slot_number(&slot.id) {
        let mut next = k.next_slot.lock_ok();
        *next = (*next).max(n);
    }
    k.slots.lock_ok().push(slot.clone());
    std::thread::spawn(move || pump(slot, reader));
    Ok(())
}

/// `skein keep`: 키퍼로 돈다. 이미 하나 떠 있으면 바로 끝난다.
pub fn serve() {
    let dir = dir();
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("키퍼 폴더를 만들지 못했어요: {e}");
        return;
    }
    // 하나만 뜨게: 잠금 파일을 쥐고 있는 동안만 소켓을 연다
    let Ok(lock) = File::options().create(true).truncate(false).write(true).open(dir.join("keep.lock")) else { return };
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return;
    }
    // 열 수 있는 파일 수를 늘린다 (launchd 기본 256: 자리 하나에 3~4개, 연결마다 하나)
    unsafe {
        let mut lim: libc::rlimit = std::mem::zeroed();
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) == 0 && lim.rlim_cur < 10240 {
            lim.rlim_cur = lim.rlim_max.min(10240);
            libc::setrlimit(libc::RLIMIT_NOFILE, &lim);
        }
    }
    let path = sock();
    let listener = match listen() {
        Ok(l) => l,
        Err(e) => {
            eprintln!("소켓을 열지 못했어요: {e}");
            return;
        }
    };
    eprintln!("키퍼 {} 시작 (판 {VERSION}): {}", std::process::id(), path.display());
    my_build();
    if let Err(e) = hold_bin() {
        eprintln!("{e}");
    }
    // 누가 키퍼 폴더나 소켓을 지우면 다시 만든다 (그대로면 자리는 살아 있는데 아무도 닿지 못하고, 새 키퍼도 잠금 때문에 못 뜬다)
    std::thread::spawn(|| {
        let mut locks = Vec::new();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            if std::fs::symlink_metadata(self::dir().join("keep.lock")).is_err() {
                // 잠금 파일도 없어졌으면 새로 쥔다 (다른 키퍼가 새 잠금 파일로 뜨지 않게)
                let _ = std::fs::create_dir_all(self::dir());
                if let Ok(f) = File::options().create(true).truncate(false).write(true).open(self::dir().join("keep.lock")) {
                    unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
                    locks.push(f);
                }
            }
            if std::fs::symlink_metadata(sock()).is_err() {
                match listen() {
                    Ok(l) => {
                        eprintln!("소켓이 없어져서 다시 열었어요");
                        std::thread::spawn(move || accept(l));
                    }
                    Err(e) => eprintln!("소켓을 다시 열지 못했어요: {e}"),
                }
            }
        }
    });
    // 화면이 바뀐 자리의 상태를 다시 매긴다. 셸 자리의 폴더가 바뀌면 (2초마다 본다) 복구 기록을 고친다.
    std::thread::spawn(|| {
        let mut dirs = HashMap::new();
        for tick in 0u64.. {
            std::thread::sleep(DETECT_EVERY);
            if tick % 8 == 7 {
                follow_dirs(&mut dirs);
            }
            let k = keep();
            let slots: Vec<Arc<Slot>> = k.slots.lock_ok().clone();
            let mut any = false;
            for p in &slots {
                if p.detect() {
                    any = true;
                    // Codex는 한 차례가 끝날 때마다 대화 기록 파일로 대화 번호를 맞춘다 (`/new`로 새 대화를 열어도 따라간다)
                    if p.kind == "codex" && matches!(p.state.lock_ok().status.as_str(), "done" | "idle") {
                        p.find_codex_session(&slots);
                    }
                }
            }
            if any {
                k.changed();
            }
        }
    });
    // 할 일이 없으면 스스로 끝난다
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        let k = keep();
        let idle = k.slots.lock_ok().is_empty() && k.watchers.lock_ok().is_empty();
        let mut at = k.busy_at.lock_ok();
        if !idle {
            *at = None;
        } else if at.get_or_insert_with(Instant::now).elapsed() >= IDLE_EXIT {
            eprintln!("키퍼 {} 끝 (할 일이 없어요)", std::process::id());
            let _ = std::fs::remove_file(sock());
            drop(lock);
            std::process::exit(0);
        }
    });
    let records = read_records(true);
    let held = adopt(records.as_deref().unwrap_or_default());
    revive(records, &held);
    accept(listener);
}

/// 소켓을 연다 (나만 쓸 수 있게)
fn listen() -> std::io::Result<UnixListener> {
    let path = sock();
    std::fs::create_dir_all(dir())?;
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path)?;
    unsafe {
        let c = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap_or_default();
        libc::chmod(c.as_ptr(), 0o600);
    }
    Ok(listener)
}

fn accept(listener: UnixListener) {
    for stream in listener.incoming().flatten() {
        std::thread::spawn(move || handle(stream));
    }
}

// ── Skein 쪽 ──

fn connect() -> Result<UnixStream, String> {
    UnixStream::connect(sock()).map_err(|e| format!("키퍼에 연결하지 못했어요: {e}"))
}

fn request(req: Value, wait: Duration) -> Result<Value, String> {
    let mut stream = connect()?;
    stream.set_read_timeout(Some(wait)).ok();
    writeln!(stream, "{req}").map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).map_err(|e| e.to_string())?;
    let reply: Value = serde_json::from_str(&line).map_err(|e| format!("키퍼 답을 읽지 못했어요: {e}"))?;
    match reply.get("error") {
        Some(e) => Err(e.as_str().map(str::to_string).unwrap_or_else(|| e.to_string())),
        None => Ok(reply),
    }
}

/// 키퍼로 띄울 실행 파일. 시험은 `GGL_KEEP_BIN`으로 진짜 앱 실행 파일을 준다 (시험 실행 파일 대신).
fn bin() -> Result<PathBuf, String> {
    if let Some(b) = std::env::var_os("GGL_KEEP_BIN") {
        return Ok(PathBuf::from(b));
    }
    std::env::current_exe().map_err(|e| e.to_string())
}

/// 떠 있는 키퍼
#[derive(Debug)]
struct Running {
    version: u32,
    pid: i32,
    /// 키퍼 실행 파일을 만든 때 (판 4부터 알려 준다)
    build: u64,
}

fn running() -> Option<Running> {
    let v = request(json!({ "op": "hello" }), Duration::from_secs(2)).ok()?;
    Some(Running {
        version: v["version"].as_u64().unwrap_or(0) as u32,
        pid: v["pid"].as_i64().unwrap_or(0) as i32,
        build: v["build"].as_u64().unwrap_or(0),
    })
}

/// 떠 있는 키퍼를 자리까지 모두 끈다. 판 4부터는 키퍼만 끄면 자리(홀더)가 남으니 자리를 먼저 닫는다.
/// 브리지 시험(`skein bridge-test`)이 따로 띄운 키퍼를 끌 때만 쓴다.
pub fn quit() {
    let Some(k) = running().filter(|k| k.pid > 0) else { return };
    let ids: Vec<String> = list().unwrap_or_default().into_iter().map(|p| p.id).collect();
    for id in &ids {
        let _ = kill(id);
    }
    let until = Instant::now() + Duration::from_secs(5);
    while !ids.is_empty() && list().is_ok_and(|l| !l.is_empty()) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(100));
    }
    unsafe { libc::kill(k.pid, libc::SIGTERM) };
}

/// 그 프로세스가 끝날 때까지 (`secs`초까지) 기다린다
fn wait_gone(pid: i32, secs: u64) -> bool {
    let until = Instant::now() + Duration::from_secs(secs);
    while unsafe { libc::kill(pid, 0) } == 0 {
        if Instant::now() > until {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    true
}

/// 떠 있는 키퍼를 새 판으로 바꿔야 하나. 판 4부터는 키퍼를 바꿔도 에이전트가 안 꺼지니 판이 오르거나 실행 파일이 새것이면 바꾼다.
/// 새것일 때만 바꾼다: 예전 빌드의 Skein(시험용 빌드 등)이 새 키퍼를 예전 것으로 되돌리지 않게.
fn needs_swap(k: &Running) -> bool {
    k.version < VERSION || (k.version >= HOLDERS && bin().map(|b| built_at(&b)).unwrap_or(0) > k.build)
}

/// 예전 판 키퍼를 내린다. 판 4부터는 물러나라고 해서(`retire`) 자리는 홀더에 남기고 키퍼만 끝낸다.
/// 판 3까지는 PTY를 키퍼가 쥐고 있어서 끄면 안의 에이전트가 같이 꺼진다: 도는 에이전트가 있으면 그대로 두고 false.
fn retire(k: &Running) -> Result<bool, String> {
    if k.pid <= 0 {
        return Ok(false);
    }
    if k.version >= HOLDERS {
        request(json!({ "op": "retire" }), Duration::from_secs(10))?;
        if !wait_gone(k.pid, 5) {
            return Err("예전 키퍼가 물러나지 않아요".into());
        }
        return Ok(true);
    }
    if list()?.iter().any(|p| p.busy) {
        return Ok(false);
    }
    unsafe { libc::kill(k.pid, libc::SIGTERM) };
    let until = Instant::now() + Duration::from_secs(3);
    while running().is_some() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(true)
}

/// 키퍼가 떠 있게 한다. 없으면 띄우고 말을 받을 때까지 기다린다. 예전 판이면 새 판으로 바꾼다 (`needs_swap`, `retire`).
pub fn ensure() -> Result<(), String> {
    // 같은 Skein 안에서 둘이 한꺼번에 띄우거나 바꾸지 않게 (키퍼도 잠금 파일로 하나만 뜬다)
    static STARTING: Mutex<()> = Mutex::new(());
    if let Some(k) = running() {
        if !needs_swap(&k) {
            return Ok(());
        }
        let _once = STARTING.lock_ok();
        // 기다리는 사이 다른 스레드가 이미 바꿨을 수 있다
        match running() {
            Some(k) if needs_swap(&k) => {
                if !retire(&k)? {
                    return Ok(());
                }
            }
            Some(_) => return Ok(()),
            None => {}
        }
        return start();
    }
    let _once = STARTING.lock_ok();
    if running().is_some() {
        return Ok(());
    }
    start()
}

/// 키퍼를 띄운다 (`skein keep`, 새 세션이라 Skein이 끝나도 남는다)
fn start() -> Result<(), String> {
    let dir = dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let log = File::options().create(true).append(true).open(dir.join("keep.log")).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(bin()?);
    cmd.arg("keep").current_dir("/").stdin(Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log);
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(|n| foreign_env(n) && n != "GGL_KEEP_DIR" && n != "GGL_HOLD_BIN") {
            cmd.env_remove(name);
        }
    }
    // 새 세션: Skein이 끝나도 같이 끝나지 않는다
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().map_err(|e| format!("키퍼를 띄우지 못했어요: {e}"))?;
    std::thread::spawn(move || child.wait());
    let until = Instant::now() + Duration::from_secs(10);
    while Instant::now() < until {
        if request(json!({ "op": "hello" }), Duration::from_secs(1)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Err("키퍼가 답하지 않아요".into())
}

/// Skein을 켤 때: 키퍼가 없는데 지난 키퍼가 남긴 에이전트·셸 자리 기록이 있거나 홀더가 살아 있으면
/// (맥을 다시 켰거나 키퍼가 죽었다) 키퍼를 띄운다. 새 키퍼가 뜨면서 홀더를 이어 받고 나머지는 복구한다.
pub fn revive_if_needed() -> Result<bool, String> {
    if let Some(k) = running() {
        // 판 4부터는 바꿔도 에이전트가 안 꺼지니, 새로 깐 Skein이 켜지면 키퍼도 바로 새 빌드로 바꾼다
        if k.version >= HOLDERS && needs_swap(&k) {
            ensure()?;
        }
        return Ok(false);
    }
    let holders = std::fs::read_dir(holders_dir())
        .into_iter()
        .flatten()
        .flatten()
        .any(|e| e.path().extension().is_some_and(|x| x == "sock"));
    let list = read_records(false).unwrap_or_default();
    if !holders && !list.iter().any(Record::wanted) {
        return Ok(false);
    }
    ensure().map(|_| true)
}

/// 떠 있는 자리들. 키퍼가 없으면 빈 목록 (띄우지 않는다).
pub fn list() -> Result<Vec<Info>, String> {
    let v = request(json!({ "op": "list" }), Duration::from_secs(3))?;
    // 2026-12-10 이름을 바꾸기 전의 키퍼는 `panes`로만 답한다
    let slots = if v["slots"].is_null() { &v["panes"] } else { &v["slots"] };
    serde_json::from_value(slots.clone()).map_err(|e| e.to_string())
}

/// 새 자리에서 에이전트(claude, codex)나 셸(shell)을 띄우고 자리 id를 돌려준다
pub fn spawn(kind: &str, cwd: &str, args: &[String]) -> Result<String, String> {
    spawn_with(kind, cwd, args, None, None)
}

/// 목록의 다른 에이전트(Copilot, Gemini …)나 직접 추가한 에이전트를 띄운다. `command`·`name`·`rules`는 직접 추가한 것만 쓴다.
/// 판 3부터 된다: 예전 판 키퍼는 Claude·Codex·셸만 안다.
pub fn spawn_agent(kind: &str, cwd: &str, args: &[String], command: Option<&str>, name: Option<&str>, rules: Option<&str>) -> Result<String, String> {
    ensure()?;
    if !matches!(kind, "claude" | "codex" | "shell") && running().is_none_or(|k| k.version < 3) {
        return Err("키퍼가 예전 판이라 Claude·Codex만 띄울 수 있어요. 키퍼가 새로 켜지면(맥을 다시 켜거나 키퍼의 자리가 모두 끝나면) 돼요".into());
    }
    let req = json!({ "op": "spawn", "kind": kind, "cwd": cwd, "args": args, "command": command, "name": name, "rules": rules });
    let v = request(req, Duration::from_secs(10))?;
    v["id"].as_str().map(str::to_string).ok_or_else(|| "키퍼가 자리 id를 주지 않았어요".into())
}

/// 같은 대화·같은 자리 번호로 띄울 수 있는 키퍼(판 2부터)가 떠 있게 한다. 예전 판에 에이전트가 돌고 있으면 에러:
/// 예전 판은 대화 번호를 몰라서 새 대화로 열어 버린다.
pub fn ensure_resumable() -> Result<(), String> {
    ensure()?;
    match running() {
        Some(k) if k.version >= 2 => Ok(()),
        _ => Err("키퍼가 예전 판이라 같은 대화로 이어서 열 수 없어요. Skein에 띄운 에이전트가 모두 끝나면 새 판으로 바뀌어요".into()),
    }
}

/// `session`이면 그 대화를 이어서, `id`면 그 자리 번호로 (깨우기)
pub fn spawn_with(kind: &str, cwd: &str, args: &[String], session: Option<&str>, id: Option<&str>) -> Result<String, String> {
    if session.is_some() || id.is_some() {
        ensure_resumable()?;
    } else {
        ensure()?;
    }
    let req = json!({ "op": "spawn", "kind": kind, "cwd": cwd, "args": args, "session": session, "id": id });
    let v = request(req, Duration::from_secs(10))?;
    v["id"].as_str().map(str::to_string).ok_or_else(|| "키퍼가 자리 id를 주지 않았어요".into())
}

/// 자리에 글자나 키를 넣는다 (Ctrl+C = "\u{3}"). 퇴근·깨우기를 키퍼 자리로 옮길 때 쓴다.
#[cfg_attr(not(test), allow(dead_code))]
pub fn write(id: &str, data: &str) -> Result<(), String> {
    request(json!({ "op": "write", "id": id, "data": data }), Duration::from_secs(3)).map(|_| ())
}

/// 지금 보이는 화면. `ansi`면 색과 굵기 같은 글자 모양 코드도 남긴다. 퇴근(입력칸에 쓰던 글 보기)을 옮길 때 쓴다.
#[cfg_attr(not(test), allow(dead_code))]
pub fn screen(id: &str, ansi: bool) -> Result<String, String> {
    let v = request(json!({ "op": "screen", "id": id, "ansi": ansi }), Duration::from_secs(3))?;
    Ok(v["text"].as_str().unwrap_or_default().to_string())
}

/// Skein에서 그 에이전트를 봤다 (끝남 → 쉼)
pub fn seen(id: &str) -> Result<(), String> {
    request(json!({ "op": "seen", "id": id }), Duration::from_secs(3)).map(|_| ())
}

/// 자리를 닫는다 (셸과 에이전트에 SIGHUP)
pub fn kill(id: &str) -> Result<(), String> {
    request(json!({ "op": "kill", "id": id }), Duration::from_secs(3)).map(|_| ())
}

/// 자리가 생기거나 끝나거나 제목·앞 프로그램이 바뀔 때마다 `changed`를 부른다. 연결이 끊기면 돌아온다.
pub fn watch(changed: &dyn Fn()) -> Result<(), String> {
    let mut stream = connect()?;
    writeln!(stream, "{}", json!({ "op": "watch" })).map_err(|e| e.to_string())?;
    for line in BufReader::new(stream).lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line == "changed" {
            changed();
        }
    }
    Err("키퍼 지켜보기가 끊겼어요".into())
}

/// 붙은 연결. 보내는 쪽만 들고, 받는 쪽은 `attach`가 넘긴 콜백이 받는다.
/// 키퍼가 바뀌거나 죽어서 끊기면 (자리는 홀더에 살아 있다) 저절로 다시 붙는다. 그동안 친 것은 버린다.
pub struct Attached {
    link: Arc<Link>,
}

struct Link {
    stream: Mutex<UnixStream>,
    /// 다시 붙을 때 보낼 크기
    size: Mutex<(u16, u16)>,
    /// 사람이 뗐다 (다시 붙지 않는다)
    closed: AtomicBool,
}

impl Attached {
    pub fn input(&mut self, data: &[u8]) -> Result<(), String> {
        write_frame(&mut *self.link.stream.lock_ok(), INPUT, data).map_err(|e| e.to_string())
    }

    pub fn resize(&mut self, rows: u16, cols: u16) {
        *self.link.size.lock_ok() = (rows, cols);
        let mut data = rows.to_be_bytes().to_vec();
        data.extend_from_slice(&cols.to_be_bytes());
        let _ = write_frame(&mut *self.link.stream.lock_ok(), RESIZE, &data);
    }

    pub fn close(&self) {
        self.link.closed.store(true, Ordering::SeqCst);
        let _ = self.link.stream.lock_ok().shutdown(std::net::Shutdown::Both);
    }
}

/// 키퍼에 붙기 요청을 보내고 답을 받는다
fn open_attach(id: &str, rows: u16, cols: u16, dark: bool) -> Result<(UnixStream, BufReader<UnixStream>), String> {
    let mut stream = connect()?;
    writeln!(stream, "{}", json!({ "op": "attach", "id": id, "rows": rows, "cols": cols, "dark": dark }))
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    let reply: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
    if let Some(e) = reply.get("error") {
        return Err(e.as_str().map(str::to_string).unwrap_or_else(|| e.to_string()));
    }
    Ok((stream, reader))
}

/// 자리에 붙는다. 나오는 글자(처음엔 지금 화면)는 `output`으로, 자리가 끝나거나 다시 붙지 못하면 `ended`를 한 번 부른다.
pub fn attach(
    id: &str,
    rows: u16,
    cols: u16,
    dark: bool,
    output: impl Fn(Vec<u8>) + Send + 'static,
    ended: impl FnOnce() + Send + 'static,
) -> Result<Attached, String> {
    let (stream, mut reader) = open_attach(id, rows, cols, dark)?;
    let link = Arc::new(Link { stream: Mutex::new(stream), size: Mutex::new((rows, cols)), closed: AtomicBool::new(false) });
    let id = id.to_string();
    let l = link.clone();
    std::thread::spawn(move || {
        'read: loop {
            while let Ok((kind, data)) = read_frame(&mut reader) {
                match kind {
                    OUTPUT => output(data),
                    EXIT => break 'read,
                    _ => {}
                }
            }
            // 자리가 끝난 게 아니라 연결이 끊겼다: 키퍼가 바뀌는 중이거나 죽었다. 새 키퍼가 뜨면 다시 붙는다
            // (새 키퍼는 Skein의 지켜보기가 `revive_if_needed`로 띄운다). 다시 붙으면 키퍼가 지금 화면부터 다시 보낸다.
            let until = Instant::now() + Duration::from_secs(20);
            loop {
                if l.closed.load(Ordering::SeqCst) || Instant::now() > until {
                    break 'read;
                }
                std::thread::sleep(Duration::from_millis(200));
                let (rows, cols) = *l.size.lock_ok();
                match open_attach(&id, rows, cols, dark) {
                    Ok((s, r)) => {
                        if l.closed.load(Ordering::SeqCst) {
                            let _ = s.shutdown(std::net::Shutdown::Both);
                            break 'read;
                        }
                        *l.stream.lock_ok() = s;
                        reader = r;
                        continue 'read;
                    }
                    // 새 키퍼가 떴는데 그 자리가 없다 (그동안 끝났다)
                    // 판 4까지의 키퍼는 "창이 없어요"라고 답한다
                    Err(e) if e.ends_with("자리가 없어요") || e.ends_with("창이 없어요") => break 'read,
                    Err(_) => {}
                }
            }
        }
        ended();
    });
    Ok(Attached { link })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_keep_ids_from_herdr_panes() {
        assert!(is_keep("k1"));
        assert!(is_keep("k42"));
        assert!(!is_keep("k"));
        assert!(!is_keep("w1:p3"));
        assert!(!is_keep("kx"));
    }

    /// 맨 아랫줄 맨 끝 칸의 ❤️(U+2764 U+FE0F)를 덮어쓰면 vt100 0.18.1이 panic했다 (vendor/vt100에서 고침)
    #[test]
    fn survives_a_wide_emoji_in_the_last_cell() {
        let mut vt = vt100::Parser::new(NonZeroU16::new(24).unwrap(), NonZeroU16::new(80).unwrap(), 0);
        vt.process(b"\x1b[24;80H\xe2\x9d\xa4\xef\xb8\x8f\x1b[A\x1b[80Gx");
        vt.process(b"\x1b[24;79H\xe2\x9d\xa4\xef\xb8\x8f\xe2\x9d\xa4\xef\xb8\x8f\x1b[2A\x1b[78Gab");
        assert!(vt.screen().contents().contains('x'));
    }

    #[test]
    fn ignores_spinners_in_titles() {
        assert_eq!(title_key("⠋ 테스트 고치기 | skein"), title_key("⠙ 테스트 고치기 | skein"));
        assert_eq!(title_key("◐ Kiro: 일하는 중"), title_key("◓ Kiro: 일하는 중"));
        assert_eq!(title_key("/ kiro: x"), title_key("| kiro: x"));
        assert_eq!(title_key("⏳\u{FE0F} hermes"), title_key("hermes"));
        assert_eq!(title_key("✳ 대화 제목"), title_key("◐ 대화 제목"));
        assert_ne!(title_key("⠋ 테스트 고치기"), title_key("⠋ 빌드 고치기"));
        assert_ne!(title_key("Claude Code"), title_key("대화 제목"));
        assert_eq!(title_key("a - b"), "a b");
    }

    /// 망나니 요청 (2026-12-09 시험): 이상한 자리 번호·대화 번호·크기
    #[test]
    fn refuses_odd_requests() {
        assert_eq!(slot_number("k50"), Some(50));
        assert_eq!(slot_number("k0"), Some(0));
        for bad in ["k050", "k", "kx", "w1:p2", "k4294967295", "k99999999999", "k-1", "k+1"] {
            assert_eq!(slot_number(bad), None, "{bad}");
        }
        assert!(valid_session("fce799e2-c659-4c06-8585-421b50f86aa8"));
        for bad in ["", "--dangerously-skip-permissions", "-x", "a b", "a;rm", &"a".repeat(81)] {
            assert!(!valid_session(bad), "{bad}");
        }
        assert_eq!(clamp_size(0, 0), (2, 10));
        assert_eq!(clamp_size(65535, 65535), (MAX_ROWS, MAX_COLS));
        assert_eq!(clamp_size(u64::MAX, 80), (MAX_ROWS, 80));
    }

    /// 판 2 키퍼가 남긴 기록(`shell` 없음)의 셸 자리도 복구한다
    #[test]
    fn revives_shells_from_old_records() {
        let old: Record =
            serde_json::from_str(r#"{"id":"k18","kind":"shell","cwd":"/tmp","args":[],"session":null,"agent":false}"#).unwrap();
        assert!(old.wanted());
        let gone: Record =
            serde_json::from_str(r#"{"id":"k2","kind":"claude","cwd":"/tmp","args":[],"session":"x","agent":false}"#).unwrap();
        assert!(!gone.wanted());
    }

    #[test]
    fn quotes_for_the_shell() {
        assert_eq!(quote("--dangerously-skip-permissions"), "--dangerously-skip-permissions");
        assert_eq!(quote("--model=opus"), "--model=opus");
        assert_eq!(quote("한글 이름"), "'한글 이름'");
        assert_eq!(quote("it's"), r"'it'\''s'");
        assert_eq!(quote(""), "''");
    }

    #[test]
    fn makes_v4_session_ids() {
        let s = new_session_id();
        assert_eq!(s.len(), 36);
        assert_eq!(&s[14..15], "4");
        assert!(matches!(&s[19..20], "8" | "9" | "a" | "b"), "{s}");
        assert_ne!(s, new_session_id());
    }

    /// 시험용 키퍼: 따로 둔 폴더에서 띄운다. 끝나면 `stop`으로 끈다.
    fn test_keep(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("skein-keep-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        crate::term::private_history();
        std::env::set_var("GGL_KEEP_DIR", &dir);
        assert!(std::env::var_os("GGL_KEEP_BIN").is_some(), "GGL_KEEP_BIN=<target/debug/skein>을 주세요");
        ensure().expect("키퍼를 띄워요");
        dir
    }

    /// 시험용 키퍼를 자리(홀더)까지 끈다 (판 4부터는 키퍼만 끄면 홀더 안의 셸이 남는다)
    fn stop() {
        quit();
    }

    type Seen = Arc<Mutex<Vec<u8>>>;

    fn attach_and_collect(id: &str, rows: u16, cols: u16) -> (Attached, Seen) {
        let seen: Seen = Arc::default();
        let sink = seen.clone();
        let a = attach(id, rows, cols, true, move |d| sink.lock_ok().extend_from_slice(&d), || {}).expect("붙어요");
        (a, seen)
    }

    fn wait_for(seen: &Seen, text: &str, secs: u64) -> bool {
        let until = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < until {
            if String::from_utf8_lossy(&seen.lock_ok()).contains(text) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        false
    }

    /// 보낸 글자를 화면 해석기에 넣어 본 화면
    fn screen_of(bytes: &[u8], rows: u16, cols: u16) -> String {
        let mut vt = vt100::Parser::new(NonZeroU16::new(rows).unwrap(), NonZeroU16::new(cols).unwrap(), 0);
        vt.process(bytes);
        vt.screen().contents()
    }

    /// 진짜 키퍼에 셸 자리를 띄우고, 붙어서 친 것이 떨어진 동안 친 것과 함께 다시 붙었을 때 그대로 보이는지:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test keeps_a_shell_between_attaches -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn keeps_a_shell_between_attaches() {
        test_keep("shell");
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        let (mut a, seen) = attach_and_collect(&id, 24, 80);
        std::thread::sleep(Duration::from_millis(1500));
        a.input(b"echo keep-$((40+2))\r").unwrap();
        assert!(wait_for(&seen, "keep-42", 5), "셸이 답하지 않아요: {:?}", String::from_utf8_lossy(&seen.lock_ok()));
        a.close();
        // 아무도 붙지 않은 동안에도 셸은 돈다
        write(&id, "echo away-$((1+1))\r").unwrap();
        std::thread::sleep(Duration::from_millis(800));
        let (b, again) = attach_and_collect(&id, 24, 80);
        assert!(wait_for(&again, "away-2", 3), "다시 붙은 화면에 떨어진 동안 친 것이 없어요");
        let shown = screen_of(&again.lock_ok(), 24, 80);
        println!("다시 붙은 화면:\n{shown}");
        assert!(shown.contains("keep-42") && shown.contains("away-2"));
        assert!(screen(&id, false).unwrap().contains("away-2"));
        let info = list().unwrap().into_iter().find(|p| p.id == id).expect("목록에 있어요");
        assert!(!info.busy, "셸만 떠 있어요");
        b.close();
        kill(&id).unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        while list().unwrap().iter().any(|p| p.id == id) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(!list().unwrap().iter().any(|p| p.id == id), "닫은 자리가 남았어요");
        stop();
    }

    /// 마우스 추적을 켠 프로그램이 죽어 셸로 돌아오면 키퍼가 끄는지 (2026-12-17 Claude가 segmentation fault로 죽은 뒤 셸에서
    /// 마우스를 움직이면 `35;43;28M…`이 들어갔다). 프로그램이 앞에 있는 동안은 그대로 두는지, 다시 붙은 화면도 꺼진 채인지:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test clears_mouse_left_by_a_dead_program -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn clears_mouse_left_by_a_dead_program() {
        use vt100::MouseProtocolMode as M;
        fn modes(bytes: &[u8]) -> (M, bool) {
            let mut vt = vt100::Parser::new(NonZeroU16::new(24).unwrap(), NonZeroU16::new(80).unwrap(), 0);
            vt.process(bytes);
            (vt.screen().mouse_protocol_mode(), vt.screen().hide_cursor())
        }
        fn last(bytes: &[u8], what: &[u8]) -> Option<usize> {
            bytes.windows(what.len()).rposition(|w| w == what)
        }
        test_keep("mouse");
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        let (mut a, seen) = attach_and_collect(&id, 24, 80);
        // 셸이 다 뜬 뒤에 친다 (그 전에 친 줄은 셸 설정을 읽는 동안 화면에 찍히기만 한다)
        a.input(b"echo ready-$((1+1))\r").unwrap();
        assert!(wait_for(&seen, "ready-2", 20), "셸이 안 떠요");
        // 마우스(1003 · 1006) · 포커스(1004)를 켜고 커서를 숨긴 채 SIGSEGV로 죽는 프로그램 (셸과 다른 프로세스 그룹)
        a.input(
            b"/bin/sh -c 'printf \"\\033[?1003h\\033[?1006h\\033[?1004h\\033[?25l\"; sleep 2; echo mouse-$((40+2)); kill -SEGV $$'\r",
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(1200));
        assert_eq!(modes(&seen.lock_ok()), (M::AnyMotion, true), "프로그램이 앞에 있는 동안은 그대로 둬요");
        assert!(wait_for(&seen, "mouse-42", 5), "프로그램이 안 끝났어요");
        let until = Instant::now() + Duration::from_secs(3);
        while modes(&seen.lock_ok()).0 != M::None && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        let got = seen.lock_ok().clone();
        println!("셸로 돌아온 화면:\n{}", screen_of(&got, 24, 80));
        assert_eq!(modes(&got), (M::None, false), "셸로 돌아왔는데 마우스 추적이 켜져 있어요");
        assert!(last(&got, b"\x1b[?1004l") > last(&got, b"\x1b[?1004h"), "포커스 알림이 켜져 있어요");
        a.close();
        // 다시 붙은 화면도 꺼진 채 (키퍼의 해석기에도 넣었다)
        let (b, again) = attach_and_collect(&id, 24, 80);
        assert!(wait_for(&again, "mouse-42", 3), "다시 붙은 화면이 안 와요");
        let again = again.lock_ok().clone();
        assert_eq!(modes(&again), (M::None, false));
        assert!(last(&again, b"\x1b[?1004h").is_none());
        b.close();
        kill(&id).unwrap();
        stop();
    }

    /// 진짜 Claude를 키퍼에 띄워서 (입력은 안 보낸다): 아무도 붙지 않아도 첫 화면까지 뜨고, 다시 붙으면 같은 화면이 오는지.
    /// 믿는 폴더여야 첫 화면이 바로 나온다:
    /// `GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<폴더> GGL_KEEP_AGENT=claude cargo test runs_a_real_agent_unattached -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn runs_a_real_agent_unattached() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        let kind = std::env::var("GGL_KEEP_AGENT").unwrap_or_else(|_| "claude".into());
        test_keep("agent");
        let started = Instant::now();
        let id = spawn(&kind, &cwd, &[]).expect("에이전트 자리");
        // 붙지 않고 화면만 본다 (물음에 키퍼가 답해야 첫 화면까지 간다)
        let mark = if kind == "claude" { "for agents" } else { "Codex" };
        let until = Instant::now() + Duration::from_secs(30);
        while !screen(&id, false).unwrap_or_default().contains(mark) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(200));
        }
        let first = screen(&id, false).unwrap_or_default();
        println!("{kind} 첫 화면까지 {:?}:\n{first}", started.elapsed());
        assert!(first.contains(mark), "첫 화면이 안 나와요");
        let info = list().unwrap().into_iter().find(|p| p.id == id).unwrap();
        println!("목록: busy={} procs={:?} title={:?} session={:?}", info.busy, info.procs, info.title, info.session);
        assert!(info.busy && !info.procs.is_empty());
        let (a, seen) = attach_and_collect(&id, 40, 120);
        std::thread::sleep(Duration::from_millis(1500));
        let shown = screen_of(&seen.lock_ok(), 40, 120);
        println!("붙은 화면:\n{shown}");
        // 그 사이에 에이전트가 화면을 바꿨을 수 있어서 (Codex의 업데이트 알림) 키퍼가 지금 기억하는 화면과 견준다
        let kept = screen(&id, false).unwrap();
        a.close();
        kill(&id).unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        stop();
        assert_eq!(shown, kept, "붙은 화면이 키퍼 화면과 달라요");
    }

    /// 목록에서 그 자리의 상태가 `want` 중 하나가 될 때까지 기다리며 바뀐 것을 적는다
    fn wait_status(id: &str, want: &[&str], secs: u64, log: &mut Vec<String>, started: Instant) -> Option<Info> {
        let until = Instant::now() + Duration::from_secs(secs);
        let mut last = String::new();
        while Instant::now() < until {
            let info = list().ok()?.into_iter().find(|p| p.id == id)?;
            let now = format!("{} · 제목 {:?}", info.status, info.title);
            if now != last {
                log.push(format!("{:>6.1}s  {now}", started.elapsed().as_secs_f32()));
                last = now;
            }
            if want.contains(&info.status.as_str()) {
                return Some(info);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    }

    /// 목록에 없는 에이전트(직접 추가): 화면을 흉내 내는 python 스크립트 둘로 상태와 복구를 본다.
    /// 하나는 OpenCode 규칙으로 읽고(쉼 → 일함 → 허락 기다림 → 끝남), 하나는 규칙 없이 화면 움직임으로 읽는다(쉼 → 일함 → 끝남).
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test runs_custom_agents -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn runs_custom_agents() {
        let dir = test_keep("custom");
        let fake = dir.join("fake-opencode.py");
        std::fs::write(
            &fake,
            "import sys, time\n\
             def show(t):\n    sys.stdout.write('\\x1b[2J\\x1b[H' + t); sys.stdout.flush()\n\
             show('fake\\n\\u2503 type a message\\n'); sys.stdin.readline()\n\
             for i in range(6):\n    show('fake\\n' + '\\u25a0' * (4 + i % 3) + ' thinking\\n'); time.sleep(0.5)\n\
             show('fake\\n\\u25b3 Permission required\\n  bash: rm -rf build\\n'); sys.stdin.readline()\n\
             for i in range(4):\n    show('fake\\n' + '\\u25a0' * 5 + ' thinking\\n'); time.sleep(0.5)\n\
             show('fake\\nDone.\\n\\u2503 type a message\\n'); sys.stdin.readline()\n",
        )
        .unwrap();
        let plain = dir.join("fake-plain.py");
        std::fs::write(
            &plain,
            "import sys, time\nsys.stdout.write('plain> '); sys.stdout.flush(); sys.stdin.readline()\n\
             for i in range(15):\n    print('working', i, flush=True); time.sleep(0.2)\n\
             sys.stdout.write('done\\nplain> '); sys.stdout.flush(); sys.stdin.readline()\n",
        )
        .unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        let started = Instant::now();
        let mut log = Vec::new();
        // 이상한 종류는 자리 번호를 쓰지 않고 거절한다
        assert!(spawn_agent("Bad Kind", &cwd, &[], Some("true"), None, None).is_err());
        assert!(spawn_agent("no-such-agent", &cwd, &[], None, None, None).is_err());
        let a = spawn_agent("custom-fake", &cwd, &[], Some(&format!("python3 {}", quote(&fake.to_string_lossy()))), Some("가짜"), Some("opencode")).unwrap();
        let b = spawn_agent("custom-plain", &cwd, &[], Some(&format!("python3 {}", quote(&plain.to_string_lossy()))), Some("Plain"), None).unwrap();
        assert_eq!(a, "k1", "거절한 요청이 자리 번호를 쓰면 안 돼요");
        let info = wait_status(&a, &["idle"], 10, &mut log, started).expect("a 쉼");
        assert_eq!((info.name.as_deref(), info.rules.as_deref()), (Some("가짜"), Some("opencode")));
        write(&a, "\r").unwrap();
        wait_status(&a, &["working"], 5, &mut log, started).expect("a 일함");
        wait_status(&a, &["blocked"], 8, &mut log, started).expect("a 허락 기다림");
        write(&a, "\r").unwrap();
        wait_status(&a, &["done"], 8, &mut log, started).expect("a 끝남");
        wait_status(&b, &["idle"], 8, &mut log, started).expect("b 쉼");
        write(&b, "go\r").unwrap();
        wait_status(&b, &["working"], 4, &mut log, started).expect("b 일함");
        wait_status(&b, &["done"], 8, &mut log, started).expect("b 끝남");
        // 키퍼를 강제로 끄면 Skein(여기서는 revive_if_needed)이 다시 띄우고 둘 다 같은 번호·명령으로 돌아온다
        let pid = request(json!({ "op": "hello" }), Duration::from_secs(2)).unwrap()["pid"].as_i64().unwrap() as i32;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        std::thread::sleep(Duration::from_secs(1));
        assert!(revive_if_needed().expect("복구"), "직접 추가한 에이전트만 있어도 키퍼를 다시 띄워야 해요");
        std::thread::sleep(Duration::from_secs(2));
        let back = list().unwrap();
        println!("{}", log.join("\n"));
        for id in [&a, &b] {
            let p = back.iter().find(|p| &p.id == id).expect("같은 번호로 복구돼야 해요");
            println!("복구 {id}: {:?} {:?} {:?}", p.kind, p.name, p.command);
            assert!(p.busy && p.command.is_some());
        }
        for p in back {
            let _ = kill(&p.id);
        }
        std::thread::sleep(Duration::from_millis(500));
        stop();
    }

    /// 진짜 에이전트에 짧은 일을 시켜서 상태가 쉼 → 일함 → 끝남 → (봤음) 쉼, 허락을 물으면 허락 기다림이 되는지.
    /// 일은 `GGL_KEEP_ASK`(한 줄 답), 허락은 `GGL_KEEP_PERMIT`(명령을 돌려 달라는 말, 안 주면 건너뛴다). 허락은 Esc로 거절한다.
    /// 허락은 파일을 만드는 명령이어야 묻는다 (`date`처럼 읽기만 하면 묻지 않고 돌린다). 입력칸이 보일 때만 글자를 보낸다.
    /// `GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<믿는 폴더> GGL_KEEP_AGENT=claude GGL_KEEP_ARGS="--model haiku --permission-mode default"
    ///  GGL_KEEP_ASK="1+1은? 숫자만" GGL_KEEP_PERMIT="Bash 도구로 touch keep-perm.txt 명령을 실행해줘" cargo test tracks_a_real_agent_status -- --ignored --nocapture`
    /// Codex는 `GGL_KEEP_ARGS="-a on-request -s read-only -c check_for_update_on_startup=false -c features.hooks=false"`
    #[test]
    #[ignore]
    fn tracks_a_real_agent_status() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        let kind = std::env::var("GGL_KEEP_AGENT").unwrap_or_else(|_| "claude".into());
        let args: Vec<String> = std::env::var("GGL_KEEP_ARGS").unwrap_or_default().split_whitespace().map(String::from).collect();
        let ask = std::env::var("GGL_KEEP_ASK").unwrap_or_else(|_| "1+1은? 숫자만 답해".into());
        test_keep("status");
        let started = Instant::now();
        let id = spawn(&kind, &cwd, &args).expect("에이전트 자리");
        let mut log = Vec::new();
        let say = |text: &str| {
            write(&id, text).unwrap();
            std::thread::sleep(Duration::from_millis(400));
            write(&id, "\r").unwrap();
        };
        let mut ok = wait_status(&id, &["idle", "blocked"], 40, &mut log, started).is_some();
        // 시작할 때 묻는 창(업데이트, 훅 검토)은 입력칸이 잠깐 보인 뒤에 뜬다. 다 뜰 때까지 기다린다.
        // Codex는 `-c check_for_update_on_startup=false -c features.hooks=false`로 띄워서 그 창을 안 띄운다.
        // 아무 화면에나 Esc나 글자를 보내지 않는다: Codex는 쉴 때 Esc로 작업 목록이 열리고, 거기서는 글자가 단축키다 (보관, 숨기기 …).
        std::thread::sleep(Duration::from_secs(3));
        let typing_ok = || {
            let shown = screen(&id, false).unwrap_or_default();
            let prompt = shown.lines().any(|l| l.trim_start().starts_with('❯') || l.trim_start().starts_with('›'));
            prompt && !shown.contains("command center") && !shown.to_lowercase().contains("esc skip")
        };
        ok = ok && wait_status(&id, &["idle"], 5, &mut log, started).is_some() && typing_ok();
        let first_session = list().unwrap().into_iter().find(|p| p.id == id).and_then(|p| p.session);
        if !ok {
            log.push(format!("{:>6.1}s  입력칸이 아니라서 아무것도 안 보냈어요", started.elapsed().as_secs_f32()));
        }
        if ok {
            log.push(format!("{:>6.1}s  >> {ask}", started.elapsed().as_secs_f32()));
            say(&ask);
            ok = wait_status(&id, &["working"], 20, &mut log, started).is_some()
                && wait_status(&id, &["done"], 90, &mut log, started).is_some();
        }
        if ok {
            seen(&id).unwrap();
            ok = wait_status(&id, &["idle"], 5, &mut log, started).is_some();
        }
        let mut blocked = None;
        if let (true, Ok(permit)) = (ok && typing_ok(), std::env::var("GGL_KEEP_PERMIT")) {
            log.push(format!("{:>6.1}s  >> {permit}", started.elapsed().as_secs_f32()));
            say(&permit);
            blocked = Some(wait_status(&id, &["blocked"], 90, &mut log, started).is_some());
            if blocked == Some(true) {
                std::thread::sleep(Duration::from_millis(500));
                log.push(format!("{:>6.1}s  >> Esc (거절)", started.elapsed().as_secs_f32()));
                write(&id, "\x1b").unwrap();
                wait_status(&id, &["idle", "done"], 60, &mut log, started);
            }
        }
        // /clear로 대화 번호가 바뀌면 훅이 알린다
        let mut cleared = None;
        if kind == "claude" && ok && typing_ok() {
            say("/clear");
            let until = Instant::now() + Duration::from_secs(10);
            while Instant::now() < until {
                let now = list().unwrap().into_iter().find(|p| p.id == id).and_then(|p| p.session);
                if now != first_session {
                    cleared = now;
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
        let shown = screen(&id, false).unwrap_or_default();
        kill(&id).unwrap();
        std::thread::sleep(Duration::from_millis(1000));
        stop();
        println!("{kind} 상태:\n{}", log.join("\n"));
        println!("대화 번호: 처음 {first_session:?} → /clear 뒤 {cleared:?}");
        println!("마지막 화면:\n{shown}");
        assert!(ok, "쉼 → 일함 → 끝남 → 쉼이 안 됐어요");
        assert_ne!(blocked, Some(false), "허락 기다림을 못 봤어요");
        if kind == "claude" {
            assert!(cleared.is_some(), "/clear 뒤 새 대화 번호가 안 왔어요 (SessionStart 훅)");
        }
    }

    /// 키퍼에 Claude를 띄우고 짧은 일을 시켜 대화 기록을 만든다 (퇴근·깨우기·복구 시험의 준비)
    fn claude_with_a_transcript(cwd: &str, log: &mut Vec<String>, started: Instant) -> (String, String) {
        agent_with_a_transcript("claude", &["--model", "haiku"], cwd, log, started)
    }

    /// Codex는 업데이트 확인·훅 검토 창이 뜨지 않게 띄우고, 입력칸(›)이 보일 때만 글자를 보낸다
    const CODEX_TEST_ARGS: [&str; 10] =
        ["-m", "gpt-5.6-luna", "-a", "on-request", "-s", "read-only", "-c", "check_for_update_on_startup=false", "-c", "features.hooks=false"];

    fn agent_with_a_transcript(kind: &str, args: &[&str], cwd: &str, log: &mut Vec<String>, started: Instant) -> (String, String) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let id = spawn(kind, cwd, &args).expect("에이전트 자리");
        assert!(wait_status(&id, &["idle"], 40, log, started).is_some(), "에이전트가 안 떴어요");
        std::thread::sleep(Duration::from_secs(2));
        let shown = screen(&id, false).unwrap_or_default();
        let prompt = shown.lines().any(|l| l.trim_start().starts_with('❯') || l.trim_start().starts_with('›'));
        assert!(prompt && !shown.contains("command center"), "입력칸이 아니라 글자를 안 보냈어요:\n{shown}");
        write(&id, "1+1은? 숫자만 답해").unwrap();
        std::thread::sleep(Duration::from_millis(400));
        write(&id, "\r").unwrap();
        assert!(wait_status(&id, &["done"], 90, log, started).is_some(), "답이 안 끝났어요");
        seen(&id).unwrap();
        wait_status(&id, &["idle"], 5, log, started);
        // Codex 대화 번호는 한 차례가 끝난 뒤 기록 파일에서 찾는다
        let until = Instant::now() + Duration::from_secs(5);
        let mut session = None;
        while session.is_none() && Instant::now() < until {
            session = list().unwrap().into_iter().find(|p| p.id == id).and_then(|p| p.session);
            std::thread::sleep(Duration::from_millis(200));
        }
        (id, session.expect("대화 번호"))
    }

    /// 키퍼 자리의 Claude를 퇴근시키면 자리가 닫히고, 깨우면 같은 자리 번호·같은 대화로 다시 뜬다:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<믿는 폴더> cargo test sleeps_and_wakes_a_kept_claude -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn sleeps_and_wakes_a_kept_claude() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        test_keep("sleep");
        let started = Instant::now();
        let mut log = Vec::new();
        let (id, session) = claude_with_a_transcript(&cwd, &mut log, started);
        let slept = crate::sleep::sleep_one(&id, "1+1", "sleep-test");
        println!("{}", log.join("\n"));
        let s = slept.expect("퇴근");
        println!("퇴근: {s:?}");
        assert_eq!((s.session.as_str(), s.cwd.as_str()), (session.as_str(), cwd.as_str()));
        assert!(s.options.contains(&"--model".to_string()), "실행 옵션을 기억해야 해요: {:?}", s.options);
        std::thread::sleep(Duration::from_millis(800));
        assert!(!list().unwrap().iter().any(|p| p.id == id), "퇴근하면 자리도 닫혀야 해요");
        crate::sleep::wake(&s).expect("깨우기");
        let back = list().unwrap().into_iter().find(|p| p.id == id).expect("같은 자리 번호로 다시 떠야 해요");
        println!("깨운 뒤: busy={} session={:?} args={:?}", back.busy, back.session, back.args);
        assert!(back.busy);
        std::thread::sleep(Duration::from_secs(3));
        let shown = screen(&id, false).unwrap_or_default();
        println!("깨운 화면:\n{shown}");
        kill(&id).unwrap();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert!(shown.contains("1+1"), "같은 대화가 이어져야 해요");
    }

    /// 판 4: 키퍼가 죽어도 에이전트는 홀더 안에서 살고, 다시 뜬 키퍼가 같은 자리 번호·같은 대화로 이어 받는다 (`GGL_KEEP_AGENT=codex`면 Codex):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<믿는 폴더> cargo test revives_after_the_keeper_dies -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn revives_after_the_keeper_dies() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        let kind = std::env::var("GGL_KEEP_AGENT").unwrap_or_else(|_| "claude".into());
        let dir = test_keep("revive");
        let started = Instant::now();
        let mut log = Vec::new();
        let args: &[&str] = if kind == "codex" { &CODEX_TEST_ARGS } else { &["--model", "haiku"] };
        let (id, session) = agent_with_a_transcript(&kind, args, &cwd, &mut log, started);
        let before = list().unwrap().into_iter().find(|p| p.id == id).unwrap();
        println!("{}\n기록: {}", log.join("\n"), std::fs::read_to_string(dir.join("slots.json")).unwrap_or_default());
        // 키퍼를 강제로 끈다 (맥을 다시 켠 것처럼)
        let pid = request(json!({ "op": "hello" }), Duration::from_secs(2)).unwrap()["pid"].as_i64().unwrap() as i32;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        std::thread::sleep(Duration::from_secs(2));
        let alive: Vec<i32> = before.procs.iter().copied().filter(|p| unsafe { libc::kill(*p, 0) } == 0).collect();
        println!("키퍼를 끈 뒤 남은 에이전트 프로세스: {alive:?} (전: {:?})", before.procs);
        assert!(revive_if_needed().expect("복구"), "기록이 있으면 키퍼를 띄워야 해요");
        let back = wait_status(&id, &["idle", "done", "working"], 40, &mut log, started).expect("같은 자리 번호로 복구돼야 해요");
        println!("복구한 뒤: session={:?} args={:?}", back.session, back.args);
        std::thread::sleep(Duration::from_secs(3));
        let shown = screen(&id, false).unwrap_or_default();
        println!("복구한 화면:\n{shown}");
        kill(&id).unwrap();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert!(!alive.is_empty() && alive == back.procs, "키퍼가 죽어도 같은 에이전트가 살아 있어야 해요 (홀더)");
        assert_eq!(back.session.as_deref(), Some(session.as_str()));
        assert!(shown.contains("1+1"), "같은 대화가 이어져야 해요");
    }

    /// 판 4: 진짜 에이전트가 떠 있는 채로 키퍼를 바꿔도 같은 프로세스·같은 대화·같은 화면으로 이어지고, 바꾼 뒤에도 일을 시킨다
    /// (`GGL_KEEP_AGENT=codex`면 Codex):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<믿는 폴더> cargo test swaps_keepers_under_a_real_agent -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn swaps_keepers_under_a_real_agent() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        let kind = std::env::var("GGL_KEEP_AGENT").unwrap_or_else(|_| "claude".into());
        test_keep("agentswap");
        let started = Instant::now();
        let mut log = Vec::new();
        let args: &[&str] = if kind == "codex" { &CODEX_TEST_ARGS } else { &["--model", "haiku"] };
        let (id, session) = agent_with_a_transcript(&kind, args, &cwd, &mut log, started);
        let before = list().unwrap().into_iter().find(|p| p.id == id).unwrap();
        let (a, seen) = attach_and_collect(&id, 30, 100);
        std::thread::sleep(Duration::from_secs(1));
        let shown_before = screen(&id, false).unwrap_or_default();
        let got = seen.lock_ok().len();
        let old = running().unwrap();
        assert!(retire(&old).expect("물러나기"));
        ensure().expect("새 키퍼");
        let after = list().unwrap().into_iter().find(|p| p.id == id).expect("같은 자리");
        let shown_after = screen(&id, false).unwrap_or_default();
        let until = Instant::now() + Duration::from_secs(10);
        while seen.lock_ok().len() <= got && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        let again = seen.lock_ok().len() > got;
        println!("{}\n전: {:?} {:?}\n뒤: {:?} {:?}", log.join("\n"), before.procs, before.status, after.procs, after.status);
        println!("바꾸기 전 화면:\n{shown_before}\n바꾼 뒤 화면:\n{shown_after}");
        // 바꾼 뒤에도 일을 시킨다
        write(&id, "2+2는? 숫자만 답해").unwrap();
        std::thread::sleep(Duration::from_millis(400));
        write(&id, "\r").unwrap();
        let done = wait_status(&id, &["done"], 90, &mut log, started).is_some();
        let shown = screen(&id, false).unwrap_or_default();
        println!("{}\n두 번째 답:\n{shown}", log.join("\n"));
        a.close();
        kill(&id).unwrap();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert_eq!(before.procs, after.procs, "같은 에이전트 프로세스여야 해요");
        assert_eq!(after.session.as_deref(), Some(session.as_str()));
        assert_eq!(shown_before, shown_after, "같은 화면이어야 해요");
        assert!(again, "붙어 있던 화면이 다시 붙지 않았어요");
        assert!(done, "바꾼 뒤 시킨 일이 끝나지 않았어요");
    }

    /// 예전 판 키퍼가 비어 있으면 새 판으로 바뀐다 (예전 판 실행 파일을 `GGL_KEEP_OLD_BIN`으로 준다):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_OLD_BIN=<예전 skein> cargo test replaces_an_empty_old_keeper -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn replaces_an_empty_old_keeper() {
        let old = std::env::var("GGL_KEEP_OLD_BIN").expect("GGL_KEEP_OLD_BIN");
        let dir = std::env::temp_dir().join(format!("skein-keep-old-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::term::private_history();
        std::env::set_var("GGL_KEEP_DIR", &dir);
        let mut child = Command::new(&old).arg("keep").env("GGL_KEEP_DIR", &dir).spawn().expect("예전 키퍼");
        let until = Instant::now() + Duration::from_secs(5);
        while running().is_none() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
        let before = running();
        ensure().expect("새 판으로");
        let after = running();
        let _ = child.wait();
        println!("예전 {before:?} → 지금 {after:?}");
        stop();
        assert!(before.is_some_and(|v| v.version < VERSION));
        assert_eq!(after.map(|v| v.version), Some(VERSION));
    }

    /// 화면에 찍힌 `pid=<번호>.`들 (셸이 그대로인지 볼 때)
    fn shell_pids(text: &str) -> Vec<String> {
        text.match_indices("pid=")
            .filter_map(|(i, _)| {
                let rest = &text[i + 4..];
                let n: String = rest.chars().take_while(char::is_ascii_digit).collect();
                (!n.is_empty() && rest[n.len()..].starts_with('.')).then_some(n)
            })
            .collect()
    }

    fn wait_screen(id: &str, text: &str, secs: u64) -> String {
        let until = Instant::now() + Duration::from_secs(secs);
        loop {
            let shown = screen(id, false).unwrap_or_default();
            if shown.contains(text) || Instant::now() > until {
                return shown;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// 판 4: 키퍼를 새 빌드로 바꿔도 자리의 셸이 그대로 살고 (같은 프로세스), 바뀌는 동안 나온 글자도 잃지 않고,
    /// 붙어 있던 화면은 저절로 다시 붙는다. 자리를 닫으면 홀더도 끝난다:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test swaps_keepers_without_losing_shells -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn swaps_keepers_without_losing_shells() {
        test_keep("swap");
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        let (mut a, seen) = attach_and_collect(&id, 24, 80);
        std::thread::sleep(Duration::from_millis(1500));
        a.input(b"echo \"pid=$$.\"\r").unwrap();
        let shown = wait_screen(&id, "pid=", 5);
        let first = shell_pids(&shown);
        assert_eq!(first.len(), 1, "셸 번호가 안 보여요:\n{shown}");
        // 키퍼가 없는 동안 글자가 나오게 해 두고 물러나게 한다
        a.input(b"sleep 1; echo gap-$((3+3))\r").unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let old = running().expect("키퍼");
        let t = Instant::now();
        assert!(retire(&old).expect("물러나기"), "판 4 키퍼는 에이전트가 돌아도 물러나요");
        println!("물러나기 {:?}", t.elapsed());
        std::thread::sleep(Duration::from_millis(1500));
        let t = Instant::now();
        ensure().expect("새 키퍼");
        println!("새 키퍼가 답하기까지 {:?}", t.elapsed());
        let new = running().expect("새 키퍼");
        assert_ne!(new.pid, old.pid);
        let shown = wait_screen(&id, "gap-6", 5);
        println!("바꾼 뒤 화면:\n{shown}");
        assert!(shown.contains("gap-6"), "바뀌는 동안 나온 글자가 없어요");
        assert!(wait_for(&seen, "gap-6", 10), "붙어 있던 화면이 다시 붙지 않았어요");
        a.input(b"echo \"pid=$$.\"\r").unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        let mut pids = Vec::new();
        while pids.len() < 2 && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
            pids = shell_pids(&screen(&id, false).unwrap_or_default());
        }
        assert!(pids.len() >= 2 && pids.iter().all(|p| *p == first[0]), "같은 셸이어야 해요: {pids:?}");
        a.close();
        let sock = hold_sock(&id);
        assert!(sock.exists());
        kill(&id).unwrap();
        let until = Instant::now() + Duration::from_secs(5);
        while (sock.exists() || list().unwrap().iter().any(|p| p.id == id)) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        let left = sock.exists();
        stop();
        assert!(!left, "자리를 닫으면 홀더도 끝나야 해요");
    }

    /// 판 4: 키퍼가 죽어도(SIGKILL) 셸은 홀더 안에서 살고, 새 키퍼가 홀더를 이어 받아 꼬리 1MB로 화면·제목을 되찾는다:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test adopts_holders_after_a_keeper_crash -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn adopts_holders_after_a_keeper_crash() {
        test_keep("crash");
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        std::thread::sleep(Duration::from_millis(1500));
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        let shown = wait_screen(&id, "pid=", 5);
        let first = shell_pids(&shown);
        assert_eq!(first.len(), 1, "셸 번호가 안 보여요:\n{shown}");
        write(&id, "sleep 1; echo gap-$((3+3))\r").unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let old = running().expect("키퍼");
        unsafe { libc::kill(old.pid, libc::SIGKILL) };
        assert!(wait_gone(old.pid, 3));
        std::thread::sleep(Duration::from_millis(1500));
        assert!(revive_if_needed().expect("이어 받기"), "홀더가 살아 있으면 키퍼를 띄워야 해요");
        let back = list().unwrap().into_iter().find(|p| p.id == id);
        let shown = wait_screen(&id, "gap-6", 5);
        println!("이어 받은 자리: {back:?}\n화면:\n{shown}");
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        std::thread::sleep(Duration::from_millis(800));
        let pids = shell_pids(&screen(&id, false).unwrap_or_default());
        kill(&id).ok();
        std::thread::sleep(Duration::from_millis(500));
        stop();
        let back = back.expect("같은 번호로 이어 받아야 해요");
        // 제목은 꼬리를 다시 읽어 되찾는다 (셸 프롬프트가 정한 제목)
        assert!(back.kind == "shell" && !back.title.is_empty(), "{back:?}");
        assert!(shown.contains("gap-6"), "키퍼가 없는 동안 나온 글자가 없어요");
        assert!(pids.len() >= 2 && pids.iter().all(|p| *p == first[0]), "같은 셸이어야 해요: {pids:?}");
    }

    /// 셸 번호가 `n`개 보일 때까지 (`echo "pid=$$."`의 친 줄이 아니라 나온 줄)
    fn wait_pids(id: &str, n: usize, secs: u64) -> Vec<String> {
        let until = Instant::now() + Duration::from_secs(secs);
        loop {
            let pids = shell_pids(&screen(id, false).unwrap_or_default());
            if pids.len() >= n || Instant::now() > until {
                return pids;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// 자리의 홀더 pid (홀더는 `skein-hold --sock <소켓>`으로 뜬다)
    fn holder_pid(id: &str) -> Option<i32> {
        let pattern = format!("skein-hold --sock {}", hold_sock(id).display());
        let out = Command::new("pgrep").args(["-f", &pattern]).output().ok()?;
        String::from_utf8_lossy(&out.stdout).lines().next()?.trim().parse().ok()
    }

    /// 새 홀더가 뜰 때까지 (그 자리를 다시 띄웠다)
    fn wait_new_holder(id: &str, old: i32, secs: u64) -> Option<i32> {
        let until = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < until {
            if let Some(h) = holder_pid(id).filter(|h| *h != old) {
                return Some(h);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    }

    fn parent_of(pid: i32) -> Option<i32> {
        let out = Command::new("ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
        String::from_utf8_lossy(&out.stdout).trim().parse().ok()
    }

    /// 홀더 하나가 죽으면(SIGKILL) 그 자리만 같은 번호로 다시 뜨고 (셸 자리는 `cd`한 마지막 폴더에 새 셸), 다른 자리는 그대로다:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test revives_a_shell_whose_holder_died -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn revives_a_shell_whose_holder_died() {
        test_keep("holderdied");
        let a = spawn("shell", "/tmp", &[]).expect("셸 자리");
        let b = spawn("shell", "/tmp", &[]).expect("셸 자리");
        std::thread::sleep(Duration::from_millis(1500));
        write(&a, "cd /usr; echo \"pid=$$.\"\r").unwrap();
        write(&b, "echo \"pid=$$.\"\r").unwrap();
        let first_a = wait_pids(&a, 1, 5);
        let first_b = wait_pids(&b, 1, 5);
        assert!(first_a.len() == 1 && first_b.len() == 1, "셸 번호가 안 보여요");
        // 지켜보기가 폴더를 2초마다 보고 기록에 적는다
        std::thread::sleep(Duration::from_millis(2500));
        let holder = holder_pid(&a).expect("홀더");
        let t = Instant::now();
        unsafe { libc::kill(holder, libc::SIGKILL) };
        let back = wait_new_holder(&a, holder, 15);
        println!("홀더가 죽고 다시 뜨기까지 {:?}", t.elapsed());
        std::thread::sleep(Duration::from_millis(1500));
        write(&a, "echo \"pid=$$.\" \"at=$PWD.\"\r").unwrap();
        wait_pids(&a, 1, 5);
        let shown_a = screen(&a, false).unwrap_or_default();
        write(&b, "echo \"pid=$$.\"\r").unwrap();
        let pids_b = wait_pids(&b, 2, 5);
        let ids: Vec<String> = list().unwrap().into_iter().map(|p| p.id).collect();
        println!("다시 뜬 자리:\n{shown_a}\n자리들: {ids:?}");
        kill(&a).ok();
        kill(&b).ok();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert!(back.is_some(), "같은 번호로 다시 떠야 해요");
        let again = shell_pids(&shown_a);
        assert!(again.len() == 1 && again[0] != first_a[0], "새 셸이어야 해요: {again:?}");
        assert!(shown_a.contains("at=/usr."), "마지막 폴더에서 떠야 해요");
        assert!(pids_b.len() >= 2 && pids_b.iter().all(|p| *p == first_b[0]), "다른 자리는 그대로여야 해요: {pids_b:?}");
        assert_eq!(ids.iter().filter(|i| **i == a).count(), 1, "같은 번호가 둘이면 안 돼요");
    }

    /// 에이전트 자리의 홀더가 죽으면 같은 번호·같은 대화로 다시 뜨고, 옆 자리는 그대로다 (`GGL_KEEP_AGENT=codex`면 Codex):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_CWD=<믿는 폴더> cargo test revives_an_agent_whose_holder_died -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn revives_an_agent_whose_holder_died() {
        let cwd = std::env::var("GGL_KEEP_CWD").expect("GGL_KEEP_CWD");
        let kind = std::env::var("GGL_KEEP_AGENT").unwrap_or_else(|_| "claude".into());
        test_keep("agentholder");
        let started = Instant::now();
        let mut log = Vec::new();
        let args: &[&str] = if kind == "codex" { &CODEX_TEST_ARGS } else { &["--model", "haiku"] };
        let (id, session) = agent_with_a_transcript(&kind, args, &cwd, &mut log, started);
        let other = spawn("shell", "/tmp", &[]).expect("셸 자리");
        std::thread::sleep(Duration::from_millis(1500));
        write(&other, "echo \"pid=$$.\"\r").unwrap();
        let first = wait_pids(&other, 1, 5);
        let before = list().unwrap().into_iter().find(|p| p.id == id).unwrap();
        let holder = holder_pid(&id).expect("홀더");
        unsafe { libc::kill(holder, libc::SIGKILL) };
        let fresh = wait_new_holder(&id, holder, 15);
        let back = fresh.and_then(|_| wait_status(&id, &["idle", "done"], 40, &mut log, started));
        std::thread::sleep(Duration::from_secs(3));
        let shown = screen(&id, false).unwrap_or_default();
        write(&other, "echo \"pid=$$.\"\r").unwrap();
        let pids = wait_pids(&other, 2, 5);
        println!("{}\n전: {:?}\n뒤: {back:?}\n다시 뜬 화면:\n{shown}", log.join("\n"), before.procs);
        kill(&id).ok();
        kill(&other).ok();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        let back = back.expect("같은 번호로 다시 떠야 해요");
        assert_eq!(back.session.as_deref(), Some(session.as_str()), "같은 대화여야 해요");
        assert_ne!(back.procs, before.procs, "새 에이전트 프로세스여야 해요");
        assert!(shown.contains("1+1"), "같은 대화가 이어져야 해요");
        assert!(pids.len() >= 2 && pids.iter().all(|p| *p == first[0]), "옆 자리는 그대로여야 해요: {pids:?}");
    }

    /// 키퍼를 띄운 앱이 강제로 꺼져도(SIGKILL) 키퍼·홀더·셸은 그대로 살고 키퍼는 launchd(1) 밑으로 간다.
    /// 판 4부터는 키퍼가 떠 있는 앱의 자식이다 (앱이 새 빌드로 키퍼를 바꾼다):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test outlives_the_app_that_started_it -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn outlives_the_app_that_started_it() {
        let dir = std::env::temp_dir().join(format!("skein-keep-orphan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::term::private_history();
        std::env::set_var("GGL_KEEP_DIR", &dir);
        assert!(std::env::var_os("GGL_KEEP_BIN").is_some(), "GGL_KEEP_BIN=<target/debug/skein>을 주세요");
        let note = dir.join("stand-in.txt");
        let mut app = Command::new(std::env::current_exe().unwrap())
            .args(["keep::tests::app_stand_in", "--exact", "--ignored", "--nocapture"])
            .env("GGL_KEEP_STAND_IN", &note)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("앱 대신");
        let until = Instant::now() + Duration::from_secs(20);
        let id = loop {
            if let Some(id) = std::fs::read_to_string(&note).ok().filter(|t| !t.is_empty()) {
                break id;
            }
            assert!(Instant::now() < until, "앱 대신이 자리를 못 띄웠어요");
            std::thread::sleep(Duration::from_millis(100));
        };
        let keeper = running().expect("키퍼");
        let parent = parent_of(keeper.pid);
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        let first = wait_pids(&id, 1, 5);
        unsafe { libc::kill(app.id() as i32, libc::SIGKILL) };
        let _ = app.wait();
        std::thread::sleep(Duration::from_secs(2));
        let after = running();
        let parent_after = after.as_ref().and_then(|r| parent_of(r.pid));
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        let pids = wait_pids(&id, 2, 5);
        println!("키퍼 {} 부모: 앱을 끄기 전 {parent:?} (앱 {}), 뒤 {parent_after:?}, 셸 {pids:?}", keeper.pid, app.id());
        kill(&id).ok();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert_eq!(parent, Some(app.id() as i32), "키퍼는 그것을 띄운 앱의 자식이어야 해요 (실제 앱처럼)");
        assert_eq!(after.map(|r| r.pid), Some(keeper.pid), "앱이 꺼져도 같은 키퍼가 살아 있어야 해요");
        assert_eq!(parent_after, Some(1));
        assert!(first.len() == 1 && pids.len() >= 2 && pids.iter().all(|p| *p == first[0]), "같은 셸이어야 해요: {pids:?}");
    }

    /// 이름을 바꾸기 전(2026-12-10) 키퍼가 남긴 `panes.json`으로도 복구하고, 새 기록(`slots.json`)을 쓰면 옛 파일은 지운다:
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test revives_from_the_old_records_file -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn revives_from_the_old_records_file() {
        let dir = std::env::temp_dir().join(format!("skein-keep-oldrec-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::term::private_history();
        std::env::set_var("GGL_KEEP_DIR", &dir);
        assert!(std::env::var_os("GGL_KEEP_BIN").is_some(), "GGL_KEEP_BIN=<target/debug/skein>을 주세요");
        let old = r#"[{"id":"k7","kind":"shell","cwd":"/usr","args":[],"session":null,"agent":false}]"#;
        std::fs::write(dir.join("panes.json"), old).unwrap();
        assert!(revive_if_needed().expect("복구"), "옛 기록이 있으면 키퍼를 띄워야 해요");
        let back = list().unwrap().into_iter().find(|p| p.id == "k7");
        let until = Instant::now() + Duration::from_secs(5);
        while dir.join("panes.json").exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        let (new, left) = (dir.join("slots.json").exists(), dir.join("panes.json").exists());
        println!("복구한 자리: {back:?}\n새 기록 {new}, 옛 기록 남음 {left}");
        kill("k7").ok();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        let back = back.expect("옛 기록의 자리를 같은 번호로 복구해야 해요");
        assert_eq!(back.cwd, "/usr");
        assert!(new && !left, "새 기록을 쓰고 옛 기록은 지워야 해요");
    }

    /// 이름을 바꾸기 전(`panes`로 답하는) 키퍼에 붙어 목록을 읽고, 그 키퍼를 새 빌드로 바꿔도 자리가 그대로다
    /// (`GGL_KEEP_OLD_BIN`에 깔려 있는 판 4 Skein):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein GGL_KEEP_OLD_BIN=/Applications/Skein.app/Contents/MacOS/skein cargo test swaps_from_a_keeper_with_old_names -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn swaps_from_a_keeper_with_old_names() {
        let old = std::env::var("GGL_KEEP_OLD_BIN").expect("GGL_KEEP_OLD_BIN");
        let dir = std::env::temp_dir().join(format!("skein-keep-oldname-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::term::private_history();
        std::env::set_var("GGL_KEEP_DIR", &dir);
        let mut child = Command::new(&old).arg("keep").env("GGL_KEEP_DIR", &dir).spawn().expect("예전 키퍼");
        // 앱의 `start`처럼 끝나면 거둔다 (안 거두면 좀비로 남아 물러나기가 끝나기를 못 본다)
        std::thread::spawn(move || child.wait());
        let until = Instant::now() + Duration::from_secs(5);
        while running().is_none() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        let first_keeper = running().expect("예전 키퍼가 답해요");
        // `spawn`은 먼저 키퍼를 새 빌드로 바꾸니 예전 키퍼에 바로 청한다
        let made = request(json!({ "op": "spawn", "kind": "shell", "cwd": "/tmp", "args": [] }), Duration::from_secs(10)).expect("셸 자리");
        let id = made["id"].as_str().expect("자리 번호").to_string();
        std::thread::sleep(Duration::from_millis(1500));
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        let first = wait_pids(&id, 1, 5);
        let listed_old = list().unwrap().iter().any(|p| p.id == id);
        assert_eq!(running().map(|k| k.pid), Some(first_keeper.pid), "아직 예전 키퍼여야 해요");
        ensure().expect("새 키퍼로 바꾸기");
        let new_keeper = running().expect("새 키퍼");
        let listed_new = list().unwrap().iter().any(|p| p.id == id);
        write(&id, "echo \"pid=$$.\"\r").unwrap();
        let pids = wait_pids(&id, 2, 5);
        println!("예전 키퍼 {} (판 {}) → 새 키퍼 {} (판 {}), 셸 {pids:?}", first_keeper.pid, first_keeper.version, new_keeper.pid, new_keeper.version);
        kill(&id).ok();
        std::thread::sleep(Duration::from_millis(800));
        stop();
        assert!(listed_old, "예전 키퍼의 목록(`panes`)을 읽어야 해요");
        assert_ne!(first_keeper.pid, new_keeper.pid, "새 빌드면 키퍼를 바꿔야 해요");
        assert!(listed_new, "새 키퍼의 목록(`slots`)을 읽어야 해요");
        assert!(first.len() == 1 && pids.len() >= 2 && pids.iter().all(|p| *p == first[0]), "같은 셸이어야 해요: {pids:?}");
    }

    /// `outlives_the_app_that_started_it`가 띄우는 앱 대신: 키퍼를 띄우고 셸 자리 하나에 붙은 채 기다린다
    #[test]
    #[ignore]
    fn app_stand_in() {
        let Some(note) = std::env::var_os("GGL_KEEP_STAND_IN") else { return };
        ensure().expect("키퍼");
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        let _a = attach(&id, 24, 80, true, |_| {}, || {}).expect("붙어요");
        std::fs::write(note, &id).unwrap();
        std::thread::sleep(Duration::from_secs(60));
    }

    /// 셸 자리: `cd`한 폴더와 앞에서 도는 프로그램을 알고, 키퍼가 죽어도 같은 번호·그 폴더로 남는다 (판 4부터는 홀더 안의 같은 셸):
    /// `cargo build && GGL_KEEP_BIN=$PWD/target/debug/skein cargo test keeps_shells_in_their_folder -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn keeps_shells_in_their_folder() {
        let dir = test_keep("shells");
        let sub = dir.join("안쪽 폴더");
        std::fs::create_dir_all(&sub).unwrap();
        let sub = sub.canonicalize().unwrap().to_string_lossy().into_owned();
        let id = spawn("shell", "/tmp", &[]).expect("셸 자리");
        std::thread::sleep(Duration::from_millis(1500));
        write(&id, &format!("cd {}\r", quote(&sub))).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        write(&id, "sleep 30\r").unwrap();
        std::thread::sleep(Duration::from_millis(800));
        let seen_busy = list().unwrap().into_iter().find(|p| p.id == id).unwrap();
        println!("도는 중: cwd={:?} program={:?} busy={}", seen_busy.cwd, seen_busy.program, seen_busy.busy);
        write(&id, "\u{3}").unwrap();
        // 폴더가 바뀐 것을 복구 기록에 적을 때까지 (2초마다 본다)
        std::thread::sleep(Duration::from_secs(3));
        let record = std::fs::read_to_string(dir.join("slots.json")).unwrap_or_default();
        let pid = running().unwrap().pid;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        std::thread::sleep(Duration::from_secs(1));
        assert!(revive_if_needed().expect("복구"), "셸 기록이 있으면 키퍼를 띄워야 해요");
        std::thread::sleep(Duration::from_millis(1500));
        let back = list().unwrap().into_iter().find(|p| p.id == id);
        println!("기록: {record}\n복구한 셸: {back:?}");
        kill(&id).ok();
        std::thread::sleep(Duration::from_millis(500));
        stop();
        assert_eq!(seen_busy.cwd, sub);
        assert_eq!(seen_busy.program.as_deref(), Some("sleep"));
        let back = back.expect("같은 번호로 다시 떠야 해요");
        assert_eq!((back.kind.as_str(), back.cwd.as_str()), ("shell", sub.as_str()));
    }

    /// 키퍼가 붙이는 옵션은 빼고 사람이 준 것만 남긴다
    #[test]
    fn keeps_only_the_users_launch_args() {
        let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            base_args(&a(&["--dangerously-skip-permissions", "--resume", "abc", "--settings", "/x y/s.json", "--model=opus"])),
            a(&["--dangerously-skip-permissions", "--model=opus"])
        );
        assert_eq!(base_args(&a(&["--session-id=1", "--continue", "-a", "never"])), a(&["-a", "never"]));
    }

    /// Codex 대화 기록에서 이 폴더, 이 자리를 띄운 뒤의 대화 번호를 찾는다 (다른 자리가 쓰는 것은 빼고)
    #[test]
    fn finds_the_codex_session_of_a_slot() {
        let home = std::env::temp_dir().join(format!("skein-codex-{}", std::process::id()));
        let day = home.join("sessions/2026/12/08");
        std::fs::create_dir_all(&day).unwrap();
        let meta = |id: &str, cwd: &str| format!("{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{id}\",\"cwd\":\"{cwd}\"}}}}\n");
        std::fs::write(day.join("rollout-a-1.jsonl"), meta("one", "/w")).unwrap();
        std::fs::write(day.join("rollout-b-2.jsonl"), meta("two", "/other")).unwrap();
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(day.join("rollout-c-3.jsonl"), meta("three", "/w")).unwrap();
        std::env::set_var("CODEX_HOME", &home);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        assert_eq!(codex_session("/w", now, &[]).as_deref(), Some("three"));
        assert_eq!(codex_session("/w", now, &["three".into()]).as_deref(), Some("one"));
        assert_eq!(codex_session("/nowhere", now, &[]), None);
        std::env::remove_var("CODEX_HOME");
        let _ = std::fs::remove_dir_all(&home);
    }

    /// 시킨 일을 하다 쉬면 끝남, 허락을 기다리다 쉬면 쉼, 모르면 그대로
    #[test]
    fn settles_done_and_idle() {
        use crate::detect::Seen::*;
        assert_eq!(settle("unknown", Some(Idle), false, false), "idle");
        assert_eq!(settle("idle", Some(Working), true, false), "working");
        assert_eq!(settle("working", Some(Idle), true, false), "done");
        assert_eq!(settle("done", Some(Idle), false, true), "done");
        assert_eq!(settle("blocked", Some(Idle), true, false), "idle");
        assert_eq!(settle("working", Some(Blocked), true, false), "blocked");
        assert_eq!(settle("working", None, true, false), "working");
        // 켤 때 잠깐 일하는 표시(Codex)는 시킨 일이 아니다
        assert_eq!(settle("working", Some(Idle), false, false), "idle");
        // 안 읽은 채 스스로 다시 일하고(Monitor 알림) 쉬어도 안 읽음이 남는다
        assert_eq!(settle("working", Some(Idle), false, true), "done");
        // 복구한 뒤 처음 쉬는 화면: 안 읽음이던 자리는 끝남으로
        assert_eq!(settle("unknown", Some(Idle), false, true), "done");
    }

    /// 묻는 말에 키퍼가 답한다: 커서 위치, 터미널 종류, 바탕 색
    #[test]
    fn answers_terminal_queries() {
        let mut vt = vt100::Parser::new_with_callbacks(
            NonZeroU16::new(10).unwrap(),
            NonZeroU16::new(40).unwrap(),
            0,
            Answers { dark: true, ..Default::default() },
        );
        vt.process(b"ab\r\ncd\x1b[6n\x1b[c\x1b]11;?\x1b\\\x1b[?1004h");
        let cb = vt.callbacks();
        assert_eq!(String::from_utf8_lossy(&cb.replies), "\x1b[2;3R\x1b[?1;2c\x1b]11;rgb:2c2c/2d2d/3131\x1b\\");
        assert!(cb.focus_events);
    }

    /// 다시 붙었을 때 보내는 화면: 대체 화면이면 그 화면, 셸이면 위로 넘어간 줄까지
    #[test]
    fn restores_the_screen_and_scrollback() {
        let mut vt = vt100::Parser::new_with_callbacks(
            NonZeroU16::new(3).unwrap(),
            NonZeroU16::new(20).unwrap(),
            SCROLLBACK,
            Answers::default(),
        );
        vt.process(b"one\r\ntwo\r\nthree\r\nfour\r\nfive");
        let text = String::from_utf8(restore(&mut vt)).unwrap();
        let mut again = vt100::Parser::new(NonZeroU16::new(3).unwrap(), NonZeroU16::new(20).unwrap(), 10);
        again.process(text.as_bytes());
        assert_eq!(again.screen().contents(), "three\nfour\nfive");
        again.screen_mut().set_scrollback(2);
        assert_eq!(again.screen().contents(), "one\ntwo\nthree");

        vt.process(b"\x1b[?1049h\x1b[H\x1b[2JCLAUDE\x1b[?2004h\x1b[?1000h\x1b[?1006h");
        let text = String::from_utf8(restore(&mut vt)).unwrap();
        assert!(text.contains("\x1b[?1049h"));
        let mut again = vt100::Parser::new(NonZeroU16::new(3).unwrap(), NonZeroU16::new(20).unwrap(), 10);
        again.process(text.as_bytes());
        assert!(again.screen().alternate_screen());
        assert_eq!(again.screen().contents(), "CLAUDE");
        assert!(again.screen().bracketed_paste());
        assert_eq!(again.screen().mouse_protocol_mode(), vt100::MouseProtocolMode::PressRelease);
    }
}
