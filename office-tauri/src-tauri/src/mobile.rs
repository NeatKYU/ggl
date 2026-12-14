//! 브리지 (2026-12-09, 예전 이름 연결 다리): 폰 앱(`office-tauri/mobile`, Flutter)이 같은 Wi-Fi에서 맥의 키퍼 에이전트를 보고, 글을 보내고,
//! 허락·거절한다. 키퍼는 그대로 두고 키퍼에 이미 있는 지켜보기(`keep::watch`·`list`)와 붙기(`keep::attach`)를 폰에 이어 준다.
//!
//! - 켰을 때만 TCP 포트(`PORT`, 쓰고 있으면 아무 포트)를 열고 Bonjour(`_skein._tcp`)로 알린다. 설정 › 폰 연결에서 켜고 끈다.
//! - 암호화: Noise IK (`NOISE`). 맥 열쇠(처음 켤 때 만든 X25519 열쇠, `<앱 데이터>/mobile/key`)의 공개 열쇠를 QR로 건네서
//!   폰은 그 열쇠만 믿는다. 폰도 자기 열쇠를 만들어 첫 메시지에 (암호화해서) 보내고, 맥은 등록된 폰 열쇠만 받는다.
//!   처음 등록은 QR에 든 한 번 쓰는 코드(5분)로. 같은 Wi-Fi의 다른 사람이 가로채도 못 읽고, 등록 안 된 폰은 못 붙는다.
//!   2단계(중계 서버)도 이 암호화를 그대로 써서 서버는 내용을 못 읽는다.
//! - 틀: [길이 2바이트(빅 엔디언)][Noise 메시지]. 풀린 내용은 첫 바이트가 `{`면 JSON, `OUT`이면 붙은 자리의 화면 출력.
//!   폰 → 맥: attach {id, rows, cols, dark} · detach · input {data} · send {text}(글 + 잠깐 뒤 Enter) · resize {rows, cols}
//!   · answer {yes}(허락 = Enter, 거절 = Esc) · ping. 맥 → 폰: panes {panes} · attached {id} · ended {id} · error {error} · pong.
//! - 폰이 붙으면 그 자리를 폰 크기로 바꾼다. 폰이 떨어지면 `left`로 Skein 화면에 알려서 대화창이 제 크기를 다시 보낸다.
//! - Skein 앱이 켜져 있을 때만 돈다 (키퍼처럼 따로 떠 있지 않는다).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::keep;

pub const NOISE: &str = "Noise_IK_25519_ChaChaPoly_SHA256";
pub const PROLOGUE: &[u8] = b"skein-mobile/1";
/// 처음 고르는 포트 (쓰고 있으면 아무 포트, 고른 포트는 저장해서 다음에도 쓴다)
const PORT: u16 = 47821;
/// QR의 한 번 쓰는 코드가 살아 있는 시간
const PAIR_FOR: Duration = Duration::from_secs(300);
/// Noise 메시지 한 개의 최대 길이
const MAX_MSG: usize = 65535;
/// 화면 출력을 한 메시지에 담는 최대 길이 (암호 꼬리표 16바이트 + 종류 1바이트 자리를 남긴다)
const OUT_CHUNK: usize = 60_000;
/// 화면 출력 메시지의 첫 바이트
const OUT: u8 = 1;
/// 폰이 이만큼 아무 말이 없으면 끊는다 (폰은 15초마다 ping)
const IDLE: Duration = Duration::from_secs(45);
/// 폰으로 보낼 화면 출력 줄 (폰이 못 따라오면 붙기를 끊고 폰이 다시 붙는다: 다시 붙으면 지금 화면부터)
const OUT_QUEUE: usize = 512;

trait LockOk<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T>;
}
impl<T> LockOk<T> for Mutex<T> {
    fn lock_ok(&self) -> MutexGuard<'_, T> {
        self.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut b);
    }
    b
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[cfg(test)]
fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

/// 등록된 폰
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Phone {
    pub id: String,
    pub name: String,
    /// 폰 공개 열쇠 (16진수)
    pub key: String,
    /// 등록한 때, 마지막으로 붙은 때 (유닉스 초)
    pub added: u64,
    pub last: u64,
}

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    on: bool,
    port: Option<u16>,
    phones: Vec<Phone>,
}

