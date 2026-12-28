//! Prepare a disposable Fastgentic development project for P3 conformance.
use anyhow::{Result, ensure};
use clap::Parser;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Parser)]
struct Args {
    project: PathBuf,
    registry: PathBuf,
    guests: PathBuf,
    #[arg(long)]
    only: Option<String>,
    #[arg(long)]
    document: bool,
}

fn write(path: &Path, value: &Value) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    fs::write(path, bytes)?;
    Ok(())
}

fn main() -> Result<()> {
    let args = Args::parse();
    let root = &args.project;
    let registry = root.join(".fastgentic/registry");
    let config = root.join("fastgentic.json");
    let mut cfg: Value = serde_json::from_slice(&fs::read(&config)?)?;
    let source = root.join("application.json");
    let original: Value = serde_json::from_slice(&fs::read(&source)?)?;
    ensure!(
        original["application_id"] == "hello"
            && cfg["environment"] == "local"
            && !registry.exists(),
        "use a freshly initialized local hello project"
    );
    ensure!(
        !args.document || args.only.as_deref() == Some("reviewer"),
        "document checker must be private to reviewer"
    );
    let roles: &[&str] = if args.only.as_deref() == Some("validator") {
        &["validator"]
    } else {
        &["checker", "collector", "reviewer"]
    };
    if let Some(name) = &args.only {
        ensure!(roles.contains(&name.as_str()), "unknown role");
    }
    fs::create_dir(&registry)?;
    for file in ["router.json", "capability-router.wasm"] {
        fs::copy(args.registry.join(file), registry.join(file))?;
    }
    let mut app = json!({"schema_version":"1.0","application_id":"forgegentic","version":"1.0.0","capabilities":{},"exports":{}});
    cfg["registry"] = json!(".fastgentic/registry");
    cfg["public"] = json!({});
    let mut scopes = Vec::new();
    for &role in roles {
        let public = args.only.as_deref().is_none_or(|name| name == role);
        if !(public || role == "checker" && args.only.as_deref() == Some("reviewer")) {
            continue;
        }
        let filename = format!("{role}.wasm");
        let bytes = fs::read(args.guests.join(&filename))?;
        fs::write(registry.join(&filename), &bytes)?;
        let kind = format!("forgegentic.{role}@1");
        let permissions = if role == "reviewer" && args.document {
            json!(["invoke:checker", "fs:plan"])
        } else if role == "checker" && args.document {
            json!(["fs:plan"])
        } else if role == "reviewer" {
            json!(["invoke:checker"])
        } else {
            json!([])
        };
        let mut extension = json!({
            "id":kind,
            "definition_schema":{"type":"object","required":["kind","config"],"additionalProperties":false,
                "properties":{"kind":{"const":kind},"config":{"type":"object","required":["required"],"properties":{"required":{"type":"string","minLength":1,"maxLength":80}},"additionalProperties":false},
                "input_schema":{"type":"object"},"output_schema":{"type":"object"},"effects":{"type":"string"},"permissions":{"type":"array"}}},
            "input_schema":{"type":"object","required":["controls"],"properties":{"controls":{"type":"array","maxItems":256,"items":{"type":"string"}}},"additionalProperties":false},
            "output_schema":{"type":"object","required":["plan_sha256","control","present"],"properties":{"plan_sha256":{"type":"string"},"control":{"type":"string"},"present":{"type":"boolean"},"recommendation":{"type":"string"},"bytes":{"type":"integer"}}},
            "runtime":{"path":filename,"sha256":format!("{:x}",Sha256::digest(&bytes)),"world":"fastgentic:runtime/application@0.1.0"},
            "lowering":null,"requires":[],"bindings":{},"effects":if role=="reviewer"{"calls"}else{"pure"},
            "execution":"deterministic","permissions":permissions,"conformance":["plan-controls-v1"]
        });
        if role == "validator" {
            extension["input_schema"] = json!({"type":"object","required":["package","revision","acceptance","expected","results"],
              "properties":{"package":{"type":"string"},"revision":{"type":"string"},"acceptance":{"type":"string"},
              "expected":{"type":"object"},"results":{"type":"array","maxItems":9,"items":{"type":"object"}}},"additionalProperties":false});
            extension["output_schema"] = json!({"type":"object","required":["status"],"properties":{"status":{"type":"string"}}});
            extension["conformance"] = json!(["solution-evidence-v1"]);
        }
        write(&registry.join(format!("{role}.extension.json")), &extension)?;
        app["capabilities"][role] = json!({"kind":kind,"config":{"required":"independent-review"},"permissions":permissions});
        if public {
            app["exports"][role] = json!({"protocols":[]});
            cfg["public"][format!("forgegentic.{role}")] = json!(role);
        }
        scopes.push(format!("invoke:{role}"));
    }
    cfg["scopes"] = json!(scopes);
    write(&source, &app)?;
    write(&config, &cfg)?;
    write(&root.join("missing.json"), &json!({"controls":["audit"]}))?;
    write(
        &root.join("present.json"),
        &json!({"controls":["audit","independent-review"]}),
    )?;
    Ok(())
}
