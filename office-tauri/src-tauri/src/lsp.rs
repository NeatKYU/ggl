//! 언어 서버(LSP)로 자동완성과 오류 표시. 그 언어 파일을 처음 열 때 켜고, 10분 동안 안 쓰면 끈다.
//! 지금은 Dart(Flutter)와, 깔려 있으면 rust-analyzer. 저장소와 언어마다 서버 하나.
//! 서버와는 표준 입출력으로 `Content-Length` 머리말이 붙은 JSON을 주고받는다.
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

use crate::payroll;

/// 이만큼 안 쓰면 서버를 끈다 (Dart 서버는 큰 프로젝트에서 수백 MB를 쓴다)
const IDLE_STOP: Duration = Duration::from_secs(10 * 60);
const START_WAIT: Duration = Duration::from_secs(30);
const ANSWER_WAIT: Duration = Duration::from_secs(5);
const MAX_ITEMS: usize = 400;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub label: String,
    pub kind: Option<u32>,
    pub detail: Option<String>,
    /// 넣을 글자
    pub insert: String,
    /// 바꿀 범위 [시작 줄, 시작 글자, 끝 줄, 끝 글자] (글자는 UTF-16 단위)
    pub range: Option<[u32; 4]>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Problem {
    pub from: [u32; 2],
    pub to: [u32; 2],
    /// 1 오류 · 2 경고 · 3 정보 · 4 힌트
    pub severity: u32,
    pub message: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Diagnostics {
    /// 절대 경로
    pub path: String,
    pub problems: Vec<Problem>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Status {
    pub lang: String,
    pub root: String,
    pub mem_mb: u32,
    /// 프로젝트를 분석하는 중 (Dart는 처음 켤 때 큰 프로젝트에서 십몇 초 걸린다)
    pub busy: bool,
}

type OnProblems = Arc<dyn Fn(Diagnostics) + Send + Sync>;

/// 파일 확장자로 언어 서버를 고른다
pub fn language(path: &str) -> Option<&'static str> {
    match path.rsplit('.').next()? {
        "dart" => Some("dart"),
        "rs" => Some("rust"),
        _ => None,
    }
}

/// GUI 앱은 PATH가 짧아서 로그인 셸에게 실행 파일 위치를 묻는다. 언어마다 한 번만.
fn command(lang: &str) -> Option<Vec<String>> {
    static FOUND: OnceLock<Mutex<HashMap<String, Option<Vec<String>>>>> = OnceLock::new();
    let found = FOUND.get_or_init(Default::default);
    if let Some(cmd) = found.lock().unwrap().get(lang) {
        return cmd.clone();
    }
    let which = |bin: &str| -> Option<String> {
        let out = Command::new("/bin/zsh").args(["-lc", &format!("command -v {bin}")]).output().ok()?;
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (out.status.success() && path.starts_with('/')).then_some(path)
    };
    let cmd = match lang {
        "dart" => which("dart").map(|dart| {
            // Flutter의 bin/dart는 업데이트 확인을 거치는 스크립트라, 안에 든 SDK 실행 파일을 바로 쓴다
            let sdk = Path::new(&dart).with_file_name("cache/dart-sdk/bin/dart");
            let dart = if sdk.is_file() { sdk.to_string_lossy().into_owned() } else { dart };
            let args = ["language-server", "--protocol=lsp", "--client-id=ggl.office", "--client-version=0.1"];
            std::iter::once(dart).chain(args.iter().map(|a| a.to_string())).collect()
        }),
        "rust" => which("rust-analyzer")
            .filter(|ra| Command::new(ra).arg("--version").output().is_ok_and(|o| o.status.success()))
            .map(|ra| vec![ra]),
        _ => None,
    };
    found.lock().unwrap().insert(lang.into(), cmd.clone());
    cmd
}

fn init_options(lang: &str) -> Value {
    match lang {
        // 연 파일이 든 프로젝트만 분석해서 메모리를 아낀다
        "dart" => json!({
            "onlyAnalyzeProjectsWithOpenFiles": true,
            "suggestFromUnimportedLibraries": true,
            "closingLabels": false,
            "outline": false,
            "flutterOutline": false,
        }),
        _ => Value::Null,
    }
}

/// `/Users/sun/a b.dart` → `file:///Users/sun/a%20b.dart`
pub fn uri(path: &str) -> String {
    let mut out = String::from("file://");
    for b in path.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn path_of(uri: &str) -> String {
    let raw = uri.strip_prefix("file://").unwrap_or(uri).as_bytes();
    let mut bytes = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let hex = raw
            .get(i + 1..i + 3)
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match (raw[i], hex) {
            (b'%', Some(b)) => {
                bytes.push(b);
                i += 3;
            }
            (b, _) => {
                bytes.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn hash(text: &str) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut h);
    h.finish()
}

/// 머리말 + JSON 본문 하나. 끝나면 없음, 읽을 수 없는 본문은 Null.
fn read_message(r: &mut impl BufRead) -> Option<Value> {
    let mut len = None;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some(n) = line.strip_prefix("Content-Length:") {
            len = n.trim().parse::<usize>().ok();
        }
    }
    let mut body = vec![0; len?];
    r.read_exact(&mut body).ok()?;
    Some(serde_json::from_slice(&body).unwrap_or(Value::Null))
}

struct Server {
    lang: String,
    root: String,
    pid: u32,
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    next: AtomicI64,
    waiting: Mutex<HashMap<i64, mpsc::Sender<Value>>>,
    /// 연 문서: 주소 → (판, 마지막으로 보낸 글의 해시)
    docs: Mutex<HashMap<String, (i64, u64)>>,
    used: Mutex<Instant>,
    alive: AtomicBool,
    analyzing: AtomicBool,
}

impl Server {
    fn start(lang: &str, root: &str, on_problems: OnProblems) -> Result<Arc<Server>, String> {
        let cmd = command(lang).ok_or("언어 서버가 깔려 있지 않아요")?;
        let mut child = Command::new(&cmd[0])
            .args(&cmd[1..])
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("언어 서버를 켜지 못했어요: {e}"))?;
        let stdin = child.stdin.take().ok_or("언어 서버 입력을 열지 못했어요")?;
        let stdout = child.stdout.take().ok_or("언어 서버 출력을 열지 못했어요")?;
        let server = Arc::new(Server {
            lang: lang.into(),
            root: root.into(),
            pid: child.id(),
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            next: AtomicI64::new(1),
            waiting: Mutex::new(HashMap::new()),
            docs: Mutex::new(HashMap::new()),
            used: Mutex::new(Instant::now()),
            alive: AtomicBool::new(true),
            analyzing: AtomicBool::new(false),
        });
        let reader = server.clone();
        std::thread::spawn(move || reader.read_loop(BufReader::new(stdout), on_problems));
        let name = Path::new(root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let init = json!({
            "processId": std::process::id(),
            "rootUri": uri(root),
            "workspaceFolders": [{ "uri": uri(root), "name": name }],
            "capabilities": {
                "textDocument": {
                    "synchronization": { "dynamicRegistration": false, "didSave": false },
                    "completion": {
                        "completionItem": { "snippetSupport": false, "documentationFormat": ["plaintext"] },
                        "contextSupport": true
                    },
                    "publishDiagnostics": { "relatedInformation": false }
                },
                "workspace": { "configuration": true, "workspaceFolders": true },
                "general": { "positionEncodings": ["utf-16"] }
            },
            "initializationOptions": init_options(lang),
        });
        if let Err(e) = server.request("initialize", init, START_WAIT) {
            server.stop();
            return Err(e);
        }
        server.notify("initialized", json!({}))?;
        Ok(server)
    }

    fn read_loop(self: Arc<Self>, mut out: BufReader<ChildStdout>, on_problems: OnProblems) {
        while let Some(msg) = read_message(&mut out) {
            if let Some(method) = msg.get("method").and_then(Value::as_str) {
                if let Some(id) = msg.get("id") {
                    // 서버가 묻는 것: 설정은 빈 값으로, 나머지는 null로 답한다
                    let result = if method == "workspace/configuration" {
                        let n = msg["params"]["items"].as_array().map_or(0, Vec::len);
                        Value::Array(vec![json!({}); n])
                    } else {
                        Value::Null
                    };
                    let _ = self.send(&json!({ "jsonrpc": "2.0", "id": id, "result": result }));
                } else if method == "textDocument/publishDiagnostics" {
                    on_problems(diagnostics(&msg["params"]));
                } else if method == "$/analyzerStatus" {
                    // Dart만 보내는 알림
                    let busy = msg["params"]["isAnalyzing"].as_bool().unwrap_or(false);
                    self.analyzing.store(busy, Ordering::SeqCst);
                }
            } else if let Some(id) = msg.get("id").and_then(Value::as_i64) {
                if let Some(tx) = self.waiting.lock().unwrap().remove(&id) {
                    let _ = tx.send(msg);
                }
            }
        }
        self.alive.store(false, Ordering::SeqCst);
        // 기다리던 요청은 모두 "멈췄어요"로 끝난다
        self.waiting.lock().unwrap().clear();
    }

    fn send(&self, msg: &Value) -> Result<(), String> {
        let body = msg.to_string();
        let mut w = self.stdin.lock().unwrap();
        write!(w, "Content-Length: {}\r\n\r\n{}", body.len(), body).and_then(|_| w.flush()).map_err(|e| e.to_string())
    }

    fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
    }

    fn request(&self, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        self.waiting.lock().unwrap().insert(id, tx);
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        match rx.recv_timeout(wait) {
            Ok(msg) => match msg.get("error") {
                Some(err) => Err(err["message"].as_str().unwrap_or("언어 서버 오류").to_string()),
                None => Ok(msg["result"].clone()),
            },
            Err(mpsc::RecvTimeoutError::Timeout) => {
                self.waiting.lock().unwrap().remove(&id);
                let _ = self.notify("$/cancelRequest", json!({ "id": id }));
                Err("언어 서버가 늦어요".into())
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err("언어 서버가 멈췄어요".into()),
        }
    }

    /// 편집기 글을 서버에 맞춘다. 처음이면 열고, 바뀌었으면 통째로 보낸다.
    fn sync(&self, path: &str, text: &str) -> Result<(), String> {
        *self.used.lock().unwrap() = Instant::now();
        let uri = uri(path);
        let h = hash(text);
        let mut docs = self.docs.lock().unwrap();
        match docs.get_mut(&uri) {
            Some((_, old)) if *old == h => Ok(()),
            Some((version, old)) => {
                *version += 1;
                *old = h;
                let doc = json!({ "uri": uri, "version": *version });
                self.notify("textDocument/didChange", json!({ "textDocument": doc, "contentChanges": [{ "text": text }] }))
            }
            None => {
                docs.insert(uri.clone(), (1, h));
                let doc = json!({ "uri": uri, "languageId": self.lang, "version": 1, "text": text });
                self.notify("textDocument/didOpen", json!({ "textDocument": doc }))
            }
        }
    }

    fn close(&self, path: &str) {
        let uri = uri(path);
        if self.docs.lock().unwrap().remove(&uri).is_some() {
            let _ = self.notify("textDocument/didClose", json!({ "textDocument": { "uri": uri } }));
        }
    }

    fn stop(&self) {
        if self.alive.load(Ordering::SeqCst) {
            let _ = self.request("shutdown", Value::Null, Duration::from_secs(2));
            let _ = self.notify("exit", Value::Null);
        }
        let mut child = self.child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
        self.alive.store(false, Ordering::SeqCst);
    }
}

fn diagnostics(params: &Value) -> Diagnostics {
    let pos = |p: &Value| [p["line"].as_u64().unwrap_or(0) as u32, p["character"].as_u64().unwrap_or(0) as u32];
    let problems = params["diagnostics"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|d| Problem {
                    from: pos(&d["range"]["start"]),
                    to: pos(&d["range"]["end"]),
                    severity: d["severity"].as_u64().unwrap_or(1) as u32,
                    message: d["message"].as_str().unwrap_or_default().to_string(),
                })
                .collect()
        })
        .unwrap_or_default();
    Diagnostics { path: path_of(params["uri"].as_str().unwrap_or_default()), problems }
}

