mod authority;
mod mission;
mod profile;
mod repair;
mod review;
mod runtime;
mod solution;
mod studio;
mod usage;
use crate::integration::{self, Candidate, Decision};
use authority::Authority;
#[path = "cli/draft_pr.rs"]
mod draft_pr;
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, Write},
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub(crate) type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const POLL_INTERVAL: Duration = Duration::from_millis(50);

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Plan {
    parallelism: usize,
    tasks: Vec<Task>,
    #[serde(default)]
    integration: Option<Integration>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Integration {
    pub(crate) branch: String,
    pub(crate) verify: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Task {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    solution: Option<solution::Solution>,
    id: String,
    depends_on: Vec<String>,
    prompt: String,
    model: Option<String>,
    acceptance: Vec<String>,
    attempts: u32,
    timeout_secs: u64,
    #[serde(default)]
    scope: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reverify: Option<integration::Snapshot>,
}

#[derive(Serialize, Deserialize)]
struct Run {
    #[serde(default)]
    authority: Option<Authority>,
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
                "-cmd",
                ".timeout 5000",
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

    fn set_status(&self, position: usize, status: &str) -> Result<()> {
        self.sql(&format!(
            "UPDATE tasks SET status='{status}' WHERE position={position}"
        ))?;
        Ok(())
    }

    fn start(&self, position: usize, attempt: u32) -> Result<bool> {
        let dispatched = self.sql(&format!(
            "BEGIN IMMEDIATE;
             INSERT INTO attempts SELECT {position},{attempt},'running'
             WHERE COALESCE((SELECT kind FROM run_events WHERE kind IN ('pause','resume','cancel_requested')
               ORDER BY seq DESC LIMIT 1),'resume')='resume';
             UPDATE tasks SET status='running', tries={attempt} WHERE position={position} AND changes()=1;
             SELECT changes(); COMMIT;"
        ))?;
        Ok(dispatched.trim() == "1")
    }

    fn finish(&self, position: usize, attempt: u32, outcome: &str, task: &Task) -> Result<()> {
        let retry = outcome != "passed"
            && repair::record(self.0.parent().unwrap(), position, attempt, outcome, task)?;
        let status = if outcome == "passed" {
            "passed"
        } else if outcome == "cancelled" {
            "cancelled"
        } else if retry {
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
    if plan.tasks.iter().any(|t| t.solution.is_some())
        && (plan.integration.is_none()
            || plan.tasks.len() != 1
            || plan.parallelism > 2
            || plan.tasks[0].attempts > 4)
    {
        return Err(
            "solution trial requires one integrated task, at most two workers and three repairs"
                .into(),
        );
    }
    let ids: Vec<_> = plan.tasks.iter().map(|task| task.id.as_str()).collect();
    let dependencies: Vec<_> = plan
        .tasks
        .iter()
        .map(|task| task.depends_on.iter().map(String::as_str).collect())
        .collect();
    if !(1..=16).contains(&plan.parallelism)
        || ids.is_empty()
        || forgegentic::visit_order(&ids, &dependencies).is_none()
        || plan.tasks.iter().any(|task| {
            (task.reverify.is_some()
                && (plan.integration.is_none() || plan.tasks.len() != 1 || task.attempts != 1))
                || task.prompt.trim().is_empty()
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
    if let Some(policy) = &plan.integration
        && (!policy
            .verify
            .first()
            .is_some_and(|command| Path::new(command).is_absolute())
            || !Command::new("git")
                .args(["check-ref-format", &format!("refs/heads/{}", policy.branch)])
                .status()?
                .success()
            || plan.tasks.iter().any(|task| {
                task.scope.is_empty()
                    || task
                        .scope
                        .iter()
                        .any(|path| path != "./" && !integration::valid_scope(path))
            }))
    {
        return Err(
            "integration requires a valid branch, absolute verifier and explicit task scopes"
                .into(),
        );
    }
    Ok(())
}

pub(crate) fn git(command: &mut Command) -> Result<String> {
    let output = command.env("GIT_TERMINAL_PROMPT", "0").output()?;
    if !output.status.success() {
        return Err(format!("Git: {}", String::from_utf8_lossy(&output.stderr)).into());
    }
    Ok(String::from_utf8(output.stdout)?.trim_end().to_owned())
}

fn initialize(
    store: &Store,
    root: &Path,
    repo: PathBuf,
    plan: Plan,
    authority: Option<Authority>,
) -> Result<Run> {
    store.sql(
        "CREATE TABLE IF NOT EXISTS run (definition TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS tasks (position INTEGER PRIMARY KEY, status TEXT NOT NULL, tries INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS attempts (position INTEGER, number INTEGER, outcome TEXT NOT NULL, PRIMARY KEY (position,number));"
    )?;
    let existing = store.sql("SELECT definition FROM run")?;
    let mirror = root.join("repo.git");
    if !existing.is_empty() {
        let run: Run = serde_json::from_str(&existing)?;
        if run.authority != authority {
            return Err(
                "run authority changed or missing. Resume authorized runs with advance or run-authorized"
                    .into(),
            );
        }
        if run.plan != plan || run.repo != repo {
            return Err("run directory belongs to a different plan or repository".into());
        }
        return Ok(run);
    }
    let baseline = git(Command::new("git")
        .arg("-C")
        .arg(&repo)
        .args(["rev-parse", "HEAD"]))?;
    if let Some(a) = &authority {
        a.check(root, &repo, &plan, &baseline)?;
        if integration::head(&repo, plan.integration.as_ref().unwrap())? != baseline {
            return Err("stale mandate baseline".into());
        }
    }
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
        authority,
        repo,
        baseline,
        plan,
    };
    if let Some(auth) = &run.authority {
        let (seconds, expiry) = auth.limits()?;
        integration::save(
            &root.join("deadline.json"),
            &expiry.min(authority::now()?.saturating_add(seconds)),
        )?;
    }
    let tracking = if run.authority.is_some() {
        format!(
            "CREATE TABLE authorized_head (head TEXT NOT NULL); INSERT INTO authorized_head VALUES ('{}');",
            run.baseline
        )
    } else {
        String::new()
    };
    let definition = serde_json::to_string(&run)?.replace('\'', "''");
    let rows = (0..run.plan.tasks.len())
        .map(|position| format!("({position},'pending',0)"))
        .collect::<Vec<_>>()
        .join(",");
    store.sql(&format!(
        "BEGIN; {tracking} INSERT INTO run VALUES ('{definition}'); INSERT INTO tasks VALUES {rows}; COMMIT;"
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

fn launch(
    root: &Path,
    lock: &File,
    run: &Run,
    baseline: &str,
    position: usize,
    attempt: u32,
) -> Result<Child> {
    let dir = attempt_dir(root, position, attempt);
    fs::create_dir(&dir)?;
    git(Command::new("git")
        .arg("--git-dir")
        .arg(root.join("repo.git"))
        .args(["worktree", "add", "--detach"])
        .arg(dir.join("tree"))
        .arg(baseline))?;
    integration::save(&dir.join("baseline.json"), &baseline)?;
    let spec = File::create(dir.join("task.json"))?;
    serde_json::to_writer(spec, &run.plan.tasks[position])?;
    // The supervisor inherits the run lock on stdin and keeps it while its children run.
    // If the scheduler dies, a new scheduler waits for those bounded attempts to exit.
    let mut supervisor = Command::new(std::env::current_exe()?);
    supervisor.arg("_attempt").arg(&dir);
    if run.plan.integration.is_some() {
        supervisor.arg(baseline).arg(attempt.to_string());
    }
    Ok(supervisor
        .stdin(Stdio::from(lock.try_clone()?))
        .stdout(File::create(dir.join("supervisor.log"))?)
        .stderr(File::create(dir.join("supervisor.stderr"))?)
        .process_group(0)
        .spawn()?)
}

fn lock_run(root: &Path) -> Result<File> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("run.lock"))?;
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(format!("cannot acquire run lock: {}", io::Error::last_os_error()).into());
    }
    Ok(lock)
}

fn load_run(root: &Path) -> Result<Run> {
    let store = Store(root.join("run.sqlite"));
    Ok(serde_json::from_str(
        &store.sql("SELECT definition FROM run")?,
    )?)
}

fn orchestrate(authority: Option<Authority>, repo: &Path, plan: Plan, root: &Path) -> Result<bool> {
    validate(&plan)?;
    fs::create_dir_all(root)?;
    let root = root.canonicalize()?;
    let repo = repo.canonicalize()?;
    let lock = lock_run(&root)?;
    let store = Store(root.join("run.sqlite"));
    let first_link = !store.0.try_exists()?
        && plan
            .tasks
            .first()
            .and_then(|t| t.solution.as_ref())
            .is_some_and(|s| s.studio.is_some());
    let run = initialize(&store, &root, repo, plan, authority)?;
    store.prepare_runtime()?;
    if run.plan.tasks[0].solution.is_some() {
        store.guard(run.check(&root))?;
    }
    if first_link {
        studio::track(&run, &root)?;
    }
    if let Some(auth) = &run.authority
        && !root.join("deadline.json").try_exists()?
    {
        // Pre-runtime runs are still bounded by their original receipt expiry.
        integration::save(&root.join("deadline.json"), &auth.limits()?.1)?;
    }
    for (position, state) in store.states()?.iter().enumerate() {
        if state.status == "running" {
            let outcome =
                read_outcome(&attempt_dir(&root, position, state.attempts), "interrupted");
            store.finish(position, state.attempts, outcome, &run.plan.tasks[position])?;
        }
    }
    let ids: std::collections::HashMap<_, _> = run
        .plan
        .tasks
        .iter()
        .enumerate()
        .map(|(position, task)| (task.id.as_str(), position))
        .collect();
    let mut stopping = !store
        .sql("SELECT identity FROM run_events WHERE kind='stop'")?
        .is_empty();
    let mut remaining = store.available(&run)?;
    let mut idle = false;
    let mut active: Vec<Active> = Vec::new();
    loop {
        if !stopping && runtime::cancelled(&root) {
            store.stop("cancelled")?;
            stopping = true;
        }
        if !stopping && runtime::deadline(&root, 3600)? <= Instant::now() {
            store.stop("budget_exhausted")?;
            stopping = true;
        }
        let mut next = 0;
        while next < active.len() {
            if active[next].child.try_wait()?.is_none() {
                next += 1;
                continue;
            }
            idle = false;
            let finished = active.remove(next);
            let task = &run.plan.tasks[finished.position];
            let outcome = read_outcome(
                &attempt_dir(&root, finished.position, finished.attempt),
                "supervisor_failed",
            );
            store.finish(finished.position, finished.attempt, outcome, task)?;
        }
        if stopping && active.is_empty() {
            if runtime::cancelled(&root) {
                store.stop("cancelled")?;
            }
            return Ok(false);
        }
        if stopping || idle || active.len() == run.plan.parallelism {
            thread::sleep(POLL_INTERVAL);
            continue;
        }
        store.guard(run.check(&root))?;
        if let Some(review) = run.plan.tasks[0]
            .solution
            .as_ref()
            .and_then(|gate| gate.review.as_ref())
        {
            store.guard(review.admit(&run, &root))?;
            if let Some(mission) = run.plan.tasks[0]
                .solution
                .as_ref()
                .and_then(|s| s.mission.as_ref())
            {
                store.guard(mission.check(&run, &root, true))?;
            }
        }
        if let Some(policy) = &run.plan.integration {
            process_promotions(&root, &run, policy, &store)?;
            if runtime::cancelled(&root) || runtime::deadline(&root, 3600)? <= Instant::now() {
                continue;
            }
        }
        let states = store.states()?;
        let mut changed = false;
        let mut launched = 0;
        let required = if run.plan.integration.is_some() {
            "integrated"
        } else {
            "passed"
        };
        let baseline = if let Some(policy) = &run.plan.integration {
            integration::head(&run.repo, policy)?
        } else {
            run.baseline.clone()
        };
        if run.authority.is_some() && baseline != store.expected()? {
            return Err("unaccounted branch movement".into());
        }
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
                .any(|status| matches!(status, "failed" | "blocked" | "rejected"))
            {
                store.sql(&format!(
                    "UPDATE tasks SET status='blocked' WHERE position={position}"
                ))?;
                changed = true;
            } else if active.len() < run.plan.parallelism
                && dependencies.clone().all(|status| status == required)
            {
                if run.plan.integration.is_some() && launched == 0 {
                    integration::fetch_destination(&run.repo, &root.join("repo.git"), &baseline)?;
                }
                if run.plan.integration.is_some() {
                    for dependency in &task.depends_on {
                        let index = ids[dependency.as_str()];
                        let dir = attempt_dir(&root, index, states[index].attempts);
                        let commit: String = integration::read(&dir.join("integrated.json"))?
                            .ok_or("missing integrated prerequisite")?;
                        if !integration::git_at(&root.join("repo.git"))
                            .args(["merge-base", "--is-ancestor", &commit, &baseline])
                            .status()?
                            .success()
                        {
                            return Err(format!(
                                "destination no longer contains prerequisite {dependency}"
                            )
                            .into());
                        }
                    }
                }
                // Re-evaluate persisted failures under current policy before
                // allocating another attempt, including queues from older builds.
                if let Some(gate) = &task.solution {
                    for previous in 1..=states[position].attempts {
                        store.guard(
                            gate.verify_retry(&attempt_dir(&root, position, previous), previous),
                        )?;
                    }
                }
                let attempt = states[position].attempts + 1;
                store.guard(run.check(&root))?;
                if run.authority.is_some()
                    && integration::head(&run.repo, run.plan.integration.as_ref().unwrap())?
                        != baseline
                {
                    return Err("destination moved before dispatch".into());
                }
                if runtime::cancelled(&root) || runtime::deadline(&root, 3600)? <= Instant::now() {
                    changed = true;
                    break;
                }
                if remaining < task.timeout_secs {
                    store.stop("budget_exhausted")?;
                    stopping = true;
                    changed = true;
                    break;
                }
                if !store.start(position, attempt)? {
                    thread::sleep(POLL_INTERVAL);
                    changed = true;
                    break;
                }
                remaining -= task.timeout_secs;
                launched += 1;
                match launch(&root, &lock, &run, &baseline, position, attempt) {
                    Ok(child) => active.push(Active {
                        position,
                        attempt,
                        child,
                    }),
                    Err(error) => {
                        eprintln!("{} attempt {attempt}: {error}", task.id);
                        store.finish(position, attempt, "launch_failed", task)?;
                    }
                }
                changed = true;
            }
        }
        if !changed && !active.is_empty() {
            idle = true;
            thread::sleep(POLL_INTERVAL);
            continue;
        }
        if !changed {
            for (task, state) in run.plan.tasks.iter().zip(&states) {
                println!("{}\t{}\t{}", task.id, state.status, state.attempts);
            }
            return Ok(states.iter().all(|state| state.status == required));
        }
    }
}

fn read_outcome(dir: &Path, fallback: &'static str) -> &'static str {
    match fs::read_to_string(dir.join("outcome")).as_deref() {
        Ok("passed") => "passed",
        Ok("launch_failed") => "launch_failed",
        Ok("supervisor_failed") => "supervisor_failed",
        Ok("no_changes") => "no_changes",
        Ok("policy_failed") => "policy_failed",
        Ok("worker_failed") => "worker_failed",
        Ok("evidence_blocked") => "evidence_blocked",
        Ok("acceptance_failed") => "acceptance_failed",
        Ok("timed_out") => "timed_out",
        Ok("cancelled") => "cancelled",
        _ => fallback,
    }
}

pub(crate) enum ProcessResult {
    Passed,
    Failed,
    TimedOut,
    Cancelled,
}

pub(crate) fn run_process(
    command: &mut Command,
    dir: &Path,
    name: &str,
    deadline: Instant,
) -> Result<ProcessResult> {
    run_process_at(command, &dir.join("tree"), dir, name, deadline)
}

fn run_process_at(
    command: &mut Command,
    tree: &Path,
    dir: &Path,
    name: &str,
    deadline: Instant,
) -> Result<ProcessResult> {
    let root = dir.parent().ok_or("missing run directory")?;
    let root = if name == "verification" {
        root.parent().ok_or("missing integration root")?
    } else {
        root
    };
    let cancelled = || runtime::cancelled(root);
    if cancelled() {
        return Ok(ProcessResult::Cancelled);
    }
    if Instant::now() >= deadline {
        return Ok(ProcessResult::TimedOut);
    }
    let phase_start = Instant::now();
    let mut child = command
        .current_dir(tree)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(File::create(dir.join(format!("{name}.stdout")))?)
        .stderr(File::create(dir.join(format!("{name}.stderr")))?)
        .spawn()?;
    // Each attempt owns a process group. Kill remaining members before evaluating artifacts.
    let result = loop {
        if cancelled() {
            break ProcessResult::Cancelled;
        }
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
    if matches!(name, "worker" | "acceptance") {
        usage::record(dir, name, phase_start.elapsed());
    }
    Ok(result)
}

fn supervise(dir: &Path, freeze: Option<(&str, u32)>) -> Result<bool> {
    let task: Task = serde_json::from_slice(&fs::read(dir.join("task.json"))?)?;
    let root = dir.parent().ok_or("missing run")?;
    let run = load_run(root)?;
    let store = Store(root.join("run.sqlite"));
    if !run.plan.tasks.contains(&task) {
        return Err("attempt differs from frozen task".into());
    }
    store.guard(run.check(root))?;
    let mut prompt = task.prompt;
    if let Some(source) = task.solution.as_ref().and_then(|gate| gate.studio.as_ref()) {
        prompt.push_str(&source.brief()?);
    }
    let brief = prompt.to_ascii_lowercase();
    if ["release", "publish", "preflight"]
        .iter()
        .any(|word| brief.contains(word))
    {
        prompt.push_str("\nWhen implementing GitHub release automation, authenticate API checks on api.github.com with the workflow GH_TOKEN or GITHUB_TOKEN and least privilege. Never forward credentials to redirects, public asset hosts or registries. Preserve anonymous public availability checks separately. Test offline with mocked responses: in tag preflight, 200 means occupied, only a confirmed 404 means absent, and 403, 429 or server errors must stop publication with sanitized diagnostics. Never log tokens.\n");
    }
    if let Some((_, attempt)) = freeze
        && attempt > 1
        && let Some((prefix, _)) = dir
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.rsplit_once("-attempt-"))
    {
        prompt.push_str(&repair::feedback(
            &dir.with_file_name(format!("{prefix}-attempt-{}", attempt - 1)),
        )?);
    }
    let deadline = runtime::deadline(dir.parent().ok_or("missing run")?, task.timeout_secs)?;
    use runtime::Worker;
    let work = if task.reverify.is_some() {
        if run.authority.is_some() || freeze.is_none() {
            return Err("verification-only runs require a standalone integration plan".into());
        }
        ProcessResult::Passed
    } else {
        runtime::Codex.execute(dir, task.model.as_deref(), &prompt, deadline)?
    };
    let outcome = match work {
        ProcessResult::Passed => {
            let snapshot = freeze
                .map(|(base, _)| {
                    if let Some(snapshot) = &task.reverify {
                        integration::restore_snapshot(
                            &dir.join("tree"),
                            base,
                            &task.scope,
                            snapshot,
                        )
                    } else {
                        integration::freeze(&dir.join("tree"), base, &task.scope, &task.id)
                    }
                })
                .transpose();
            match store.guard(snapshot) {
                Err(error) => {
                    eprintln!("{error}");
                    if error.to_string() == "candidate produced no changes" {
                        "no_changes"
                    } else if run.authority.is_some() {
                        "policy_failed"
                    } else {
                        "acceptance_failed"
                    }
                }
                Ok(snapshot) => {
                    store.guard(run.check(root))?;
                    let acceptance = &task.acceptance;
                    if run.authority.is_some() || task.solution.is_some() {
                        integration::save(
                            &dir.join("verifier.json"),
                            &repair::digest(Path::new(&acceptance[0]))?,
                        )?;
                    }
                    let tree = if let Some(snapshot) = &snapshot {
                        integration::save(&dir.join("snapshot.json"), snapshot)?;
                        let check = dir.join("accepted-tree");
                        let mirror = dir
                            .parent()
                            .ok_or("attempt directory has no run root")?
                            .join("repo.git");
                        git(integration::git_at(&mirror)
                            .args(["worktree", "add", "--detach"])
                            .arg(&check)
                            .arg(&snapshot.commit))?;
                        check
                    } else {
                        dir.join("tree")
                    };
                    let mut command = Command::new(&acceptance[0]);
                    command.args(&acceptance[1..]);
                    let subject = match &task.solution {
                        Some(gate) => {
                            let commit =
                                &snapshot.as_ref().ok_or("missing frozen candidate")?.commit;
                            let attempt = freeze.ok_or("missing frozen attempt")?.1;
                            gate.configure(&mut command, commit, attempt);
                            command
                                .env("FORGEGENTIC_RECONCILIATION_DIR", dir.join("reconciliation"));
                            Some((gate, commit, attempt))
                        }
                        None => None,
                    };
                    let result = run_process_at(&mut command, &tree, dir, "acceptance", deadline)?;
                    let verdict = match (&result, subject) {
                        (ProcessResult::TimedOut, _) => "timed_out",
                        (ProcessResult::Cancelled, _) => "cancelled",
                        (_, Some((gate, commit, attempt))) => {
                            store.guard(run.check(root))?;
                            gate.assess(
                                dir,
                                commit,
                                attempt,
                                matches!(result, ProcessResult::Passed),
                            )?
                        }
                        (ProcessResult::Failed, None) => "acceptance_failed",
                        (ProcessResult::Passed, None) => "passed",
                    };
                    if verdict == "passed" {
                        store.guard(run.check(root))?;
                        if let Some((snapshot, (_, attempt))) = snapshot.zip(freeze) {
                            integration::ensure_clean(&tree, &snapshot.commit)?;
                            integration::attest(dir, &task.id, attempt, snapshot)?;
                        }
                    }
                    verdict
                }
            }
        }
        ProcessResult::Failed => "worker_failed",
        ProcessResult::TimedOut => "timed_out",
        ProcessResult::Cancelled => "cancelled",
    };
    let mut file = File::create(dir.join("outcome.tmp"))?;
    file.write_all(outcome.as_bytes())?;
    file.sync_all()?;
    fs::rename(dir.join("outcome.tmp"), dir.join("outcome"))?;
    Ok(outcome == "passed")
}

fn check_solution_evidence(
    run: &Run,
    root: &Path,
    task: &Task,
    dir: &Path,
    candidate: &Candidate,
    attempt: u32,
) -> Result<()> {
    if let Some(gate) = &task.solution {
        if candidate.task != task.id || candidate.attempt != attempt {
            return Err("solution candidate identity mismatch".into());
        }
        run.check(root)?;
        if let Some(review) = &gate.review {
            review.verify_saved(run, root)?;
            if let Some(mission) = &gate.mission {
                mission.check(run, root, false)?;
            }
        }
        gate.verify_pass(dir, &candidate.snapshot.commit, attempt)?;
    }
    Ok(())
}

fn process_promotions(root: &Path, run: &Run, policy: &Integration, store: &Store) -> Result<()> {
    for (position, (task, state)) in run.plan.tasks.iter().zip(store.states()?).enumerate() {
        if runtime::cancelled(root) || runtime::deadline(root, 3600)? <= Instant::now() {
            break;
        }
        if state.status != "passed" {
            continue;
        }
        let dir = attempt_dir(root, position, state.attempts);
        let candidate: Candidate =
            integration::read(&dir.join("candidate.json"))?.ok_or("missing accepted candidate")?;
        let automatic = run.authority.is_some();
        if task.solution.is_some() {
            check_solution_evidence(run, root, task, &dir, &candidate, state.attempts)?;
        } else {
            run.check(root)?;
        }
        if !automatic && let Some(commit) = integration::recover(&run.repo, &dir, policy)? {
            integration::save(&dir.join("integrated.json"), &commit)?;
            store.set_status(position, "integrated")?;
            continue;
        }
        let mut proposal = integration::binding(&run.repo, policy, candidate, &task.scope)?;
        if automatic {
            if proposal.candidate.task != task.id || proposal.candidate.attempt != state.attempts {
                return Err("candidate identity mismatch".into());
            }
            // Reopen only the journal bound to the last recorded head, even after a crash following CAS.
            proposal.expected = store.expected()?;
        }
        let key = integration::key(&proposal)?;
        let Some(decision): Option<Decision> = (if automatic {
            Some(Decision {
                binding: proposal.clone(),
                action: "approve".into(),
                feedback: "Standing mandate".into(),
                recorded_unix_seconds: authority::now()?,
            })
        } else {
            integration::read(&dir.join(format!("approval-{key}.json")))?
        }) else {
            continue;
        };
        if decision.binding != proposal {
            return Err("approval binding changed on disk".into());
        }
        if decision.action == "reject" {
            integration::save(&dir.join("final-decision.json"), &decision)?;
            store.set_status(position, "rejected")?;
            continue;
        }
        if decision.action != "approve" {
            return Err("invalid recorded integration decision".into());
        }
        if dir.join(format!("integration-error-{key}.json")).exists() {
            continue;
        }
        let result = integration::verify_candidate(&dir, &proposal.candidate, &task.scope)
            .and_then(|()| {
                integration::publish(
                    || {
                        run.check(root)?;
                        if let Some(gate) = &task.solution {
                            if let Some(review) = &gate.review {
                                review.verify_saved(run, root)?;
                                if let Some(mission) = &gate.mission {
                                    mission.check(run, root, false)?;
                                }
                            }
                            gate.verify_pass(
                                &dir,
                                &proposal.candidate.snapshot.commit,
                                state.attempts,
                            )?;
                        }
                        if runtime::cancelled(root) {
                            store.stop("cancelled")?;
                            return Err("cancelled".into());
                        }
                        if runtime::deadline(root, 3600)? <= Instant::now() {
                            store.stop("budget_exhausted")?;
                            return Err("budget exhausted".into());
                        }
                        Ok(())
                    },
                    &run.repo,
                    root,
                    &dir,
                    &proposal,
                    policy,
                    runtime::deadline(root, task.timeout_secs)?,
                )
            });
        match result {
            Ok(commit) => {
                integration::save(&dir.join("final-decision.json"), &decision)?;
                integration::save(&dir.join("integrated.json"), &commit)?;
                store.integrated(position, &commit, automatic)?;
            }
            Err(error) => {
                let reason = error.to_string();
                let category = if reason.starts_with("conflict or merge failure")
                    || reason.starts_with("destination advanced")
                {
                    "conflict"
                } else if reason.starts_with("post-integration verification") {
                    "verification"
                } else if reason.starts_with("specification:") {
                    "specification"
                } else {
                    "policy"
                };
                integration::save(
                    &dir.join("integration-failure.json"),
                    &serde_json::json!({"category":category,"reason":reason,"next_action":"stop"}),
                )?;
                integration::save(&dir.join(format!("integration-error-{key}.json")), &reason)?;
            }
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ApprovalInput {
    task: String,
    key: String,
    action: String,
    #[serde(default)]
    feedback: String,
}

fn decide(root: &Path) -> Result<bool> {
    let _lock = lock_run(root)?;
    let run = load_run(root)?;
    let store = Store(root.join("run.sqlite"));
    let (path, decision) = store.guard(validate_decision(root, &run))?;
    integration::save(&path, &decision)?;
    Ok(true)
}

fn validate_decision(root: &Path, run: &Run) -> Result<(PathBuf, Decision)> {
    let policy = run
        .plan
        .integration
        .as_ref()
        .ok_or("run has no integration policy")?;
    let input: ApprovalInput = serde_json::from_reader(std::io::stdin().take(8192))?;
    if !matches!(input.action.as_str(), "approve" | "reject")
        || input.feedback.len() > 2000
        || (input.action == "reject" && input.feedback.trim().is_empty())
    {
        return Err("invalid integration decision".into());
    }
    let position = run
        .plan
        .tasks
        .iter()
        .position(|task| task.id == input.task)
        .ok_or("unknown task")?;
    let task = &run.plan.tasks[position];
    let states = Store(root.join("run.sqlite")).states()?;
    let state = &states[position];
    if state.status != "passed" {
        return Err("task is not awaiting integration approval".into());
    }
    let dir = attempt_dir(root, position, state.attempts);
    let candidate = integration::read(&dir.join("candidate.json"))?.ok_or("missing candidate")?;
    check_solution_evidence(run, root, task, &dir, &candidate, state.attempts)?;
    integration::verify_candidate(&dir, &candidate, &task.scope)?;
    let proposal = integration::binding(&run.repo, policy, candidate, &task.scope)?;
    let key = integration::key(&proposal)?;
    if key != input.key {
        return Err("stale integration approval".into());
    }
    let path = dir.join(format!("approval-{key}.json"));
    if path.exists() {
        return Err("integration decision already recorded".into());
    }
    Ok((
        path,
        Decision {
            binding: proposal,
            action: input.action,
            feedback: input.feedback,
            recorded_unix_seconds: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_secs(),
        },
    ))
}

fn status(root: &Path, include_diff: bool) -> Result<bool> {
    let run = load_run(root)?;
    let policy = run
        .plan
        .integration
        .as_ref()
        .ok_or("run has no integration policy")?;
    let states = Store(root.join("run.sqlite")).states()?;
    let mut tasks = Vec::new();
    for (position, (task, state)) in run.plan.tasks.iter().zip(&states).enumerate() {
        let dir = attempt_dir(root, position, state.attempts);
        let candidate: Option<Candidate> = integration::read(&dir.join("candidate.json"))?;
        let mut detail = serde_json::json!({
            "id":task.id,"status":state.status,"attempt":state.attempts,"brief":task.prompt,
            "verification_suite":task.acceptance.get(1).is_some_and(|action| action == "verifier-suite-run"),
            "depends_on":task.depends_on, "candidate":candidate,
            "integrated": integration::read::<String>(&dir.join("integrated.json"))?,
            "decision": integration::read::<Decision>(&dir.join("final-decision.json"))?
        });
        if task.solution.is_some() {
            detail["solution"] =
                integration::read::<serde_json::Value>(&dir.join("solution.json"))?
                    .unwrap_or_default();
        }
        for (field, file) in [
            ("worker_log", "worker.stdout"),
            ("acceptance_log", "acceptance.stdout"),
            ("acceptance_stderr", "acceptance.stderr"),
            ("worker_stderr", "worker.stderr"),
            ("verification_log", "integration-check/verification.stdout"),
            (
                "verification_stderr",
                "integration-check/verification.stderr",
            ),
        ] {
            if let Ok(mut file) = File::open(dir.join(file)) {
                let size = file.metadata()?.len();
                file.seek(std::io::SeekFrom::Start(size.saturating_sub(32 * 1024)))?;
                let mut bytes = Vec::new();
                file.take(32 * 1024).read_to_end(&mut bytes)?;
                if !include_diff && size > 32 * 1024 {
                    detail[format!("{field}_truncated")] = serde_json::Value::Bool(true);
                }
                detail[field] =
                    serde_json::Value::String(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
        if let Some(candidate) = candidate {
            let snapshot = &candidate.snapshot;
            let truncated = if include_diff {
                let mut bytes = git(integration::git_at(&root.join("repo.git")).args([
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    &snapshot.base,
                    &snapshot.commit,
                    "--",
                ]))?
                .into_bytes();
                let truncated = bytes.len() > 256 * 1024;
                bytes.truncate(256 * 1024);
                detail["diff"] =
                    serde_json::Value::String(String::from_utf8_lossy(&bytes).into_owned());
                detail["diff_truncated"] = serde_json::Value::Bool(truncated);
                truncated
            } else {
                false
            };
            if state.status == "passed" {
                let integrity = integration::verify_candidate(&dir, &candidate, &task.scope)
                    .and_then(|_| {
                        check_solution_evidence(&run, root, task, &dir, &candidate, state.attempts)
                    });
                let proposal = integration::binding(&run.repo, policy, candidate, &task.scope)?;
                let key = integration::key(&proposal)?;
                detail["decision"] = serde_json::to_value(integration::read::<Decision>(
                    &dir.join(format!("approval-{key}.json")),
                )?)?;
                detail["integration_error"] = serde_json::to_value(integration::read::<String>(
                    &dir.join(format!("integration-error-{key}.json")),
                )?)?;
                if let Err(error) = integrity {
                    detail["integration_error"] = serde_json::Value::String(error.to_string());
                } else if !truncated {
                    detail["key"] = serde_json::Value::String(key);
                    detail["proposal"] = serde_json::to_value(proposal)?;
                }
            }
        }
        if task.solution.as_ref().is_some_and(|s| s.mission.is_some()) {
            detail["mission"] = mission::status(root)?;
            if let Some(idea) = task.solution.as_ref().and_then(|s| s.studio.as_ref()) {
                detail["studio_idea"] = serde_json::to_value(idea)?;
            }
        }
        tasks.push(detail);
    }
    println!(
        "{}",
        serde_json::json!({ "repository":run.repo, "branch":policy.branch, "tasks":tasks })
    );
    Ok(true)
}

pub(crate) fn authorized(
    repo: &Path,
    bytes: &[u8],
    root: &Path,
    receipt: &Path,
    digest: &OsString,
) -> Result<bool> {
    let authority = Authority::new(receipt, digest, bytes)?;
    orchestrate(Some(authority), repo, serde_json::from_slice(bytes)?, root)
}

pub fn dispatch(args: &[OsString]) -> Result<bool> {
    match args {
        [mode,root] if mode=="studio-link"=>studio::attach(Path::new(root)),
        [mode,repo,product] if mode=="studio-missions"=>studio::missions(Path::new(repo),product.to_str().ok_or("invalid product")?),
        [mode,root] if mode=="run-usage"=>usage::report(Path::new(root)),
        [mode,repo] if mode=="extension-status"=>profile::status(Path::new(repo)),
        [mode,repo,action,host] if mode=="extension-request" && action=="enable"=>profile::propose(Path::new(repo),Some(Path::new(host))),
        [mode,repo,action] if mode=="extension-request" && action=="disable"=>profile::propose(Path::new(repo),None),
        [mode,repo,file,sig] if mode=="extension-apply"=>profile::apply(Path::new(repo),Path::new(file),Path::new(sig)),
        [mode,root,choice,note] if mode=="plan-decision-request"=>mission::decision::request(Path::new(root),choice.to_str().ok_or("invalid choice")?,note.to_str().ok_or("invalid note")?),
        [mode,root,body,sig] if mode=="plan-decision"=>mission::decision::deliver(Path::new(root),Path::new(body),Path::new(sig)),
        [mode,root] if mode=="revise-plan"=>review::propose(Path::new(root)),
        [mode,repo,id,template] if mode=="studio-plan"=>studio::prepare(Path::new(repo),id.to_str().ok_or("invalid idea ID")?,Path::new(template)),
        [mode, repo, manifest, root, receipt, digest] if mode == "run-authorized" => {
            let bytes = fs::read(manifest)?;
            authorized(Path::new(repo),&bytes,Path::new(root),Path::new(receipt),digest)
        }
        [mode, repo, manifest, root] if mode == "run" => {
            orchestrate(None, Path::new(repo), serde_json::from_slice(&fs::read(manifest)?)?, Path::new(root))
        }
        [mode, dir] if mode == "_attempt" => supervise(Path::new(dir), None),
        [mode, dir, base, attempt] if mode == "_attempt" => supervise(Path::new(dir),
            Some((base.to_str().ok_or("invalid baseline")?, attempt.to_str().ok_or("invalid attempt")?.parse()?))),
        [mode, root] if matches!(mode.to_str(), Some("run-status" | "run-cancel" | "run-pause" | "run-resume")) => runtime::project(Path::new(root), mode),
        [mode, root] if matches!(mode.to_str(), Some("integration-status" | "integration-status-summary")) => {
            status(Path::new(root), mode == "integration-status")
        }
        [mode, root] if mode == "integration-decision" => decide(Path::new(root)),
        [mode, root, task] if mode == "draft-pr-plan" => draft_pr::dispatch(
            Path::new(root),
            task.to_str().ok_or("invalid task ID")?,
            None,
        ),
        [mode, root, task, key] if mode == "draft-pr" => draft_pr::dispatch(
            Path::new(root),
            task.to_str().ok_or("invalid task ID")?,
            Some(key.to_str().ok_or("invalid approval key")?),
        ),
        [mode, root] if mode == "advance" => {
            let root = Path::new(root);
            let run = load_run(root)?;
            orchestrate(run.authority, &run.repo, run.plan, root)
        }
        _ => Err("usage: forgegentic studio-link <run> | studio-missions <repo> <product> | extension-status <repo> | extension-request <repo> enable <host> | extension-request <repo> disable | extension-apply <repo> <request> <signature> | plan-decision-request <run> <approve|reject> <note> | plan-decision <run> <request.json> <signature> | revise-plan <rejected-run> | run-usage|run-status|run-cancel|run-pause|run-resume <run-directory> | run-authorized <repo> <native-plan.json> <run-directory> <receipt.json> <approved-sha256> | run <git-repo> <plan.json> <run-directory> | integration-status|integration-status-summary|integration-decision|advance <run-directory> | draft-pr-plan <run-directory> <task> | draft-pr <run-directory> <task> <approval-key>".into()),
    }
}
