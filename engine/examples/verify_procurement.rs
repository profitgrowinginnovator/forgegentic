//! Local development oracle for the procurement routing slice. No payment or network grants.
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

fn file_digest(path: &Path) -> Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}
fn read(path: impl AsRef<Path>) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn invoke(program: &Path, dir: &Path, home: &Path, args: &[&str]) -> Result<Value> {
    let out = Command::new(program)
        .env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HOME", home)
        .env("XDG_CACHE_HOME", home.join(".cache"))
        .current_dir(dir)
        .stdin(Stdio::null())
        .args(args)
        .output()?;
    ensure!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let value = serde_json::from_slice(&out.stdout)?;
    eprintln!("{}", json!({"argv":args,"response":value}));
    Ok(value)
}

fn drive(host: &Path, project: &Path, home: &Path, mut r: Value) -> Result<Value> {
    for _ in 0..16 {
        if r["status"] != "runnable" {
            return Ok(r);
        }
        let id = r["execution"].as_str().context("no execution")?;
        let next = invoke(
            host,
            project,
            home,
            &["resume", "deployment.json", "requester", id],
        )?;
        ensure!(
            next["execution"] == id && next["revision"].as_u64() > r["revision"].as_u64(),
            "stalled"
        );
        r = next;
    }
    bail!("execution exceeded step bound")
}

fn check_candidate(input: &Value) -> Result<()> {
    ensure!(
        input["application_id"] == "procurement"
            && input["capabilities"]
                .as_object()
                .is_some_and(|o| o.len() == 1)
            && input["capabilities"]["submit"]["kind"] == "fastgentic.flow@1"
            && input["capabilities"]["submit"]["permissions"] == json!([]),
        "expected one unprivileged submit flow"
    );
    fn safe(v: &Value) -> bool {
        match v {
            Value::Object(o) => o.iter().all(|(k, v)| !k.starts_with('$') && safe(v)),
            Value::Array(a) => a.iter().all(safe),
            _ => true,
        }
    }
    ensure!(
        safe(input) && input.get("deployment").is_none(),
        "no includes or deployment metadata allowed"
    );
    Ok(())
}

fn main() -> Result<()> {
    let commit = env::var("FORGEGENTIC_COMMIT")?;
    let attempt = env::var("FORGEGENTIC_ATTEMPT")?.parse::<u32>()?;
    let head = Command::new("/usr/bin/git")
        .args(["rev-parse", "HEAD"])
        .output()?;
    ensure!(
        head.status.success() && String::from_utf8(head.stdout)?.trim() == commit,
        "candidate mismatch"
    );
    let contract = file_digest(Path::new(&env::var("FORGEGENTIC_CONTRACT")?))?;
    ensure!(
        contract == "d395f0bc2b169d607cb0001032e0e6e9ce67f8f0bc36f413cb8aa8c20f46aab8",
        "contract mismatch"
    );
    let criteria = file_digest(Path::new(&env::var("FORGEGENTIC_ACCEPTANCE")?))?;
    let profile = PathBuf::from(
        env::args_os()
            .nth(1)
            .context("expected authenticated profile")?,
    )
    .canonicalize()?;
    ensure!(
        env::args().nth(2).as_deref() == Some(&file_digest(&profile)?),
        "profile pin mismatch"
    );
    let config = read(&profile)?;
    let pin = |key: &str| -> Result<PathBuf> {
        let binary = PathBuf::from(config[key]["path"].as_str().context("missing binary")?)
            .canonicalize()?;
        ensure!(
            config[key]["sha256"] == file_digest(&binary)?,
            "{key} changed"
        );
        Ok(binary)
    };
    let cli = pin("cli")?;
    let host = pin("host")?;
    let policy = pin("resource_policy")?;
    let work = tempfile::tempdir()?;
    let home = work.path().join("home");
    fs::create_dir(&home)?;
    let project = work.path().join("trial");
    let source = Path::new("application.json");
    let meta = source.symlink_metadata()?;
    ensure!(meta.is_file() && meta.len() < 65536, "invalid source");
    let app = read(source)?;
    check_candidate(&app)?;
    invoke(&cli, work.path(), &home, &["--json", "init", "trial"])?;
    let write = |name: &str, value: &Value| fs::write(project.join(name), value.to_string());
    write("application.json", &app)?;
    for name in ["application", "infrastructure"] {
        invoke(
            &cli,
            &project,
            &home,
            &[
                "--json",
                "build",
                &format!("{name}.json"),
                "-o",
                &format!("{name}.wasm"),
            ],
        )?;
    }
    let state = project.join("state");
    fs::create_dir(&state)?;
    write(
        "deployment.json",
        &json!({
            "routes":{"submit":{"component":"application.wasm","release":"application.release.json"},
            "execution-store":{"component":"infrastructure.wasm","release":"infrastructure.release.json","infrastructure":true,
            "files":[{"scope":"fs:state","path":state.canonicalize()?,"guest_path":"/data","read_only":false}]}},
            "identities":{"requester":{"tenant":"local","actor":"requester","scopes":["invoke:submit","deliver:review"]},
            "reviewer":{"tenant":"local","actor":"reviewer","scopes":["deliver:review"]},
            "store":{"tenant":"local","actor":"store","scopes":["invoke:execution-store","fs:state","execution-store.manage"]}},
            "trust_roots":read(project.join(".fastgentic/trust.json"))?,"resource_policy":read(policy)?,
            "execution_limits":{"deadline_ms":60000,"fuel":200000000,"dispatch_depth":8},
            "execution_store":{"identity":"store","route":"execution-store","contract":"local.execution-store@1","policy_ref":"local"}
        }),
    )?;
    let mut cases = Vec::new();
    for amount in [99999, 100000, 100001] {
        let request_id = format!(
            "request-{}-{amount}",
            work.path().file_name().unwrap().to_string_lossy()
        );
        let input = json!({"request_id":request_id,"amount":amount});
        write("input.json", &input)?;
        eprintln!("{input}");
        let first = invoke(
            &host,
            &project,
            &home,
            &[
                "run",
                "deployment.json",
                "requester",
                "submit",
                "procurement.submit@1",
                "input.json",
            ],
        )?;
        let receipt = drive(&host, &project, &home, first)?;
        let pass = if amount < 100000 {
            receipt["status"] == "completed"
                && receipt["output_json"]
                    .as_str()
                    .and_then(|s| serde_json::from_str::<Value>(s).ok())
                    == Some(input)
        } else {
            receipt["status"] == "waiting"
                && receipt["subscription"] == "review"
                && receipt["output_json"].is_null()
        };
        cases.push(json!({"id":format!("GBP-{amount}"),"status":if pass{"PASS"}else{"FAIL"},"observed":receipt.to_string()}));
    }
    println!(
        "{}",
        json!({"contract_sha256":contract,"acceptance_sha256":criteria,"commit":commit,"attempt":attempt,"cases":cases})
    );
    Ok(())
}