/// 커서 앞의 이름 조각 (`setSt|` → `setSt`)
fn prefix_at(text: &str, line: u32, character: u32) -> String {
    let Some(l) = text.split('\n').nth(line as usize) else { return String::new() };
    let units: Vec<u16> = l.encode_utf16().take(character as usize).collect();
    let before = String::from_utf16_lossy(&units);
    let word: Vec<char> = before.chars().rev().take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '$').collect();
    word.into_iter().rev().collect()
}

/// 대소문자 없이 글자가 차례로 들어 있는지 (`stst` → `setState`)
fn fuzzy(prefix: &str, label: &str) -> bool {
    let mut chars = label.chars().flat_map(char::to_lowercase);
    prefix.chars().flat_map(char::to_lowercase).all(|p| chars.any(|c| c == p))
}

fn items(result: &Value, prefix: &str) -> Vec<Item> {
    let list = result.get("items").unwrap_or(result).as_array().cloned().unwrap_or_default();
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let mut list: Vec<Value> = list
        .into_iter()
        .filter(|it| {
            let key = text(it, "filterText").or_else(|| text(it, "label")).unwrap_or_default();
            fuzzy(prefix, &key)
        })
        .collect();
    // 앞글자가 맞는 것 먼저, 그다음 서버가 정한 순서
    let starts = |it: &Value| {
        let label = text(it, "label").unwrap_or_default().to_lowercase();
        !label.starts_with(&prefix.to_lowercase())
    };
    list.sort_by_key(|it| (starts(it), text(it, "sortText").unwrap_or_default(), text(it, "label").unwrap_or_default()));
    list.truncate(MAX_ITEMS);
    let pos = |p: &Value| (p["line"].as_u64().unwrap_or(0) as u32, p["character"].as_u64().unwrap_or(0) as u32);
    list.iter()
        .map(|it| {
            let label = text(it, "label").unwrap_or_default();
            let (insert, range) = match it.get("textEdit") {
                Some(edit) => {
                    let r = edit.get("range").or_else(|| edit.get("replace")).unwrap_or(&Value::Null);
                    let ((a, b), (c, d)) = (pos(&r["start"]), pos(&r["end"]));
                    (text(edit, "newText").unwrap_or_else(|| label.clone()), (!r.is_null()).then_some([a, b, c, d]))
                }
                None => (text(it, "insertText").unwrap_or_else(|| label.clone()), None),
            };
            Item { kind: it["kind"].as_u64().map(|k| k as u32), detail: text(it, "detail"), label, insert, range }
        })
        .collect()
}

