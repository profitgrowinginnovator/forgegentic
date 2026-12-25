//! Local observations only. Timing and token claims never grant budget,
//! trigger retries or substitute for a verifier verdict.
use super::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::os::unix::fs::OpenOptionsExt;

pub(super) fn record(dir: &Path, phase: &str, elapsed: Duration) {
    // Accounting must not make a completed external action repeat.
    let result = (|| -> io::Result<()> {
        let mut output = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(dir.join(format!("{phase}.elapsed-ms")))?;
        writeln!(output, "{}", elapsed.as_millis())?;
        output.sync_all()
    })();
    if result.is_err() {
        eprintln!("Could not retain {phase} timing");
    }
}

fn bounded(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    let stat = file.metadata().ok()?;
    if !stat.is_file() || stat.len() > limit {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == stat.len()).then_some(bytes)
}
fn duration(dir: &Path, name: &str) -> Option<u64> {
    let raw = bounded(&dir.join(format!("{name}.elapsed-ms")), 32)?;
    std::str::from_utf8(&raw)
        .ok()?
        .strip_suffix('\n')?
        .parse()
        .ok()
}

#[derive(Deserialize, Serialize)]
struct Tokens {
    input_tokens: u64,
    output_tokens: u64,
    cached_input_tokens: Option<u64>,
    cache_write_input_tokens: Option<u64>,
    reasoning_output_tokens: Option<u64>,
}

// A worker is launched for exactly one non-interactive turn. Refuse partial,
// malformed and duplicated streams. Preserve only the five numeric counters.
fn tokens(raw: &[u8]) -> Option<Tokens> {
    let mut started = false;
    let mut result = None;
    for line in raw.split(|b| *b == b'\n').filter(|line| !line.is_empty()) {
        let event: Value = serde_json::from_slice(line).ok()?;
        match event.get("type")?.as_str()? {
            "turn.started" if !started => started = true,
            "turn.completed" if started && result.is_none() => {
                let count: Tokens = serde_json::from_value(event.get("usage")?.clone()).ok()?;
                if count
                    .cached_input_tokens
                    .is_some_and(|n| n > count.input_tokens)
                    || count
                        .reasoning_output_tokens
                        .is_some_and(|n| n > count.output_tokens)
                {
                    return None;
                }
                result = Some(count)
            }
            "turn.failed" | "turn.started" | "turn.completed" | "error" => return None,
            _ => (),
        }
    }
    result
}

#[derive(Deserialize)]
struct Attempt {
    position: usize,
    number: u32,
    outcome: String,
    started: Option<String>,
    ended: Option<String>,
    span_ms: Option<u64>,
    active: Option<usize>,
}

