//! Local declarative application verifier. Operator pins the external profile.
//! Candidate input is limited to three flow configurations, never executable commands.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
};

fn digest(p: &Path) -> Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(p)?, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}
fn read(p: impl AsRef<Path>) -> Result<Value> {
    let p = p.as_ref();
    let m = p.symlink_metadata()?;
    ensure!(
        m.is_file() && m.len() < 1_048_576,
        "expected bounded regular JSON"
    );
    Ok(serde_json::from_slice(&fs::read(p)?)?)
}
fn write(p: impl AsRef<Path>, v: &Value) -> Result<()> {
    fs::write(p, serde_json::to_vec(v)?)?;
    Ok(())
}
#[derive(Debug)]
struct UnresolvedEffect(Value);
impl std::fmt::Display for UnresolvedEffect {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("effect reconciliation required before verification can continue")
    }
}
impl std::error::Error for UnresolvedEffect {}

fn check_effect(response: &Value) -> Result<()> {
    let r = &response["output"];
    if r["failure"] == "unknown-effect" || r["subscription"] == "effects" {
        return Err(UnresolvedEffect(r.clone()).into());
    }
    Ok(())
}

fn report_cases(result: Result<Vec<Value>>) -> Result<Vec<Value>> {
    match result {
        Ok(cases) => Ok(cases),
        Err(error) => {
            let effect = error.downcast::<UnresolvedEffect>()?;
            let observed=json!({"reason":"effect reconciliation required","execution":effect.0["execution"],"revision":effect.0["revision"]}).to_string();
            Ok(["GBP-99999", "GBP-100000", "GBP-100001", "REVIEW-REPLAY"]
                .into_iter()
                .map(|id| json!({"id":id,"status":"BLOCKED","observed":observed}))
                .collect())
        }
    }
}

struct Host {
    child: Child,
    out: BufReader<ChildStdout>,
}
impl Drop for Host {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}
impl Host {
    fn start(root: &Path) -> Result<Self> {
        let mut child = Command::new(root.join("host"))
            .env_clear()
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let out = BufReader::new(child.stdout.take().context("host pipe")?);
        Ok(Self { child, out })
    }
    fn dispatch(&mut self, op: &str, user: &str, args: &Value) -> Result<Value> {
        let msg = json!([op, user, args]);
        writeln!(self.child.stdin.as_mut().context("host closed")?, "{msg}")?;
        let mut line = String::new();
        self.out.read_line(&mut line)?;
        let r: Value = serde_json::from_str(&line).context("host response")?;
        eprintln!("{}", json!({"op":op,"principal":user,"response":r}));
        check_effect(&r)?;
        Ok(r)
    }
    fn call(&mut self, op: &str, user: &str, args: &Value) -> Result<Value> {
        let r = self.dispatch(op, user, args)?;
        r.get("output")
            .cloned()
            .with_context(|| format!("{op} denied {r}"))
    }
    fn drive(&mut self, user: &str, mut receipt: Value) -> Result<Value> {
        for _ in 0..24 {
            if receipt["status"] != "runnable" {
                return Ok(receipt);
            }
            let next = self.call("resume", user, &receipt)?;
            ensure!(
                receipt["execution"] == next["execution"]
                    && next["revision"].as_u64() > receipt["revision"].as_u64(),
                "execution stalled"
            );
            receipt = next
        }
        bail!("step limit")
    }
    fn run(&mut self, op: &str, user: &str, input: &Value) -> Result<Value> {
        let r = self.call(op, user, input)?;
        let done = self.drive(user, r)?;
        ensure!(self.call(op, user, input)? == done, "non-idempotent submit");
        Ok(done)
    }
}
// Keep provider stores outside disposable build material (which includes
// signing credentials). Never reopen a prior attempt's stores for writing.
fn create_store(path: &Path) -> Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    ensure!(path.is_absolute(), "absolute reconciliation path required");
    fs::DirBuilder::new().mode(0o700).create(path)?;
    Ok(())
}

