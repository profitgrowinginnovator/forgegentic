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
fn stage(profile: &Path, pin: &str, work: &Path) -> Result<()> {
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
    for dir in ["state", "business", "home"] {
        fs::create_dir(work.join(dir))?;
    }
    let mut deployment = read(work.join("deployment-template.json"))?;
    for (route, dir) in [("execution-store", "state"), ("sql", "business")] {
        deployment["routes"][route]["files"][0]["path"] = json!(work.join(dir));
    }
    write(work.join("deployment.json"), &deployment)?;
    Ok(())
}
fn build(work: &Path) -> Result<bool> {
    let mut app = read(work.join("application-template.json"))?;
    for role in ["submit", "review", "confirm"] {
        let config = read(format!("{role}.json"))?;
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
    let r = Command::new("/usr/bin/sqlite3")
        .current_dir(work)
        .args([
            "-init",
            "/dev/null",
            "-readonly",
            "-json",
            "business/business.sqlite",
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
    verify_amounts(work, [99999, 100000, 100001], false)
}

fn verify_amounts(work: &Path, amounts: [u64; 3], revoke: bool) -> Result<Vec<Value>> {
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
    let mut pending = vec![];
    let mut cases = vec![];
    let mut record = |id: &str, pass: bool, why: Value| {
        cases
            .push(json!({"id":id,"status":if pass{"PASS"}else{"FAIL"},"observed":why.to_string()}));
    };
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
    if revoke {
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
        ensure!(pending.len() == 2, "missing review waits");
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
    let rows = events.as_array().context("outbox")?;
    record(
        "REVIEW-REPLAY",
        verified == 2
            && rows.len() == 5
            && rows.iter().filter(|e| e["actor"] == "reviewer").count() == 2
            && rows.iter().filter(|e| e["actor"] == "requester").count() == 3,
        events,
    );
    Ok(cases)
}
fn main() -> Result<()> {
    let a: Vec<String> = env::args().collect();
    let profile = PathBuf::from(&a[1]).canonicalize()?;
    let work = tempfile::tempdir()?;
    stage(&profile, &a[2], work.path())?;
    let commit = env::var("FORGEGENTIC_COMMIT")?;
    let head = Command::new("/usr/bin/git")
        .args(["rev-parse", "HEAD"])
        .output()?;
    ensure!(head.status.success() && String::from_utf8(head.stdout)?.trim() == commit);
    let contract = digest(Path::new(&env::var("FORGEGENTIC_CONTRACT")?))?;
    let acceptance = digest(Path::new(&env::var("FORGEGENTIC_ACCEPTANCE")?))?;
    let attempt = env::var("FORGEGENTIC_ATTEMPT")?.parse::<u32>()?;
    ensure!(build(work.path())?, "application could not be built");
    let cases = verify(work.path())?;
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
    let source = PathBuf::from(env::var_os("FG_MISSION_RUNTIME").context("runtime fixture")?)
        .canonicalize()?;
    let host = PathBuf::from(env::var_os("FG_MISSION_HOST").context("operator-selected adapter")?)
        .canonicalize()?;
    let temp = tempfile::tempdir()?;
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
    let results = if let Some((dir, amounts)) = fresh {
        for amount in amounts {
            let file = format!("model-{amount}.json");
            fs::copy(dir.join(&file), work.join(file))?;
        }
        verify_amounts(&work, amounts, true)?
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
