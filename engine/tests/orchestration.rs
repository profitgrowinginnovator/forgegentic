use serde_json::{Value, json};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};
use tempfile::TempDir;

struct Fixture {
    dir: TempDir,
}

impl Fixture {
    fn new() -> Self {
        let fixture = Self {
            dir: tempfile::tempdir().unwrap(),
        };
        let root = fixture.dir.path();
        fs::create_dir(root.join("repo")).unwrap();
        fixture.git(&["init", "-q"]);
        fs::write(root.join("repo/base"), "baseline\n").unwrap();
        fixture.git(&["add", "base"]);
        fixture.git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "baseline",
        ]);
        fixture.script(
            "codex",
            r#"#!/bin/sh
set -eu
model=""
if [ "$1" = "-m" ]; then
    model=$2
    shift 2
fi
test "$1 $2 $3 $4 $5" = "-a never exec --sandbox workspace-write"
for prompt; do :; done
case "$prompt" in
    model-override)
        test "$model" = "test-model"
        ;;
    parallel-*)
        touch "../../started-$prompt"
        while [ "$(find ../.. -maxdepth 1 -name 'started-parallel-*' | wc -l)" -lt 3 ]; do
            sleep 0.05
        done
        ;;
    reject)
        printf 'All checks passed!\n'
        printf 'wrong\n' > result
        exit 0
        ;;
    crash)
        case "$PWD" in
            */task-0-attempt-1/tree)
                touch ../../worker-started
                while [ ! -f ../../allow-failure ]; do sleep 0.05; done
                printf 'first attempt\n' > result
                exit 3
                ;;
        esac
        test ! -e result
        ;;
    timeout)
        (sleep 2; touch ../../escaped-timeout) &
        wait
        ;;
    cancellable)
        touch ../../worker-started
        (sleep 2; touch ../../escaped-cancellation) &
        wait
        ;;
    successor)
        test "$(cat result)" = verified
        printf 'follow-up
' > next
        exit 0
        ;;
    unauthorized)
        touch unowned
        ;;
    gated)
        test -f ../../task-0-attempt-2/outcome
        ;;
esac
printf 'verified\n' > result
"#,
        );
        fixture.script(
            "accept",
            r#"#!/bin/sh
set -eu
test "$(cat base)" = baseline
printf 'verified\n' | cmp -s - result
"#,
        );
        fixture
    }

    fn git(&self, arguments: &[&str]) {
        assert!(
            Command::new("git")
                .current_dir(self.dir.path().join("repo"))
                .args(arguments)
                .status()
                .unwrap()
                .success()
        );
    }

    fn script(&self, name: &str, content: &str) {
        let path = self.dir.path().join(name);
        fs::write(&path, content).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn task(
        &self,
        id: &str,
        prompt: &str,
        depends_on: &[&str],
        attempts: u32,
        seconds: u64,
    ) -> Value {
        json!({"id":id,"prompt":prompt,"depends_on":depends_on,
            "acceptance":[self.dir.path().join("accept")],"attempts":attempts,"timeout_secs":seconds})
    }

    fn run_dir(&self) -> PathBuf {
        self.dir.path().join("run")
    }

    fn command(&self, tasks: &[Value], parallelism: usize) -> Command {
        let root = self.dir.path();
        fs::write(
            root.join("plan.json"),
            json!({"parallelism":parallelism,"tasks":tasks}).to_string(),
        )
        .unwrap();
        let mut search = vec![root.to_path_buf()];
        search.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap()));
        let mut command = Command::new(env!("CARGO_BIN_EXE_forgegentic"));
        command
            .env("PATH", std::env::join_paths(search).unwrap())
            .arg("run")
            .arg(root.join("repo"))
            .arg(root.join("plan.json"))
            .arg(self.run_dir());
        command
    }

    fn cli(&self, mode: &str) -> Command {
        let mut search = vec![self.dir.path().to_owned()];
        search.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap()));
        let mut command = Command::new(env!("CARGO_BIN_EXE_forgegentic"));
        command
            .env("PATH", std::env::join_paths(search).unwrap())
            .arg(mode)
            .arg(self.run_dir());
        command
    }

    fn integration_status(&self) -> Value {
        let output = self.cli("integration-status").output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    }

    fn decide(&self, task: &str, key: &str) -> Output {
        use std::io::Write;
        let mut child = self
            .cli("integration-decision")
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        writeln!(
            child.stdin.take().unwrap(),
            "{}",
            json!({"task":task,"action":"approve","key":key})
        )
        .unwrap();
        child.wait_with_output().unwrap()
    }

    fn integration_command(&self, tasks: &[Value], check: &str) -> Command {
        self.git(&["branch", "delivery"]);
        let worker = self.command(tasks, 3);
        let root = self.dir.path();
        fs::write(root.join("plan.json"), json!({
            "parallelism":3,"tasks":tasks,"integration":{"branch":"delivery","verify":[root.join(check)]}
        }).to_string()).unwrap();
        worker
    }

    fn wait_for(&self, relative: &str) {
        let path = self.run_dir().join(relative);
        let deadline = Instant::now() + Duration::from_secs(15);
        while !path.exists() {
            assert!(
                Instant::now() < deadline,
                "timed out waiting for {relative}"
            );
            thread::sleep(Duration::from_millis(25));
        }
    }
}

