use super::*;

pub(super) fn cancelled(root: &Path) -> bool {
    !matches!(fs::symlink_metadata(root.join("cancel.request")), Err(e) if e.kind()==io::ErrorKind::NotFound)
}

pub(super) fn deadline(root: &Path, seconds: u64) -> Result<Instant> {
    let local = Duration::from_secs(seconds);
    let Some(end): Option<u64> = integration::read(&root.join("deadline.json"))? else {
        return Ok(Instant::now() + local);
    };
    let remaining = Duration::from_secs(end)
        .saturating_sub(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?);
    Ok(Instant::now() + local.min(remaining))
}

impl Store {
    // Journal only fixed policy codes. Host diagnostics and submitted data
    // can contain private text. A wait is a normal state, not a denial.
    pub(super) fn guard<T>(&self, result: Result<T>) -> Result<T> {
        let Err(error) = &result else { return result };
        let code = match error.to_string().as_str() {
            "mission awaiting independent plan approval" | "candidate produced no changes" => {
                return result;
            }
            "candidate contains no changes or changes outside its approved scope" => {
                "candidate_outside_scope"
            }
            "worker changed the candidate baseline" => "candidate_baseline_changed",
            "mission no longer accepts decisions" => "mission_closed",
            "mission pins changed" => "mission_inputs_changed",
            "mission does not match live review task" => "review_task_changed",
            "exact owner contract approval required (wrong role)" => "owner_role_required",
            "exact owner contract approval required (not approved)" => "owner_not_approved",
            "exact owner contract approval required (stale contract)" => "stale_contract",
            "exact owner contract approval required (release outside scope)" => {
                "release_outside_scope"
            }
            "exact owner contract approval required" => "incomplete_approval",
            "contract approval revoked or inaccessible" => "approval_revoked_or_unavailable",
            "protected solution input has multiple links" => "shared_solution_input",
            "contract decision changed" => "approval_digest_changed",
            "solution contract or verifier digest mismatch" => "contract_or_verifier_changed",
            "acceptance digest changed" => "acceptance_changed",
            "Studio attachment changed or untrusted" | "untrusted Studio attachment" => {
                "attachment_changed_or_untrusted"
            }
            "Studio idea changed, review a new plan"
            | "wrong workspace, inactive idea or pending attachments" => "idea_changed_or_inactive",
            "plan reviewer must be distinct from the extension owner" => "reviewer_role_conflict",
            "independent reviewer key not provisioned" => "reviewer_not_provisioned",
            "unsafe reviewer key or directory" => "unsafe_reviewer_key",
            "invalid reviewer public key"
            | "expected an operator-provisioned Ed25519 public key" => "invalid_reviewer_key",
            "reviewer revoked" => "reviewer_revoked",
            "independent reviewer signature required" => "invalid_reviewer_signature",
            "stale or substituted reviewer decision" => "stale_reviewer_decision",
            "expected exact request bytes" => "decision_bytes_changed",
            "different reviewer decision already recorded" => "conflicting_reviewer_decision",
            "mandate revoked or expired" => "mandate_revoked_or_expired",
            "extension authorization changed, review a new plan" => "extension_authority_changed",
            "undeclared reviewer dependency invoke:checker" => "undeclared_checker",
            "missing checker dependency route" => "missing_checker",
            "missing planner scope invoke:checker" => "missing_checker_scope",
            "incompatible checker dependency contract" => "incompatible_checker",
            "receipt replaced or digest mismatch" => "mandate_changed",
            "mandate identity, scope or budget mismatch" => "mandate_scope_mismatch",
            "stale integration approval" => "stale_integration_approval",
            "integration decision already recorded" => "integration_already_decided",
            "effect reconciliation required" => "effect_reconciliation_required",
            "queued repair evidence changed" => "invalid_repair_evidence",
            "invalid integration decision" => "invalid_integration_decision",
            "solution evidence no longer matches the passing candidate" => {
                "solution_evidence_changed"
            }
            "plan blocked: add independent-review and obtain approval for the revised plan" => {
                "missing_independent_review"
            }
            "mission rejected, stale or incomplete" => "mission_not_approved",
            "mission approval does not match pinned inputs" => "mission_inputs_changed",
            "mandatory plan reviewer unavailable" => "reviewer_unavailable",
            "plan review checkpoint changed" => "review_checkpoint_changed",
            _ => "gate_check_failed",
        };
        self.sql(&format!(
            "INSERT INTO run_events(identity,kind,outcome)
            VALUES(lower(hex(randomblob(16))),'gate_denied','{code}');"
        ))
        .map_err(|e| format!("{error}; denial journal unavailable: {e}"))?;
        result
    }

