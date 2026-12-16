use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const POLL_INTERVAL: Duration = Duration::from_millis(50);

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Plan {
    parallelism: usize,
    tasks: Vec<Task>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Task {
    id: String,
    depends_on: Vec<String>,
    prompt: String,
    model: Option<String>,
    acceptance: Vec<String>,
    attempts: u32,
    timeout_secs: u64,
}

#[derive(Serialize, Deserialize)]
struct Run {
    repo: PathBuf,
    baseline: String,
    plan: Plan,
}

#[derive(Debug)]
struct State {
    status: String,
    attempts: u32,
}

struct Store(PathBuf);

impl Store {
    fn sql(&self, sql: &str) -> Result<String> {
        let mut child = Command::new("sqlite3")
            .args([
                "-batch",
                "-bail",
                "-noheader",
                "-init",
                "/dev/null",
                "-list",
                "-separator",
                "|",
            ])
            .arg(&self.0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let write = child
            .stdin
            .take()
            .expect("piped stdin")
            .write_all(sql.as_bytes());
        let output = child.wait_with_output()?;
        if !output.status.success() {
            return Err(format!("SQLite: {}", String::from_utf8_lossy(&output.stderr)).into());
        }
        write?;
        Ok(String::from_utf8(output.stdout)?)
    }

    fn states(&self) -> Result<Vec<State>> {
        self.sql("SELECT status, tries FROM tasks ORDER BY position")?
            .lines()
            .map(|line| {
                let (status, attempts) = line.split_once('|').ok_or("invalid task row")?;
                Ok(State {
                    status: status.into(),
                    attempts: attempts.parse()?,
                })
            })
            .collect()
    }

    fn start(&self, position: usize, attempt: u32) -> Result<()> {
        self.sql(&format!(
            "BEGIN; UPDATE tasks SET status='running', tries={attempt} WHERE position={position};
             INSERT INTO attempts VALUES ({position},{attempt},'running'); COMMIT;"
        ))?;
        Ok(())
    }

    fn finish(&self, position: usize, attempt: u32, outcome: &str, limit: u32) -> Result<()> {
        let status = if outcome == "passed" {
            "passed"
        } else if attempt < limit {
            "pending"
        } else {
            "failed"
        };
        self.sql(&format!(
            "BEGIN; UPDATE attempts SET outcome='{outcome}' WHERE position={position} AND number={attempt};
             UPDATE tasks SET status='{status}' WHERE position={position}; COMMIT;"
        ))?;
        Ok(())
    }
}

fn validate(plan: &Plan) -> Result<()> {
    let ids: Vec<_> = plan.tasks.iter().map(|task| task.id.as_str()).collect();
    let dependencies: Vec<_> = plan
        .tasks
        .iter()
        .map(|task| task.depends_on.iter().map(String::as_str).collect())
        .collect();
    if !(1..=16).contains(&plan.parallelism)
        || ids.is_empty()
        || forgentic::visit_order(&ids, &dependencies).is_none()
        || plan.tasks.iter().any(|task| {
            task.prompt.trim().is_empty()
                || task
                    .model
                    .as_ref()
                    .is_some_and(|model| model.trim().is_empty())
                || !task
                    .acceptance
                    .first()
                    .is_some_and(|command| Path::new(command).is_absolute())
                || !(1..=10).contains(&task.attempts)
                || !(1..=3600).contains(&task.timeout_secs)
        })
    {
        return Err(
            "invalid plan: check task graph, absolute acceptance command, prompt and bounds".into(),
        );
    }
    Ok(())
}

fn git(command: &mut Command) -> Result<String> {
    let output = command.env("GIT_TERMINAL_PROMPT", "0").output()?;
    if !output.status.success() {
        return Err(format!("Git: {}", String::from_utf8_lossy(&output.stderr)).into());
    }
    Ok(String::from_utf8(output.stdout)?.trim_end().to_owned())
}

fn initialize(store: &Store, root: &Path, repo: PathBuf, plan: Plan) -> Result<Run> {
    store.sql(
        "CREATE TABLE IF NOT EXISTS run (definition TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS tasks (position INTEGER PRIMARY KEY, status TEXT NOT NULL, tries INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS attempts (position INTEGER, number INTEGER, outcome TEXT NOT NULL, PRIMARY KEY (position,number));"
    )?;
    let existing = store.sql("SELECT definition FROM run")?;
    let mirror = root.join("repo.git");
    if !existing.is_empty() {
        let run: Run = serde_json::from_str(&existing)?;
        if run.plan != plan || run.repo != repo {
            return Err("run directory belongs to a different plan or repository".into());
        }
        return Ok(run);
    }
    let baseline = git(Command::new("git")
        .arg("-C")
        .arg(&repo)
        .args(["rev-parse", "HEAD"]))?;
    // A crash during initial cloning can leave a partial mirror. No attempts exist yet.
    if mirror.exists() {
        fs::remove_dir_all(&mirror)?;
    }
    git(Command::new("git")
        .args(["clone", "--bare", "--no-local", "--"])
        .arg(&repo)
        .arg(&mirror))?;
    git(Command::new("git").arg("--git-dir").arg(&mirror).args([
        "cat-file",
        "-e",
        &format!("{baseline}^{{commit}}"),
    ]))?;
    let run = Run {
        repo,
        baseline,
        plan,
    };
    let definition = serde_json::to_string(&run)?.replace('\'', "''");
    let rows = (0..run.plan.tasks.len())
        .map(|position| format!("({position},'pending',0)"))
        .collect::<Vec<_>>()
        .join(",");
    store.sql(&format!(
        "BEGIN; INSERT INTO run VALUES ('{definition}'); INSERT INTO tasks VALUES {rows}; COMMIT;"
    ))?;
    Ok(run)
}

struct Active {
    position: usize,
    attempt: u32,
    child: Child,
}

fn attempt_dir(root: &Path, position: usize, attempt: u32) -> PathBuf {
    root.join(format!("task-{position}-attempt-{attempt}"))
}

fn launch(root: &Path, lock: &File, run: &Run, position: usize, attempt: u32) -> Result<Child> {
    let dir = attempt_dir(root, position, attempt);
    fs::create_dir(&dir)?;
    git(Command::new("git")
        .arg("--git-dir")
        .arg(root.join("repo.git"))
        .args(["worktree", "add", "--detach"])
        .arg(dir.join("tree"))
        .arg(&run.baseline))?;
    let spec = File::create(dir.join("task.json"))?;
    serde_json::to_writer(spec, &run.plan.tasks[position])?;
    // The supervisor inherits the run lock on stdin and keeps it while its children run.
    // If the scheduler dies, a new scheduler waits for those bounded attempts to exit.
    Ok(Command::new(std::env::current_exe()?)
        .arg("_attempt")
        .arg(&dir)
        .stdin(Stdio::from(lock.try_clone()?))
        .stdout(File::create(dir.join("supervisor.log"))?)
        .stderr(File::create(dir.join("supervisor.stderr"))?)
        .process_group(0)
        .spawn()?)
}

fn orchestrate(repo: &Path, manifest: &Path, root: &Path) -> Result<bool> {
    let plan: Plan = serde_json::from_slice(&fs::read(manifest)?)?;
    validate(&plan)?;
    fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    let repo = repo.canonicalize()?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("run.lock"))?;
    // The lock is tied to this open file description, including the supervisor's copy.
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(format!("cannot acquire run lock: {}", io::Error::last_os_error()).into());
    }
    let store = Store(root.join("run.sqlite"));
    let run = initialize(&store, &root, repo, plan)?;
    for (position, state) in store.states()?.iter().enumerate() {
        if state.status == "running" {
            let outcome =
                read_outcome(&attempt_dir(&root, position, state.attempts), "interrupted");
            store.finish(
                position,
                state.attempts,
                outcome,
                run.plan.tasks[position].attempts,
            )?;
        }
    }
    let ids: std::collections::HashMap<_, _> = run
        .plan
        .tasks
        .iter()
        .enumerate()
        .map(|(position, task)| (task.id.as_str(), position))
        .collect();
    let mut active: Vec<Active> = Vec::new();
    loop {
        let mut next = 0;
        while next < active.len() {
            if active[next].child.try_wait()?.is_none() {
                next += 1;
                continue;
            }
            let finished = active.remove(next);
            let limit = run.plan.tasks[finished.position].attempts;
            let outcome = read_outcome(
                &attempt_dir(&root, finished.position, finished.attempt),
                "supervisor_failed",
            );
            store.finish(finished.position, finished.attempt, outcome, limit)?;
        }
        // Finish a whole batch before picking the next one so completion timing
        // cannot change which tasks are selected together.
        if !active.is_empty() {
            thread::sleep(POLL_INTERVAL);
            continue;
        }
        let states = store.states()?;
        let mut changed = false;
        let mut launched = 0;
        for (position, task) in run.plan.tasks.iter().enumerate() {
            if states[position].status != "pending" {
                continue;
            }
            let dependencies = task
                .depends_on
                .iter()
                .map(|id| states[ids[id.as_str()]].status.as_str());
            if dependencies
                .clone()
                .any(|status| matches!(status, "failed" | "blocked"))
            {
                store.sql(&format!(
                    "UPDATE tasks SET status='blocked' WHERE position={position}"
                ))?;
                changed = true;
            } else if launched < run.plan.parallelism
                && dependencies.clone().all(|status| status == "passed")
            {
                let attempt = states[position].attempts + 1;
                store.start(position, attempt)?;
                launched += 1;
                match launch(&root, &lock, &run, position, attempt) {
                    Ok(child) => active.push(Active {
                        position,
                        attempt,
                        child,
                    }),
                    Err(error) => {
                        eprintln!("{} attempt {attempt}: {error}", task.id);
                        store.finish(position, attempt, "launch_failed", task.attempts)?;
                    }
                }
                changed = true;
            }
        }
        if !changed {
            for (task, state) in run.plan.tasks.iter().zip(&states) {
                println!("{}\t{}\t{}", task.id, state.status, state.attempts);
            }
            return Ok(states.iter().all(|state| state.status == "passed"));
        }
    }
}