/// 설정 화면에 보여 줄 것
#[derive(Serialize, Clone)]
pub struct Status {
    pub on: bool,
    pub port: Option<u16>,
    /// 폰이 찾아올 맥 주소들 (같은 Wi-Fi의 IPv4)
    pub addrs: Vec<String>,
    pub mac: String,
    pub phones: Vec<PhoneStatus>,
    /// QR이 살아 있으면 남은 초
    pub pairing: Option<u64>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct PhoneStatus {
    #[serde(flatten)]
    pub phone: Phone,
    pub online: bool,
    /// 지금 보고 있는 자리
    pub viewing: Option<String>,
}

struct Listening {
    stop: Arc<AtomicBool>,
    port: u16,
    _bonjour: Bonjour,
}

struct State {
    saved: Saved,
    private: Vec<u8>,
    public: Vec<u8>,
    pairing: Option<(String, Instant)>,
    listening: Option<Listening>,
    conns: HashMap<u64, Arc<Conn>>,
    error: Option<String>,
    /// 키퍼 지켜보기 스레드를 띄웠다 (하나만)
    watching: bool,
}

pub struct Bridge {
    dir: PathBuf,
    state: Mutex<State>,
    next: AtomicU64,
    /// 폰이 자리에서 떨어졌다 (Skein 대화창이 크기를 다시 보낸다)
    left: Box<dyn Fn(&str) + Send + Sync>,
    /// 설정 화면이 다시 읽을 것이 생겼다 (폰이 붙거나 떨어지거나 등록됐다)
    changed: Box<dyn Fn() + Send + Sync>,
}

impl Bridge {
    /// `dir` = `<앱 데이터>/mobile`. 켜 둔 채로 앱을 껐으면 다시 켠다.
    pub fn new(dir: PathBuf, left: impl Fn(&str) + Send + Sync + 'static, changed: impl Fn() + Send + Sync + 'static) -> Arc<Bridge> {
        let mut saved: Saved =
            std::fs::read(dir.join("phones.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // 폰은 한 대만 (2026-12-09, Orca처럼). 예전에 여러 대 등록했으면 마지막에 붙은 폰만 남긴다
        if saved.phones.len() > 1 {
            saved.phones.sort_by_key(|p| p.last);
            saved.phones.drain(..saved.phones.len() - 1);
        }
        let (private, public) = load_key(&dir);
        let on = saved.on;
        let b = Arc::new(Bridge {
            dir,
            state: Mutex::new(State {
                saved,
                private,
                public,
                pairing: None,
                listening: None,
                conns: HashMap::new(),
                error: None,
                watching: false,
            }),
            next: AtomicU64::new(1),
            left: Box::new(left),
            changed: Box::new(changed),
        });
        if on {
            let _ = b.set(true);
        }
        b
    }

    fn save(&self, st: &State) {
        let _ = std::fs::create_dir_all(&self.dir);
        let tmp = self.dir.join("phones.json.tmp");
        if let Ok(b) = serde_json::to_vec_pretty(&st.saved) {
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(&tmp, self.dir.join("phones.json"));
            }
        }
    }

    pub fn status(&self) -> Status {
        let st = self.state.lock_ok();
        let online: HashMap<&str, Option<String>> =
            st.conns.values().map(|c| (c.phone.as_str(), c.attached.lock_ok().as_ref().map(|a| a.id.clone()))).collect();
        Status {
            on: st.listening.is_some(),
            port: st.listening.as_ref().map(|l| l.port),
            addrs: lan_addrs(),
            mac: mac_name(),
            phones: st
                .saved
                .phones
                .iter()
                .map(|p| PhoneStatus { phone: p.clone(), online: online.contains_key(p.id.as_str()), viewing: online.get(p.id.as_str()).cloned().flatten() })
                .collect(),
            pairing: st.pairing.as_ref().and_then(|(_, until)| until.checked_duration_since(Instant::now())).map(|d| d.as_secs()),
            error: st.error.clone(),
        }
    }

    /// 켜고 끈다. 끄면 붙어 있던 폰도 끊는다.
    pub fn set(self: &Arc<Self>, on: bool) -> Result<Status, String> {
        {
            let mut st = self.state.lock_ok();
            st.saved.on = on;
            self.save(&st);
            if on && st.listening.is_none() {
                match self.listen(st.saved.port.unwrap_or(PORT), &hex(&st.public)) {
                    Ok(l) => {
                        st.saved.port = Some(l.port);
                        self.save(&st);
                        st.listening = Some(l);
                        st.error = None;
                        if !st.watching {
                            st.watching = true;
                            let me = self.clone();
                            std::thread::spawn(move || me.watch());
                        }
                    }
                    Err(e) => st.error = Some(format!("포트를 열지 못했어요: {e}")),
                }
            } else if !on {
                if let Some(l) = st.listening.take() {
                    l.stop.store(true, Ordering::SeqCst);
                    // 막혀 있는 accept를 깨운다
                    let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], l.port).into(), Duration::from_millis(300));
                }
                st.pairing = None;
                for c in st.conns.values() {
                    c.close();
                }
            }
        }
        (self.changed)();
        Ok(self.status())
    }

    /// 폰을 등록할 QR에 넣을 주소: 맥 이름·주소·포트·공개 열쇠·한 번 쓰는 코드 (5분). 꺼져 있으면 켠다.
    pub fn pair(self: &Arc<Self>) -> Result<String, String> {
        if self.state.lock_ok().listening.is_none() {
            self.set(true)?;
        }
        let mut st = self.state.lock_ok();
        let port = st.listening.as_ref().map(|l| l.port).ok_or_else(|| st.error.clone().unwrap_or_else(|| "포트를 열지 못했어요".into()))?;
        let code = hex(&random(16));
        st.pairing = Some((code.clone(), Instant::now() + PAIR_FOR));
        let addrs = lan_addrs();
        if addrs.is_empty() {
            return Err("이 맥이 Wi-Fi(또는 유선)에 연결돼 있지 않아요".into());
        }
        Ok(format!(
            "skein://pair?v=1&n={}&a={}&p={port}&k={}&c={code}",
            url_encode(&mac_name()),
            addrs.join(","),
            hex(&st.public)
        ))
    }

    /// 그 폰을 지운다 (붙어 있으면 끊는다)
    pub fn forget(&self, id: &str) {
        {
            let mut st = self.state.lock_ok();
            st.saved.phones.retain(|p| p.id != id);
            self.save(&st);
            for c in st.conns.values().filter(|c| c.phone == id) {
                c.close();
            }
        }
        (self.changed)();
    }

    fn listen(self: &Arc<Self>, port: u16, public: &str) -> std::io::Result<Listening> {
        let l = TcpListener::bind(("0.0.0.0", port)).or_else(|_| TcpListener::bind(("0.0.0.0", 0)))?;
        let port = l.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let quit = stop.clone();
        let me = self.clone();
        std::thread::spawn(move || {
            for s in l.incoming() {
                if quit.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(s) = s {
                    let me = me.clone();
                    std::thread::spawn(move || me.serve(s));
                }
            }
        });
        Ok(Listening { stop, port, _bonjour: Bonjour::register(&mac_name(), port, &public[..public.len().min(16)]) })
    }

    /// 자리가 생기거나 끝나거나 상태가 바뀌면 붙어 있는 폰들에 목록을 보낸다. 키퍼가 없으면 3초마다 다시 본다.
    fn watch(self: Arc<Self>) {
        loop {
            let me = self.clone();
            let _ = keep::watch(&move || me.broadcast());
            std::thread::sleep(Duration::from_secs(3));
            if self.state.lock_ok().conns.is_empty() {
                // 폰이 없으면 키퍼를 붙잡지 않게 천천히 (키퍼는 지켜보는 것이 없으면 스스로 끝난다)
                std::thread::sleep(Duration::from_secs(7));
            }
        }
    }

    fn broadcast(&self) {
        let conns: Vec<Arc<Conn>> = self.state.lock_ok().conns.values().cloned().collect();
        if conns.is_empty() {
            return;
        }
        let msg = json!({ "t": "panes", "panes": panes() });
        for c in conns {
            c.json(&msg);
        }
    }

    /// 등록된 폰이면 들인다. 처음 보는 폰은 QR의 코드가 맞아야 등록한다.
    fn admit(&self, key: &[u8], name: &str, code: Option<&str>) -> Result<Phone, String> {
        let mut st = self.state.lock_ok();
        let key = hex(key);
        if let Some(p) = st.saved.phones.iter_mut().find(|p| p.key == key) {
            p.last = now();
            let p = p.clone();
            self.save(&st);
            return Ok(p);
        }
        let Some(code) = code else {
            return Err("이 폰은 등록되지 않았어요. Skein 설정 › 폰 연결에서 QR을 띄워 다시 찍어 주세요".into());
        };
        match &st.pairing {
            Some((want, until)) if want == code && Instant::now() < *until => {}
            Some((want, _)) if want == code => return Err("QR이 만료됐어요 (5분). Skein에서 QR을 다시 띄워 주세요".into()),
            _ => return Err("QR이 맞지 않아요. Skein에서 지금 띄운 QR을 찍어 주세요".into()),
        }
        st.pairing = None;
        // 폰은 한 대만: 새 폰을 등록하면 전에 등록한 폰은 지우고 그 연결도 끊는다
        st.saved.phones.clear();
        for c in st.conns.values() {
            c.close();
        }
        let name: String = name.chars().take(40).collect();
        let p = Phone { id: hex(&random(4)), name: if name.trim().is_empty() { "폰".into() } else { name }, key, added: now(), last: now() };
        st.saved.phones.push(p.clone());
        self.save(&st);
        Ok(p)
    }

    fn serve(self: Arc<Self>, mut stream: TcpStream) {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));
        let private = self.state.lock_ok().private.clone();
        let (noise, phone) = match handshake(&mut stream, &private, |key, hello| {
            self.admit(key, hello["name"].as_str().unwrap_or_default(), hello["code"].as_str())
        }) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("폰 연결을 받지 않았어요: {e}");
                return;
            }
        };
        let (Ok(reader), Ok(ctl)) = (stream.try_clone(), stream.try_clone()) else { return };
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::sync_channel::<(u64, Vec<u8>)>(OUT_QUEUE);
        let conn = Arc::new(Conn {
            phone: phone.id.clone(),
            ctl,
            out: Mutex::new(Out { stream, noise, buf: vec![0u8; MAX_MSG] }),
            attached: Mutex::new(None),
            gen: AtomicU64::new(0),
            tx,
        });
        {
            let mut st = self.state.lock_ok();
            // 연결도 하나만: 남아 있는 연결은 같은 폰이 끊긴 줄 모르고 남긴 것이라 닫는다
            for c in st.conns.values() {
                c.close();
            }
            st.conns.insert(id, conn.clone());
        }
        (self.changed)();
        // 화면 출력: 밀려 있는 것을 모아서 보낸다. 연결이 끝나 Conn이 사라지면 줄이 닫혀서 이 스레드도 끝난다.
        let weak: Weak<Conn> = Arc::downgrade(&conn);
        std::thread::spawn(move || {
            while let Ok((gen, mut data)) = rx.recv() {
                let Some(sender) = weak.upgrade() else { return };
                while data.len() < OUT_CHUNK {
                    match rx.try_recv() {
                        Ok((g, more)) if g == gen => data.extend_from_slice(&more),
                        Ok(_) => {}
                        Err(_) => break,
                    }
                }
                if gen != sender.gen.load(Ordering::SeqCst) {
                    continue;
                }
                for part in data.chunks(OUT_CHUNK) {
                    let mut msg = Vec::with_capacity(part.len() + 1);
                    msg.push(OUT);
                    msg.extend_from_slice(part);
                    if sender.send(&msg).is_err() {
                        sender.close();
                        return;
                    }
                }
            }
        });
        conn.json(&json!({ "t": "panes", "panes": panes() }));
        self.read_loop(&conn, reader);
        let left = conn.detach();
        conn.close();
        self.state.lock_ok().conns.remove(&id);
        if let Some(pane) = left {
            (self.left)(&pane);
        }
        (self.changed)();
    }

    fn read_loop(self: &Arc<Self>, conn: &Arc<Conn>, mut reader: TcpStream) {
        let _ = reader.set_read_timeout(Some(IDLE));
        let mut plain = vec![0u8; MAX_MSG];
        loop {
            let Ok(frame) = read_frame(&mut reader) else { return };
            let n = match conn.out.lock_ok().noise.read_message(&frame, &mut plain) {
                Ok(n) => n,
                Err(_) => return,
            };
            let Ok(v) = serde_json::from_slice::<Value>(&plain[..n]) else { continue };
            self.handle(conn, &v);
        }
    }

    fn handle(self: &Arc<Self>, conn: &Arc<Conn>, v: &Value) {
        let num = |k: &str, d: u64| v[k].as_u64().unwrap_or(d).clamp(4, 500) as u16;
        match v["op"].as_str().unwrap_or_default() {
            "attach" => {
                let id = v["id"].as_str().unwrap_or_default().to_string();
                let before = conn.detach();
                if let Some(p) = before.filter(|p| *p != id) {
                    (self.left)(&p);
                }
                let info = keep::list().ok().and_then(|l| l.into_iter().find(|p| p.id == id));
                let Some(info) = info else {
                    return conn.json(&json!({ "t": "error", "error": "그 자리가 없어요" }));
                };
                let gen = conn.gen.fetch_add(1, Ordering::SeqCst) + 1;
                let (tx, slow, end, ended, behind) = (conn.tx.clone(), conn.clone(), conn.clone(), id.clone(), id.clone());
                let attached = keep::attach(
                    &id,
                    num("rows", 40),
                    num("cols", 50),
                    v["dark"].as_bool().unwrap_or(true),
                    move |data| {
                        // 폰이 못 따라와서 줄이 차면 이 붙기는 버린다 (폰이 ended를 받고 다시 붙는다: 지금 화면부터)
                        if tx.try_send((gen, data)).is_err() && slow.gen.load(Ordering::SeqCst) == gen && slow.detach().is_some() {
                            slow.json(&json!({ "t": "ended", "id": behind, "slow": true }));
                        }
                    },
                    move || {
                        if end.gen.load(Ordering::SeqCst) == gen {
                            end.attached.lock_ok().take();
                            end.json(&json!({ "t": "ended", "id": ended }));
                        }
                    },
                );
                match attached {
                    Ok(a) => {
                        *conn.attached.lock_ok() = Some(Att { id: id.clone(), keep: a });
                        if info.status == "done" {
                            let _ = keep::seen(&id);
                        }
                        conn.json(&json!({ "t": "attached", "id": id }));
                    }
                    Err(e) => conn.json(&json!({ "t": "error", "error": e })),
                }
                (self.changed)();
            }
            "detach" => {
                if let Some(p) = conn.detach() {
                    (self.left)(&p);
                }
                (self.changed)();
            }
            "input" => conn.input(v["data"].as_str().unwrap_or_default().as_bytes()),
            "send" => {
                // 글을 넣고 조금 뒤에 Enter (한 번에 보내면 에이전트가 붙여넣기로 보고 Enter를 줄바꿈으로 넣는다)
                let text: String = v["text"].as_str().unwrap_or_default().replace(['\r', '\n'], " ");
                if !text.is_empty() {
                    conn.input(text.as_bytes());
                    std::thread::sleep(Duration::from_millis(150));
                }
                conn.input(b"\r");
            }
            "answer" => conn.input(if v["yes"].as_bool() == Some(true) { b"\r" } else { b"\x1b" }),
            "resize" => {
                if let Some(a) = conn.attached.lock_ok().as_mut() {
                    a.keep.resize(num("rows", 40), num("cols", 50));
                }
            }
            "ping" => conn.json(&json!({ "t": "pong" })),
            _ => {}
        }
    }
}