fn assert_result(output: Output, passed: bool, stdout: &str) {
    assert_eq!(
        output.status.success(),
        passed,
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(String::from_utf8(output.stdout).unwrap(), stdout);
}

#[test]
fn three_workers_overlap_and_have_distinct_worktrees() {
    let fixture = Fixture::new();
    let tasks: Vec<_> = ["a", "b", "c"]
        .iter()
        .map(|id| fixture.task(id, &format!("parallel-{id}"), &[], 1, 5))
        .collect();
    assert_result(
        fixture.command(&tasks, 3).output().unwrap(),
        true,
        "a\tpassed\t1\nb\tpassed\t1\nc\tpassed\t1\n",
    );
    for position in 0..3 {
        assert!(
            fixture
                .run_dir()
                .join(format!("task-{position}-attempt-1/tree/result"))
                .exists()
        );
    }
    assert!(!fixture.dir.path().join("repo/result").exists());
}

#[test]
fn worker_success_cannot_override_independent_acceptance() {
    let fixture = Fixture::new();
    let tasks = [
        fixture.task("a", "reject", &[], 2, 5),
        fixture.task("b", "unused", &["a"], 1, 5),
    ];
    assert_result(
        fixture.command(&tasks, 2).output().unwrap(),
        false,
        "a\tfailed\t2\nb\tblocked\t0\n",
    );
    let dir = fixture.run_dir().join("task-0-attempt-2");
    assert_eq!(
        fs::read_to_string(dir.join("worker.stdout")).unwrap(),
        "All checks passed!\n"
    );
    assert_eq!(
        fs::read_to_string(dir.join("outcome")).unwrap(),
        "acceptance_failed"
    );
}

struct Scheduler(Child);

impl Drop for Scheduler {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn scheduler_crash_resumes_under_lock_and_retries_in_a_clean_worktree() {
    let fixture = Fixture::new();
    let tasks = [
        fixture.task("a", "crash", &[], 2, 10),
        fixture.task("b", "gated", &["a"], 1, 5),
    ];
    let mut scheduler = Scheduler(
        fixture
            .command(&tasks, 2)
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    fixture.wait_for("worker-started");
    scheduler.0.kill().unwrap();
    scheduler.0.wait().unwrap();
    let competing = fixture.command(&tasks, 2).output().unwrap();
    assert!(!competing.status.success());
    assert!(String::from_utf8_lossy(&competing.stderr).contains("cannot acquire run lock"));
    fs::write(fixture.run_dir().join("allow-failure"), "").unwrap();
    fixture.wait_for("task-0-attempt-1/outcome");
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let resumed = fixture.command(&tasks, 2).output().unwrap();
        if !String::from_utf8_lossy(&resumed.stderr).contains("cannot acquire run lock") {
            assert_result(resumed, true, "a\tpassed\t2\nb\tpassed\t1\n");
            break;
        }
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(25));
    }
    assert_result(
        fixture.command(&tasks, 2).output().unwrap(),
        true,
        "a\tpassed\t2\nb\tpassed\t1\n",
    );
}

#[test]
fn timeout_stops_the_worker_process_group() {
    let fixture = Fixture::new();
    let tasks = [fixture.task("slow", "timeout", &[], 1, 1)];
    assert_result(
        fixture.command(&tasks, 1).output().unwrap(),
        false,
        "slow\tfailed\t1\n",
    );
    let root = fixture.run_dir();
    assert_eq!(
        fs::read_to_string(root.join("task-0-attempt-1/outcome")).unwrap(),
        "timed_out"
    );
    thread::sleep(Duration::from_millis(1200));
    assert!(!Path::new(&root).join("escaped-timeout").exists());
}

#[test]
fn worker_receives_model_override_and_keeps_the_sandbox() {
    let fixture = Fixture::new();
    let mut task = fixture.task("a", "model-override", &[], 1, 5);
    task["model"] = json!("test-model");
    assert_result(
        fixture.command(&[task], 1).output().unwrap(),
        true,
        "a\tpassed\t1\n",
    );
}

#[test]
fn immutable_integration_dispatches_from_the_published_commit_and_recovers() {
    let fixture = Fixture::new();
    fixture.script(
        "post",
        "#!/bin/sh
test \"$(cat result)\" = verified
",
    );
    fixture.script(
        "accept-next",
        "#!/bin/sh
test \"$(cat result)\" = verified && test \"$(cat next)\" = follow-up
",
    );
    let mut parent = fixture.task("a", "normal", &[], 1, 10);
    parent["scope"] = json!(["result"]);
    let mut child = fixture.task("b", "successor", &["a"], 1, 10);
    child["scope"] = json!(["next"]);
    child["acceptance"] = json!([fixture.dir.path().join("accept-next")]);
    assert_result(
        fixture
            .integration_command(&[parent, child], "post")
            .output()
            .unwrap(),
        false,
        "a\tpassed\t1\nb\tpending\t0\n",
    );
    let status = fixture.integration_status();
    let candidate = &status["tasks"][0];
    assert_eq!(
        candidate["candidate"]["snapshot"]["files"],
        json!(["result"])
    );
    let key = candidate["key"].as_str().unwrap();
    let path = fixture.run_dir().join("task-0-attempt-1/tree/result");
    fs::write(&path, "modified\n").unwrap();
    assert!(!fixture.decide("a", key).status.success());
    fs::write(&path, "verified\n").unwrap();
    assert!(fixture.decide("a", key).status.success());
    assert_result(
        fixture.cli("advance").output().unwrap(),
        false,
        "a\tintegrated\t1\nb\tpassed\t1\n",
    );
    let status = fixture.integration_status();
    assert_eq!(
        status["tasks"][0]["integrated"],
        status["tasks"][1]["candidate"]["snapshot"]["base"]
    );
    assert!(
        fixture
            .run_dir()
            .join("task-0-attempt-1/integration-check/verification.stdout")
            .exists()
    );

    // Recreate the durable-journal/ref-updated window before scheduler bookkeeping.
    assert!(
        Command::new("sqlite3")
            .arg(fixture.run_dir().join("run.sqlite"))
            .arg("UPDATE tasks SET status='passed' WHERE position=0")
            .status()
            .unwrap()
            .success()
    );
    fs::remove_file(fixture.run_dir().join("task-0-attempt-1/integrated.json")).unwrap();
    assert_result(
        fixture.cli("advance").output().unwrap(),
        false,
        "a\tintegrated\t1\nb\tpassed\t1\n",
    );
    assert_eq!(
        fixture.integration_status()["tasks"][0]["integrated"],
        status["tasks"][0]["integrated"]
    );
}

#[test]
fn destination_change_requires_new_approval_and_conflicts_do_not_publish() {
    let fixture = Fixture::new();
    fixture.script(
        "post",
        "#!/bin/sh
exit 0
",
    );
    let mut task = fixture.task("a", "normal", &[], 1, 10);
    task["scope"] = json!(["result"]);
    assert_result(
        fixture
            .integration_command(&[task], "post")
            .output()
            .unwrap(),
        false,
        "a\tpassed\t1\n",
    );
    let old = fixture.integration_status();
    let key = old["tasks"][0]["key"].as_str().unwrap();
    assert!(fixture.decide("a", key).status.success());
    fixture.git(&["switch", "--quiet", "delivery"]);
    fs::write(fixture.dir.path().join("repo/result"), "conflicting\n").unwrap();
    fixture.git(&["add", "result"]);
    fixture.git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "conflict",
    ]);
    fixture.git(&["switch", "--quiet", "--detach"]);
    assert_result(
        fixture.cli("advance").output().unwrap(),
        false,
        "a\tpassed\t1\n",
    );
    assert!(!fixture.decide("a", key).status.success());
    let refreshed = fixture.integration_status();
    let refreshed_key = refreshed["tasks"][0]["key"].as_str().unwrap();
    assert_ne!(key, refreshed_key);
    assert!(fixture.decide("a", refreshed_key).status.success());
    assert_result(
        fixture.cli("advance").output().unwrap(),
        false,
        "a\tpassed\t1\n",
    );
    let status = fixture.integration_status();
    assert!(
        status["tasks"][0]["integration_error"]
            .as_str()
            .unwrap()
            .contains("conflict")
    );
    assert_eq!(
        status["tasks"][0]["proposal"]["expected"],
        refreshed["tasks"][0]["proposal"]["expected"]
    );
}

