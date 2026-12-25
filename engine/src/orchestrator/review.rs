//! Operator-pinned Fastgentic plan reviewer. Only a completed, matching
//! recommendation can admit a build. This grants no publication rights.
use super::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Review {
    host: PathBuf,
    host_sha256: String,
    deployment: PathBuf,
    deployment_sha256: String,
    controls: Vec<String>,
}

impl Review {
    pub(super) fn validate(&self, run: &Run, root: &Path) -> Result<()> {
        for (path, pin) in [
            (&self.host, &self.host_sha256),
            (&self.deployment, &self.deployment_sha256),
        ] {
            solution::external(path, &run.repo, root)?;
            if repair::digest(path)? != *pin {
                return Err("reviewer host or deployment changed".into());
            }
        }
        if self.controls.len() > 255
            || self
                .controls
                .iter()
                .any(|c| !forgegentic::valid_id(c) || c.len() > 80 || c.starts_with("subject-"))
            || self
                .controls
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                != self.controls.len()
        {
            return Err("invalid plan controls".into());
        }
        Ok(())
    }

    fn artifacts(&self, run: &Run, root: &Path) -> Result<Value> {
        let config: Value = serde_json::from_slice(&solution::read(&self.deployment)?)?;
        let routes = config["routes"]
            .as_object()
            .ok_or("missing reviewer routes")?;
        if !routes.contains_key("reviewer") {
            return Err("missing reviewer route".into());
        }
        let base = self
            .deployment
            .parent()
            .ok_or("missing reviewer directory")?;
        let mut pins = std::collections::BTreeMap::new();
        for route in routes.values() {
            for field in ["component", "release"] {
                let path = base.join(route[field].as_str().ok_or("missing reviewer artifact")?);
                solution::external(&path, &run.repo, root)?;
                if let std::collections::btree_map::Entry::Vacant(entry) = pins.entry(path) {
                    let hash = repair::digest(entry.key())?;
                    entry.insert(hash);
                }
            }
        }
        Ok(serde_json::to_value(pins)?)
    }

    fn input(&self, run: &Run) -> Result<(String, Vec<u8>)> {
        let subject = json!({"baseline":run.baseline,"plan":run.plan,"repository":run.repo});
        let key = format!("{:x}", Sha256::digest(serde_json::to_vec(&subject)?));
        let mut controls = self.controls.clone();
        controls.push(format!("subject-{key}"));
        Ok((key, serde_json::to_vec(&json!({"controls":controls}))?))
    }

    pub(super) fn admit(&self, run: &Run, root: &Path) -> Result<()> {
        self.drive(run, root, true)
    }

    pub(super) fn verify_saved(&self, run: &Run, root: &Path) -> Result<()> {
        self.drive(run, root, false)
    }

    fn drive(&self, run: &Run, root: &Path, dispatch: bool) -> Result<()> {
        self.validate(run, root)?;
        let (subject, bytes) = self.input(run)?;
        let declared = self.controls.iter().any(|c| c == "independent-review");
        let digest = format!("{:x}", Sha256::digest(&bytes));
        let dir = root.join("plan-review");
        let path = dir.join("controls.json");
        let receipt = dir.join("decision.json");
        let saved = integration::read::<Value>(&receipt)?;
        let saved_was_missing = saved.is_none();
        if !dispatch && saved.is_none() {
            return Err("missing plan review decision".into());
        }
        if let Some(old) = &saved
            && old.get("steps").is_none()
        {
            if dir.join("step-0.intent").exists()
                || *old != decision(&dir, &subject, &digest, declared)?
                || repair::digest(&path)? != digest
            {
                return Err("plan review evidence changed".into());
            }
            return allow(old);
        }
        let artifacts = self.artifacts(run, root)?;
        fs::create_dir_all(&dir)?;
        if !path.try_exists()? && saved.is_none() && !dir.join("step-0.intent").try_exists()? {
            let mut request = File::create_new(&path)?;
            request.write_all(&bytes)?;
            request.sync_all()?;
        }
        let deadline = runtime::deadline(root, 60)?;
        let mut previous: Option<(String, u64)> = None;
        let mut steps = Vec::new();
        for index in 0..16 {
            if repair::digest(&path)? != digest {
                return Err("review input changed".into());
            }
            let name = format!("step-{index}");
            let intent = dir.join(format!("{name}.intent"));
            let checkpoint = dir.join(format!("{name}.json"));
            let output = dir.join(format!("{name}.stdout"));
            let expected =
                json!({"subject":subject,"input":digest,"previous":previous,"artifacts":artifacts});
            if !checkpoint.try_exists()? {
                if saved.is_some() || intent.try_exists()? || output.try_exists()? {
                    return Err("mandatory reviewer receipt missing, reconcile before retry".into());
                }
                run.check(root)?;
                integration::save(&intent, &expected)?;
                let mut command = Command::new(&self.host);
                command.env_clear().env("PATH", "/usr/bin:/bin");
                if let Some((execution, _)) = &previous {
                    command
                        .arg("resume")
                        .arg(&self.deployment)
                        .arg("planner")
                        .arg(execution);
                } else {
                    command
                        .arg("run")
                        .arg(&self.deployment)
                        .args(["planner", "reviewer", "forgegentic.reviewer@1"])
                        .arg(&path);
                }
                if !matches!(
                    run_process_at(&mut command, &dir, &dir, &name, deadline)?,
                    ProcessResult::Passed
                ) {
                    return Err("mandatory plan reviewer unavailable".into());
                }
                self.validate(run, root)?;
                if self.artifacts(run, root)? != artifacts {
                    return Err("reviewer artifacts changed during execution".into());
                }
                if repair::digest(&path)? != digest {
                    return Err("review input changed".into());
                }
                File::open(&output)?.sync_all()?;
                integration::save(&checkpoint, &repair::digest(&output)?)?;
            }
            let raw = solution::read(&output)?;
            let hash = format!("{:x}", Sha256::digest(&raw));
            if integration::read::<Value>(&intent)? != Some(expected)
                || integration::read::<String>(&checkpoint)?.as_ref() != Some(&hash)
            {
                return Err("plan review checkpoint changed".into());
            }
            let result: Value = serde_json::from_slice(&raw)?;
            let (id, revision) = progress(&result, previous.as_ref())?;
            steps.push(
                json!({"execution":id,"revision":revision,"status":result["status"],"sha256":hash}),
            );
            if result["status"] == "runnable" {
                previous = Some((id, revision));
                continue;
            }
            let final_path = dir.join("reviewer.stdout");
            if saved.is_none() {
                fs::write(&final_path, &raw)?;
            }
            if repair::digest(&final_path)? != hash {
                return Err("final reviewer output changed".into());
            }
            let mut report = decision(&dir, &subject, &digest, declared)?;
            report["artifacts"] = artifacts;
            report["steps"] = json!(steps);
            if let Some(old) = saved {
                if old != report {
                    return Err("plan review evidence changed".into());
                }
            } else {
                integration::save(&receipt, &report)?;
            }
            if saved_was_missing {
                run.check(root)?;
            }
            return allow(&report);
        }
        Err("mandatory plan reviewer step limit exceeded".into())
    }
}