struct Out {
    stream: TcpStream,
    noise: snow::TransportState,
    buf: Vec<u8>,
}

struct Att {
    id: String,
    keep: keep::Attached,
}

struct Conn {
    phone: String,
    /// 끊을 때만 쓰는 같은 소켓 (보내는 쪽이 잠금을 쥐고 막혀 있어도 끊을 수 있게)
    ctl: TcpStream,
    out: Mutex<Out>,
    attached: Mutex<Option<Att>>,
    /// 붙기 번호: 예전 붙기에서 늦게 온 출력·끝남은 버린다
    gen: AtomicU64,
    tx: mpsc::SyncSender<(u64, Vec<u8>)>,
}

impl Conn {
    fn send(&self, plain: &[u8]) -> std::io::Result<()> {
        let mut o = self.out.lock_ok();
        let Out { stream, noise, buf } = &mut *o;
        let n = noise.write_message(plain, buf).map_err(std::io::Error::other)?;
        stream.write_all(&(n as u16).to_be_bytes())?;
        stream.write_all(&buf[..n])
    }

    fn json(&self, v: &Value) {
        if self.send(v.to_string().as_bytes()).is_err() {
            self.close();
        }
    }

    fn input(&self, data: &[u8]) {
        if let Some(a) = self.attached.lock_ok().as_mut() {
            let _ = a.keep.input(data);
        }
    }

