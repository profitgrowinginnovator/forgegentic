//! The Fastgentic host owns the wait and event. This journal only retains
//! receipts and verifies the pinned input before a worker can run.
use super::*;

pub(super) mod decision;
use serde_json::{Value, json};

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Mission {
    adapter: PathBuf,
    adapter_sha256: String,
    deployment: PathBuf,
    deployment_sha256: String,
    application_sha256: String,
}

impl Mission {
    fn validate(&self, run: &Run, root: &Path) -> Result<()> {
        for (path, pin) in [
            (&self.adapter, &self.adapter_sha256),
            (&self.deployment, &self.deployment_sha256),
        ] {
            solution::external(path, &run.repo, root)?;
            if repair::digest(path)? != *pin {
                return Err("mission adapter or deployment changed".into());
            }
        }
        let profile: Value = serde_json::from_slice(&solution::read(&self.deployment)?)?;
        let app = self
            .deployment
            .parent()
            .ok_or("missing profile directory")?
            .join(
                profile["routes"]["submit"]["component"]
                    .as_str()
                    .ok_or("missing mission application")?,
            );
        solution::external(&app, &run.repo, root)?;
        if repair::digest(&app)? != self.application_sha256
            || profile["identities"]["caller"]["scopes"] != json!(["invoke:submit"])
            || profile["identities"]["reviewer"]["actor"] != "reviewer"
            || profile["identities"]["caller"]["actor"] != "coordinator"
            || profile["identities"]["reviewer"]["scopes"] != json!(["deliver:review"])
        {
            return Err("invalid mission application or role separation".into());
        }
        Ok(())
    }

    // The local profile uses Fastgentic's SQLite execution store. Observe its
    // exact decision and event in a single read snapshot. Never update the store.
    fn corroborate(
        &self,
        run: &Run,
        root: &Path,
        input: &Value,
        wait: &Value,
        receipt: &Value,
    ) -> Result<()> {
        let stored = self.store_snapshot(run, root, wait)?;
        if stored["execution"]["status"] != "completed" {
            return Err("expected completed host record".into());
        }
        compare_store(input, wait, receipt, &stored, &self.application_sha256)?;
        decision::verify_event(run, root, input, wait, &stored)
    }

    fn store_snapshot(&self, run: &Run, root: &Path, wait: &Value) -> Result<Value> {
        solution::external(&self.deployment, &run.repo, root)?;
        if repair::digest(&self.deployment)? != self.deployment_sha256 {
            return Err("mission deployment changed".into());
        }
        let profile: Value = serde_json::from_slice(&solution::read(&self.deployment)?)?;
        let mount = profile["routes"]["execution-store"]["files"][0]["path"]
            .as_str()
            .ok_or("missing local execution store")?;
        let db = Path::new(mount).join("executions.sqlite");
        solution::external(&db, &run.repo, root)?;
        let id = wait["execution"]
            .as_str()
            .filter(|id| forgegentic::valid_id(id) && id.len() <= 256)
            .ok_or("invalid mission ID")?;
        let query=format!("SELECT json_object('execution',json(record),'events',
            (SELECT json_group_array(json(body)) FROM events WHERE tenant='local' AND json_extract(body,'$.execution')='{id}'))
            FROM executions WHERE id='{id}' AND tenant='local' AND revision=json_extract(record,'$.revision') AND lower(status)=json_extract(record,'$.status');");
        let output = Command::new("/usr/bin/sqlite3")
            .env_clear()
            .args(["-batch", "-init", "/dev/null", "-readonly"])
            .arg(db)
            .arg(query)
            .output()?;
        if !output.status.success() || output.stdout.len() > 1_048_576 {
            return Err("mission evidence unavailable".into());
        }
        let stored: Value = serde_json::from_slice(&output.stdout)?;
        Ok(stored)
    }

