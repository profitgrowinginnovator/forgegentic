//! Operator-pinned Fastgentic plan reviewer. Only a completed, matching
//! recommendation can admit a build. This grants no publication rights.
use super::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Review {
    pub(super) host: PathBuf,
    host_sha256: String,
    deployment: PathBuf,
    deployment_sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    profile_sha256: Option<String>,
    controls: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    correction: Option<Correction>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Correction {
    source_run: PathBuf,
    decision_sha256: String,
}

// Derive exactly one change from the original journal. Never dispatch the old
// reviewer or use the parent's contract approval as a new mission decision.
fn corrected(root: &Path) -> Result<Run> {
    let root = root.canonicalize()?;
    let db = root.join("run.sqlite");
    if !db.is_file() || runtime::cancelled(&root) {
        return Err("expected a live rejected plan journal".into());
    }
    let mut old = load_run(&root)?;
    super::validate(&old.plan)?;
    let gate = old.plan.tasks[0]
        .solution
        .as_ref()
        .ok_or("missing solution")?;
    let review = gate.review.as_ref().ok_or("missing original reviewer")?;
    if old.authority.is_some()
        || gate.mission.is_none()
        || review.correction.is_some()
        || review.controls.iter().any(|c| c == "independent-review")
        || review.controls.len() >= 255
        || Store(db).sql("SELECT count(*) FROM attempts")?.trim() != "0"
    {
        return Err(
            "correction requires an unbuilt original plan with a mission approval gate".into(),
        );
    }
    old.check(&root)?;
    let path = root.join("plan-review/decision.json");
    let pin = repair::digest(&path)?;
    let report = review.drive(&old, &root, false)?;
    if report["admitted"] != false
        || report["finding"]["recommendation"] != "add"
        || report.get("steps").is_none()
        || repair::digest(&path)? != pin
    {
        return Err("missing verified recommendation to add independent review".into());
    }
    let review = old.plan.tasks[0]
        .solution
        .as_mut()
        .and_then(|g| g.review.as_mut())
        .ok_or("missing review")?;
    review.controls.push("independent-review".into());
    review.correction = Some(Correction {
        source_run: root,
        decision_sha256: pin,
    });
    Ok(old)
}

pub(super) fn propose(root: &Path) -> Result<bool> {
    let revised = corrected(root)?;
    println!("{}", serde_json::to_string_pretty(&revised.plan)?);
    Ok(true)
}

// The reviewer contract requires a nested call to the local checker.
// Check the declared graph before starting the host. Fastgentic remains
// responsible for authenticating the releases and enforcing the grants.
pub(super) fn dependencies(config: &Value, base: &Path) -> Result<()> {
    let scopes = config["identities"]["planner"]["scopes"]
        .as_array()
        .ok_or("missing planner scopes for plan review")?;
    for role in ["reviewer", "checker"] {
        let route = &config["routes"][role];
        let name = route["release"]
            .as_str()
            .ok_or_else(|| format!("missing {role} dependency route"))?;
        let signed: Value = serde_json::from_slice(&solution::read(&base.join(name))?)?;
        let manifest: Value = serde_json::from_str(
            signed["manifest"]
                .as_str()
                .ok_or("missing review manifest")?,
        )?;
        if manifest["capability"] != role
            || manifest["contract"] != format!("forgegentic.{role}@1")
            || manifest["abi"] != "fastgentic:runtime/application@0.1.0"
        {
            return Err(format!("incompatible {role} dependency contract").into());
        }
        if !scopes.contains(&json!(format!("invoke:{role}"))) {
            return Err(format!("missing planner scope invoke:{role}").into());
        }
        if role == "reviewer"
            && !manifest["max_grants"]
                .as_array()
                .is_some_and(|grants| grants.contains(&json!("invoke:checker")))
        {
            return Err("undeclared reviewer dependency invoke:checker".into());
        }
    }
    Ok(())
}

impl Review {
    pub(super) fn bind_profile(&mut self, repo: &Path) -> Result<()> {
        let binding = profile::binding(repo, &self.host, &self.deployment)?;
        if self.profile_sha256.is_some() && self.profile_sha256 != binding {
            return Err("stale extension template".into());
        }
        if binding.is_some()
            && (repair::digest(&self.host)? != self.host_sha256
                || repair::digest(&self.deployment)? != self.deployment_sha256)
        {
            return Err("template differs from approved profile".into());
        }
        self.profile_sha256 = binding;
        Ok(())
    }
    pub(super) fn validate(&self, run: &Run, root: &Path) -> Result<()> {
        if profile::binding(&run.repo, &self.host, &self.deployment)? != self.profile_sha256 {
            return Err("extension authorization changed, review a new plan".into());
        }
        if let Some(link) = &self.correction {
            solution::external(&link.source_run.join("run.sqlite"), &run.repo, root)?;
            let expected = corrected(&link.source_run)?;
            if run.repo != expected.repo
                || run.baseline != expected.baseline
                || run.plan != expected.plan
            {
                return Err("correction differs from the reviewed plan or recommendation".into());
            }
        }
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
        dependencies(&config, base)?;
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
        allow(&self.drive(run, root, true)?)
    }

    pub(super) fn verify_saved(&self, run: &Run, root: &Path) -> Result<()> {
        allow(&self.drive(run, root, false)?)
    }

    fn drive(&self, run: &Run, root: &Path, dispatch: bool) -> Result<Value> {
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
            return Ok(old.clone());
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
            return Ok(report);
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
