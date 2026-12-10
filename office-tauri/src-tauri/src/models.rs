//! 새 Claude·Codex를 켤 때 고를 모델과 추론 강도 (설정 → 에이전트 → 쓸 에이전트의 Claude·Codex 줄을 펴면).
//! Skein은 고른 값을 실행 옵션으로 붙일 뿐이고 (Claude `--model`·`--effort`, Codex `--model`·`-c model_reasoning_effort=`),
//! 각자의 설정 파일은 바꾸지 않는다. 여기서는 고르기 창에 보여 줄 것만 읽는다:
//! - 지금 기본값: Claude `~/.claude/settings.json`의 `model`·`effortLevel` (모델마다 따로 둔 `modelSettings.<모델>.effortLevel`이
//!   있으면 「모델마다 다름」), Codex `$CODEX_HOME/config.toml`(없으면 `~/.codex`)의 맨 위 `model`·`model_reasoning_effort`
//! - Codex 모델 목록: Codex가 받아 둔 `models_cache.json`에서 목록에 보이는 것(`visibility: list`)만, Codex가 매긴 차례대로.
//!   모델마다 고를 수 있는 추론 강도(`supported_reasoning_levels`)도 같이
//!
//! Claude 모델 별명(fable, opus, sonnet, haiku)과 추론 강도(low~max, `claude --help`)는 화면(SettingsView.tsx)에 적어 두었다.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

fn codex_home() -> PathBuf {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".codex"))
}

pub fn read() -> Value {
    json!({
        "claude": claude(&home().join(".claude/settings.json")),
        "codex": codex(&codex_home()),
    })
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

/// Codex 기본 모델·추론 강도, 고를 수 있는 모델 `[{id, name, desc, efforts}]`, 그 모델들의 추론 강도를 모은 것 `efforts`
fn codex(dir: &Path) -> Value {
    let config = std::fs::read_to_string(dir.join("config.toml")).ok().and_then(|t| t.parse::<toml::Table>().ok());
    // 맨 위의 값만 기본값이다 (프로필 안의 값은 아니다)
    let top = |k: &str| config.as_ref().and_then(|t| t.get(k)?.as_str().map(str::to_string)).filter(|m| !m.is_empty());
    let mut models: Vec<(i64, Value)> = std::fs::read_to_string(dir.join("models_cache.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("models")?.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|m| m.get("visibility").and_then(Value::as_str) == Some("list"))
        .filter_map(|m| {
            let id = m.get("slug")?.as_str()?.to_string();
            let name = m.get("display_name").and_then(Value::as_str).unwrap_or(&id).to_string();
            let desc = m.get("description").and_then(Value::as_str).unwrap_or("").to_string();
            let order = m.get("priority").and_then(Value::as_i64).unwrap_or(i64::MAX);
            let efforts: Vec<String> = m
                .get("supported_reasoning_levels")
                .and_then(Value::as_array)
                .map(|ls| ls.iter().filter_map(|l| Some(l.get("effort")?.as_str()?.to_string())).collect())
                .unwrap_or_default();
            Some((order, json!({ "id": id, "name": name, "desc": desc, "efforts": efforts })))
        })
        .collect();
    models.sort_by_key(|(order, _)| *order);
    let models: Vec<Value> = models.into_iter().map(|(_, m)| m).collect();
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
        assert_eq!(codex(&d), json!({ "default": null, "effort": null, "models": [], "efforts": [] }));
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
        let v = codex(&d);
        assert_eq!(v["default"], "gpt-6-astra");
        assert_eq!(v["effort"], "medium");
        let ids: Vec<&str> = v["models"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["gpt-6-luna", "gpt-5.6-luna"]);
        assert_eq!(v["models"][0]["name"], "GPT-6-Luna");
        assert_eq!(v["models"][0]["efforts"], json!(["medium", "xhigh"]));
        // 보이는 모델들의 추론 강도를 Codex 차례대로 모은다 (숨긴 모델의 ultra는 빠진다)
        assert_eq!(v["efforts"], json!(["medium", "xhigh", "low", "high"]));
        std::fs::remove_dir_all(&d).unwrap();
    }
}
