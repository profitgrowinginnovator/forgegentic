//! Offline compatibility check against a separately authenticated Fastgentic CLI.
//! Emits NDJSON. This is a development probe, never an acceptance decision.
use anyhow::{Context, Result, bail, ensure};
use clap::Parser;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

#[derive(Parser)]
struct Probe {
    binary: PathBuf,
    #[arg(long)]
    sha256: String,
    #[arg(long)]
    version: String,
    /// Exercise the distribution's unchanged transaction template.
    #[arg(long)]
    invoicev2: bool,
}

fn digest(file: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut fs::File::open(file)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

struct Project {
    binary: PathBuf,
    root: PathBuf,
}

impl Project {
    fn command(&self, dir: &str) -> Command {
        let mut c = Command::new(&self.binary);
        c.current_dir(self.root.join(dir))
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("HOME", self.root.join("home"))
            .env("XDG_CACHE_HOME", self.root.join("cache"))
            .env("TMPDIR", &self.root)
            .stdin(Stdio::null());
        c
    }

    fn request(&self, dir: &str, args: &[&str]) -> Result<Value> {
        let output = self.command(dir).arg("--json").args(args).output()?;
        ensure!(
            output.status.success(),
            "{args:?} failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let result: Value = serde_json::from_slice(&output.stdout)
            .with_context(|| format!("invalid response to {args:?}"))?;
        println!("{}", json!({"command":args,"result":result}));
        Ok(result)
    }

    fn call(&self, args: &[&str]) -> Result<Value> {
        self.request("trial", args)
    }

    fn serve(&self) -> Result<Service> {
        let mut service = Service(
            self.command("trial")
                .args(["--json", "run", "application.wasm"])
                .stdout(Stdio::null())
                .spawn()?,
        );
        let start = Instant::now();
        loop {
            if let Some(status) = service.0.try_wait()? {
                bail!("service exited during startup: {status}");
            }
            if self.root.join("trial/.fastgentic/service.sock").exists() {
                return Ok(service);
            }
            ensure!(
                start.elapsed() < Duration::from_secs(90),
                "service startup timed out"
            );
            sleep(Duration::from_millis(100));
        }
    }

    fn stop(&self, mut service: Service) -> Result<()> {
        let status = self
            .command("trial")
            .arg("stop")
            .stdout(Stdio::null())
            .status()?;
        ensure!(status.success(), "stop failed");
        let start = Instant::now();
        while service.0.try_wait()?.is_none() {
            ensure!(
                start.elapsed() < Duration::from_secs(30),
                "shutdown timed out"
            );
            sleep(Duration::from_millis(100));
        }
        ensure!(service.0.wait()?.success(), "service shutdown failed");
        Ok(())
    }
}

struct Service(Child);
impl Drop for Service {
    fn drop(&mut self) {
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

// Reuse the signed distribution's simple records profile to isolate the
// human-choice operation from the invoicev2 transaction template.
fn add_review(app: &mut Value) -> Result<()> {
    let flow = &mut app["capabilities"]["intake"]["config"];
    ensure!(
        flow["inputs"] == json!(["id", "supplier", "lines", "approved"])
            && flow["steps"][0]["target"] == "validate"
            && flow["steps"][3]["target"] == "save",
        "unexpected invoice template"
    );
    let fields = flow["fields"].as_object_mut().context("missing fields")?;
    fields.remove("approved");
    fields.insert("decision".into(), json!("text"));
    flow["inputs"] = json!(["id", "supplier", "lines"]);
    let steps = flow["steps"].as_array_mut().context("missing steps")?;
    steps.remove(0);
    steps.splice(2..2, [
        json!({"op":"human_choice","assignee":"reviewer","choices":["approve","reject"],
            "independent":true,"into":"decision","subscription":"review","timeout_ms":600000}),
        json!({"op":"branch","field":"decision","equals":"approve","yes":[],"no":[{"op":"reject"}]}),
    ]);
    Ok(())
}

fn check_wait(r: &Value, execution: &str) -> Result<()> {
    ensure!(
        r["execution"] == execution
            && r["status"] == "waiting"
            && r["subscription"] == "review"
            && r["revision"].is_u64()
            && r.get("output_json") == Some(&Value::Null)
            && r.get("failure") == Some(&Value::Null),
        "expected pending independent review, got {r}"
    );
    Ok(())
}

// Test-only observation of the local development store, never a production adapter.
fn pending_snapshot(p: &Project, receipt: &Value, sha: &str) -> Result<String> {
    let output=Command::new("sqlite3").current_dir(p.root.join("trial"))
        .args(["-batch","-init","/dev/null","-readonly","-json",".fastgentic/state/executions.sqlite",
            "SELECT id,status,revision,json_extract(record,'$.application_digest') AS digest,record FROM executions WHERE tenant='local'"])
        .output()?;
    ensure!(output.status.success(), "could not inspect execution store");
    let rows: Vec<Value> = serde_json::from_slice(&output.stdout)?;
    let row = rows
        .iter()
        .find(|r| r["id"] == receipt["execution"])
        .context("lost execution")?;
    ensure!(
        row["status"] == "Waiting"
            && row["revision"] == receipt["revision"]
            && row["digest"] == sha,
        "pending state changed"
    );
    Ok(format!(
        "{:x}",
        Sha256::digest(row["record"].as_str().context("missing record")?.as_bytes())
    ))
}

fn business_snapshot(path: &Path) -> Result<String> {
    let query = |sql: &str| -> Result<Vec<u8>> {
        let output = Command::new("sqlite3")
            .args(["-batch", "-init", "/dev/null", "-readonly"])
            .arg(path)
            .arg(sql)
            .output()?;
        ensure!(
            output.status.success(),
            "invoice database inspection failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        Ok(output.stdout)
    };
    let seed = query(
        "SELECT count(*),max(c_revision),(SELECT count(*) FROM fg8invoices_outbox WHERE request_id='seed') FROM fg8invoices_e_supplier",
    )?;
    ensure!(
        seed == b"1|1|1\n",
        "expected one supplier at revision one and one seed outbox entry"
    );
    let dump = query(".dump")?;
    ensure!(
        dump.ends_with(b"COMMIT;\n"),
        "incomplete business store dump"
    );
    Ok(format!("{:x}", Sha256::digest(dump)))
}

fn main() -> Result<()> {
    let args = Probe::parse();
    let dir = tempfile::tempdir()?;
    let p = Project {
        binary: args.binary.canonicalize()?,
        root: dir.path().canonicalize()?,
    };
    ensure!(digest(&p.binary)? == args.sha256, "CLI digest mismatch");
    fs::create_dir(p.root.join("home"))?;
    let version = p.command("").arg("--version").output()?;
    ensure!(
        version.status.success()
            && String::from_utf8(version.stdout)?.trim() == format!("fastgentic {}", args.version),
        "CLI version mismatch"
    );
    println!(
        "{}",
        json!({"version":args.version,"sha256":args.sha256,"invoicev2":args.invoicev2})
    );
    let before = p.request("", &["doctor"])?;
    let host = before["tools"]["fastgentic-host"]
        .as_str()
        .context("missing host digest")?;
    ensure!(
        host.len() == 64 && host.bytes().all(|b| b.is_ascii_hexdigit()),
        "invalid host digest"
    );
    p.request(
        "",
        &[
            "init",
            "trial",
            "--example",
            if args.invoicev2 {
                "invoicev2"
            } else {
                "invoice"
            },
        ],
    )?;
    if args.invoicev2 {
        let profile: Value =
            serde_json::from_slice(&fs::read(p.root.join("trial/fastgentic.json"))?)?;
        let scopes = profile["scopes"]
            .as_array()
            .context("missing submitter scopes")?;
        ensure!(
            scopes
                .iter()
                .all(|scope| scope.as_str().is_some_and(|s| s != "deliver:review")),
            "unexpected submitter review grant"
        );
    }
    let source = p.root.join("trial/application.json");
    if !args.invoicev2 {
        let mut app = serde_json::from_slice(&fs::read(&source)?)?;
        add_review(&mut app)?;
        fs::write(&source, serde_json::to_vec_pretty(&app)?)?;
        fs::write(
            p.root.join("trial/input.json"),
            br#"{"id":"trial-human","supplier":"Acme","lines":[50000,50000]}"#,
        )?;
    }
    ensure!(
        p.call(&["validate", "application.json"])?["valid"] == true,
        "validation failed"
    );
    let build = p.call(&["build", "application.json", "-o", "application.wasm"])?;
    let inspect = p.call(&["inspect", "application.wasm"])?;
    let sha = digest(&p.root.join("trial/application.wasm"))?;
    ensure!(
        inspect["verified"] == true
            && inspect["manifest"]["abi"] == "fastgentic:runtime/application@0.1.0"
            && inspect["manifest"]["sha256"] == sha
            && build["sha256"] == sha,
        "artifact mismatch"
    );
    let service = p.serve()?;
    let mut receipt = p.call(&["invoke", "invoice.intake", "--input", "input.json"])?;
    let id = receipt["execution"]
        .as_str()
        .filter(|s| !s.is_empty())
        .context("missing execution")?
        .to_owned();
    for _ in 0..8 {
        if receipt["status"] != "runnable" {
            break;
        }
        let previous = receipt["revision"].as_u64().context("missing revision")?;
        receipt = p.call(&["resume", &id])?;
        ensure!(
            receipt["execution"] == id
                && receipt["revision"].as_u64().is_some_and(|r| r > previous),
            "execution lost or stalled"
        );
    }
    check_wait(&receipt, &id)?;
    p.stop(service)?;
    let snapshot = pending_snapshot(&p, &receipt, &sha)?;
    let db = p
        .root
        .join("trial/.fastgentic/state-records/business.sqlite");
    let before_business = args.invoicev2.then(|| business_snapshot(&db)).transpose()?;
    let restarted = p.serve()?;
    let denied = p
        .command("trial")
        .args(["--json", "resume", &id])
        .output()?;
    ensure!(
        !denied.status.success()
            && String::from_utf8_lossy(&denied.stderr).trim() == "fastgentic: step failed Conflict",
        "expected a conflict on resume without a decision, got {:?}",
        denied
    );
    p.stop(restarted)?;
    if let Some(prior) = before_business {
        let after = business_snapshot(&db)?;
        ensure!(
            prior == after,
            "business records changed across restart and denied resume"
        );
        println!(
            "{}",
            json!({"business_before":prior,"business_after":after,"supplier_revision":1,"seed_events":1,"submitter_review_grant":false})
        );
    }
    ensure!(
        pending_snapshot(&p, &receipt, &sha)? == snapshot,
        "pending execution changed after restart"
    );
    println!(
        "{}",
        json!({"resume_without_decision":"Conflict","record_sha256":snapshot})
    );
    ensure!(
        p.request("", &["doctor"])?["tools"]["fastgentic-host"] == host,
        "host changed"
    );
    println!(
        "{}",
        json!({"pending_after_restart":true,"execution":id,"revision":receipt["revision"]})
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wait_requires_matching_execution_subscription_and_no_result() {
        let receipt = json!({"execution":"one","revision":6,"status":"waiting","subscription":"review","output_json":null,"failure":null});
        check_wait(&receipt, "one").unwrap();
        for (field, value) in [
            ("execution", json!("two")),
            ("revision", Value::Null),
            ("status", json!("completed")),
            ("subscription", json!("other")),
            ("output_json", json!("{}")),
            ("failure", json!("timeout")),
        ] {
            let mut changed = receipt.clone();
            changed[field] = value;
            assert!(check_wait(&changed, "one").is_err(), "{field}");
        }
    }

    #[test]
    fn changed_template_is_rejected_before_rewriting() {
        let mut app = json!({"capabilities":{"intake":{"config":{"inputs":["id"],"steps":[]}}}});
        let original = app.clone();
        assert!(add_review(&mut app).is_err());
        assert_eq!(app, original);
    }
}

#[test]
fn invoice_snapshot_detects_replay_and_unrelated_mutation() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let db = tmp.path().join("business.sqlite");
    let apply = |sql: &str| -> Result<()> {
        ensure!(
            Command::new("sqlite3")
                .args(["-batch", "-init", "/dev/null"])
                .arg(&db)
                .arg(sql)
                .status()?
                .success(),
            "fixture failed"
        );
        Ok(())
    };
    apply(
        "CREATE TABLE fg8invoices_e_supplier(c_revision INTEGER); CREATE TABLE fg8invoices_outbox(request_id TEXT); INSERT INTO fg8invoices_e_supplier VALUES(1); INSERT INTO fg8invoices_outbox VALUES('seed')",
    )?;
    let first = business_snapshot(&db)?;
    assert_eq!(first, business_snapshot(&db)?);
    apply("INSERT INTO fg8invoices_outbox VALUES('other')")?;
    assert_ne!(first, business_snapshot(&db)?);
    apply("INSERT INTO fg8invoices_outbox VALUES('seed')")?;
    assert!(business_snapshot(&db).is_err());
    Ok(())
}