pub struct Lsp {
    servers: Mutex<HashMap<(String, String), Arc<Server>>>,
    /// 서버 켜기는 몇 초 걸린다. 같은 서버를 두 번 켜지 않게 하나씩 켠다.
    starting: Mutex<()>,
    on_problems: OnProblems,
}

impl Lsp {
    pub fn new(on_problems: OnProblems) -> Arc<Lsp> {
        let lsp = Arc::new(Lsp { servers: Mutex::default(), starting: Mutex::new(()), on_problems });
        let weak = Arc::downgrade(&lsp);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(60));
            let Some(lsp) = weak.upgrade() else { return };
            lsp.stop_idle();
        });
        lsp
    }

    fn server(&self, root: &str, lang: &str) -> Result<Arc<Server>, String> {
        let key = (root.to_string(), lang.to_string());
        let live = |servers: &HashMap<(String, String), Arc<Server>>| {
            servers.get(&key).filter(|s| s.alive.load(Ordering::SeqCst)).cloned()
        };
        if let Some(s) = live(&self.servers.lock().unwrap()) {
            return Ok(s);
        }
        let _one_at_a_time = self.starting.lock().unwrap();
        if let Some(s) = live(&self.servers.lock().unwrap()) {
            return Ok(s);
        }
        let s = Server::start(lang, root, self.on_problems.clone())?;
        self.servers.lock().unwrap().insert(key, s.clone());
        Ok(s)
    }

    /// 편집기 글을 서버에 맞춘다. 이 언어에 쓸 서버가 없으면 false.
    pub fn sync(&self, root: &str, path: &str, text: &str) -> Result<bool, String> {
        let Some(lang) = language(path).filter(|l| command(l).is_some()) else { return Ok(false) };
        let server = self.server(root, lang)?;
        server.sync(&Path::new(root).join(path).to_string_lossy(), text)?;
        Ok(true)
    }

    pub fn complete(&self, root: &str, path: &str, text: &str, line: u32, character: u32) -> Result<Vec<Item>, String> {
        let lang = language(path).ok_or("이 언어는 언어 서버가 없어요")?;
        let server = self.server(root, lang)?;
        let full = Path::new(root).join(path).to_string_lossy().into_owned();
        server.sync(&full, text)?;
        let params = json!({
            "textDocument": { "uri": uri(&full) },
            "position": { "line": line, "character": character },
            "context": { "triggerKind": 1 }
        });
        let result = server.request("textDocument/completion", params, ANSWER_WAIT)?;
        Ok(items(&result, &prefix_at(text, line, character)))
    }

    pub fn close(&self, root: &str, path: &str) {
        let Some(lang) = language(path) else { return };
        let server = self.servers.lock().unwrap().get(&(root.to_string(), lang.to_string())).cloned();
        if let Some(s) = server {
            s.close(&Path::new(root).join(path).to_string_lossy());
        }
    }

    /// 켜져 있는 서버와 그 메모리
    pub fn status(&self) -> Vec<Status> {
        let servers = self.servers.lock().unwrap();
        servers
            .values()
            .filter(|s| s.alive.load(Ordering::SeqCst))
            .map(|s| Status {
                lang: s.lang.clone(),
                root: s.root.clone(),
                mem_mb: payroll::round_mb(payroll::footprint(s.pid as i32)),
                busy: s.analyzing.load(Ordering::SeqCst),
            })
            .collect()
    }

    fn stop_idle(&self) {
        let idle: Vec<Arc<Server>> = {
            let mut servers = self.servers.lock().unwrap();
            let keys: Vec<_> = servers
                .iter()
                .filter(|(_, s)| !s.alive.load(Ordering::SeqCst) || s.used.lock().unwrap().elapsed() > IDLE_STOP)
                .map(|(k, _)| k.clone())
                .collect();
            keys.iter().filter_map(|k| servers.remove(k)).collect()
        };
        for s in idle {
            s.stop();
        }
    }

    /// 앱을 닫을 때
    pub fn stop_all(&self) {
        let all: Vec<Arc<Server>> = self.servers.lock().unwrap().drain().map(|(_, s)| s).collect();
        for s in all {
            s.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_and_reads_file_addresses() {
        let path = "/Users/sun/dev/내 앱/lib/main.dart";
        assert_eq!(path_of(&uri(path)), path);
        assert_eq!(uri("/a b/c.dart"), "file:///a%20b/c.dart");
    }

    #[test]
    fn reads_framed_messages() {
        let raw = "Content-Length: 13\r\n\r\n{\"id\":1,\"x\":2}Content-Length: 2\r\nContent-Type: x\r\n\r\n{}";
        let mut r = BufReader::new(raw.as_bytes());
        // 첫 본문은 길이가 한 글자 모자라서 읽을 수 없는 JSON이다
        assert_eq!(read_message(&mut r), Some(Value::Null));
        let raw = "Content-Length: 14\r\n\r\n{\"id\":1,\"x\":2}Content-Length: 2\r\n\r\n{}";
        let mut r = BufReader::new(raw.as_bytes());
        assert_eq!(read_message(&mut r), Some(json!({ "id": 1, "x": 2 })));
        assert_eq!(read_message(&mut r), Some(json!({})));
        assert_eq!(read_message(&mut r), None);
    }

    #[test]
    fn filters_and_orders_completions() {
        let result = json!({ "isIncomplete": false, "items": [
            { "label": "setState(…)", "kind": 2, "sortText": "2", "insertText": "setState" },
            { "label": "State", "kind": 7, "sortText": "1" },
            { "label": "build(…)", "kind": 2, "sortText": "0" },
            { "label": "stateful", "kind": 14, "sortText": "3",
              "textEdit": { "newText": "stateful",
                            "range": { "start": { "line": 3, "character": 2 }, "end": { "line": 3, "character": 4 } } } }
        ]});
        let got = items(&result, "st");
        let labels: Vec<_> = got.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, ["State", "stateful", "setState(…)"]);
        assert_eq!(got[1].range, Some([3, 2, 3, 4]));
        assert_eq!(got[2].insert, "setState");
    }

    #[test]
    fn finds_the_word_before_the_cursor() {
        let text = "void main() {\n  setSt\n  한글 x\n}";
        assert_eq!(prefix_at(text, 1, 7), "setSt");
        assert_eq!(prefix_at(text, 2, 4), "한글");
        assert_eq!(prefix_at(text, 9, 0), "");
    }

    /// 진짜 Dart 언어 서버로 자동완성을 받아 본다. Flutter가 깔린 맥에서만:
    /// `cargo test completes_dart_with_the_real_server -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn completes_dart_with_the_real_server() {
        let dir = std::env::temp_dir().join(format!("ggl-lsp-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("pubspec.yaml"), "name: demo\nenvironment:\n  sdk: ^3.0.0\n").unwrap();
        let text = concat!(
            "class Counter {\n  int count = 0;\n  void increment() {}\n}\n\n",
            "void main() {\n  final c = Counter();\n  c.inc\n}\n"
        );
        std::fs::write(dir.join("lib/main.dart"), text).unwrap();
        let root = dir.to_string_lossy().into_owned();
        let problems = Arc::new(Mutex::new(Vec::new()));
        let seen = problems.clone();
        let lsp = Lsp::new(Arc::new(move |d: Diagnostics| seen.lock().unwrap().push(d)));
        let start = Instant::now();
        assert!(lsp.sync(&root, "lib/main.dart", text).unwrap());
        println!("켜기 {:?}", start.elapsed());
        let mut got = Vec::new();
        for _ in 0..10 {
            got = lsp.complete(&root, "lib/main.dart", text, 7, 7).unwrap_or_default();
            if !got.is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        println!("자동완성 {:?}: {:?}", start.elapsed(), got.iter().take(5).map(|i| &i.label).collect::<Vec<_>>());
        assert!(got.iter().any(|i| i.label.starts_with("increment")));
        std::thread::sleep(Duration::from_secs(2));
        println!("메모리 {:?}, 오류 {:?}", lsp.status(), problems.lock().unwrap());
        lsp.stop_all();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 실제 프로젝트에서 켜는 시간, 자동완성 시간, 메모리를 잰다. 디스크의 파일은 바꾸지 않고
    /// 언어 서버에 보내는 글에만 한 줄을 덧붙인다:
    /// `GGL_LSP_ROOT=<저장소> GGL_LSP_FILE=lib/x.dart cargo test measures_a_real_project -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn measures_a_real_project() {
        let root = std::env::var("GGL_LSP_ROOT").expect("GGL_LSP_ROOT");
        let file = std::env::var("GGL_LSP_FILE").expect("GGL_LSP_FILE");
        let text = std::fs::read_to_string(Path::new(&root).join(&file)).unwrap()
            + "\nvoid gglProbe(BuildContext context) {\n  Theme.of(context).text\n}\n";
        let line = text.split('\n').position(|l| l.ends_with("Theme.of(context).text")).unwrap() as u32;
        let lsp = Lsp::new(Arc::new(|_| {}));
        let start = Instant::now();
        assert!(lsp.sync(&root, &file, &text).unwrap());
        println!("켜기 {:?}", start.elapsed());
        std::thread::sleep(Duration::from_secs(1));
        println!("1초 뒤 {:?}", lsp.status());
        let mut got = Vec::new();
        while got.is_empty() && start.elapsed() < Duration::from_secs(90) {
            let asked = Instant::now();
            match lsp.complete(&root, &file, &text, line, 24) {
                Ok(items) => got = items,
                Err(e) => {
                    println!("자동완성 실패 {:?}: {e}", asked.elapsed());
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
            let first: Vec<_> = got.iter().take(3).map(|i| &i.label).collect();
            println!("자동완성 {:?} 걸림, {}개: {first:?}", asked.elapsed(), got.len());
        }
        let asked = Instant::now();
        let again = lsp.complete(&root, &file, &text, line, 24).unwrap_or_default();
        println!("두 번째 자동완성 {:?} 걸림, {}개", asked.elapsed(), again.len());
        println!("메모리 {:?}", lsp.status());
        assert!(got.iter().any(|i| i.label.starts_with("textTheme")));
        lsp.stop_all();
    }
}