    pub(super) fn check(&self, run: &Run, root: &Path, dispatch: bool) -> Result<()> {
        let plan = root.join("plan-review/decision.json");
        let review: Value = serde_json::from_slice(&solution::read(&plan)?)?;
        let subject = review["subject_sha256"]
            .as_str()
            .ok_or("missing plan subject")?;
        if review["admitted"] != true || review.get("steps").is_none() {
            return Err("journaled review required".into());
        }
        let gate = run.plan.tasks[0]
            .solution
            .as_ref()
            .ok_or("missing solution")?;
        let input = json!({"request_id":subject,"subject":subject,"contract":gate.contract_sha256,
          "criteria":gate.acceptance_sha256,"approval":gate.approval_sha256,"baseline":run.baseline,"review":repair::digest(&plan)?});
        let dir = root.join("mission");
        let request = dir.join("input.json");
        let pending = dir.join("waiting.json");
        let completed = dir.join("completed.json");
        if dispatch && !request.try_exists()? {
            if pending.try_exists()? || completed.try_exists()? {
                return Err("missing original mission input".into());
            }
            fs::create_dir_all(&dir)?;
            integration::save(&request, &input)?;
        }
        if integration::read::<Value>(&request)?.as_ref() != Some(&input) {
            return Err("mission input changed".into());
        }
        let stopped = dir.join("stopped.json");
        if stopped.try_exists()? {
            return Err("mission stopped without approval, inspect the terminal receipt".into());
        }
        let wait = integration::read::<Value>(&pending)?;
        if let Some(saved) = integration::read::<Value>(&completed)? {
            let original: Value =
                serde_json::from_slice(&solution::read(&dir.join("host.stdout"))?)?;
            if saved != original {
                return Err("mission completion changed".into());
            }
            return self.corroborate(
                run,
                root,
                &input,
                wait.as_ref().ok_or("missing mission wait")?,
                &saved,
            );
        }
        if !dispatch {
            return Err("missing mission completion".into());
        }
        self.validate(run, root)?;
        run.check(root)?;
        if let Some(pending) = &wait {
            let stored = self.store_snapshot(run, root, pending)?;
            if stored["events"] == json!([]) {
                return Err("mission awaiting independent plan approval".into());
            }
            decision::verify_event(run, root, &input, pending, &stored)?;
        }
        let result = run_process_at(
            Command::new(&self.adapter)
                .arg(&self.deployment)
                .arg(&request)
                .env_clear()
                .env("PATH", "/usr/bin:/bin"),
            &dir,
            &dir,
            "host",
            runtime::deadline(root, 600)?,
        )?;
        if !matches!(result, ProcessResult::Passed) {
            return Err("mission host unavailable".into());
        }
        self.validate(run, root)?;
        run.check(root)?;
        if integration::read::<Value>(&request)?.as_ref() != Some(&input)
            || repair::digest(&plan)? != input["review"]
        {
            return Err("mission input changed during dispatch".into());
        }
        let receipt: Value = serde_json::from_slice(&solution::read(&dir.join("host.stdout"))?)?;
        if receipt["status"] == "waiting" {
            waiting(&receipt)?;
            if let Some(previous) = wait {
                if previous != receipt {
                    return Err("mission wait changed".into());
                }
            } else {
                integration::save(&pending, &receipt)?;
            }
            return Err("mission awaiting independent plan approval".into());
        }
        if let Err(error) = approved(&input, wait.as_ref(), &receipt) {
            integration::save(&stopped, &receipt)?;
            return Err(error);
        }
        self.corroborate(
            run,
            root,
            &input,
            wait.as_ref().ok_or("missing mission wait")?,
            &receipt,
        )?;
        integration::save(&completed, &receipt)
    }
}

fn waiting(wait: &Value) -> Result<()> {
    if wait["status"] != "waiting"
        || wait["subscription"] != "review"
        || wait["execution"].as_str().is_none_or(str::is_empty)
        || wait["revision"].as_u64().unwrap_or(0) == 0
        || wait.get("failure") != Some(&Value::Null)
        || wait.get("output_json") != Some(&Value::Null)
    {
        return Err("invalid mission wait".into());
    }
    Ok(())
}

fn approved(input: &Value, wait: Option<&Value>, receipt: &Value) -> Result<()> {
    let wait = wait.ok_or("missing independent mission wait")?;
    waiting(wait)?;
    if receipt["status"] != "completed"
        || receipt["execution"] != wait["execution"]
        || receipt["revision"].as_u64() <= wait["revision"].as_u64()
        || receipt.get("failure") != Some(&Value::Null)
    {
        return Err("mission rejected, stale or incomplete".into());
    }
    let mut output: Value = serde_json::from_str(
        receipt["output_json"]
            .as_str()
            .ok_or("missing mission result")?,
    )?;
    let fields = output.as_object_mut().ok_or("invalid mission output")?;
    if fields.remove("decision") != Some(json!("approve"))
        || fields
            .remove("reason")
            .and_then(|v| v.as_str().map(|s| s.trim().is_empty()))
            != Some(false)
        || output != *input
    {
        return Err("mission approval does not match pinned inputs".into());
    }
    Ok(())
}