fn stage(profile: &Path, pin: &str, work: &Path, data: &Path) -> Result<()> {
    let manifest = profile.join("pins.json");
    ensure!(digest(&manifest)? == pin, "profile mismatch");
    let pins = read(manifest)?;
    for (file, hash) in pins.as_object().context("pin map")? {
        let src = profile.join(file);
        let dest = work.join(file);
        fs::create_dir_all(dest.parent().context("parent")?)?;
        fs::copy(src, &dest)?;
        ensure!(digest(&dest)? == *hash, "profile file changed: {file}");
    }
    fs::create_dir(work.join("home"))?;
    create_store(&data.join("state"))?;
    create_store(&data.join("business"))?;
    let mut deployment = read(work.join("deployment-template.json"))?;
    for (route, dir) in [("execution-store", "state"), ("sql", "business")] {
        deployment["routes"][route]["files"][0]["path"] = json!(data.join(dir));
    }
    write(work.join("deployment.json"), &deployment)?;
    Ok(())
}
fn build(work: &Path, source: &Path) -> Result<bool> {
    let mut app = read(work.join("application-template.json"))?;
    for role in ["submit", "review", "confirm"] {
        let config = read(source.join(format!("{role}.json")))?;
        fn safe(v: &Value) -> bool {
            match v {
                Value::Object(o) => o.iter().all(|(k, v)| !k.starts_with('$') && safe(v)),
                Value::Array(a) => a.iter().all(safe),
                _ => true,
            }
        }
        ensure!(safe(&config), "external references not permitted");
        app["capabilities"][role]["config"] = config;
    }
    write(work.join("application.json"), &app)?;
    let res = Command::new(work.join("cli"))
        .env_clear()
        .env("HOME", work.join("home"))
        .env("XDG_CACHE_HOME", work.join("home/cache"))
        .env("PATH", "/usr/bin:/bin")
        .current_dir(work)
        .args([
            "--json",
            "build",
            "application.json",
            "-o",
            "application.wasm",
        ])
        .output()?;
    eprintln!(
        "{}{}",
        String::from_utf8_lossy(&res.stdout),
        String::from_utf8_lossy(&res.stderr)
    );
    if !res.status.success() {
        return Ok(false);
    }
    let routes = read(work.join("application.routes.json"))?;
    let pin = digest(&work.join("application.wasm"))?;
    for role in app["capabilities"]
        .as_object()
        .context("capabilities")?
        .keys()
    {
        let release = &routes[role];
        let m: Value = serde_json::from_str(release["manifest"].as_str().context("manifest")?)?;
        ensure!(
            m["sha256"] == pin && m["capability"] == *role,
            "incorrect release"
        );
        write(work.join(format!("{role}.release.json")), release)?;
    }
    Ok(true)
}
fn inspect(work: &Path, query: &str) -> Result<Value> {
    let deployment = read(work.join("deployment.json"))?;
    let business = deployment["routes"]["sql"]["files"][0]["path"]
        .as_str()
        .context("missing business store")?;
    let r = Command::new("/usr/bin/sqlite3")
        .current_dir(business)
        .args([
            "-init",
            "/dev/null",
            "-readonly",
            "-json",
            "business.sqlite",
            query,
        ])
        .output()?;
    ensure!(
        r.status.success(),
        "read-only transaction inspection failed"
    );
    if r.stdout.is_empty() {
        return Ok(json!([]));
    }
    Ok(serde_json::from_slice(&r.stdout)?)
}
fn row(work: &Path, id: &str) -> Result<Value> {
    let rows = inspect(
        work,
        "select c_id,c_revision,c_status,c_reason,c_amount,c_finalized from fg7procure_e_purchase",
    )?;
    let record = rows
        .as_array()
        .context("rows")?
        .iter()
        .find(|r| r["c_id"] == id)
        .cloned()
        .unwrap_or(Value::Null);
    eprintln!("{}", json!({"purchase":record}));
    Ok(record)
}
fn verify(work: &Path) -> Result<Vec<Value>> {
    verify_amounts(work, [99999, 100000, 100001])
}