fn read_outcome(dir: &Path, fallback: &'static str) -> &'static str {
    match fs::read_to_string(dir.join("outcome")).as_deref() {
        Ok("passed") => "passed",
        Ok("worker_failed") => "worker_failed",
        Ok("acceptance_failed") => "acceptance_failed",
        Ok("timed_out") => "timed_out",
        _ => fallback,
    }
}

enum ProcessResult {
    Passed,
    Failed,
    TimedOut,
}

fn run_process(
    command: &mut Command,
    dir: &Path,
    name: &str,
    deadline: Instant,
) -> Result<ProcessResult> {
    if Instant::now() >= deadline {
        return Ok(ProcessResult::TimedOut);
    }
    let mut child = command
        .current_dir(dir.join("tree"))
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(File::create(dir.join(format!("{name}.stdout")))?)
        .stderr(File::create(dir.join(format!("{name}.stderr")))?)
        .spawn()?;
    // Each attempt owns a process group. Kill remaining members before evaluating artifacts.
    let result = loop {
        if let Some(status) = child.try_wait()? {
            break if status.success() {
                ProcessResult::Passed
            } else {
                ProcessResult::Failed
            };
        }
        if Instant::now() >= deadline {
            break ProcessResult::TimedOut;
        }
        thread::sleep(POLL_INTERVAL);
    };
    unsafe { libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL) };
    child.wait()?;
    Ok(result)
}