pub(super) fn status(root: &Path) -> Result<Value> {
    let dir = root.join("mission");
    let input = integration::read::<Value>(&dir.join("input.json"))?;
    let pending = integration::read::<Value>(&dir.join("waiting.json"))?;
    let done = integration::read::<Value>(&dir.join("completed.json"))?;
    if let Some(stopped) = integration::read::<Value>(&dir.join("stopped.json"))? {
        return Ok(
            json!({"phase":"blocked","next_action":"Inspect the terminal host receipt and reviewer event before proposing a new plan","pins":input,"waiting":pending,"terminal":stopped}),
        );
    }
    let (phase, action) = match (&input, &pending, &done) {
        (None, None, None) => ("planned", "Run the signed plan reviewer"),
        (Some(_), None, None) => (
            "submitted",
            "Check the host receipt and resume with the same plan",
        ),
        (Some(_), Some(wait), None)
            if waiting(wait).is_ok() && dir.join("signed-decision.json").try_exists()? =>
        {
            decision::delivery_status(root).unwrap_or((
                "blocked",
                "Check the signed decision, reviewer authority and host record before continuing",
            ))
        }
        (Some(_), Some(wait), None) if waiting(wait).is_ok() => (
            "waiting",
            "Independent reviewer must decide the pinned plan in Fastgentic",
        ),
        (Some(request), Some(wait), Some(response))
            if approved(request, Some(wait), response).is_ok()
                && integration::read::<Value>(&dir.join("host.stdout"))?.as_ref()
                    == Some(response) =>
        {
            ("completed", "Inspect worker and verification results")
        }
        _ => (
            "blocked",
            "Reconcile inconsistent mission receipts before continuing",
        ),
    };
    Ok(json!({"phase":phase,"next_action":action,"pins":input,"waiting":pending,"completion":done}))
}

#[test]
fn approval_requires_same_mission_all_pins_and_a_reason() -> Result<()> {
    let request = json!({"subject":"original","contract":"approved","review":"reviewer","criteria":"required","baseline":"baseline","request_id":"id","approval":"owner"});
    let wait = json!({"status":"waiting","execution":"same","revision":2,"subscription":"review","output_json":null,"failure":null});
    let mut output = request.clone();
    output["reason"] = json!("reviewed");
    output["decision"] = json!("approve");
    let done = json!({"execution":"same","revision":4,"status":"completed","failure":null,"output_json":output.to_string()});
    approved(&request, Some(&wait), &done)?;
    assert!(approved(&request, None, &done).is_err());
    for (field, value) in [
        ("execution", json!("different")),
        ("revision", json!(2)),
        ("status", json!("failed")),
        ("failure", json!("denied")),
    ] {
        let mut invalid = done.clone();
        invalid[field] = value;
        assert!(approved(&request, Some(&wait), &invalid).is_err());
    }
    for key in output.as_object().unwrap().keys() {
        let mut changed = output.clone();
        changed[key] = json!(" ");
        let mut invalid = done.clone();
        invalid["output_json"] = json!(changed.to_string());
        assert!(approved(&request, Some(&wait), &invalid).is_err());
    }
    Ok(())
}

#[test]
fn terminal_failure_supersedes_wait_without_inventing_a_decision() -> Result<()> {
    let root = tempfile::tempdir()?;
    let dir = root.path().join("mission");
    fs::create_dir(&dir)?;
    integration::save(&dir.join("input.json"), &json!({"subject":"plan"}))?;
    integration::save(
        &dir.join("waiting.json"),
        &json!({"status":"waiting","execution":"sample","subscription":"review","revision":2,"failure":null,"output_json":null}),
    )?;
    assert_eq!(status(root.path())?["phase"], "waiting");
    integration::save(&dir.join("signed-decision.json"), &json!({}))?;
    assert_eq!(status(root.path())?["phase"], "blocked");
    let failure = json!({"status":"failed","revision":7,"execution":"sample","failure":"invalid-input","output_json":null});
    integration::save(&dir.join("stopped.json"), &failure)?;
    let report = status(root.path())?;
    assert_eq!(report["phase"], "blocked");
    assert_eq!(report["terminal"], failure);
    assert!(report.get("completion").is_none());
    Ok(())
}