#[test]
fn out_of_scope_and_post_verification_failures_cannot_publish() {
    let fixture = Fixture::new();
    fixture.script(
        "post",
        "#!/bin/sh
exit 1
",
    );
    let mut scoped = fixture.task("a", "normal", &[], 1, 10);
    scoped["scope"] = json!(["result"]);
    let mut unscoped = fixture.task("b", "unauthorized", &[], 1, 10);
    unscoped["scope"] = json!(["result"]);
    assert_result(
        fixture
            .integration_command(&[scoped, unscoped], "post")
            .output()
            .unwrap(),
        false,
        "a\tpassed\t1\nb\tfailed\t1\n",
    );
    let status = fixture.integration_status();
    assert!(status["tasks"][1]["candidate"].is_null());
    assert!(
        fixture
            .decide("a", status["tasks"][0]["key"].as_str().unwrap())
            .status
            .success()
    );
    assert_result(
        fixture.cli("advance").output().unwrap(),
        false,
        "a\tpassed\t1\nb\tfailed\t1\n",
    );
    let after = fixture.integration_status();
    assert!(
        after["tasks"][0]["integration_error"]
            .as_str()
            .unwrap()
            .contains("verification failed")
    );
    assert_eq!(
        after["tasks"][0]["proposal"]["expected"],
        status["tasks"][0]["proposal"]["expected"]
    );
}