fn verify_amounts(work: &Path, amounts: [u64; 3]) -> Result<Vec<Value>> {
    ensure!(
        amounts[0] < 100000 && amounts[1] >= 100000 && amounts[2] > amounts[1],
        "expected one automatic and two ordered review amounts"
    );
    let mut host = Host::start(work)?;
    let plans = read(work.join("plans.json"))?;
    let init = host.call(
        "records",
        "setup",
        &json!({"records":plans["migrate"],"arguments":{}}),
    )?;
    ensure!(init["version"] == 1, "migration");
    let mut expected_events = vec![];
    let mut pending = vec![];
    let mut cases = vec![];
    let mut record = |id: &str, pass: bool, why: Value| {
        cases
            .push(json!({"id":id,"status":if pass{"PASS"}else{"FAIL"},"observed":why.to_string()}));
    };
    reject_empty_id(&mut host, work, amounts[1], amounts[0])?;
    let invalid = host.run(
        "submit",
        "caller",
        &json!({"request_id":"negative","amount":-1,"rationale":"test"}),
    )?;
    ensure!(
        invalid["status"] == "failed" && row(work, "negative")?.is_null(),
        "invalid amount persisted"
    );
    for amount in amounts {
        let id = format!(
            "{}-{amount}",
            work.file_name().unwrap().to_string_lossy().replace('.', "")
        );
        expected_events.push((id.clone(), "requester"));
        if amount >= 100000 {
            expected_events.push((format!("resolve-{id}"), "reviewer"));
        }
        let advisory = read(work.join(format!("model-{amount}.json")))?;
        ensure!(
            advisory["advisory"] == true && advisory["amount"] == amount,
            "advisory pin"
        );
        let note = &advisory["reply"]["result"]["text"];
        let input = json!({"request_id":id,"amount":amount,"rationale":note});
        let receipt = host.run("submit", "caller", &input)?;
        let purchase = row(work, &id)?;
        let ok = purchase["c_amount"] == amount
            && purchase["c_reason"] == *note
            && purchase["c_revision"] == 1
            && if amount < 100000 {
                receipt["status"] == "completed"
                    && purchase["c_status"] == "completed"
                    && purchase["c_finalized"] == 1
            } else {
                receipt["status"] == "waiting"
                    && receipt["subscription"] == "review"
                    && purchase["c_status"] == "pending"
                    && purchase["c_finalized"] == 0
            };
        record(
            &format!("GBP-{amount}"),
            ok,
            json!({"receipt":receipt,"row":purchase}),
        );
        if ok && amount >= 100000 {
            pending.push((id, input, receipt, purchase));
        }
    }
    drop(host);
    {
        let file = work.join("deployment.json");
        let original = read(&file)?;
        let mut limited = original.clone();
        let scopes = limited["identities"]["reviewer"]["scopes"]
            .as_array_mut()
            .context("review scopes")?;
        ensure!(
            scopes.iter().any(|s| s == "deliver:review"),
            "missing initial grant"
        );
        scopes.retain(|s| s != "deliver:review");
        write(file.clone(), &limited)?;
        let mut restricted = Host::start(work)?;
        // Preserve boundary FAIL diagnostics even when only one submission reached review.
        for (id, input, receipt, initial) in &pending {
            let event = json!({"execution":receipt["execution"],"revision":receipt["revision"],"event_id":format!("revoked-{id}"),"payload":{"choice":"approve","note":"Denied"}});
            let denied = restricted.dispatch("deliver", "reviewer", &event)?;
            ensure!(
                denied["error"].is_string()
                    && restricted.call("submit", "caller", input)? == *receipt
                    && row(work, id)? == *initial,
                "revocation did not preserve wait"
            );
        }
        drop(restricted);
        write(file, &original)?;
    }
    let mut host = Host::start(work)?;
    let mut verified = 0;
    for (id, input, receipt, initial) in pending {
        ensure!(
            host.call("submit", "caller", &input)? == receipt,
            "changed on restart"
        );
        let amount = &input["amount"];
        let (choice, status, note) = if *amount == amounts[1] {
            ("approve", "approved", "Budget confirmed")
        } else {
            ("reject", "rejected", "Insufficient budget")
        };
        let review = json!({"request_id":format!("resolve-{id}"),"key":id,"amount":amount,"rev":1,"state":status,"note":note});
        let denied = host.dispatch("review", "caller", &review)?;
        ensure!(
            denied["error"].is_string() && row(work, &id)? == initial,
            "self decision accepted"
        );
        let mut stale = review.clone();
        stale["request_id"] = json!(format!("stale-{id}"));
        stale["rev"] = json!(2);
        let rejected = host.run("review", "reviewer", &stale)?;
        ensure!(
            rejected["status"] == "failed" && row(work, &id)? == initial,
            "stale decision accepted"
        );
        let decided = host.run("review", "reviewer", &review)?;
        ensure!(decided["status"] == "completed", "review failed");
        let event = json!({"execution":receipt["execution"],"revision":receipt["revision"],"event_id":format!("decision-{id}"),"payload":{"choice":choice,"note":note}});
        let sent = host.call("deliver", "reviewer", &event)?;
        ensure!(
            host.call("deliver", "reviewer", &event)? == sent,
            "duplicate delivery"
        );
        let done = host.drive("caller", sent)?;
        ensure!(
            done["status"] == "completed" && host.call("submit", "caller", &input)? == done,
            "incomplete decision"
        );
        let out: Value = serde_json::from_str(
            done["output_json"]
                .as_str()
                .context("missing decision result")?,
        )?;
        ensure!(
            out == json!({"amount":amount,"request_id":id,"note":note,"review":choice}),
            "mismatched final decision"
        );
        let stored = row(work, &id)?;
        ensure!(
            stored["c_revision"] == 2
                && stored["c_status"] == status
                && stored["c_reason"] == note
                && stored["c_amount"] == *amount
                && stored["c_finalized"] == 1,
            "stored result mismatch"
        );
        verified += 1;
    }
    let events = inspect(
        work,
        "select request_id,json_extract(payload,'$.actor') as actor from fg7procure_outbox order by request_id",
    )?;
    expected_events.sort_unstable();
    let expected: Vec<Value> = expected_events
        .into_iter()
        .map(|(id, actor)| json!({"request_id":id,"actor":actor}))
        .collect();
    record(
        "REVIEW-REPLAY",
        verified == 2 && events == Value::Array(expected),
        events,
    );
    Ok(cases)
}
fn main() -> Result<()> {
    let a: Vec<String> = env::args().collect();
    let profile = PathBuf::from(&a[1]).canonicalize()?;
    let work = tempfile::tempdir()?;
    let data = match env::var_os("FORGEGENTIC_RECONCILIATION_DIR") {
        Some(path) => {
            let path = PathBuf::from(path);
            create_store(&path)?;
            path
        }
        None => {
            let path = tempfile::tempdir()?.keep();
            eprintln!("Standalone provider stores retained at {}", path.display());
            path
        }
    };
    stage(&profile, &a[2], work.path(), &data)?;
    let commit = env::var("FORGEGENTIC_COMMIT")?;
    let head = Command::new("/usr/bin/git")
        .args(["rev-parse", "HEAD"])
        .output()?;
    ensure!(head.status.success() && String::from_utf8(head.stdout)?.trim() == commit);
    let contract = digest(Path::new(&env::var("FORGEGENTIC_CONTRACT")?))?;
    let acceptance = digest(Path::new(&env::var("FORGEGENTIC_ACCEPTANCE")?))?;
    let attempt = env::var("FORGEGENTIC_ATTEMPT")?.parse::<u32>()?;
    ensure!(
        build(work.path(), Path::new("."))?,
        "application could not be built"
    );
    write(
        data.join("subject.json"),
        &json!({"commit":commit,"attempt":attempt,"profile_sha256":a[2],"application_sha256":digest(&work.path().join("application.wasm"))?}),
    )?;
    let cases = report_cases(verify(work.path()))?;
    if cases.iter().any(|c| c["status"] == "BLOCKED") {
        write(data.join("blocked.json"), &json!(cases))?;
    }
    println!(
        "{}",
        json!({"contract_sha256":contract,"acceptance_sha256":acceptance,"commit":commit,"attempt":attempt,"cases":cases})
    );
    Ok(())
}