fn supervise(dir: &Path) -> Result<bool> {
    let task: Task = serde_json::from_slice(&fs::read(dir.join("task.json"))?)?;
    let deadline = Instant::now() + Duration::from_secs(task.timeout_secs);
    let state_dir = dir.join("codex-state");
    fs::create_dir(&state_dir)?;
    let sqlite_home = format!("sqlite_home={}", serde_json::to_string(&state_dir)?);
    let mut worker = Command::new("codex");
    if let Some(model) = &task.model {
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
        .arg(&task.prompt);
    let outcome = match run_process(&mut worker, dir, "worker", deadline)? {
        ProcessResult::Passed => {
            let acceptance = &task.acceptance;
            match run_process(
                Command::new(&acceptance[0]).args(&acceptance[1..]),
                dir,
                "acceptance",
                deadline,
            )? {
                ProcessResult::Passed => "passed",
                ProcessResult::Failed => "acceptance_failed",
                ProcessResult::TimedOut => "timed_out",
            }
        }
        ProcessResult::Failed => "worker_failed",
        ProcessResult::TimedOut => "timed_out",
    };
    let mut file = File::create(dir.join("outcome.tmp"))?;
    file.write_all(outcome.as_bytes())?;
    file.sync_all()?;
    fs::rename(dir.join("outcome.tmp"), dir.join("outcome"))?;
    Ok(outcome == "passed")
}

pub fn dispatch(args: &[OsString]) -> Result<bool> {
    match args {
        [mode, repo, manifest, root] if mode == "run" => {
            orchestrate(Path::new(repo), Path::new(manifest), Path::new(root))
        }
        [mode, dir] if mode == "_attempt" => supervise(Path::new(dir)),
        _ => Err("usage: forgentic run <git-repo> <plan.json> <run-directory>".into()),
    }
}