#[test]
fn cancellation_stops_active_workers_and_prevents_retries_or_descendants() {
    let fixture = Fixture::new();
    let tasks = [
        fixture.task("active", "cancellable", &[], 2, 10),
        fixture.task("dependent", "unused", &["active"], 1, 10),
    ];
    let mut command = fixture.command(&tasks, 1);
    let mut worker = command.stdout(Stdio::null()).spawn().unwrap();
    fixture.wait_for("worker-started");
    let root = fixture.run_dir();
    fs::write(root.join("cancel.request"), "").unwrap();
    assert!(!worker.wait().unwrap().success());
    assert_eq!(
        fs::read_to_string(root.join("task-0-attempt-1/outcome")).unwrap(),
        "cancelled"
    );
    assert!(!root.join("task-0-attempt-2").exists());
    assert!(!root.join("task-1-attempt-1").exists());
    thread::sleep(Duration::from_millis(2100));
    assert!(!root.join("escaped-cancellation").exists());
}

#[test]
fn empty_candidate_reports_development_block_without_retrying_verification() {
    let fixture = Fixture::new();
    fixture.script("codex", "#!/bin/sh\necho 'BLOCKED: missing prerequisite'\n");
    let mut task = fixture.task("a", "blocked", &[], 3, 10);
    task["scope"] = json!(["result"]);
    let output = fixture
        .integration_command(&[task], "post")
        .output()
        .unwrap();
    assert_result(output, false, "a\tfailed\t1\n");
    let attempt = fixture.run_dir().join("task-0-attempt-1");
    let diagnostic: Value =
        serde_json::from_slice(&fs::read(attempt.join("diagnostic.json")).unwrap()).unwrap();
    assert_eq!(diagnostic["category"], "development");
    assert_eq!(diagnostic["next_action"], "stop");
    assert!(!attempt.join("acceptance.stdout").exists());
}

#[test]
fn verifies_saved_commit_without_worker_and_rejects_changed_tree() {
    for valid in [true, false] {
        let fixture = Fixture::new();
        let repo = fixture.dir.path().join("repo");
        fixture.git(&["checkout", "-qb", "saved"]);
        fs::write(repo.join("result"), "verified\n").unwrap();
        fixture.git(&["add", "result"]);
        fixture.git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "saved",
        ]);
        let rev = |expr: &str| {
            String::from_utf8(
                Command::new("git")
                    .current_dir(&repo)
                    .args(["rev-parse", expr])
                    .output()
                    .unwrap()
                    .stdout,
            )
            .unwrap()
            .trim()
            .to_owned()
        };
        let saved = json!({"base":rev("HEAD^"),"commit":rev("HEAD"),"tree":rev(if valid {"HEAD^{tree}"} else {"HEAD^^{tree}"}),"files":["result"]});
        fixture.git(&["checkout", "-q", "-"]);
        fixture.script("codex", "#!/bin/sh\nexit 99\n");
        let mut task = fixture.task("a", "recheck", &[], 1, 10);
        task["scope"] = json!(["result"]);
        task["reverify"] = saved.clone();
        let output = fixture
            .integration_command(&[task], "accept")
            .output()
            .unwrap();
        assert_eq!(output.stdout == b"a\tpassed\t1\n", valid, "{output:?}");
        if valid {
            assert_eq!(
                fixture.integration_status()["tasks"][0]["candidate"]["snapshot"],
                saved
            );
        }
    }
}
