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
        if let Some(model) = model {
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