    /// 붙기를 끝낸다. 붙어 있던 자리 id
    fn detach(&self) -> Option<String> {
        self.gen.fetch_add(1, Ordering::SeqCst);
        let a = self.attached.lock_ok().take()?;
        a.keep.close();
        Some(a.id)
    }

    fn close(&self) {
        let _ = self.ctl.shutdown(std::net::Shutdown::Both);
    }
}

fn read_frame(r: &mut impl Read) -> std::io::Result<Vec<u8>> {
    let mut head = [0u8; 2];
    r.read_exact(&mut head)?;
    let mut b = vec![0u8; u16::from_be_bytes(head) as usize];
    r.read_exact(&mut b)?;
    Ok(b)
}

fn write_frame(w: &mut impl Write, b: &[u8]) -> std::io::Result<()> {
    w.write_all(&(b.len() as u16).to_be_bytes())?;
    w.write_all(b)?;
    w.flush()
}

/// Noise IK 응답 쪽. 첫 메시지의 내용(JSON: name, code)과 폰 공개 열쇠로 `admit`이 들일지 정한다. 거절해도 이유는 암호화해서 보낸다.
fn handshake(
    stream: &mut TcpStream,
    private: &[u8],
    admit: impl FnOnce(&[u8], &Value) -> Result<Phone, String>,
) -> Result<(snow::TransportState, Phone), String> {
    let e = |e: snow::Error| e.to_string();
    let mut hs = snow::Builder::new(NOISE.parse().map_err(e)?)
        .local_private_key(private)
        .map_err(e)?
        .prologue(PROLOGUE)
        .map_err(e)?
        .build_responder()
        .map_err(e)?;
    let first = read_frame(stream).map_err(|e| e.to_string())?;
    let mut plain = vec![0u8; MAX_MSG];
    let n = hs.read_message(&first, &mut plain).map_err(e)?;
    let hello: Value = serde_json::from_slice(&plain[..n]).unwrap_or_default();
    let key = hs.get_remote_static().ok_or("폰 열쇠가 없어요")?.to_vec();
    let verdict = admit(&key, &hello);
    let reply = match &verdict {
        Ok(p) => json!({ "ok": true, "mac": mac_name(), "phone": p.id }),
        Err(err) => json!({ "ok": false, "error": err }),
    };
    let mut out = vec![0u8; MAX_MSG];
    let n = hs.write_message(reply.to_string().as_bytes(), &mut out).map_err(e)?;
    write_frame(stream, &out[..n]).map_err(|e| e.to_string())?;
    let phone = verdict?;
    Ok((hs.into_transport_mode().map_err(e)?, phone))
}