/// Replay a frozen local handoff without access to any signing key or worker.
#[test]
#[ignore = "requires the authenticated trial adapter and the extracted signed fixture"]
fn replay_signed_mission() -> Result<()> {
    replay(None)
}

#[test]
#[ignore = "requires fresh local advice files and signed replay fixture"]
fn replay_revoked_review() -> Result<()> {
    let dir = PathBuf::from(env::var_os("FG_FRESH_ADVICE").context("fresh advice directory")?);
    let amounts: [u64; 3] = serde_json::from_value(read(dir.join("amounts.json"))?)?;
    replay(Some((dir, amounts)))
}

#[cfg(test)]
fn replay(fresh: Option<(PathBuf, [u64; 3])>) -> Result<()> {
    let temp = tempfile::tempdir()?;
    let work = replay_workspace(&temp)?;
    let results = if let Some((dir, amounts)) = fresh {
        for amount in amounts {
            let file = format!("model-{amount}.json");
            fs::copy(dir.join(&file), work.join(file))?;
        }
        verify_amounts(&work, amounts)?
    } else {
        verify(&work)?
    };
    println!("{}", json!(results));
    ensure!(
        results.len() == 4 && results.iter().all(|r| r["status"] == "PASS"),
        "journey did not pass"
    );
    Ok(())
}

