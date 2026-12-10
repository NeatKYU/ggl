//! 새 Claude·Codex를 켤 때 고를 모델과 추론 강도 (설정 → 에이전트 → 쓸 에이전트의 Claude·Codex 줄을 펴면).
//! Skein은 고른 값을 실행 옵션으로 붙일 뿐이고 (Claude `--model`·`--effort`, Codex `--model`·`-c model_reasoning_effort=`),
//! 각자의 설정 파일은 바꾸지 않는다. 여기서는 고르기 창에 보여 줄 것만 읽는다:
//! - 지금 기본값: Claude `~/.claude/settings.json`의 `model`·`effortLevel` (모델마다 따로 둔 `modelSettings.<모델>.effortLevel`이
//!   있으면 「모델마다 다름」), Codex `$CODEX_HOME/config.toml`(없으면 `~/.codex`)의 맨 위 `model`·`model_reasoning_effort`
//! - Codex 모델 목록: Codex가 받아 둔 `models_cache.json`에서 목록에 보이는 것(`visibility: list`)만, Codex가 매긴 차례대로.
//!   모델마다 고를 수 있는 추론 강도(`supported_reasoning_levels`)도 같이
//! - 받아 둔 목록은 서버가 이 계정에 준 것이라 설정의 기본 모델이 빠져 있을 수 있다 (2026-12-10: `gpt-6-astra`가 없어서
//!   astra가 받는 ultra가 안 보이고 다른 모델들의 max까지만 보였다). 그런 모델은 Codex 실행 파일에 묶여 온 목록
//!   (`codex debug models --bundled`)에서 찾는다. 기본 모델은 고르기 목록 맨 앞에도 넣는다.
//!
//! Claude 모델 별명(fable, opus, sonnet, haiku)과 추론 강도(low~max, `claude --help`)는 화면(SettingsView.tsx)에 적어 두었다.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

fn codex_home() -> PathBuf {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".codex"))
}

pub fn read() -> Value {
    json!({
        "claude": claude(&home().join(".claude/settings.json")),
        "codex": codex(&codex_home(), bundled_codex()),
    })
}