/// 맥 열쇠: 처음이면 만들어 둔다 (비밀 32바이트 + 공개 32바이트, 나만 읽게)
fn load_key(dir: &Path) -> (Vec<u8>, Vec<u8>) {
    let file = dir.join("key");
    if let Ok(b) = std::fs::read(&file) {
        if b.len() == 64 {
            return (b[..32].to_vec(), b[32..].to_vec());
        }
    }
    let kp = snow::Builder::new(NOISE.parse().expect("Noise 이름")).generate_keypair().expect("열쇠를 만들어요");
    let _ = std::fs::create_dir_all(dir);
    let mut b = kp.private.clone();
    b.extend_from_slice(&kp.public);
    use std::os::unix::fs::OpenOptionsExt;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).write(true).truncate(true).mode(0o600).open(&file) {
        let _ = f.write_all(&b);
    }
    (kp.private, kp.public)
}

/// 폰에 보낼 자리 목록 (에이전트가 앞에 떠 있는 자리 = 에이전트, 나머지 = 터미널)
fn panes() -> Vec<Value> {
    let home = std::env::var("HOME").unwrap_or_default();
    keep::list()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            let agent = p.busy && p.kind != "shell";
            let folder = if p.cwd == home {
                "홈 (~)".to_string()
            } else {
                Path::new(&p.cwd).file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_else(|| p.cwd.clone())
            };
            let kind = p.name.clone().unwrap_or_else(|| kind_name(&p.kind));
            // 막 띄워서 제목이 비었거나 띄운 명령 그대로면 "폴더 · Claude". 앞의 상태 글자(✳·◐ …)는 맥 목록처럼 뗀다
            let title = crate::office::strip_title(&p.kind, &p.title);
            let title = title.as_str();
            let launched = title.is_empty() || title.starts_with(&p.kind) || !agent && title.contains('@');
            let name = if !agent {
                p.program.clone().map(|g| format!("{folder} · {g}")).unwrap_or_else(|| folder.clone())
            } else if launched {
                format!("{folder} · {kind}")
            } else {
                title.to_string()
            };
            json!({
                "id": p.id, "kind": p.kind, "name": name, "folder": folder, "cwd": p.cwd, "status": p.status,
                "agent": agent, "program": p.program, "started": p.started,
            })
        })
        .collect()
}

