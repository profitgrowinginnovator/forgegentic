use crate::{
    mandate::{Budget, Mandate, Request, admit},
    specification::{Diagnostic, Graph, ImpactLevel, parse_artifact},
};
use anyhow::{Context, Result, anyhow, ensure};
use clap::Subcommand;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Subcommand)]
pub(super) enum Spec {
    Validate { root: PathBuf },
    Impact { root: PathBuf, artifact_id: String },
}

const DIRECTORIES: &[&str] = &[
    "agents",
    "architecture",
    "components",
    "epics",
    "test-cases",
    "user-stories",
    "vision",
    "work-packages",
];

type Input = (PathBuf, Vec<u8>);

fn load(root: &Path) -> Result<Vec<Input>> {
    ensure!(
        root.symlink_metadata()?.is_dir(),
        "expected a specification directory"
    );
    let mut pending = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if DIRECTORIES.iter().any(|name| entry.file_name() == *name) {
            ensure!(
                entry.file_type()?.is_dir(),
                "unsafe directory {:?}",
                entry.path()
            );
            pending.push(PathBuf::from(entry.file_name()));
        }
    }
    let mut inputs = Vec::new();
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(root.join(&dir))? {
            let entry = entry?;
            let path = dir.join(entry.file_name());
            let kind = entry.file_type()?;
            ensure!(!kind.is_symlink(), "unsafe symlink {}", path.display());
            if kind.is_dir() {
                pending.push(path);
            } else if path.extension().is_some_and(|ext| ext == "md") {
                ensure!(kind.is_file(), "unsafe file {}", path.display());
                let mut bytes = Vec::new();
                File::open(entry.path())?
                    .take((1 << 20) + 1)
                    .read_to_end(&mut bytes)?;
                if bytes.starts_with(b"---\n") || bytes.starts_with(b"---\r\n") || bytes == b"---" {
                    ensure!(
                        inputs.len() < 4096 && bytes.len() <= 1 << 20,
                        "input too large at {}",
                        path.display()
                    );
                    inputs.push((path, bytes));
                }
            }
        }
    }
    ensure!(!inputs.is_empty(), "no managed artifacts");
    inputs.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(inputs)
}

fn diagnostic(error: Diagnostic) -> anyhow::Error {
    anyhow!("{}: {:?}", error.path.display(), error.kind)
}

fn build(inputs: &[Input]) -> Result<Graph> {
    let refs: Vec<_> = inputs
        .iter()
        .map(|(p, b)| (p.as_path(), b.as_slice()))
        .collect();
    Graph::build(&refs).map_err(diagnostic)
}

impl Spec {
    pub(super) fn run(&self) -> Result<()> {
        match self.evaluate() {
            Ok(value) => {
                println!("{value}");
                Ok(())
            }
            Err(error) => {
                println!(
                    "{}",
                    json!({"valid":false,"artifact_count":0,"error":error.to_string()})
                );
                Err(error)
            }
        }
    }

    fn evaluate(&self) -> Result<Value> {
        let (root, target) = match self {
            Self::Validate { root } => (root, None),
            Self::Impact { root, artifact_id } => (root, Some(artifact_id)),
        };
        let mut inputs = load(root)?;
        let previous = build(&inputs)?;
        let Some(id) = target else {
            return Ok(json!({"valid":true,"artifact_count":previous.ids().len()}));
        };
        for (path, bytes) in &mut inputs {
            let artifact = parse_artifact(path, bytes).map_err(diagnostic)?;
            if artifact.id == *id {
                // Replace only the body, preserving the original front matter bytes.
                bytes.truncate(bytes.len() - artifact.body.len());
                if !bytes.ends_with(b"\n") {
                    bytes.push(b'\n');
                }
                bytes.push(if artifact.body == "x" { b'y' } else { b'x' });
                let affected: Vec<_> = build(&inputs)?
                    .impact(&previous)
                    .into_iter()
                    .map(|impact| {
                        let level = match impact.level {
                            ImpactLevel::Required => "required",
                            ImpactLevel::Suggested => "suggested",
                        };
                        json!({"id":impact.id,"level":level,"reason_path":impact.reason_path})
                    })
                    .collect();
                return Ok(json!({"artifact_id":id,"affected":affected}));
            }
        }
        Err(anyhow!("unknown artifact {id}"))
    }
}