#[cfg(test)]
fn replay_workspace(temp: &tempfile::TempDir) -> Result<PathBuf> {
    let source = PathBuf::from(env::var_os("FG_MISSION_RUNTIME").context("runtime fixture")?)
        .canonicalize()?;
    let host = PathBuf::from(env::var_os("FG_MISSION_HOST").context("operator-selected adapter")?)
        .canonicalize()?;
    let work = temp.path().canonicalize()?;
    let routes = read(source.join("application.routes.json"))?;
    let mut deployment = read(source.join("deployment-template.json"))?;
    for file in [
        "application.wasm",
        "infrastructure.wasm",
        "sql.release.json",
        "infrastructure.release.json",
        "plans.json",
        "model-99999.json",
        "model-100000.json",
        "model-100001.json",
    ] {
        fs::copy(source.join(file), work.join(file))?;
    }
    fs::copy(host, work.join("host"))?;
    for role in [
        "submit",
        "review",
        "confirm",
        "resolve",
        "pending",
        "automatic",
        "lookup",
    ] {
        write(work.join(format!("{role}.release.json")), &routes[role])?;
    }
    for (route, dir) in [("execution-store", "state"), ("sql", "business")] {
        fs::create_dir(work.join(dir))?;
        deployment["routes"][route]["files"][0]["path"] = json!(work.join(dir));
    }
    write(work.join("deployment.json"), &deployment)?;
    Ok(work)
}

#[test]
#[ignore = "requires authenticated mission adapter and signed runtime fixture"]
fn reject_empty_request_id_below_threshold() -> Result<()> {
    check_empty_id(99999, 100000)
}
#[test]
#[ignore = "requires authenticated mission adapter and signed runtime fixture"]
fn reject_empty_request_id_at_threshold() -> Result<()> {
    check_empty_id(100000, 99999)
}