fn compare_store(
    input: &Value,
    wait: &Value,
    receipt: &Value,
    stored: &Value,
    application: &str,
) -> Result<()> {
    approved(input, Some(wait), receipt)?;
    let execution = &stored["execution"];
    let events = stored["events"]
        .as_array()
        .ok_or("missing mission events")?;
    let [event] = events.as_slice() else {
        return Err("expected exactly one mission decision".into());
    };
    let parse = |value: &Value| -> Result<Value> {
        Ok(serde_json::from_str(
            value.as_str().ok_or("missing stored JSON")?,
        )?)
    };
    let payload = parse(&event["payload_json"])?;
    let result = parse(&receipt["output_json"])?;
    if execution["id"] != wait["execution"]
        || execution["tenant"] != "local"
        || execution["actor"] != "coordinator"
        || execution["route"] != "submit"
        || execution["contract"] != "forgegentic.submit@1"
        || execution["application_digest"] != application
        || execution["revision"] != receipt["revision"]
        || parse(&execution["input_json"])? != *input
        || parse(&execution["output_json"])? != result
        || event["execution"] != wait["execution"]
        || event["expected_revision"] != wait["revision"]
        || event["event_id"].as_str().is_none_or(str::is_empty)
        || event["producer"] != "reviewer"
        || event["subscription"] != "review"
        || payload != json!({"choice":"approve","note":result["reason"]})
    {
        return Err(
            "mission receipt disagrees with the Fastgentic execution or reviewer event".into(),
        );
    }
    Ok(())
}

#[test]
#[ignore = "requires a completed local SDLC host execution with its external journal"]
fn verify_live_mission_store() -> Result<()> {
    let root =
        PathBuf::from(std::env::var_os("FG_MISSION_RUN").ok_or("missing run")?).canonicalize()?;
    let run = load_run(&root)?;
    run.check(&root)?;
    let solution = run.plan.tasks[0]
        .solution
        .as_ref()
        .ok_or("missing solution")?;
    solution
        .review
        .as_ref()
        .ok_or("missing reviewer")?
        .verify_saved(&run, &root)?;
    solution
        .mission
        .as_ref()
        .ok_or("missing mission")?
        .check(&run, &root, false)
}

#[test]
fn event_must_be_unique_independent_current_and_match_the_store() -> Result<()> {
    let request = json!({"subject":"plan"});
    let wait = json!({"status":"waiting","execution":"test","revision":2,"subscription":"review","output_json":null,"failure":null});
    let result = json!({"subject":"plan","decision":"approve","reason":"ok"});
    let done = json!({"execution":"test","revision":7,"status":"completed","failure":null,"output_json":result.to_string()});
    let event = json!({"event_id":"one","execution":"test","expected_revision":2,"producer":"reviewer","subscription":"review","payload_json":json!({"choice":"approve","note":"ok"}).to_string()});
    let execution = json!({"id":"test","tenant":"local","actor":"coordinator","contract":"forgegentic.submit@1","route":"submit","revision":7,"application_digest":"pin","input_json":request.to_string(),"output_json":result.to_string()});
    let stored = json!({"execution":execution,"events":[event]});
    let check = |s: &Value| compare_store(&request, &wait, &done, s, "pin");
    check(&stored)?;
    for (key, value) in [
        ("/events", json!([])),
        ("/events", json!([event, event])),
        ("/events/0/producer", json!("coordinator")),
        ("/events/0/expected_revision", json!(3)),
        ("/events/0/payload_json", json!("{}")),
        ("/execution/application_digest", json!("changed")),
        ("/execution/input_json", json!("{}")),
        ("/execution/output_json", json!("{}")),
    ] {
        let mut bad = stored.clone();
        *bad.pointer_mut(key).unwrap() = value;
        assert!(check(&bad).is_err(), "{key}");
    }
    Ok(())
}
