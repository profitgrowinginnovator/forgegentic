//! Cross-check captured service responses against inputs and signed build outputs.
use anyhow::{Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

fn read(path: impl AsRef<Path>) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn check(root: &Path) -> Result<Value> {
    let mut records = Vec::new();
    let mut executions = BTreeSet::new();
    let mut builds = json!({});
    for project in ["lifecycle", "checker", "collector", "reviewer"] {
        let dir = root.join(project);
        let inspection = read(dir.join("inspect.json"))?;
        let sha = digest(&fs::read(dir.join("application.wasm"))?);
        ensure!(
            inspection["verified"] == true
                && inspection["manifest"]["sha256"] == sha
                && inspection["manifest"]["abi"] == "fastgentic:runtime/application@0.1.0",
            "invalid inspected artifact {project}"
        );
        builds[project] = json!({"sha256":sha,"dependencies":inspection["dependencies"]});
    }
    for role in ["checker", "collector", "reviewer"] {
        let name = format!("forgegentic.{role}@1");
        let pin = &builds["lifecycle"]["dependencies"][&name];
        ensure!(
            pin["component_sha256"].is_string() && *pin == builds[role]["dependencies"][&name],
            "dependency mismatch"
        );
        for (scenario, present) in [("missing", false), ("present", true)] {
            let mut outputs = Vec::new();
            for project in ["lifecycle", role] {
                let dir = root.join(project);
                let plan = read(dir.join(format!("{scenario}.json")))?;
                let expected_plan = if present {
                    json!({"controls":["audit","independent-review"]})
                } else {
                    json!({"controls":["audit"]})
                };
                ensure!(plan == expected_plan, "input changed");
                // Fastgentic serializes invocation JSON as pretty UTF-8 plus LF.
                let mut input = serde_json::to_vec_pretty(&plan)?;
                input.push(b'\n');
                let receipt = read(dir.join(format!("{role}-{scenario}.log")))?;
                let execution = receipt["execution"].as_str().unwrap_or_default();
                ensure!(
                    !execution.is_empty()
                        && executions.insert(execution.to_owned())
                        && receipt["status"] == "completed"
                        && receipt.get("failure") == Some(&Value::Null),
                    "invalid execution"
                );
                let output: Value =
                    serde_json::from_str(receipt["output_json"].as_str().unwrap_or_default())?;
                let mut expected = json!({"plan_sha256":digest(&input),"control":"independent-review","present":present});
                if role == "collector" {
                    expected["bytes"] = json!(input.len());
                }
                if role == "reviewer" {
                    expected["recommendation"] = json!(if present { "retain" } else { "add" });
                }
                ensure!(
                    output == expected,
                    "{project}/{role}/{scenario} unexpected findings"
                );
                outputs.push(output);
                records.push(
                    json!({"project":project,"role":role,"scenario":scenario,"receipt":receipt}),
                );
            }
            ensure!(outputs[0] == outputs[1], "findings differ");
        }
    }
    Ok(json!({"scope":"preliminary local conformance","builds":builds,"observations":records}))
}

fn main() -> Result<()> {
    let root = PathBuf::from(
        std::env::args_os()
            .nth(1)
            .ok_or_else(|| anyhow::anyhow!("expected probe directory"))?,
    );
    println!("{}", serde_json::to_string_pretty(&check(&root)?)?);
    Ok(())
}
