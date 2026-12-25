//! Exercise a disposable lifecycle deployment with the actual offline host.
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command, time::Instant};

fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn probe(host: &Path, source: &Path, case: &str) -> Result<Value> {
    let tmp = tempfile::tempdir()?;
    let dir = tmp.path();
    for name in [
        "application.wasm",
        "infrastructure.wasm",
        "checker.release.json",
        "reviewer.release.json",
        "infrastructure.release.json",
        "missing.json",
    ] {
        fs::copy(source.join(name), dir.join(name))?;
    }
    let mut config: Value =
        serde_json::from_slice(&fs::read(source.join("review-deployment.json"))?)?;
    let state = dir.join("state");
    fs::create_dir(&state)?;
    config["routes"]["execution-store"]["files"][0]["path"] = json!(state);
    let release = dir.join("reviewer.release.json");
    let mut signed: Value = serde_json::from_slice(&fs::read(&release)?)?;
    let wasm = dir.join("application.wasm");
    let mut bytes = fs::read(&wasm)?;
    match case {
        "control" => (),
        "corrupt" => {
            let last = bytes.last_mut().unwrap();
            *last ^= 1;
            fs::write(&wasm, &bytes)?;
        }
        "unsigned" => signed["signature"] = Value::Null,
        "wrong-key" => signed["key_id"] = json!("untrusted"),
        "bad-signature" => signed["signature"] = json!("00".repeat(64)),
        "revoked" => config["trust_roots"]["development"]["revoked"] = json!(true),
        "missing-scope" => config["identities"]["planner"]["scopes"] = json!(["invoke:checker"]),
        "memory" => {
            config["resource_policy"]["application"]["store"]["memory_bytes"] = json!(65536)
        }
        "fuel" => {
            config["infrastructure_fuel"] = json!({"execution-store":200000000});
            config["execution_limits"]["fuel"] = json!(1);
        }
        "deadline" => config["execution_limits"]["deadline_ms"] = json!(1),
        _ => bail!("unknown case"),
    }
    fs::write(release, serde_json::to_vec(&signed)?)?;
    let profile = serde_json::to_vec(&config)?;
    fs::write(dir.join("profile.json"), &profile)?;
    let start = Instant::now();
    let result = Command::new(host)
        .current_dir(dir)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args([
            "run",
            "profile.json",
            "planner",
            "reviewer",
            "forgegentic.reviewer@1",
            "missing.json",
        ])
        .output()?;
    let response = String::from_utf8(result.stdout)?;
    let error = String::from_utf8(result.stderr)?;
    Ok(
        json!({"case":case,"elapsed_ms":start.elapsed().as_millis(),"exit":result.status.code(),"stdout":response,"stderr":error,"state_entries":fs::read_dir(state)?.count(),"application_sha256":digest(&bytes),"deployment_sha256":digest(&profile)}),
    )
}

fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let host = fs::canonicalize(args.next().expect("host"))?;
    let source = fs::canonicalize(args.next().expect("fixture"))?;
    let pin = digest(&fs::read(&host)?);
    for case in [
        "control",
        "corrupt",
        "unsigned",
        "wrong-key",
        "bad-signature",
        "revoked",
        "missing-scope",
        "memory",
        "fuel",
        "deadline",
    ] {
        let mut record = probe(&host, &source, case)?;
        record["host_sha256"] = json!(pin);
        println!("{record}");
        let text = record["stdout"].as_str().unwrap();
        let error = record["stderr"].as_str().unwrap().trim();
        if case == "control" {
            let response: Value = serde_json::from_str(text)?;
            let finding: Value =
                serde_json::from_str(response["output_json"].as_str().unwrap_or(""))?;
            ensure!(
                record["exit"] == 0
                    && response["status"] == "completed"
                    && response.get("failure") == Some(&Value::Null)
                    && finding["present"] == false
                    && finding["recommendation"] == "add"
                    && finding["control"] == "independent-review"
                    && finding["plan_sha256"] == digest(&fs::read(source.join("missing.json"))?),
                "invalid control"
            );
        } else if matches!(case, "memory" | "deadline" | "fuel") {
            let rejected = record["exit"] == 1 && text.is_empty() && !error.is_empty();
            let failed = serde_json::from_str::<Value>(text).is_ok_and(|v| {
                v["status"] == "failed" && v["output_json"].is_null() && !v["failure"].is_null()
            });
            ensure!(rejected || failed, "limit did not stop execution: {case}");
        } else {
            let expected = match case {
                "missing-scope" => "invocation scope denied",
                "unsigned" => "invalid release manifest",
                "corrupt" => "artifact digest mismatch",
                _ => "untrusted, expired, revoked or invalid signature",
            };
            ensure!(
                record["exit"] == 1
                    && text.is_empty()
                    && error == expected
                    && (case == "missing-scope" || record["state_entries"] == 0),
                "unexpected admission outcome: {case}"
            );
        }
    }
    ensure!(digest(&fs::read(host)?) == pin, "host changed");
    Ok(())
}