fn kind_name(kind: &str) -> String {
    match kind {
        "claude" => "Claude".into(),
        "codex" => "Codex".into(),
        "shell" => "터미널".into(),
        k => {
            let mut c = k.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        }
    }
}

/// 맥 이름 (시스템 설정 › 일반 › 정보의 이름)
fn mac_name() -> String {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(computer_name).clone()
}

fn computer_name() -> String {
    std::process::Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Mac".into())
}

/// 같은 네트워크의 폰이 찾아올 IPv4 주소들 (사설 주소만, Wi-Fi·유선 en*을 먼저)
pub fn lan_addrs() -> Vec<String> {
    let mut out: Vec<(bool, String)> = Vec::new();
    unsafe {
        let mut ifa: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut ifa) != 0 {
            return Vec::new();
        }
        let mut p = ifa;
        while !p.is_null() {
            let i = &*p;
            p = i.ifa_next;
            if i.ifa_addr.is_null() || (*i.ifa_addr).sa_family as i32 != libc::AF_INET {
                continue;
            }
            if i.ifa_flags & (libc::IFF_UP as u32) == 0 || i.ifa_flags & (libc::IFF_LOOPBACK as u32) != 0 {
                continue;
            }
            let sin = &*(i.ifa_addr as *const libc::sockaddr_in);
            let ip = std::net::Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
            if !ip.is_private() {
                continue;
            }
            let name = std::ffi::CStr::from_ptr(i.ifa_name).to_string_lossy();
            out.push((name.starts_with("en"), ip.to_string()));
        }
        libc::freeifaddrs(ifa);
    }
    out.sort_by_key(|(en, _)| !*en);
    let mut seen = Vec::new();
    for (_, ip) in out {
        if !seen.contains(&ip) {
            seen.push(ip);
        }
    }
    seen
}

fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Bonjour로 "_skein._tcp"를 알린다 (macOS에 들어 있는 dns_sd). 놓으면 알리기를 그만둔다.
/// 폰은 맥 주소가 바뀌어도 이 이름과 TXT의 k(공개 열쇠 앞 16글자)로 다시 찾는다.
struct Bonjour(*mut std::ffi::c_void);
unsafe impl Send for Bonjour {}

extern "C" {
    fn DNSServiceRegister(
        sd_ref: *mut *mut std::ffi::c_void,
        flags: u32,
        interface_index: u32,
        name: *const std::ffi::c_char,
        regtype: *const std::ffi::c_char,
        domain: *const std::ffi::c_char,
        host: *const std::ffi::c_char,
        port: u16,
        txt_len: u16,
        txt: *const std::ffi::c_void,
        callback: *const std::ffi::c_void,
        context: *mut std::ffi::c_void,
    ) -> i32;
    fn DNSServiceRefDeallocate(sd_ref: *mut std::ffi::c_void);
}

impl Bonjour {
    fn register(name: &str, port: u16, key: &str) -> Bonjour {
        let name = std::ffi::CString::new(name.replace('\0', "")).unwrap_or_default();
        let kind = std::ffi::CString::new("_skein._tcp").unwrap();
        let entry = format!("k={key}");
        let mut txt = vec![entry.len() as u8];
        txt.extend_from_slice(entry.as_bytes());
        let mut r: *mut std::ffi::c_void = std::ptr::null_mut();
        let err = unsafe {
            DNSServiceRegister(
                &mut r,
                0,
                0,
                name.as_ptr(),
                kind.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                port.to_be(),
                txt.len() as u16,
                txt.as_ptr().cast(),
                std::ptr::null(),
                std::ptr::null_mut(),
            )
        };
        if err != 0 {
            eprintln!("Bonjour로 알리지 못했어요: {err}");
            return Bonjour(std::ptr::null_mut());
        }
        Bonjour(r)
    }
}

impl Drop for Bonjour {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { DNSServiceRefDeallocate(self.0) };
        }
    }
}