pub(super) fn report(root: &Path) -> Result<bool> {
    let root = root.canonicalize()?;
    let db = root.join("run.sqlite");
    if !db.symlink_metadata()?.is_file() {
        return Err("missing run journal".into());
    }
    // Read plan and events in one snapshot. Pre-event legacy attempts keep
    // unknown timestamps. Negative wall-clock differences are not durations.
    let sql="WITH timeline AS (
      SELECT *,sum(CASE kind WHEN 'dispatch' THEN 1 WHEN 'terminal' THEN -1 ELSE 0 END)
        OVER (ORDER BY seq) AS active FROM run_events
    ), rows AS (
      SELECT a.position, a.number, a.outcome, d.active, d.recorded_at AS started, t.recorded_at AS ended,
      round((julianday(t.recorded_at)-julianday(d.recorded_at))*86400000) AS delta
      FROM attempts a LEFT JOIN timeline d ON d.identity='dispatch/'||a.position||'/'||a.number
      LEFT JOIN timeline t ON t.identity='terminal/'||a.position||'/'||a.number
      ORDER BY a.position,a.number
    ) SELECT json_object('run',json(definition),'attempts',(SELECT json_group_array(json_object(
      'position',position,'number',number,'outcome',outcome,'active',active,'started',started,
      'ended',ended,'span_ms',CASE WHEN delta>=0 THEN CAST(delta AS INTEGER) END)) FROM rows)) FROM run;";
    let out = Command::new("/usr/bin/sqlite3")
        .env_clear()
        .args([
            "-readonly",
            "-batch",
            "-init",
            "/dev/null",
            "-cmd",
            ".timeout 5000",
        ])
        .arg(db)
        .arg(sql)
        .output()?;
    if !out.status.success() {
        return Err("run event journal unavailable".into());
    }
    #[derive(Deserialize)]
    struct Snapshot {
        run: Run,
        attempts: Vec<Attempt>,
    }
    let snapshot: Snapshot = serde_json::from_slice(&out.stdout)?;
    let plan = snapshot.run.plan;
    let mut rows = vec![];
    let mut peak = Some(0);
    let mut reserved = 0u64;
    for a in snapshot.attempts {
        let task = plan.tasks.get(a.position).ok_or("attempt outside plan")?;
        reserved = reserved
            .checked_add(task.timeout_secs)
            .ok_or("reservation overflow")?;
        peak = peak.zip(a.active).map(|(n, m)| n.max(m));
        let dir = attempt_dir(&root, a.position, a.number);
        let measured = a.outcome != "running" && dir.symlink_metadata().is_ok_and(|m| m.is_dir());
        let stdout = if measured && task.reverify.is_none() {
            bounded(&dir.join("worker.stdout"), 16 * 1024 * 1024)
        } else {
            None
        };
        let usage = stdout.as_deref().and_then(tokens);
        let digest = stdout.map(|bytes| format!("{:x}", Sha256::digest(bytes)));
        rows.push(json!({"position":a.position,"attempt":a.number,"task":task.id,
            "outcome":a.outcome,"model_override":task.model,"verification_only":task.reverify.is_some(),
            "reservation_seconds":task.timeout_secs,"dispatch_utc":a.started,"terminal_utc":a.ended,
            "attempt_elapsed_ms":a.span_ms,"worker_elapsed_ms":measured.then(||duration(&dir,"worker")).flatten(),
            "acceptance_elapsed_ms":measured.then(||duration(&dir,"acceptance")).flatten(),
            "worker_stdout_sha256":digest,"reported_tokens":usage}));
    }
    let mut totals = serde_json::Map::new();
    for field in [
        "input_tokens",
        "cached_input_tokens",
        "cache_write_input_tokens",
        "output_tokens",
        "reasoning_output_tokens",
    ] {
        let sum = rows
            .iter()
            .filter(|row| row["verification_only"] == false)
            .try_fold(0u64, |n, row| {
                n.checked_add(row["reported_tokens"][field].as_u64()?)
            });
        totals.insert(field.into(), json!(sum));
    }
    println!(
        "{}",
        json!({"schema":"forgegentic-run-usage-v1","baseline":snapshot.run.baseline,
        "parallelism":plan.parallelism,"peak_dispatched_attempts":peak,"reserved_attempt_seconds":reserved,
        "reported_token_totals":totals,"attempts":rows,"model_cost":null,"human_active_minutes":null,
        "limitations":["Subscription billing and human activity are not metered.",
          "Reservations are plan limits. Attempt spans include setup, verification and recovery.",
          "Missing phase measurements, incomplete streams and unreported token counters are unknown."]})
    );
    Ok(true)
}

#[test]
fn partial_duplicate_and_untrusted_usage_are_not_counts() {
    let raw = br#"{"type":"turn.started"}
{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":2,"secret":"private"}}
"#;
    let value = serde_json::to_value(tokens(raw)).unwrap();
    assert_eq!(value["input_tokens"], 10);
    assert!(value.get("secret").is_none());
    assert!(tokens(&[raw.as_slice(), raw.as_slice()].concat()).is_none());
    assert!(tokens(&raw[..raw.len() - 6]).is_none());
    assert!(
        tokens(br#"{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":0}}"#)
            .is_none()
    );
}