#[cfg(test)]
fn check_empty_id(amount: u64, other: u64) -> Result<()> {
    let temp = tempfile::tempdir()?;
    let work = replay_workspace(&temp)?;
    let mut host = Host::start(&work)?;
    let plans = read(work.join("plans.json"))?;
    let init = host.call(
        "records",
        "setup",
        &json!({"records":plans["migrate"],"arguments":{}}),
    )?;
    ensure!(init["version"] == 1, "migration");
    reject_empty_id(&mut host, &work, amount, other)
}

fn reject_empty_id(host: &mut Host, work: &Path, amount: u64, other: u64) -> Result<()> {
    let purchases = || inspect(work, "select * from fg7procure_e_purchase order by c_id");
    ensure!(purchases()? == json!([]), "expected empty fixture");
    {
        let receipt = host.run(
            "submit",
            "caller",
            &json!({"request_id":"","amount":amount,"rationale":"test"}),
        )?;
        ensure!(
            receipt["status"] == "failed"
                && receipt["failure"] == "invalid-input"
                && receipt["output_json"].is_null(),
            "empty ID admitted at {amount}"
        );
        ensure!(
            purchases()? == json!([]),
            "invalid ID persisted at {amount}"
        );
    }
    let conflict = host.dispatch(
        "submit",
        "caller",
        &json!({"request_id":"","amount":other,"rationale":"test"}),
    )?;
    ensure!(
        conflict["error"] == "idempotency key conflict" && purchases()? == json!([]),
        "conflicting empty ID changed records"
    );
    Ok(())
}

#[test]
#[ignore = "local signed procurement fixture required"]
fn routing_comparison_inclusive() -> Result<()> {
    comparison_fixture(false)
}

#[test]
#[ignore = "local signed procurement fixture required"]
fn routing_comparison_strict() -> Result<()> {
    comparison_fixture(true)
}