#[derive(Subcommand)]
pub(super) enum Policy {
    Check { json_file: PathBuf },
}

// Remote derives keep the wire format outside the pure admission module.
#[derive(Deserialize)]
#[serde(remote = "Budget", deny_unknown_fields)]
struct BudgetJson {
    workers: u32,
    attempts: u32,
    attempt_seconds: u64,
    worker_seconds: u64,
}

#[derive(Deserialize)]
#[serde(remote = "Request", deny_unknown_fields)]
struct RequestJson {
    repository: String,
    baseline: String,
    stable_sha256: String,
    spec_sha256: String,
    spec_revision: u64,
    package: String,
    destination: String,
    paths: Vec<String>,
    verifier_sha256: String,
    #[serde(with = "BudgetJson")]
    budget: Budget,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    #[serde(with = "RequestJson")]
    scope: Request,
    expires_at: u64,
    revoked: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    mandate: Option<Receipt>,
    #[serde(with = "RequestJson")]
    request: Request,
    now: u64,
}

fn check(path: &Path) -> Result<()> {
    let input: Check =
        serde_json::from_reader(File::open(path).context("cannot open mandate input")?)?;
    let mandate = input.mandate.map(|m| Mandate {
        scope: m.scope,
        expires_at: m.expires_at,
        revoked: m.revoked,
    });
    admit(mandate.as_ref(), &input.request, input.now).map_err(|reason| anyhow!("{reason:?}"))
}

impl Policy {
    pub(super) fn run(&self) -> Result<()> {
        let Self::Check { json_file } = self;
        let result = check(json_file);
        let output = match &result {
            Ok(()) => json!({"allowed":true}),
            Err(reason) => json!({"allowed":false,"reason":reason.to_string()}),
        };
        println!("{output}");
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_impact_is_repeatable() {
        let root =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../design/specification/forgegentic");
        let before = load(&root).unwrap();
        assert_eq!(before.len(), 89);
        let command = Spec::Impact {
            root: root.clone(),
            artifact_id: "US-001".into(),
        };
        let output = command.evaluate().unwrap();
        assert_eq!(output, command.evaluate().unwrap());
        assert!(output["affected"].as_array().unwrap().contains(&json!({
            "id":"TC-001","level":"required","reason_path":["US-001","TC-001"]
        })));
        assert_eq!(before, load(&root).unwrap());
    }

    #[test]
    fn nested_artifacts_are_checked() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_owned();
        let done = root.join("work-packages/done");
        fs::create_dir_all(&done).unwrap();
        fs::write(done.join("README.md"), "# Notes").unwrap();
        fs::write(done.join("broken.md"), "---\n{}\n---\n").unwrap();
        assert_eq!(load(&root).unwrap().len(), 1);
        assert!(
            Spec::Validate { root: root.clone() }
                .evaluate()
                .unwrap_err()
                .to_string()
                .contains("broken.md")
        );
        #[cfg(unix)]
        {
            let outside = tempfile::NamedTempFile::new().unwrap();
            std::os::unix::fs::symlink(outside.path(), done.join("link.md")).unwrap();
            assert!(load(&root).is_err());
        }
    }

    #[test]
    fn matching_abbreviations_are_refused() {
        let file = tempfile::NamedTempFile::new().unwrap();
        for len in [64, 40] {
            let request = json!({
                "repository":"local","baseline":"a".repeat(len),"stable_sha256":"b".repeat(64),
                "spec_sha256":"c".repeat(64),"spec_revision":1,"package":"WP-004",
                "destination":"refs/heads/candidate","paths":["engine/src/main.rs"],
                "verifier_sha256":"d".repeat(64),
                "budget":{"workers":1,"attempts":1,"attempt_seconds":10,"worker_seconds":10}
            });
            let data = json!({"request":request,"now":1,"mandate":{"scope":request,"expires_at":2,"revoked":false}});
            fs::write(file.path(), data.to_string()).unwrap();
            let result = check(file.path());
            if len == 64 {
                result.unwrap()
            } else {
                assert_eq!(result.unwrap_err().to_string(), "Baseline")
            }
        }
    }
}