/// Codex 실행 파일에 묶여 온 모델 목록 (`codex debug models --bundled`: 네트워크 없이 0.04초. Finder에서 켠 앱은 PATH에
/// nvm이 없어서 로그인 셸로 부르느라 처음 한 번 1초쯤). Codex를 새로 깔아야 바뀌니 Skein을 켜 둔 동안 한 번만 묻는다.
fn bundled_codex() -> &'static [Value] {
    static FOUND: OnceLock<Vec<Value>> = OnceLock::new();
    FOUND.get_or_init(|| {
        let shell = std::env::var("SHELL").ok().filter(|s| s.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
        let Ok(out) = Command::new(&shell)
            .args(["-l", "-i", "-c", "codex debug models --bundled"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
        else {
            return Vec::new();
        };
        // 셸 설정이 앞에 무언가 찍을 수 있어서 목록이 시작하는 곳부터, 뒤에 붙은 것은 버리고 읽는다
        let text = String::from_utf8_lossy(&out.stdout);
        let Some(at) = text.find("{\"models\"") else { return Vec::new() };
        serde_json::Deserializer::from_str(&text[at..])
            .into_iter::<Value>()
            .next()
            .and_then(Result::ok)
            .and_then(|v| v.get("models")?.as_array().cloned())
            .unwrap_or_default()
    })
}

fn slug(m: &Value) -> Option<&str> {
    m.get("slug")?.as_str()
}

fn efforts_of(m: &Value) -> Vec<String> {
    m.get("supported_reasoning_levels")
        .and_then(Value::as_array)
        .map(|ls| ls.iter().filter_map(|l| Some(l.get("effort")?.as_str()?.to_string())).collect())
        .unwrap_or_default()
}

fn entry(m: &Value) -> Option<Value> {
    let id = slug(m)?;
    let name = m.get("display_name").and_then(Value::as_str).unwrap_or(id);
    let desc = m.get("description").and_then(Value::as_str).unwrap_or("");
    Some(json!({ "id": id, "name": name, "desc": desc, "efforts": efforts_of(m) }))
}

/// Claude Code 설정의 기본 모델·추론 강도 (`/model`로 고르면 여기에 남는다). 없으면 null = Claude가 정하는 기본
fn claude(settings: &Path) -> Value {
    let v: Value = std::fs::read_to_string(settings)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(Value::Null);
    let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let varies = v
        .get("modelSettings")
        .and_then(Value::as_object)
        .is_some_and(|m| m.values().any(|x| x.get("effortLevel").is_some()));
    json!({ "default": text("model"), "effort": text("effortLevel"), "effort_varies": varies })
}

/// Codex 기본 모델·추론 강도, 고를 수 있는 모델 `[{id, name, desc, efforts}]`, 그 모델들의 추론 강도를 모은 것 `efforts`,
/// 아는 모델 모두의 추론 강도 `levels` (직접 입력한 모델도 찾게: 받아 둔 목록이 먼저, 없으면 묶여 온 목록 `bundled`)
fn codex(dir: &Path, bundled: &[Value]) -> Value {
    let config = std::fs::read_to_string(dir.join("config.toml")).ok().and_then(|t| t.parse::<toml::Table>().ok());
    // 맨 위의 값만 기본값이다 (프로필 안의 값은 아니다)
    let top = |k: &str| config.as_ref().and_then(|t| t.get(k)?.as_str().map(str::to_string)).filter(|m| !m.is_empty());
    let cached: Vec<Value> = std::fs::read_to_string(dir.join("models_cache.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("models")?.as_array().cloned())
        .unwrap_or_default();
    let mut models: Vec<(i64, Value)> = cached
        .iter()
        .filter(|m| m.get("visibility").and_then(Value::as_str) == Some("list"))
        .filter_map(|m| Some((m.get("priority").and_then(Value::as_i64).unwrap_or(i64::MAX), entry(m)?)))
        .collect();
    models.sort_by_key(|(order, _)| *order);
    let mut models: Vec<Value> = models.into_iter().map(|(_, m)| m).collect();
    // 설정의 기본 모델이 목록에 안 보이면 (받아 둔 목록에 숨었거나 없으면) 맨 앞에 넣는다
    if let Some(default) = top("model").filter(|d| !models.iter().any(|m| m["id"] == d.as_str())) {
        if let Some(m) = cached.iter().chain(bundled).find(|m| slug(m) == Some(default.as_str())).and_then(entry) {
            models.insert(0, m);
        }
    }
    let mut levels = serde_json::Map::new();
    for m in bundled.iter().chain(&cached) {
        if let Some(id) = slug(m) {
            levels.insert(id.to_string(), json!(efforts_of(m)));
        }
    }
    let mut efforts: Vec<String> = Vec::new();
    for e in models.iter().flat_map(|m| m["efforts"].as_array().cloned().unwrap_or_default()) {
        if let Some(e) = e.as_str().filter(|e| !efforts.iter().any(|x| x == e)) {
            efforts.push(e.to_string());
        }
    }
    json!({
        "default": top("model"),
        "effort": top("model_reasoning_effort"),
        "models": models,
        "efforts": efforts,
        "levels": levels,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("skein-models-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn reads_the_claude_defaults() {
        let d = dir("claude");
        let f = d.join("settings.json");
        let none = json!({ "default": null, "effort": null, "effort_varies": false });
        assert_eq!(claude(&f), none);
        std::fs::write(&f, r#"{"model": "opus", "effortLevel": "high"}"#).unwrap();
        assert_eq!(claude(&f), json!({ "default": "opus", "effort": "high", "effort_varies": false }));
        // 모델마다 따로 둔 추론 강도가 있으면 기본값 하나로 말할 수 없다
        std::fs::write(&f, r#"{"effortLevel": "high", "modelSettings": {"claude-opus-5-5": {"effortLevel": "xhigh"}}}"#).unwrap();
        assert_eq!(claude(&f)["effort_varies"], true);
        std::fs::write(&f, r#"{"permissions": {}, "modelSettings": {"claude-opus-5-5": {}}}"#).unwrap();
        assert_eq!(claude(&f), none);
        std::fs::write(&f, "망가진 글").unwrap();
        assert_eq!(claude(&f), none);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn reads_codex_models_in_its_order() {
        let d = dir("codex");
        assert_eq!(codex(&d, &[]), json!({ "default": null, "effort": null, "models": [], "efforts": [], "levels": {} }));
        // 맨 위의 값만 기본값이다 (프로필 안의 값은 아니다)
        std::fs::write(
            d.join("config.toml"),
            "model_reasoning_effort = \"medium\"\nmodel = \"gpt-6-astra\"\n\n[profiles.fast]\nmodel = \"gpt-6-luna\"\nmodel_reasoning_effort = \"low\"\n",
        )
        .unwrap();
        std::fs::write(
            d.join("models_cache.json"),
            r#"{"models": [
                {"slug": "gpt-5.6-luna", "display_name": "GPT-5.6-Luna", "visibility": "list", "priority": 4, "description": "예전 빠른 모델",
                 "supported_reasoning_levels": [{"effort": "low"}, {"effort": "medium"}, {"effort": "high"}]},
                {"slug": "codex-auto-review", "display_name": "Codex Auto Review", "visibility": "hide", "priority": 5,
                 "supported_reasoning_levels": [{"effort": "ultra"}]},
                {"slug": "gpt-6-luna", "display_name": "GPT-6-Luna", "visibility": "list", "priority": 2, "description": "빠른 모델",
                 "supported_reasoning_levels": [{"effort": "medium"}, {"effort": "xhigh"}]}
            ]}"#,
        )
        .unwrap();
        let v = codex(&d, &[]);
        assert_eq!(v["default"], "gpt-6-astra");
        assert_eq!(v["effort"], "medium");
        let ids: Vec<&str> = v["models"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["gpt-6-luna", "gpt-5.6-luna"]);
        assert_eq!(v["models"][0]["name"], "GPT-6-Luna");
        assert_eq!(v["models"][0]["efforts"], json!(["medium", "xhigh"]));
        // 보이는 모델들의 추론 강도를 Codex 차례대로 모은다 (숨긴 모델의 ultra는 빠진다)
        assert_eq!(v["efforts"], json!(["medium", "xhigh", "low", "high"]));
        // 숨긴 모델도 직접 입력하면 받는 추론 강도를 안다
        assert_eq!(v["levels"]["codex-auto-review"], json!(["ultra"]));

        // 받아 둔 목록에 없는 기본 모델(gpt-6-astra)은 묶여 온 목록에서 찾아 맨 앞에 넣는다 (2026-12-10 ultra가 안 보였다)
        let bundled: Vec<Value> = serde_json::from_str(
            r#"[{"slug": "gpt-6-astra", "display_name": "GPT-6-Astra", "visibility": "list",
                 "supported_reasoning_levels": [{"effort": "low"}, {"effort": "max"}, {"effort": "ultra"}]},
                {"slug": "gpt-6-luna", "visibility": "list", "supported_reasoning_levels": [{"effort": "ultra"}]}]"#,
        )
        .unwrap();
        let v = codex(&d, &bundled);
        let ids: Vec<&str> = v["models"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["gpt-6-astra", "gpt-6-luna", "gpt-5.6-luna"]);
        assert_eq!(v["models"][0]["efforts"], json!(["low", "max", "ultra"]));
        // 받아 둔 목록에 있는 모델은 받아 둔 값이 먼저다 (이 계정에 서버가 준 것)
        assert_eq!(v["levels"]["gpt-6-luna"], json!(["medium", "xhigh"]));
        assert!(v["efforts"].as_array().unwrap().contains(&json!("ultra")));
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// 이 맥의 Codex에 묶여 온 목록을 진짜로 읽는다: `cargo test reads_the_bundled_codex_models -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_the_bundled_codex_models() {
        let t = std::time::Instant::now();
        let list = bundled_codex();
        println!("{}개, {:?}", list.len(), t.elapsed());
        for m in list {
            println!("{} {:?}", slug(m).unwrap_or("?"), efforts_of(m));
        }
        assert!(!list.is_empty());
    }
}