// A development mutation test. No change to an enrolled checkout or mission.
#[cfg(test)]
fn comparison_fixture(strict: bool) -> Result<()> {
    let root = PathBuf::from(env::var_os("FG_COMPARISON_INPUTS").context("fixture")?);
    let profile = PathBuf::from(env::var_os("FG_COMPARISON_PROFILE").context("profile")?);
    let temp = tempfile::tempdir()?;
    let work = temp.path().canonicalize()?;
    let retained = tempfile::tempdir()?;
    let data = retained.path().canonicalize()?.join("reconciliation");
    create_store(&data)?;
    stage(
        &profile,
        "4e05edb09b63cf2724ff67348871fa452f91806eb9483b5eb678a8e7eb534d98",
        &work,
        &data,
    )?;
    for (name, pin) in [
        (
            "submit.json",
            "8927eebd1dc520cf978f6a7b7e78c767a09c436ba32b0bdaac8c2b33cda03b94",
        ),
        (
            "review.json",
            "9aa35798a3bafe55eeaf4de1a7d5136aed3b9370c0ec36ea4d191c810321bb7f",
        ),
        (
            "confirm.json",
            "576826cb071f33e79a2162334c8e0f411d6b57bcbdbf42abeeb99c61008f3ba6",
        ),
    ] {
        // Preserve the original amount checks in confirmation on both sides.
        let attempt = if name == "confirm.json" {
            "attempt-1"
        } else {
            "attempt-2"
        };
        fs::copy(root.join(attempt).join(name), work.join(name))?;
        ensure!(digest(&work.join(name))? == pin, "fixture drift");
    }
    let path = work.join("submit.json");
    let mut config = read(&path)?;
    let rules = &mut config["steps"][0]["bindings"];
    ensure!(
        rules["valid"]["source"] == "request_id != '' && amount >= 0",
        "guard drift"
    );
    ensure!(
        rules["requires_review"]["source"] == "amount >= 100000",
        "routing drift"
    );
    if strict {
        rules["requires_review"]["source"] = json!("amount > 100000");
    }
    write(path, &config)?;
    ensure!(build(&work, &work)?, "build failed");
    let app = digest(&work.join("application.wasm"))?;
    let mut host = Host::start(&work)?;
    let plans = read(work.join("plans.json"))?;
    host.call(
        "records",
        "setup",
        &json!({"records":plans["migrate"],"arguments":{}}),
    )?;
    let mut expected = vec![];
    for amount in [99999, 100000, 100001] {
        let id = format!("comparison-{amount}");
        let note = read(work.join(format!("model-{amount}.json")))?;
        let input =
            json!({"request_id":id,"amount":amount,"rationale":note["reply"]["result"]["text"]});
        let result = host.run("submit", "caller", &input);
        let receipt = if strict && amount == 100000 {
            // Only this isolated diagnostic inspects the stop and continues
            // with an unrelated request. The verifier returns immediately.
            let error = result.expect_err("unresolved effect must interrupt verification");
            let receipt = error
                .downcast_ref::<UnresolvedEffect>()
                .context("missing effect receipt")?
                .0
                .clone();
            let blocked = report_cases(Err(error))?;
            ensure!(
                blocked.len() == 4 && blocked.iter().all(|c| c["status"] == "BLOCKED"),
                "effect was retryable"
            );
            println!("{}", json!({"blocked_cases":blocked}));
            receipt
        } else {
            result?
        };
        let purchase = row(&work, &id)?;
        let events = inspect(
            &work,
            "select request_id from fg7procure_outbox order by request_id",
        )?;
        println!(
            "{}",
            json!({"comparison_test":true,"strict":strict,"app":app,"amount":amount,"receipt":receipt,"row":purchase,"events":events})
        );
        if strict && amount == 100000 {
            ensure!(
                receipt["status"] == "waiting"
                    && receipt["subscription"] == "effects"
                    && receipt["failure"] == "unknown-effect"
                    && receipt["output_json"].is_null()
                    && purchase.is_null(),
                "expected unresolved effect with no purchase, never a review or approval"
            );
        } else {
            expected.push(json!({"request_id":id}));
            let (status, state) = if amount < 100000 {
                ("completed", "completed")
            } else {
                ("waiting", "pending")
            };
            ensure!(
                receipt["status"] == status
                    && receipt["failure"].is_null()
                    && purchase["c_status"] == state
                    && purchase["c_amount"] == amount
                    && purchase["c_revision"] == 1,
                "unexpected routing"
            );
            if amount >= 100000 {
                ensure!(receipt["subscription"] == "review", "wrong wait");
            }
        }
        expected.sort_by_key(|e| e["request_id"].to_string());
        ensure!(events.as_array() == Some(&expected), "outbox mismatch");
    }
    drop(host);
    temp.close()?;
    ensure!(
        data.join("business/business.sqlite").is_file(),
        "business database not retained"
    );
    ensure!(
        fs::read_dir(data.join("state"))?
            .next()
            .transpose()?
            .is_some(),
        "execution journal missing"
    );
    ensure!(
        fs::read_dir(&data)?.count() == 2,
        "unexpected build material retained"
    );
    Ok(())
}

#[test]
fn private_provider_directory_rejects_reuse() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir()?;
    let dir = root.path().join("reconciliation");
    create_store(&dir)?;
    assert_eq!(fs::metadata(&dir)?.permissions().mode() & 0o777, 0o700);
    assert!(create_store(&dir).is_err());
    assert!(create_store(Path::new("relative")).is_err());
    Ok(())
}

#[test]
fn unresolved_effects_block_without_masking_other_errors() -> Result<()> {
    for marker in [
        json!({"failure":"unknown-effect"}),
        json!({"subscription":"effects"}),
    ] {
        let error = check_effect(&json!({"output":marker})).unwrap_err();
        let blocked = report_cases(Err(error))?;
        assert_eq!(blocked.len(), 4);
        assert!(blocked.iter().all(|case| case["status"] == "BLOCKED"));
    }
    check_effect(&json!({"output":{"status":"waiting","subscription":"review"}}))?;
    check_effect(&json!({"output":{"status":"failed","failure":"invalid-input"}}))?;
    assert!(report_cases(Err(anyhow::anyhow!("other"))).is_err());
    Ok(())
}
