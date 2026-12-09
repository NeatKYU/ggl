//! Claude 계정 전환 (4단계, herdr의 claude-account 플러그인 대신). 본체는 그대로 `ccsw`(~/dev/herdr-claude-account,
//! `~/.local/bin/ccsw`)다. 목록과 사용량은 ccsw가 남긴 파일을 읽고 (계정 `profiles/<계정>.json`, 사용량 `usage/<계정>.json`,
//! 지금 계정은 `~/.claude.json`의 oauthAccount), 바꾸기·사용량 확인은 ccsw를 부른다. 바꾸면 ccsw가 키체인에 그 계정 로그인을 넣고
//! 떠 있는 Claude 세션이 다음 요청부터 새 계정을 쓰게 한다 (세션은 끄지 않는다). 키는 Skein이 만지지 않는다.
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Account {
    /// ccsw 번호 (더한 순서, 1부터). `ccsw use <번호>`
    pub n: usize,
    pub email: String,
    /// Max 20x, Pro …
    pub plan: String,
    /// 지금 Claude가 쓰는 계정
    pub current: bool,
    /// 마지막으로 확인한 사용량 (확인한 적이 없으면 없음)
    pub usage: Option<Usage>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Usage {
    /// 확인한 시각 (유닉스 초)
    pub fetched_at: u64,
    /// 5시간, 주간, 모델별 주간
    pub limits: Vec<Limit>,
    /// 마지막 확인이 실패했다: dead(로그인이 끊김) · expired(만료) · failed(확인 못 함)
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Limit {
    pub name: String,
    /// 쓴 비율 (0~100)
    pub percent: f64,
    /// 리셋 시각 (ISO 8601 그대로, 화면이 남은 시간으로 바꾼다)
    pub resets_at: Option<String>,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
}

/// ccsw 상태 폴더 (ccsw와 같은 값: `CCSW_STATE_DIR`, 없으면 herdr 플러그인 설정 폴더)
fn state_dir() -> PathBuf {
    std::env::var_os("CCSW_STATE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".config/herdr/plugins/config/claude-account"))
}

/// ccsw 실행 파일과 그걸 돌릴 PATH. Finder에서 켠 앱은 PATH에 `~/.local/bin`·Homebrew(jq)가 없어서 로그인 셸에 한 번 묻는다.
fn ccsw() -> Option<&'static (String, String)> {
    static FOUND: OnceLock<Option<(String, String)>> = OnceLock::new();
    FOUND
        .get_or_init(|| {
            let out = Command::new("/bin/zsh").args(["-lc", "printf '%s\\n%s' \"$(command -v ccsw)\" \"$PATH\""]).output().ok()?;
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            let mut lines = text.lines();
            let bin = lines.next().unwrap_or_default().trim().to_string();
            let path = lines.next().unwrap_or_default().trim().to_string();
            let known = home().join(".local/bin/ccsw");
            let bin = if bin.starts_with('/') { bin } else if known.is_file() { known.to_string_lossy().into_owned() } else { return None };
            Some((bin, path))
        })
        .as_ref()
}

/// ccsw가 깔려 있다 (없으면 화면에 계정 단추를 띄우지 않는다)
pub fn available() -> bool {
    ccsw().is_some()
}

fn run(args: &[&str]) -> Result<String, String> {
    let (bin, path) = ccsw().ok_or("ccsw가 없어요")?;
    let out = Command::new(bin)
        .args(args)
        .env("PATH", path)
        .env("NO_COLOR", "1")
        .env("CCSW_COLOR", "0")
        .output()
        .map_err(|e| format!("ccsw를 켜지 못했어요: {e}"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    // 마지막 몇 줄이 결과다 (진행 중에 쓴 줄은 뺀다)
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let tail = lines[lines.len().saturating_sub(3)..].join("\n").trim_start_matches("! ").to_string();
    if out.status.success() { Ok(tail) } else { Err(if tail.is_empty() { "ccsw가 실패했어요".into() } else { tail }) }
}

/// 지금 Claude가 쓰는 계정 key (`~/.claude.json`의 oauthAccount: 계정 uuid_조직 uuid, ccsw의 json_key와 같다)
fn current_key() -> Option<String> {
    let path = std::env::var_os("CCSW_CLAUDE_JSON").map(PathBuf::from).unwrap_or_else(|| home().join(".claude.json"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    let a = &v["oauthAccount"];
    Some(format!("{}_{}", a["accountUuid"].as_str()?, a["organizationUuid"].as_str()?))
}

fn read_usage(v: &Value) -> Option<Usage> {
    let fetched_at = v["fetched_at"].as_u64().unwrap_or(0);
    let error_at = v["error_at"].as_u64().unwrap_or(0);
    // 마지막 확인이 그 뒤에 실패했을 때만 알린다 (ccsw 목록과 같다)
    let error = v["error"].as_str().filter(|_| error_at >= fetched_at).map(str::to_string);
    let d = &v["data"];
    let limit = |name: String, w: &Value| -> Option<Limit> {
        Some(Limit { name, percent: w["utilization"].as_f64()?, resets_at: w["resets_at"].as_str().map(str::to_string) })
    };
    let mut limits = Vec::new();
    limits.extend(limit("5시간".into(), &d["five_hour"]));
    limits.extend(limit("주간".into(), &d["seven_day"]));
    for s in d["scoped"].as_array().into_iter().flatten() {
        if let Some(name) = s["name"].as_str() {
            limits.extend(limit(format!("{name} 주간"), s));
        }
    }
    (fetched_at > 0 || error.is_some()).then_some(Usage { fetched_at, limits, error })
}

/// 저장된 계정들 (ccsw 번호 순서 = 더한 순서). ccsw가 없거나 저장한 계정이 없으면 빈 목록.
pub fn list() -> Vec<Account> {
    let dir = state_dir();
    let Ok(files) = std::fs::read_dir(dir.join("profiles")) else { return Vec::new() };
    let mut profiles: Vec<Value> = files
        .flatten()
        .filter(|f| f.path().extension().is_some_and(|e| e == "json"))
        .filter_map(|f| serde_json::from_str(&std::fs::read_to_string(f.path()).ok()?).ok())
        .collect();
    profiles.sort_by(|a, b| a["added_at"].as_str().cmp(&b["added_at"].as_str()));
    let current = current_key();
    profiles
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let key = p["key"].as_str()?;
            let usage = std::fs::read_to_string(dir.join("usage").join(format!("{key}.json")))
                .ok()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                .and_then(|v| read_usage(&v));
            Some(Account {
                n: i + 1,
                email: p["email"].as_str().unwrap_or_default().to_string(),
                plan: p["plan"].as_str().unwrap_or("-").to_string(),
                current: current.as_deref() == Some(key),
                usage,
            })
        })
        .collect()
}

/// 이 계정으로 바꾼다 (`ccsw use <번호>`). ccsw가 알려 준 결과 글을 돌려준다.
pub fn switch(n: usize) -> Result<String, String> {
    run(&["use", &n.to_string()])
}

/// 계정마다 사용량을 새로 확인한다 (`ccsw usage --quiet`, 30초 안에 확인한 계정은 건너뛴다). 네트워크라 몇 초 걸린다.
pub fn refresh_usage() -> Result<Vec<Account>, String> {
    run(&["usage", "--quiet"])?;
    Ok(list())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ccsw의 usage 파일: 실패가 확인보다 뒤일 때만 알리고, 값이 없는 창은 뺀다
    #[test]
    fn reads_ccsw_usage_files() {
        let v: Value = serde_json::from_str(
            r#"{"fetched_at":100,"data":{"five_hour":null,"seven_day":{"utilization":53.0,"resets_at":"2026-11-07T06:00:00+00:00"},
                "scoped":[{"name":"Fable","utilization":65,"resets_at":"2026-11-07T06:00:00+00:00"}]},"error":"expired","error_at":200}"#,
        )
        .unwrap();
        let u = read_usage(&v).unwrap();
        assert_eq!(u.error.as_deref(), Some("expired"));
        let names: Vec<&str> = u.limits.iter().map(|l| l.name.as_str()).collect();
        assert_eq!(names, ["주간", "Fable 주간"]);
        assert_eq!(u.limits[1].percent, 65.0);
        let ok: Value = serde_json::from_str(r#"{"fetched_at":300,"data":{"five_hour":{"utilization":3}},"error":"failed","error_at":200}"#).unwrap();
        assert_eq!(read_usage(&ok).unwrap().error, None);
    }

    /// 진짜 ccsw 목록을 읽어 본다 (바꾸지는 않는다): `cargo test reads_the_real_accounts -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_the_real_accounts() {
        assert!(available(), "ccsw가 있어야 해요");
        for a in list() {
            println!("{} {} {} {} {:?}", if a.current { "●" } else { " " }, a.n, a.email, a.plan, a.usage.map(|u| (u.error, u.limits.len())));
        }
    }
}
