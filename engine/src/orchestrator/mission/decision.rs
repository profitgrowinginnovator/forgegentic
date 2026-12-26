//! Authenticate one offline human response before Fastgentic handles delivery.
//! Operator policy and public key stay outside the worker and the submitted plan.
use super::*;
use sha2::{Digest, Sha256};

const NS: &str = "forgegentic-plan-v1";
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn reviewer(run: &Run, root: &Path) -> Result<String> {
    let dir = crate::cli::installed::installed_root()?.join("reviewers");
    let owner = if profile::enrolled(&run.repo)? {
        Some(profile::owner_key(&run.repo)?)
    } else {
        None
    };
    reviewer_key(&dir, &run.repo, root, owner.as_deref())
}

fn reviewer_key(dir: &Path, repo: &Path, root: &Path, owner: Option<&str>) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    let file = dir.join("plan.pub");
    if !matches!(dir.join("plan.pub.revoked").symlink_metadata(),Err(e) if e.kind()==io::ErrorKind::NotFound)
    {
        return Err("reviewer revoked".into());
    }
    let metadata = match file.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Err("independent reviewer key not provisioned".into());
        }
        result => result?,
    };
    let directory = dir.symlink_metadata()?;
    // SAFETY: geteuid takes no arguments and has no preconditions.
    let uid = unsafe { libc::geteuid() };
    if !directory.is_dir()
        || directory.uid() != uid
        || directory.mode() & 0o022 != 0
        || !metadata.is_file()
        || metadata.uid() != uid
        || metadata.nlink() != 1
        || metadata.mode() & 0o022 != 0
    {
        return Err("unsafe reviewer key or directory".into());
    }
    solution::external(&file, repo, root)?;
    let text = String::from_utf8(solution::read(&file)?)?;
    let mut fields = text.split_whitespace();
    let kind = fields.next();
    let data = fields.next().ok_or("missing reviewer key")?;
    // SSH Ed25519 public keys encode 51 bytes in exactly 68 base64 characters.
    if kind != Some("ssh-ed25519")
        || text.lines().count() != 1
        || data.len() != 68
        || !data
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/".contains(&b))
    {
        return Err("expected an operator-provisioned Ed25519 public key".into());
    }
    let key = format!("ssh-ed25519 {data}");
    if owner == Some(key.as_str()) {
        return Err("plan reviewer must be distinct from the extension owner".into());
    }
    // Validate the exact bytes just read, without accessing a sibling private key.
    let mut child = Command::new("/usr/bin/ssh-keygen")
        .env_clear()
        .args(["-l", "-f", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let written = child
        .stdin
        .take()
        .ok_or("missing ssh-keygen input")?
        .write_all(format!("{key}\n").as_bytes());
    let status = child.wait()?;
    written?;
    if !status.success() {
        return Err("invalid reviewer public key".into());
    }
    Ok(key)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Signed {
    body: Value,
    signature: String,
}

fn bytes(v: &Value) -> Result<Vec<u8>> {
    let mut payload = serde_json::to_vec_pretty(v)?;
    payload.push(b'\n');
    Ok(payload)
}
fn verify(key: &str, signed: &Signed) -> Result<String> {
    let data = bytes(&signed.body)?;
    let dir = tempfile::tempdir()?;
    let allowed = dir.path().join("allowed");
    let sig = dir.path().join("signature");
    let message = dir.path().join("message");
    fs::write(&allowed, format!("reviewer {key}\n"))?;
    fs::write(&sig, &signed.signature)?;
    fs::write(&message, &data)?;
    let result = Command::new("/usr/bin/ssh-keygen")
        .env_clear()
        .args(["-Y", "verify", "-I", "reviewer", "-n", NS, "-f"])
        .arg(allowed)
        .arg("-s")
        .arg(sig)
        .stdin(File::open(message)?)
        .output()?;
    if !result.status.success() {
        return Err("independent reviewer signature required".into());
    }
    Ok(hash(&data))
}
fn body(input: &Value, wait: &Value, key: &str, choice: &str, note: &str) -> Result<Value> {
    waiting(wait)?;
    if !matches!(choice, "approve" | "reject")
        || note.trim().is_empty()
        || note.len() > 512
        || note.chars().any(char::is_control)
    {
        return Err("expected approve or reject and a single-line reason".into());
    }
    Ok(
        json!({"schema":NS,"actor":"reviewer","reviewer_key_sha256":hash(key.as_bytes()),
        "pins":input,"execution":wait["execution"],"revision":wait["revision"],"subscription":"review",
        "choice":choice,"note":note,"release_authorized":false}),
    )
}
fn authenticate(key: &str, signed: &Signed, input: &Value, wait: &Value) -> Result<String> {
    let b = &signed.body;
    if *b
        != body(
            input,
            wait,
            key,
            b["choice"].as_str().unwrap_or(""),
            b["note"].as_str().unwrap_or(""),
        )?
    {
        return Err("stale or substituted reviewer decision".into());
    }
    verify(key, signed)
}

pub(super) fn verify_event(
    run: &Run,
    root: &Path,
    input: &Value,
    wait: &Value,
    stored: &Value,
) -> Result<()> {
    let signed: Signed = integration::read(&root.join("mission/signed-decision.json"))?
        .ok_or("missing signed reviewer decision")?;
    let id = authenticate(&reviewer(run, root)?, &signed, input, wait)?;
    let event = &stored["events"][0];
    let payload: Value = serde_json::from_str(
        event["payload_json"]
            .as_str()
            .ok_or("missing event payload")?,
    )?;
    if stored["events"].as_array().map(Vec::len) != Some(1)
        || event["event_id"] != id
        || event["producer"] != "reviewer"
        || event["execution"] != wait["execution"]
        || event["subscription"] != "review"
        || event["expected_revision"] != wait["revision"]
        || payload != json!({"choice":signed.body["choice"],"note":signed.body["note"]})
    {
        return Err("host event does not match signed reviewer decision".into());
    }
    Ok(())
}

pub(super) fn delivery_status(root: &Path) -> Result<(&'static str, &'static str)> {
    let p = pending(root)?;
    let signed: Signed = integration::read(&root.join("mission/signed-decision.json"))?
        .ok_or("missing signed decision")?;
    authenticate(&p.key, &signed, &p.input, &p.wait)?;
    if p.events.is_empty() {
        return Ok((
            "reconcile",
            "Retry plan-decision with the identical request and detached signature",
        ));
    }
    verify_event(
        &load_run(root)?,
        root,
        &p.input,
        &p.wait,
        &json!({"events":p.events}),
    )?;
    Ok((
        "review-delivered",
        "Run advance to process the signed decision in Fastgentic",
    ))
}

struct Pending {
    key: String,
    input: Value,
    wait: Value,
    host: PathBuf,
    deployment: PathBuf,
    events: Vec<Value>,
}
fn pending(root: &Path) -> Result<Pending> {
    let run = load_run(root)?;
    validate(&run.plan)?;
    run.check(root)?;
    let (input, wait, events) = checked_task(&run, root)?;
    let gate = run.plan.tasks[0]
        .solution
        .as_ref()
        .ok_or("missing solution")?;
    let review = gate.review.as_ref().ok_or("missing reviewer")?;
    let mission = gate.mission.as_ref().ok_or("missing mission")?;
    Ok(Pending {
        key: reviewer(&run, root)?,
        input,
        wait,
        host: review.host.clone(),
        deployment: mission.deployment.clone(),
        events,
    })
}

pub(in crate::orchestrator) fn confirm_wait(run: &Run, root: &Path) -> Result<()> {
    let (_, _, events) = checked_task(run, root)?;
    if !events.is_empty() {
        return Err("unexpected host event".into());
    }
    Ok(())
}

fn checked_task(run: &Run, root: &Path) -> Result<(Value, Value, Vec<Value>)> {
    let dir = root.join("mission");
    if runtime::cancelled(root)
        || dir.join("stopped.json").try_exists()?
        || dir.join("completed.json").try_exists()?
        || runtime::deadline(root, 60)? <= Instant::now()
        || Store(root.join("run.sqlite"))
            .sql("SELECT count(*) FROM run_events WHERE kind='stop'")?
            .trim()
            != "0"
    {
        return Err("mission no longer accepts decisions".into());
    }
    let gate = run.plan.tasks[0]
        .solution
        .as_ref()
        .ok_or("missing solution")?;
    let review = gate.review.as_ref().ok_or("missing reviewer")?;
    review.verify_saved(run, root)?;
    let mission = gate.mission.as_ref().ok_or("missing mission")?;
    mission.validate(run, root)?;
    let report = root.join("plan-review/decision.json");
    let decision: Value = serde_json::from_slice(&solution::read(&report)?)?;
    let subject = &decision["subject_sha256"];
    let input = json!({"request_id":subject,"subject":subject,"contract":gate.contract_sha256,
        "criteria":gate.acceptance_sha256,"approval":gate.approval_sha256,"baseline":run.baseline,"review":repair::digest(&report)?});
    if integration::read::<Value>(&dir.join("input.json"))?.as_ref() != Some(&input) {
        return Err("mission pins changed".into());
    }
    let wait: Value =
        integration::read(&dir.join("waiting.json"))?.ok_or("mission is not waiting")?;
    waiting(&wait)?;
    let stored = mission.store_snapshot(run, root, &wait)?;
    let e = &stored["execution"];
    let events = stored["events"]
        .as_array()
        .ok_or("missing event list")?
        .clone();
    if e["actor"] != "coordinator"
        || e["tenant"] != "local"
        || e["route"] != "submit"
        || e["contract"] != "forgegentic.submit@1"
        || e["application_digest"] != mission.application_sha256
        || e["id"] != wait["execution"]
        || serde_json::from_str::<Value>(e["input_json"].as_str().ok_or("missing host input")?)?
            != input
        || (events.is_empty()
            && (e["status"] != "waiting"
                || e["revision"] != wait["revision"]
                || e["subscription"] != "review"))
    {
        return Err("mission does not match live review task".into());
    }
    Ok((input, wait, events))
}
pub(in crate::orchestrator) fn request(root: &Path, choice: &str, note: &str) -> Result<bool> {
    let root = root.canonicalize()?;
    let _lock = lock_run(&root)?;
    let p = pending(&root)?;
    if !p.events.is_empty() {
        return Err("decision already delivered".into());
    }
    io::stdout().write_all(&bytes(&body(&p.input, &p.wait, &p.key, choice, note)?)?)?;
    Ok(true)
}
pub(in crate::orchestrator) fn deliver(root: &Path, file: &Path, signature: &Path) -> Result<bool> {
    let root = root.canonicalize()?;
    let _lock = lock_run(&root)?;
    let store = Store(root.join("run.sqlite"));
    if !store.0.is_file() {
        return Err("unknown run".into());
    }
    let p = store.guard(pending(&root))?;
    let (signed, id) = store.guard((|| -> Result<_> {
        let raw = solution::read(file)?;
        let signed = Signed {
            body: serde_json::from_slice(&raw)?,
            signature: String::from_utf8(solution::read(signature)?)?,
        };
        if raw != bytes(&signed.body)? {
            return Err("expected exact request bytes".into());
        }
        let id = authenticate(&p.key, &signed, &p.input, &p.wait)?;
        Ok((signed, id))
    })())?;
    let payload = json!({"choice":signed.body["choice"],"note":signed.body["note"]});
    let record = root.join("mission/signed-decision.json");
    if let Some(previous) = integration::read::<Signed>(&record)? {
        if previous.body != signed.body || previous.signature != signed.signature {
            return store.guard(Err("different reviewer decision already recorded".into()));
        }
    } else {
        if !p.events.is_empty() {
            return Err("unexpected event before signature".into());
        }
        integration::save(&record, &signed)?;
    }
    if p.events.is_empty() {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("payload.json");
        fs::write(&path, serde_json::to_vec(&payload)?)?;
        let dir = root.join("mission");
        let output = run_process_at(
            Command::new(&p.host)
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .arg("deliver")
                .arg(&p.deployment)
                .arg("reviewer")
                .arg(p.wait["execution"].as_str().ok_or("missing execution")?)
                .arg(p.wait["revision"].to_string())
                .args(["review", &id])
                .arg(path),
            &dir,
            &dir,
            "delivery",
            runtime::deadline(&root, 600)?,
        )?;
        if !matches!(output, ProcessResult::Passed) {
            return Err("delivery uncertain, reconcile using the same signed request".into());
        }
    }
    let current = pending(&root)?;
    if authenticate(&current.key, &signed, &current.input, &current.wait)? != id {
        return Err("approval changed during delivery".into());
    }
    let [event] = current.events.as_slice() else {
        return Err("expected one reviewer event".into());
    };
    if event["event_id"] != id
        || event["producer"] != "reviewer"
        || event["execution"] != p.wait["execution"]
        || event["expected_revision"] != p.wait["revision"]
        || event["subscription"] != "review"
        || serde_json::from_str::<Value>(event["payload_json"].as_str().ok_or("missing payload")?)?
            != payload
    {
        return Err("reviewer receipt mismatch".into());
    }
    println!(
        "{}",
        json!({"event_id":id,"decision":payload["choice"],"execution":p.wait["execution"],"release_authorized":false})
    );
    Ok(true)
}

#[test]
fn detached_signature_is_bound_to_identity_choice_and_subject() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let keyfile = tmp.path().join("test");
    let message = tmp.path().join("request");
    let ssh = || Command::new("/usr/bin/ssh-keygen");
    assert!(
        ssh()
            .args(["-q", "-t", "ed25519", "-N", "", "-f"])
            .arg(&keyfile)
            .status()?
            .success()
    );
    let key = fs::read_to_string(keyfile.with_extension("pub"))?
        .split_whitespace()
        .take(2)
        .collect::<Vec<_>>()
        .join(" ");
    let wait = json!({"status":"waiting","execution":"fixture","revision":2,"subscription":"review","failure":null,"output_json":null});
    let input = json!({"subject":"first","contract":"pinned"});
    let request = body(&input, &wait, &key, "approve", "fixture")?;
    fs::write(&message, bytes(&request)?)?;
    assert!(
        ssh()
            .args(["-Y", "sign", "-q", "-n", NS, "-f"])
            .arg(&keyfile)
            .arg(&message)
            .status()?
            .success()
    );
    let mut signed = Signed {
        body: request,
        signature: fs::read_to_string(message.with_extension("sig"))?,
    };
    assert_eq!(
        authenticate(&key, &signed, &input, &wait)?,
        hash(&fs::read(message)?)
    );
    assert!(authenticate(&key, &signed, &json!({"subject":"second"}), &wait).is_err());
    let mut stale = wait.clone();
    stale["revision"] = json!(3);
    assert!(authenticate(&key, &signed, &input, &stale).is_err());
    signed.body["choice"] = json!("reject");
    assert!(authenticate(&key, &signed, &input, &wait).is_err());
    assert!(body(&input, &wait, &key, "approve", " ").is_err());
    assert!(body(&input, &wait, &key, "release", "bad").is_err());
    Ok(())
}

#[test]
fn reviewer_provisioning_rejects_shared_authority_and_unsafe_files() -> Result<()> {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let sandbox = tempfile::tempdir()?;
    let base = sandbox.path().canonicalize()?;
    let dir = base.join("reviewers");
    let repo = base.join("repo");
    let root = base.join("run");
    fs::create_dir(&dir)?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
    let file = dir.join("plan.pub");
    let read = |owner: Option<&str>| reviewer_key(&dir, &repo, &root, owner);
    assert!(
        read(None)
            .unwrap_err()
            .to_string()
            .contains("not provisioned")
    );
    let make_key = |name: &str| -> Result<String> {
        let secret = base.join(name);
        assert!(
            Command::new("/usr/bin/ssh-keygen")
                .args(["-q", "-t", "ed25519", "-N", "", "-f"])
                .arg(&secret)
                .status()?
                .success()
        );
        Ok(fs::read_to_string(secret.with_extension("pub"))?
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" "))
    };
    let owner = make_key("owner")?;
    let separate = make_key("separate")?;
    fs::write(&file, format!("{owner} reviewer-label\n"))?;
    assert!(
        read(Some(&owner))
            .unwrap_err()
            .to_string()
            .contains("distinct")
    );
    fs::write(&file, format!("{separate} reviewer-label\n"))?;
    assert_eq!(read(Some(&owner))?, separate);
    assert_eq!(read(None)?, separate);
    let marker = dir.join("plan.pub.revoked");
    fs::write(&marker, "")?;
    assert_eq!(read(None).unwrap_err().to_string(), "reviewer revoked");
    fs::remove_file(marker)?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o770))?;
    assert!(read(None).is_err());
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
    fs::set_permissions(&file, fs::Permissions::from_mode(0o660))?;
    assert!(read(None).is_err());
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600))?;
    fs::hard_link(&file, base.join("alias"))?;
    assert!(read(None).is_err());
    fs::remove_file(&file)?;
    symlink(base.join("alias"), &file)?;
    assert!(read(None).is_err());
    fs::remove_file(&file)?;
    fs::write(&file, format!("ssh-ed25519 {}", "A".repeat(68)))?;
    assert!(read(None).is_err());
    fs::write(&file, format!("{separate}\n{owner}"))?;
    assert!(read(None).is_err());
    Ok(())
}
