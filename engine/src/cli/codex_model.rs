//! Query the same Codex CLI that will run the workers, without starting a turn.
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

const FALLBACK: &str = "FORGEGENTIC_STUDIO_MODEL";

pub(super) fn configure(studio: &mut Command) {
    studio.env_remove(FALLBACK);
    match probe() {
        Some(Some(model)) => {
            eprintln!(
                "Forgegentic: configured Codex model unavailable. Using ChatGPT default {model} for Studio workers."
            );
            studio.env(FALLBACK, model);
        }
        None => eprintln!("Forgegentic: could not check Codex models. Keeping Codex settings."),
        Some(None) => {}
    }
}

fn probe() -> Option<Option<String>> {
    let dir = tempfile::tempdir().ok()?;
    let mut command = Command::new("codex");
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .arg("app-server")
        .current_dir(dir.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let input = child.stdin.take()?;
    let output = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(query(input, output));
    });
    let result = rx.recv_timeout(Duration::from_secs(5)).ok().flatten();
    // Closing stdin normally lets the server flush state and exit on its own.
    for _ in 0..20 {
        if let Ok(Some(_)) = child.try_wait() {
            return result;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    // Codex may be launched via an npm wrapper. Close the whole probe on timeout.
    #[cfg(unix)]
    // SAFETY: the unreaped child leads a dedicated process group.
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn query(mut input: impl Write, output: impl Read) -> Option<Option<String>> {
    let mut lines = BufReader::new(output.take(4 * 1024 * 1024)).lines();
    let mut request = |id: u32, method: &str, params: Value| {
        writeln!(
            input,
            "{}",
            json!({"id":id,"method":method,"params":params})
        )
        .ok()?;
        input.flush().ok()?;
        loop {
            let mut reply: Value = serde_json::from_str(&lines.next()?.ok()?).ok()?;
            if reply["id"] == id {
                return reply.get_mut("result").map(Value::take);
            }
        }
    };
    request(
        0,
        "initialize",
        json!({"clientInfo":{"name":"forgegentic","version":env!("CARGO_PKG_VERSION")}}),
    )?;
    let settings = request(1, "config/read", json!({}))?;
    let config = settings.get("config")?;
    let Some(pin) = config["model"].as_str() else {
        return Some(None);
    };
    if (!config["model_provider"].is_null() && config["model_provider"] != "openai")
        || request(2, "account/read", json!({"refreshToken":false}))?["account"]["type"]
            != "chatgpt"
    {
        return Some(None);
    }
    let catalog = request(3, "model/list", json!({"includeHidden":true}))?;
    if !catalog["nextCursor"].is_null() {
        return None;
    }
    let models = catalog["data"].as_array()?;
    if models.iter().any(|m| m["model"] == pin || m["id"] == pin) {
        return Some(None);
    }
    let default = models
        .iter()
        .find(|m| m["isDefault"] == true && m["hidden"] == false)?["model"]
        .as_str()?;
    if default.is_empty()
        || default.starts_with('-')
        || default.len() > 128
        || !default
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
    {
        return None;
    }
    Some(Some(default.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(config: Value, account: &str, catalog: Value) -> Option<Option<String>> {
        let replies = [
            json!({"id":0,"result":{}}),
            json!({"method":"notice"}),
            json!({"id":1,"result":{"config":config}}),
            json!({"id":2,"result":{"account":{"type":account}}}),
            json!({"id":3,"result":catalog}),
        ]
        .map(|v| v.to_string())
        .join("\n");
        query(Vec::new(), replies.as_bytes())
    }

    #[test]
    fn only_replace_unlisted_chatgpt_model() {
        let catalog = json!({"data":[
            {"model":"other","hidden":true},
            {"model":"new-default","hidden":false,"isDefault":true}
        ],"nextCursor":null});
        let stale = json!({"model":"gpt-5.5"});
        assert_eq!(
            check(stale.clone(), "chatgpt", catalog.clone()),
            Some(Some("new-default".into()))
        );
        for config in [
            json!({}),
            json!({"model":"other"}),
            json!({"model":"gpt-5.5","model_provider":"local"}),
        ] {
            assert_eq!(check(config, "chatgpt", catalog.clone()), Some(None));
        }
        assert_eq!(check(stale, "apiKey", catalog), Some(None));
    }

    #[test]
    fn incomplete_or_invalid_catalog_keeps_settings() {
        for catalog in [
            json!({}),
            json!({"data":[]}),
            json!({"data":[{"model":"--help","isDefault":true,"hidden":false}]}),
            json!({"data":[{"model":"new","isDefault":true,"hidden":false}],"nextCursor":"more"}),
        ] {
            assert_eq!(check(json!({"model":"old"}), "chatgpt", catalog), None);
        }
        assert_eq!(query(Vec::new(), &b"bad json"[..]), None);
    }
}