fn progress(result: &Value, previous: Option<&(String, u64)>) -> Result<(String, u64)> {
    let id = result["execution"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 256)
        .ok_or("invalid reviewer execution")?;
    let revision = result["revision"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or("invalid reviewer revision")?;
    if previous.is_some_and(|(old, n)| old != id || revision <= *n)
        || result.get("failure") != Some(&Value::Null)
        || !(result["status"] == "completed"
            || (result["status"] == "runnable" && result.get("output_json") == Some(&Value::Null)))
    {
        return Err("mandatory plan review incomplete or stale".into());
    }
    Ok((id.to_owned(), revision))
}

fn decision(dir: &Path, subject: &str, digest: &str, declared: bool) -> Result<Value> {
    let stdout = solution::read(&dir.join("reviewer.stdout"))?;
    let result: Value = serde_json::from_slice(&stdout)?;
    if result["status"] != "completed"
        || result.get("failure") != Some(&Value::Null)
        || result["execution"].as_str().is_none_or(str::is_empty)
    {
        return Err("mandatory plan review incomplete".into());
    }
    let finding: Value =
        serde_json::from_str(result["output_json"].as_str().ok_or("no plan finding")?)?;
    let present = finding["present"]
        .as_bool()
        .ok_or("missing plan control result")?;
    if present != declared
        || finding["plan_sha256"] != digest
        || finding["control"] != "independent-review"
        || finding["recommendation"] != if present { "retain" } else { "add" }
    {
        return Err("stale or inconsistent plan finding".into());
    }
    Ok(
        json!({"subject_sha256":subject,"reviewer_stdout_sha256":format!("{:x}",Sha256::digest(&stdout)),
        "execution":result["execution"],"finding":finding,"admitted":present}),
    )
}
fn allow(receipt: &Value) -> Result<()> {
    if receipt["admitted"] != true {
        return Err(
            "plan blocked: add independent-review and obtain approval for the revised plan".into(),
        );
    }
    Ok(())
}

#[test]
fn review_must_be_current_complete_and_match_declared_controls() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let output = dir.path().join("reviewer.stdout");
    let mut result = json!({"execution":"real-id","status":"completed","failure":null});
    for present in [true, false] {
        let finding = json!({"plan_sha256":"pin","control":"independent-review","present":present,"recommendation":if present{"retain"}else{"add"}});
        result["output_json"] = json!(finding.to_string());
        fs::write(&output, result.to_string())?;
        let accepted = decision(dir.path(), "subject", "pin", present)?;
        assert_eq!(allow(&accepted).is_ok(), present);
        assert!(decision(dir.path(), "subject", "changed", present).is_err());
        assert!(decision(dir.path(), "subject", "pin", !present).is_err());
    }
    result["status"] = json!("waiting");
    fs::write(&output, result.to_string())?;
    assert!(decision(dir.path(), "subject", "pin", false).is_err());
    Ok(())
}

#[test]
fn review_progress_requires_same_execution_and_newer_revision() {
    let previous = ("one".to_string(), 2);
    let valid = json!({"execution":"one","revision":4,"status":"runnable","failure":null,"output_json":null});
    assert!(progress(&valid, Some(&previous)).is_ok());
    for (field, value) in [
        ("execution", json!("other")),
        ("revision", json!(2)),
        ("revision", json!(1)),
        ("failure", json!("failed")),
        ("output_json", json!("early")),
        ("status", json!("waiting")),
    ] {
        let mut invalid = valid.clone();
        invalid[field] = value;
        assert!(progress(&invalid, Some(&previous)).is_err());
    }
}