    pub(super) fn prepare_runtime(&self) -> Result<()> {
        self.sql("BEGIN;
        CREATE TABLE IF NOT EXISTS run_events(
            seq INTEGER PRIMARY KEY, identity TEXT UNIQUE NOT NULL, kind TEXT NOT NULL,
            position INTEGER, attempt INTEGER, outcome TEXT, recorded_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
        CREATE TRIGGER IF NOT EXISTS dispatched AFTER INSERT ON attempts BEGIN
            INSERT INTO run_events(identity,kind,position,attempt)
            VALUES('dispatch/'||NEW.position||'/'||NEW.number,'dispatch',NEW.position,NEW.number);
        END;
        CREATE TRIGGER IF NOT EXISTS finished AFTER UPDATE OF outcome ON attempts
        WHEN OLD.outcome='running' AND NEW.outcome!='running' BEGIN
            INSERT INTO run_events(identity,kind,position,attempt,outcome)
            VALUES('terminal/'||NEW.position||'/'||NEW.number,'terminal',NEW.position,NEW.number,NEW.outcome);
        END;
        CREATE TRIGGER IF NOT EXISTS task_result AFTER UPDATE OF status ON tasks
        WHEN NEW.status IN ('failed','blocked','cancelled','integrated','rejected','passed') BEGIN
            INSERT OR IGNORE INTO run_events(identity,kind,position,attempt,outcome)
            VALUES(NEW.status||'/'||NEW.position, 'task',NEW.position,NEW.tries,NEW.status);
        END;
        COMMIT;")?;
        Ok(())
    }

    pub(super) fn stop(&self, reason: &str) -> Result<()> {
        self.sql(&format!("BEGIN;
            INSERT OR IGNORE INTO run_events(identity,kind,outcome) VALUES('stop','stop','{reason}');
            UPDATE tasks SET status='cancelled' WHERE status='pending' AND '{reason}'='cancelled';
            COMMIT;"))?;
        Ok(())
    }

    // The immutable plan gives each persisted attempt a fixed reservation.
    // Charge even failed launches and interrupted supervisors.
    pub(super) fn available(&self, run: &Run) -> Result<u64> {
        let Some(auth) = &run.authority else {
            return Ok(u64::MAX);
        };
        let (mut seconds, _) = auth.limits()?;
        for (state, task) in self.states()?.iter().zip(&run.plan.tasks) {
            let count = u64::from(state.attempts);

            seconds = seconds.saturating_sub(count * task.timeout_secs);
        }
        Ok(seconds)
    }
}

pub(super) trait Worker {
    fn execute(
        &self,
        dir: &Path,
        model: Option<&str>,
        prompt: &str,
        deadline: Instant,
    ) -> Result<ProcessResult>;
}

pub(super) struct Codex;
impl Worker for Codex {
    fn execute(
        &self,
        dir: &Path,
        model: Option<&str>,
        prompt: &str,
        deadline: Instant,
    ) -> Result<ProcessResult> {
        let state_dir = dir.join("codex-state");
        fs::create_dir(&state_dir)?;
        let sqlite_home = format!("sqlite_home={}", serde_json::to_string(&state_dir)?);
        let mut worker = Command::new("codex");
        let fallback = std::env::var("FORGEGENTIC_STUDIO_MODEL").ok();
        if let Some(model) = model.or(fallback.as_deref()) {
            worker.args(["-m", model]);
        }
        worker
            .args([
                "-a",
                "never",
                "exec",
                "--sandbox",
                "workspace-write",
                "--ephemeral",
                "-c",
                &sqlite_home,
                "-c",
                "sandbox_workspace_write.writable_roots=[]",
                "-c",
                "sandbox_workspace_write.network_access=false",
                "--json",
                "--color",
                "never",
                "--",
            ])
            .arg(prompt);

        run_process(&mut worker, dir, "worker", deadline)
    }
}

pub(super) fn project(root: &Path, mode: &OsString) -> Result<bool> {
    let root = root.canonicalize()?;
    let store = Store(root.join("run.sqlite"));
    if !store.0.is_file() {
        return Err("unknown run".into());
    }
    let run = load_run(&root)?;
    // Never unpause a revoked run. Pause and cancellation remain available.
    if mode == "run-resume" {
        store.guard(run.check(&root))?;
    }
    if mode == "run-pause" || mode == "run-resume" {
        let kind = if mode == "run-pause" {
            "pause"
        } else {
            "resume"
        };
        store.sql(&format!(
            "BEGIN IMMEDIATE;
             INSERT INTO run_events(identity,kind)
             SELECT lower(hex(randomblob(16))),'{kind}'
             WHERE EXISTS(SELECT 1 FROM tasks WHERE status='pending')
               AND NOT EXISTS(SELECT 1 FROM run_events WHERE kind IN ('stop','cancel_requested'));
             COMMIT;"
        ))?;
    }
    let paused = store.sql("SELECT kind FROM run_events WHERE kind IN ('pause','resume') ORDER BY seq DESC LIMIT 1;")?.trim() == "pause";
    if mode == "run-cancel" {
        match File::create_new(root.join("cancel.request")) {
            Ok(f) => {
                f.sync_all()?;
                File::open(&root)?.sync_all()?;
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(e.into()),
        }
        store.sql("INSERT OR IGNORE INTO run_events(identity,kind) VALUES('cancel.request','cancel_requested');")?;
    }
    let events:serde_json::Value=serde_json::from_str(&store.sql("SELECT json_group_array(json_object('seq',seq,'kind',kind,'position',position,'attempt',attempt,'outcome',outcome,'recorded_at',recorded_at)) FROM (SELECT * FROM run_events ORDER BY seq);")?)?;
    let mut tasks = vec![];
    for (i, (task, state)) in run.plan.tasks.iter().zip(store.states()?).enumerate() {
        let dir = attempt_dir(&root, i, state.attempts);
        tasks.push(serde_json::json!({"id":task.id,"status":state.status,"attempt":state.attempts,
 "diagnostic":integration::read::<serde_json::Value>(&dir.join("diagnostic.json"))?,
 "integration_failure":integration::read::<serde_json::Value>(&dir.join("integration-failure.json"))?,
 "integrated":integration::read::<String>(&dir.join("integrated.json"))?}));
    }
    let expected = if run.authority.is_some() {
        Some(store.expected()?)
    } else {
        None
    };
    println!(
        "{}",
        serde_json::json!({"expected":expected,"paused":paused,"baseline":run.baseline,"cancel_requested":cancelled(&root),"tasks":tasks,"events":events})
    );
    Ok(true)
}

#[test]
fn pause_survives_reopen_without_rewriting_in_flight_attempts() -> Result<()> {
    let directory = tempfile::tempdir()?;
    let path = directory.path().join("run.sqlite");
    let store = Store(path.clone());
    store.sql(
        "CREATE TABLE tasks(position INTEGER PRIMARY KEY,status TEXT,tries INTEGER);
         CREATE TABLE attempts(position INTEGER,number INTEGER,outcome TEXT);
         INSERT INTO tasks VALUES(0,'pending',0),(1,'pending',0);",
    )?;
    store.prepare_runtime()?;
    assert!(store.start(0, 1)?);
    store.sql("INSERT INTO run_events(identity,kind) VALUES('p','pause');")?;
    let reopened = Store(path);
    assert!(!reopened.start(1, 1)?);
    assert_eq!(
        reopened
            .sql("SELECT status FROM tasks ORDER BY position;")?
            .trim(),
        "running\npending"
    );
    reopened.sql("INSERT INTO run_events(identity,kind) VALUES('r','resume');")?;
    assert!(reopened.start(1, 1)?);
    assert_eq!(
        reopened
            .sql("SELECT kind FROM run_events ORDER BY seq;")?
            .trim(),
        "dispatch\npause\nresume\ndispatch"
    );
    Ok(())
}

#[test]
fn audit_excludes_untrusted_diagnostics_and_ordinary_waits() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let store = Store(dir.path().join("state.sqlite"));
    store.sql("CREATE TABLE tasks(status TEXT); CREATE TABLE attempts(outcome TEXT);")?;
    store.prepare_runtime()?;
    for message in [
        "mission awaiting independent plan approval",
        "candidate produced no changes",
        "sensitive ' raw text",
    ] {
        let error = store.guard::<()>(Err(message.into())).unwrap_err();
        assert_eq!(error.to_string(), message);
    }
    assert_eq!(
        store.sql("SELECT kind,outcome FROM run_events;")?.trim(),
        "gate_denied|gate_check_failed"
    );
    Ok(())
}