/// `skein bridge-test <폴더>`: 창 없이 브리지만 띄운다 (폰 앱 시험 `mobile/test/bridge_test.dart`가 쓴다).
/// 따로 둔 키퍼(GGL_KEEP_DIR)에 셸 자리 하나를 띄우고, 한 줄 JSON(port, key, code, pane)을 찍은 뒤 표준 입력이 닫히면
/// 자리와 키퍼를 끄고 끝난다.
pub fn serve_test(dir: &Path) {
    let b = Bridge::new(dir.to_path_buf(), |_| {}, || {});
    // 시험 셸에 친 글이 사용자 셸 기록에 남지 않게
    crate::term::private_history();
    keep::ensure().expect("키퍼를 띄워요");
    let pane = keep::spawn("shell", "/tmp", &[]).expect("셸 자리");
    let qr = b.pair().expect("QR");
    let q: HashMap<&str, &str> = qr.split_once('?').map(|(_, q)| q.split('&').filter_map(|kv| kv.split_once('=')).collect()).unwrap_or_default();
    println!("{}", json!({ "port": q["p"].parse::<u16>().unwrap_or(0), "key": q["k"], "code": q["c"], "pane": pane, "qr": qr }));
    let _ = std::io::stdout().flush();
    let mut sink = Vec::new();
    let _ = std::io::stdin().read_to_end(&mut sink);
    let _ = keep::kill(&pane);
    keep::quit();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 폰 쪽 Noise IK를 snow로 흉내 내서 등록 → 다시 붙기 → 등록 안 된 폰 거절까지
    #[test]
    fn pairs_and_refuses_unknown_phones() {
        let dir = std::env::temp_dir().join(format!("skein-mobile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let b = Bridge::new(dir.clone(), |_| {}, || {});
        let qr = b.pair().expect("QR");
        let q: HashMap<&str, &str> = qr.split_once('?').unwrap().1.split('&').filter_map(|kv| kv.split_once('=')).collect();
        let port: u16 = q["p"].parse().unwrap();
        let mac = unhex(q["k"]).unwrap();
        let phone = snow::Builder::new(NOISE.parse().unwrap()).generate_keypair().unwrap();
        let other = snow::Builder::new(NOISE.parse().unwrap()).generate_keypair().unwrap();
        let hello_as = |me: &snow::Keypair, code: Option<&str>| -> Value {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let mut hs = snow::Builder::new(NOISE.parse().unwrap())
                .local_private_key(&me.private)
                .unwrap()
                .remote_public_key(&mac)
                .unwrap()
                .prologue(PROLOGUE)
                .unwrap()
                .build_initiator()
                .unwrap();
            let mut buf = vec![0u8; MAX_MSG];
            let n = hs.write_message(json!({ "name": "시험 폰", "code": code }).to_string().as_bytes(), &mut buf).unwrap();
            write_frame(&mut s, &buf[..n]).unwrap();
            let reply = read_frame(&mut s).unwrap();
            let mut plain = vec![0u8; MAX_MSG];
            let n = hs.read_message(&reply, &mut plain).unwrap();
            serde_json::from_slice(&plain[..n]).unwrap()
        };
        let hello = |code: Option<&str>| hello_as(&phone, code);
        let r = hello(None);
        assert_eq!(r["ok"], false, "등록 전에는 거절: {r}");
        let r = hello(Some("00"));
        assert_eq!(r["ok"], false, "틀린 코드: {r}");
        let r = hello(Some(q["c"]));
        assert_eq!(r["ok"], true, "맞는 코드로 등록: {r}");
        assert_eq!(b.status().phones.len(), 1);
        let r = hello(Some(q["c"]));
        assert_eq!(r["ok"], true, "등록된 폰은 코드 없이도 (코드는 이미 썼다): {r}");
        let r = hello(None);
        assert_eq!(r["ok"], true, "다시 붙기: {r}");
        // 다시 읽어도 등록이 남아 있다
        let again: Saved = serde_json::from_slice(&std::fs::read(dir.join("phones.json")).unwrap()).unwrap();
        assert_eq!(again.phones.len(), 1);
        assert_eq!(again.phones[0].name, "시험 폰");
        // 폰은 한 대만: 다른 폰을 새로 등록하면 먼저 폰은 지워진다
        let qr2 = b.pair().expect("QR");
        let code2 = qr2.rsplit_once("c=").unwrap().1.to_string();
        let r = hello_as(&other, Some(&code2));
        assert_eq!(r["ok"], true, "두 번째 폰 등록: {r}");
        assert_eq!(b.status().phones.len(), 1);
        let r = hello(None);
        assert_eq!(r["ok"], false, "새 폰을 등록하면 먼저 폰은 거절: {r}");
        let id = b.status().phones[0].phone.id.clone();
        b.forget(&id);
        let r = hello_as(&other, None);
        assert_eq!(r["ok"], false, "지운 폰은 거절: {r}");
        b.set(false).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_hex_and_encodes_names() {
        assert_eq!(unhex(&hex(&[0, 15, 255])), Some(vec![0, 15, 255]));
        assert_eq!(unhex("0"), None);
        assert_eq!(url_encode("sun의 Mac"), "sun%EC%9D%98%20Mac");
    }
}
