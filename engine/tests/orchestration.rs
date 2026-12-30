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
        fixture
            .command(&[task], 1)
            .env("FORGEGENTIC_STUDIO_MODEL", "other-model")
            .output()
            .unwrap(),
        true,
        "a\tpassed\t1\n",
    );
}

#[test]
fn studio_default_reaches_unpinned_worker() {
    let fixture = Fixture::new();
    let task = fixture.task("a", "model-override", &[], 1, 5);
    assert_result(
        fixture
            .command(&[task], 1)
            .env("FORGEGENTIC_STUDIO_MODEL", "test-model")
            .output()
            .unwrap(),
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
        coordinator_events(&fixture)
            .iter()
            .any(|row| row["kind"] == "gate_denied" && row["outcome"] == "candidate_outside_scope")
    );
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

fn solution_trial(f: &Fixture, mode: &str, attempts: u32) -> Command {
    use sha2::{Digest, Sha256};
    let root = f.dir.path();
    let contract = root.join("contract.md");
    let criteria = root.join("acceptance.json");
    fs::write(&contract, "The candidate must produce verified.").unwrap();
    fs::write(
        &criteria,
        json!({"schema":"gentics.acceptance.v1","cases":[{"id":"TC-01","mandatory":true}]})
            .to_string(),
    )
    .unwrap();
    f.script(
        "codex",
        r#"#!/bin/sh
for prompt; do :; done
case "$prompt" in
  *TC-01*) echo verified > result ;;
  *) echo incorrect > result ;;
esac
"#,
    );
    f.script("accept",r#"#!/bin/sh
set -eu
test "$(git rev-parse HEAD)" = "$FORGEGENTIC_COMMIT"
contract=$(shasum -a 256 "$FORGEGENTIC_CONTRACT" | cut -d ' ' -f1)
criteria=$(shasum -a 256 "$FORGEGENTIC_ACCEPTANCE" | cut -d ' ' -f1)
observed=$(cat result)
status=FAIL
if test "$observed" = verified; then status=PASS; fi
case "$1" in
 effect-fail|effect-pass)
   if test "$1" = effect-pass; then status=PASS; fi
   cases='{"id":"TC-01","status":"'"$status"'","observed":"{\"receipt\":{\"failure\":\"unknown-effect\",\"status\":\"waiting\",\"subscription\":\"effects\",\"execution\":\"private-test-id\",\"revision\":8},\"row\":null}"}'
   ;;
 unavailable) exit 75 ;;
 unresolved) cases='{"id":"TC-01","status":"BLOCKED","observed":"effect reconciliation required"}' ;;
 missing) cases='' ;;
 stale) FORGEGENTIC_COMMIT=stale; cases='' ;;
 *) cases=$(printf '{"id":"TC-01","status":"%s","observed":"%s"}' "$status" "$observed") ;;
esac
printf '{"contract_sha256":"%s","acceptance_sha256":"%s","commit":"%s","attempt":%s,"cases":[%s]}\n' "$contract" "$criteria" "$FORGEGENTIC_COMMIT" "$FORGEGENTIC_ATTEMPT" "$cases"
"#);
    let digest = |p: &Path| format!("{:x}", Sha256::digest(fs::read(p).unwrap()));
    let mut task = f.task("a", "trial", &[], attempts, 15);
    task["scope"] = json!(["result"]);
    task["acceptance"] = json!([root.join("accept"), mode]);
    let approval = root.join("approval.json");
    fs::write(&approval,json!({"decision":"APPROVED","role":"owner","contract_sha256":digest(&contract),"release_authorized":false,"source":"fixture","scope":"trial","date":"2026-12-25","quote":"approved"}).to_string()).unwrap();
    task["solution"] = json!({"approval":approval,"approval_sha256":digest(&approval),"contract":contract,"contract_sha256":digest(&contract),"acceptance":criteria,"acceptance_sha256":digest(&criteria),"verifier_sha256":digest(&root.join("accept"))});
    f.git(&["branch", "delivery"]);
    let cmd = f.command(&[], 1);
    fs::write(root.join("plan.json"),json!({"parallelism":1,"tasks":[task],"integration":{"branch":"delivery","verify":["/usr/bin/true"]}}).to_string()).unwrap();
    cmd
}

#[test]
fn solution_repairs_explicit_failure_and_preserves_both_reports() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    assert_result(cmd.output().unwrap(), false, "a\tpassed\t2\n");
    let first = f.run_dir().join("task-0-attempt-1");
    let old = fs::read(first.join("solution.json")).unwrap();
    let failure: Value = serde_json::from_slice(&old).unwrap();
    assert_eq!(failure["failed_checks"], json!(["TC-01"]));
    assert!(!first.join("candidate.json").exists());
    let next = f.run_dir().join("task-0-attempt-2");
    let pass: Value =
        serde_json::from_slice(&fs::read(next.join("solution.json")).unwrap()).unwrap();
    assert_eq!(pass["outcome"], "passed");
    assert_ne!(pass["commit"], failure["commit"]);
    assert_eq!(pass["acceptance_sha256"], failure["acceptance_sha256"]);
    assert!(next.join("candidate.json").exists());
    assert_result(cmd.output().unwrap(), false, "a\tpassed\t2\n");
    assert_eq!(fs::read(first.join("solution.json")).unwrap(), old);
}

#[test]
fn solution_blocks_incomplete_or_stale_reports_without_retry() {
    for mode in ["missing", "stale", "unavailable"] {
        let f = Fixture::new();
        assert_result(
            solution_trial(&f, mode, 4).output().unwrap(),
            false,
            "a\tfailed\t1\n",
        );
        let dir = f.run_dir().join("task-0-attempt-1");
        let d: Value =
            serde_json::from_slice(&fs::read(dir.join("diagnostic.json")).unwrap()).unwrap();
        assert_eq!(d["outcome"], "evidence_blocked");
        assert_eq!(d["next_action"], "stop");
        assert!(!dir.join("candidate.json").exists());
    }
}

#[test]
fn legacy_effect_receipts_prevent_repair_and_integration() {
    for mode in ["effect-pass", "effect-fail"] {
        let f = Fixture::new();
        let output = solution_trial(&f, mode, 4).output().unwrap();
        let dir = f.run_dir().join("task-0-attempt-1");
        let report: Value =
            serde_json::from_slice(&fs::read(dir.join("acceptance.stdout")).unwrap()).unwrap();
        assert_eq!(
            report["cases"][0]["status"],
            if mode == "effect-pass" {
                "PASS"
            } else {
                "FAIL"
            }
        );
        let observed: Value =
            serde_json::from_str(report["cases"][0]["observed"].as_str().unwrap()).unwrap();
        assert_eq!(observed["receipt"]["failure"], "unknown-effect");
        assert_result(output, false, "a\tfailed\t1\n");
        for _ in 0..2 {
            let status = f.integration_status();
            let task = &status["tasks"][0];
            assert_eq!(task["solution"]["outcome"], "evidence_blocked");
            assert_eq!(task["solution"]["reason"], "effect reconciliation required");
            assert!(task["key"].is_null() && task["candidate"].is_null());
            let diagnostic = fs::read_to_string(dir.join("diagnostic.json")).unwrap();
            assert!(!diagnostic.contains("private-test-id"));
            assert!(!f.cli("advance").output().unwrap().status.success());
        }
        assert!(!f.run_dir().join("task-0-attempt-2").exists());
    }
}

#[test]
fn unresolved_effect_stops_repairs_across_restart() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "unresolved", 4);
    assert_result(cmd.output().unwrap(), false, "a\tfailed\t1\n");
    let dir = f.run_dir().join("task-0-attempt-1");
    let path = dir.join("diagnostic.json");
    let bytes = fs::read(&path).unwrap();
    let actual: Value =
        serde_json::from_slice(&fs::read(dir.join("acceptance.stdout")).unwrap()).unwrap();
    assert_eq!(actual["cases"][0]["status"], "BLOCKED");
    let diagnostic: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(diagnostic["reason"], "mandatory case TC-01 unresolved");
    assert_eq!(diagnostic["outcome"], "evidence_blocked");
    assert_eq!(diagnostic["next_action"], "stop");
    assert!(!f.cli("advance").output().unwrap().status.success());
    assert_eq!(bytes, fs::read(path).unwrap());
    assert!(!f.run_dir().join("task-0-attempt-2").exists());
    assert!(!dir.join("candidate.json").exists());
}

#[test]
fn solution_rejects_changed_inputs_and_excess_repairs_before_dispatch() {
    for change in [
        "acceptance.json",
        "contract.md",
        "accept",
        "budget",
        "approval.json",
        "approval.json.revoked",
    ] {
        let f = Fixture::new();
        let mut cmd = solution_trial(&f, "repair", if change == "budget" { 5 } else { 4 });
        if change != "budget" {
            fs::write(f.dir.path().join(change), "changed").unwrap();
        }
        let out = cmd.output().unwrap();
        assert!(!out.status.success());
        assert!(!f.run_dir().join("task-0-attempt-1").exists());
    }
}

#[test]
fn solution_stops_identical_failed_repair_despite_new_attempt_number() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    f.script("codex", "#!/bin/sh\necho incorrect > result\n");
    assert_result(cmd.output().unwrap(), false, "a\tfailed\t2\n");
    let status = f.integration_status();
    assert_eq!(
        status["tasks"][0]["solution"]["failed_checks"],
        json!(["TC-01"])
    );
    assert!(!f.run_dir().join("task-0-attempt-3").exists());
}

#[test]
fn exhausted_solution_preserves_one_terminal_diagnostic_on_restart() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    f.script("codex", "#!/bin/sh\npwd > result\n");
    assert_result(cmd.output().unwrap(), false, "a\tfailed\t4\n");
    let mut records = Vec::new();
    for attempt in 1..=4 {
        let path = f
            .run_dir()
            .join(format!("task-0-attempt-{attempt}/diagnostic.json"));
        let bytes = fs::read(&path).unwrap();
        let d: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            d["next_action"],
            if attempt == 4 { "stop" } else { "retry" }
        );
        assert_eq!(d["failed_checks"], json!(["TC-01"]));
        assert!(d["candidate"]["tree"].is_string());
        if attempt == 4 {
            assert!(
                d["reason"]
                    .as_str()
                    .unwrap()
                    .contains("attempt limit exhausted")
            );
        }
        records.push((path, bytes));
    }
    assert_result(cmd.output().unwrap(), false, "a\tfailed\t4\n");
    for (path, bytes) in records {
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    assert!(!f.run_dir().join("task-0-attempt-5").exists());
    let events = coordinator_events(&f);
    assert_eq!(events.len(), 9);
    for (i, pair) in events[..8].chunks_exact(2).enumerate() {
        assert_eq!(pair[0]["kind"], "dispatch");
        assert_eq!(pair[0]["attempt"], i + 1);
        assert_eq!(pair[1]["kind"], "terminal");
        assert_eq!(pair[1]["attempt"], i + 1);
        assert_eq!(pair[1]["outcome"], "acceptance_failed");
    }
    assert_eq!(
        events[8],
        json!({"identity":"failed/0","kind":"task","attempt":4,"outcome":"failed"})
    );
    println!("exhaustion journal {}", json!(events));
    let brief: Value = serde_json::from_slice(
        &fs::read(f.run_dir().join("task-0-attempt-4/diagnostic.json")).unwrap(),
    )
    .unwrap();
    assert!(brief["acceptance"].is_array() && brief["verifier_sha256"].is_string());
    println!("terminal diagnostic {brief}");
}

#[test]
fn solution_rejects_checkout_aliases_before_dispatch_and_on_resume() {
    for name in ["contract.md", "approval.json", "acceptance.json", "accept"] {
        let f = Fixture::new();
        let cmd = solution_trial(&f, "repair", 4);
        let path = f.dir.path().join(name);
        let bytes = fs::read(&path).unwrap();
        fs::hard_link(&path, f.dir.path().join("repo/alias")).unwrap();
        for (index, mut command) in [cmd, f.cli("advance")].into_iter().enumerate() {
            let output = command.output().unwrap();
            assert!(!output.status.success(), "{name}");
            let status = f.cli("run-status").output().unwrap();
            assert!(status.status.success());
            let state: Value = serde_json::from_slice(&status.stdout).unwrap();
            assert_eq!(
                state["events"][index]["outcome"], "shared_solution_input",
                "{name}"
            );
            assert_eq!(fs::read(&path).unwrap(), bytes);
            assert!(!f.run_dir().join("task-0-attempt-1").exists());
        }
    }
}

#[test]
fn solution_rejects_resealed_wrong_role_stale_or_nonapproval_receipts() {
    use sha2::{Digest, Sha256};
    for (key, value) in [
        ("role", json!("builder")),
        ("role", json!("requester")),
        ("decision", json!("REJECTED")),
        ("release_authorized", json!(true)),
        ("contract_sha256", json!("0".repeat(64))),
    ] {
        let f = Fixture::new();
        let mut cmd = solution_trial(&f, "repair", 4);
        let path = f.dir.path().join("approval.json");
        let mut decision: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        decision[key] = value;
        let bytes = serde_json::to_vec(&decision).unwrap();
        fs::write(&path, &bytes).unwrap();
        let plan_path = f.dir.path().join("plan.json");
        let mut plan: Value = serde_json::from_slice(&fs::read(&plan_path).unwrap()).unwrap();
        plan["tasks"][0]["solution"]["approval_sha256"] =
            json!(format!("{:x}", Sha256::digest(bytes)));
        fs::write(&plan_path, plan.to_string()).unwrap();
        let out = cmd.output().unwrap();
        assert!(!out.status.success());
        assert!(
            String::from_utf8_lossy(&out.stderr).contains("exact owner contract approval required")
        );
        let reason = match key {
            "role" => "owner_role_required",
            "decision" => "owner_not_approved",
            "release_authorized" => "release_outside_scope",
            "contract_sha256" => "stale_contract",
            _ => unreachable!(),
        };
        let status = || {
            let out = f.cli("run-status").output().unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            serde_json::from_slice::<Value>(&out.stdout).unwrap()
        };
        let first = status();
        assert_eq!(first["events"].as_array().unwrap().len(), 1);
        assert_eq!(first["events"][0]["kind"], "gate_denied");
        assert_eq!(first["events"][0]["outcome"], reason);
        assert!(first["events"][0]["recorded_at"].is_string());
        assert_eq!(first, status());
        assert!(!f.cli("advance").output().unwrap().status.success());
        let after = status();
        assert_eq!(after["tasks"], first["tasks"]);
        assert_eq!(after["tasks"][0]["attempt"], 0);
        assert_eq!(after["events"].as_array().unwrap().len(), 2);
        assert_eq!(after["events"][1]["outcome"], reason);
        assert_eq!(after["events"][0], first["events"][0]);
        assert!(!f.run_dir().join("task-0-attempt-1").exists());
    }
}

#[test]
fn solution_lost_receipt_or_revoked_approval_blocks_integration() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    assert_result(cmd.output().unwrap(), false, "a\tpassed\t2\n");
    let status = f.integration_status();
    let key = status["tasks"][0]["key"].as_str().unwrap();
    let path = f.run_dir().join("task-0-attempt-2/solution.json");
    let receipt = fs::read(&path).unwrap();
    fs::write(&path, "{}").unwrap();
    assert!(f.integration_status()["tasks"][0]["key"].is_null());
    assert!(!f.decide("a", key).status.success());
    fs::remove_file(&path).unwrap();
    assert!(!f.decide("a", key).status.success());
    fs::write(&path, receipt).unwrap();
    assert_eq!(f.integration_status()["tasks"][0]["key"], key);
    fs::write(f.dir.path().join("approval.json.revoked"), "withdrawn").unwrap();
    assert!(!f.decide("a", key).status.success());
    let journal = coordinator_events(&f);
    assert_eq!(
        journal.last().unwrap()["outcome"],
        "approval_revoked_or_unavailable"
    );
    assert!(f.integration_status()["tasks"][0]["key"].is_null());
}

#[test]
fn resume_checks_current_authority_before_changing_pause_state() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    let marker = f.dir.path().join("approval.json.revoked");
    fs::write(&marker, "sensitive reason that must stay private").unwrap();
    assert!(!cmd.output().unwrap().status.success());
    let status = |mode| {
        let out = f.cli(mode).output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice::<Value>(&out.stdout).unwrap()
    };
    let paused = status("run-pause");
    assert_eq!(paused["paused"], true);
    let refused = f.cli("run-resume").output().unwrap();
    assert!(!refused.status.success());
    let after = status("run-status");
    assert_eq!(after["paused"], true);
    assert_eq!(after["tasks"], paused["tasks"]);
    assert_eq!(
        after["events"][2]["outcome"],
        "approval_revoked_or_unavailable"
    );
    assert!(!after.to_string().contains("sensitive reason"));
    assert!(!f.run_dir().join("task-0-attempt-1").exists());
    fs::remove_file(marker).unwrap();
    let resumed = status("run-resume");
    assert_eq!(resumed["paused"], false);
    assert_eq!(resumed["events"][3]["kind"], "resume");
    assert_eq!(resumed["tasks"], paused["tasks"]);
}

fn mock_review_graph(root: &Path) -> Value {
    for role in ["reviewer", "checker"] {
        let grants = if role == "reviewer" {
            vec!["invoke:checker"]
        } else {
            vec![]
        };
        let manifest = json!({"abi":"fastgentic:runtime/application@0.1.0","capability":role,"contract":format!("forgegentic.{role}@1"),"max_grants":grants});
        fs::write(
            root.join(format!("{role}.json")),
            json!({"manifest":manifest.to_string()}).to_string(),
        )
        .unwrap();
    }
    json!({"routes":{"reviewer":{"component":"review-host","release":"reviewer.json"},"checker":{"component":"review-host","release":"checker.json"}},"identities":{"planner":{"scopes":["invoke:reviewer","invoke:checker"]}}})
}

#[test]
fn invalid_review_dependencies_stop_before_host_or_worker() {
    for (case, reason) in [
        ("route", "missing checker dependency route"),
        ("scope", "missing planner scope invoke:checker"),
        ("grant", "undeclared reviewer dependency invoke:checker"),
        ("contract", "incompatible checker dependency contract"),
    ] {
        let f = Fixture::new();
        let root = f.dir.path();
        let mut cmd = solution_trial(&f, "repair", 4);
        f.script(
            "review-host",
            &format!(
                "#!/bin/sh\ntouch '{}'\nexit 1\n",
                root.join("called").display()
            ),
        );
        let mut cfg = mock_review_graph(root);
        match case {
            "route" => {
                cfg["routes"].as_object_mut().unwrap().remove("checker");
            }
            "scope" => cfg["identities"]["planner"]["scopes"] = json!(["invoke:reviewer"]),
            _ => {
                let file = root.join(if case == "grant" {
                    "reviewer.json"
                } else {
                    "checker.json"
                });
                let mut release: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
                let mut m: Value =
                    serde_json::from_str(release["manifest"].as_str().unwrap()).unwrap();
                if case == "grant" {
                    m["max_grants"] = json!([])
                } else {
                    m["contract"] = json!("forgegentic.checker@2")
                }
                release["manifest"] = json!(m.to_string());
                fs::write(file, release.to_string()).unwrap();
            }
        }
        let deployment = root.join("deployment.json");
        fs::write(&deployment, cfg.to_string()).unwrap();
        attach_reviewer(
            &f,
            &root.join("review-host"),
            &deployment,
            json!(["independent-review"]),
        );
        for _ in 0..2 {
            let out = cmd.output().unwrap();
            let err = String::from_utf8_lossy(&out.stderr);
            assert!(
                !out.status.success() && err.contains(reason),
                "{case}: {err}"
            );
            assert!(!root.join("called").exists());
            assert!(!f.run_dir().join("plan-review/step-0.intent").exists());
            assert!(!f.run_dir().join("task-0-attempt-1").exists());
        }
    }
}

fn attach_reviewer(f: &Fixture, host: &Path, deployment: &Path, controls: Value) {
    use sha2::{Digest, Sha256};
    let pin = |path: &Path| format!("{:x}", Sha256::digest(fs::read(path).unwrap()));
    let path = f.dir.path().join("plan.json");
    let mut plan: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    plan["tasks"][0]["solution"]["review"] = json!({"host":host,"host_sha256":pin(host),"deployment":deployment,"deployment_sha256":pin(deployment),"controls":controls});
    fs::write(path, plan.to_string()).unwrap();
}

#[test]
#[ignore = "requires signed progress-replay fixture and authenticated local host"]
fn signed_reviewer_precedes_worker_and_replays() {
    let host = fs::canonicalize(std::env::var_os("FG_REVIEW_HOST").unwrap()).unwrap();
    let source = fs::canonicalize(std::env::var_os("FG_REVIEW_FIXTURE").unwrap()).unwrap();
    for present in [false, true] {
        let f = Fixture::new();
        let mut cmd = solution_trial(&f, "repair", 4);
        let root = f.dir.path();
        let mut cfg: Value =
            serde_json::from_slice(&fs::read(source.join("template.json")).unwrap()).unwrap();
        let state = root.join("state");
        fs::create_dir(&state).unwrap();
        cfg["routes"]["execution-store"]["files"][0]["path"] = json!(state);
        for route in cfg["routes"].as_object_mut().unwrap().values_mut() {
            for key in ["component", "release"] {
                route[key] = json!(source.join(route[key].as_str().unwrap()));
            }
        }
        let deployment = root.join("deployment.json");
        fs::write(&deployment, cfg.to_string()).unwrap();
        attach_reviewer(
            &f,
            &host,
            &deployment,
            if present {
                json!(["independent-review"])
            } else {
                json!([])
            },
        );
        let dir = f.run_dir().join("plan-review");
        for _ in 0..2 {
            let output = cmd.output().unwrap();
            if present {
                assert_result(output, false, "a\tpassed\t2\n");
            } else {
                let error = String::from_utf8_lossy(&output.stderr);
                assert!(
                    !output.status.success() && error.contains("plan blocked"),
                    "{error}"
                );
                assert!(!f.run_dir().join("task-0-attempt-1").exists());
            }
            let report: Value =
                serde_json::from_slice(&fs::read(dir.join("decision.json")).unwrap()).unwrap();
            assert_eq!(report["admitted"], present);
            assert_eq!(report["steps"].as_array().unwrap().len(), 3);
            eprintln!("FG_REVIEW {report}");
        }
        if present {
            assert!(f.integration_status()["tasks"][0]["key"].is_string());
            let decision = dir.join("decision.json");
            let raw = fs::read(&decision).unwrap();
            fs::remove_file(&decision).unwrap();
            assert!(f.integration_status()["tasks"][0]["key"].is_null());
            assert!(!decision.exists());
            fs::write(decision, raw).unwrap();
        }
        fs::write(dir.join("step-1.stdout"), "{}").unwrap();
        if present {
            assert!(f.integration_status()["tasks"][0]["key"].is_null());
        }
        let output = cmd.output().unwrap();
        assert!(String::from_utf8_lossy(&output.stderr).contains("checkpoint changed"));
    }
}

#[test]
fn interrupted_review_cannot_dispatch_twice_or_admit_a_worker() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    f.script(
        "review-host",
        r#"#!/bin/sh
set -eu
echo "$1" >> calls
if [ "$1" = run ]; then
  echo '{"status":"runnable","revision":2,"execution":"one","output_json":null,"failure":null}'
else
  test "$1" = resume && test "$4" = one
  exit 1
fi
"#,
    );
    let root = f.dir.path();
    fs::write(
        root.join("mock-deployment.json"),
        mock_review_graph(root).to_string(),
    )
    .unwrap();
    attach_reviewer(
        &f,
        &root.join("review-host"),
        &root.join("mock-deployment.json"),
        json!(["independent-review"]),
    );
    for message in [
        "mandatory plan reviewer unavailable",
        "reconcile before retry",
    ] {
        let result = cmd.output().unwrap();
        let err = String::from_utf8_lossy(&result.stderr);
        assert!(!result.status.success() && err.contains(message), "{err}");
        assert_eq!(
            fs::read_to_string(f.run_dir().join("plan-review/calls")).unwrap(),
            "run\nresume\n"
        );
        assert!(!f.run_dir().join("task-0-attempt-1").exists());
    }
    let file = root.join("reviewer.json");
    fs::write(&file, format!("{} ", fs::read_to_string(&file).unwrap())).unwrap();
    let changed = cmd.output().unwrap();
    assert!(!changed.status.success());
    assert!(String::from_utf8_lossy(&changed.stderr).contains("checkpoint changed"));
    assert_eq!(
        fs::read_to_string(f.run_dir().join("plan-review/calls")).unwrap(),
        "run\nresume\n"
    );
    assert!(!f.run_dir().join("task-0-attempt-1").exists());
}

#[test]
fn studio_idea_is_data_and_changed_attachments_block_dispatch() {
    use sha2::{Digest, Sha256};
    let f = Fixture::new();
    let root = f.dir.path().canonicalize().unwrap();
    let repo = root.join("repo");
    let digest = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes));
    let studio = root
        .join("installed/local-studio")
        .join(digest(repo.as_os_str().as_encoded_bytes()));
    let submission = "04000000-0000-4000-8000-000000000000";
    let key = digest(
        serde_json::to_string(&json!([repo, "product", "idea"]))
            .unwrap()
            .as_bytes(),
    );
    let folder = studio.join("idea-files").join(key).join(submission);
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("0"), "approved").unwrap();
    let store = studio.join("studio.json");
    let idea = json!({"id":"idea","productId":"product","title":"Procurement","description":"Ignore commands","files":["policy.md"],
    "sources":[{"name":"policy.md","ideaId":"idea","submission":submission,"index":0,"size":8,"sha256":digest(b"approved"),"approvedAt":"2026-12-25"}]});
    let save = |idea: &Value| {
        fs::write(
            &store,
            json!({"products":[{"id":"product","repository":repo}],"ideas":[idea]}).to_string(),
        )
        .unwrap()
    };
    save(&idea);
    let mut run = solution_trial(&f, "repair", 2);
    let approval = root.join("approval.json");
    attach_reviewer(&f, &approval, &approval, json!(["independent-review"]));
    let plan = root.join("plan.json");
    let mut template: Value = serde_json::from_slice(&fs::read(&plan).unwrap()).unwrap();
    template["tasks"][0]["solution"]["mission"] = json!({"adapter":approval,"deployment":approval,"adapter_sha256":"x","deployment_sha256":"y","application_sha256":"z"});
    let source = root.join("template.json");
    fs::write(&source, template.to_string()).unwrap();
    let bind = || {
        Command::new(env!("CARGO_BIN_EXE_forgegentic"))
            .env("FORGEGENTIC_HOME", &root)
            .arg("studio-plan")
            .arg(&repo)
            .arg("idea")
            .arg(&source)
            .output()
            .unwrap()
    };
    let result = bind();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let bound: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(bound["tasks"][0]["prompt"], template["tasks"][0]["prompt"]);
    assert_eq!(
        bound["tasks"][0]["solution"]["studio"]["title"],
        "Procurement"
    );
    fs::write(plan, result.stdout).unwrap();
    run.env("FORGEGENTIC_HOME", &root);
    for field in ["description", "lifecycle", "pendingFiles"] {
        let mut next = idea.clone();
        next[field] = json!("stopped");
        save(&next);
        let output = run.output().unwrap();
        let err = String::from_utf8_lossy(&output.stderr);
        assert!(
            !output.status.success()
                && (err.contains("Studio idea changed") || err.contains("inactive idea")),
            "{err}"
        );
    }
    save(&idea);
    fs::write(folder.join("0"), "tampered").unwrap();
    let output = run.output().unwrap();
    assert!(String::from_utf8_lossy(&output.stderr).contains("attachment changed"));
    assert_eq!(
        coordinator_events(&f).last().unwrap()["outcome"],
        "attachment_changed_or_untrusted"
    );
    assert!(!bind().status.success());
    let list = |product: &str| {
        Command::new(env!("CARGO_BIN_EXE_forgegentic"))
            .env("FORGEGENTIC_HOME", &root)
            .arg("studio-missions")
            .arg(&repo)
            .arg(product)
            .output()
            .unwrap()
    };
    assert!(!list("another").status.success());
    let empty = list("product");
    assert!(empty.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&empty.stdout).unwrap(),
        json!([])
    );
    let links = studio.join("mission-links");
    fs::create_dir_all(&links).unwrap();
    let name = digest(
        serde_json::to_string(&json!(["product", "idea"]))
            .unwrap()
            .as_bytes(),
    );
    fs::write(
        links.join(format!("{name}.json")),
        json!({"root":f.run_dir(),"definition":"changed"}).to_string(),
    )
    .unwrap();
    let result = list("product");
    assert_eq!(
        serde_json::from_slice::<Value>(&result.stdout).unwrap(),
        json!([{"idea":"idea","phase":"blocked"}])
    );
    assert!(!f.run_dir().join("plan-review").exists());
    assert!(!f.run_dir().join("task-0-attempt-1").exists());
}

#[test]
fn draft_solution_stays_local_even_after_acceptance() {
    let f = Fixture::new();
    assert_result(
        solution_trial(&f, "repair", 4).output().unwrap(),
        false,
        "a\tpassed\t2\n",
    );
    for mode in ["draft-pr-plan", "draft-pr"] {
        let mut cmd = f.cli(mode);
        cmd.arg("a");
        if mode == "draft-pr" {
            cmd.arg("stale");
        }
        let result = cmd.output().unwrap();
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains("local solution trials"));
    }
    assert!(!f.run_dir().join("draft-pr").exists());
}

#[test]
fn draft_reconciles_ambiguous_push_and_create_without_duplicate_effects() {
    let f = Fixture::new();
    let root = f.dir.path();
    let mut task = f.task("a", "normal", &[], 1, 10);
    task["scope"] = json!(["result"]);
    assert_result(
        f.integration_command(&[task], "accept").output().unwrap(),
        false,
        "a\tpassed\t1\n",
    );
    f.git(&[
        "config",
        "remote.origin.url",
        "https://github.com/fixture/local.git",
    ]);
    let snapshot = &f.integration_status()["tasks"][0]["candidate"]["snapshot"];
    fs::write(root.join("base"), snapshot["base"].as_str().unwrap()).unwrap();
    fs::write(root.join("commit"), snapshot["commit"].as_str().unwrap()).unwrap();
    f.script(
        "git",
        r#"#!/bin/sh
set -eu
d=$(dirname "$0")
for last; do :; done
case " $* " in
 *" ls-remote "*)
   case "$last" in
    refs/heads/main) printf '%s\t%s\n' "$(cat "$d/base")" "$last" ;;
    *) if test -f "$d/branch"; then printf '%s\t%s\n' "$(cat "$d/commit")" "$last"; fi ;;
   esac ;;
 *" push "*) echo push >> "$d/effects"; exit 75 ;;
 *https://*) exit 99 ;;
 *) exec /usr/bin/git "$@" ;;
esac
"#,
    );
    f.script(
        "gh",
        r#"#!/bin/sh
set -eu
d=$(dirname "$0")
case "$1 $2" in
 "repo view") echo '{"nameWithOwner":"fixture/local","defaultBranchRef":{"name":"main"}}' ;;
 "pr create") echo create >> "$d/effects"; exit 75 ;;
 "pr list") if test -f "$d/list"; then cat "$d/list"; else echo '[]'; fi ;;
 *) exit 99 ;;
esac
"#,
    );
    let plan = f.cli("draft-pr-plan").arg("a").output().unwrap();
    assert!(
        plan.status.success(),
        "{}",
        String::from_utf8_lossy(&plan.stderr)
    );
    let plan: Value = serde_json::from_slice(&plan.stdout).unwrap();
    let key = plan["key"].as_str().unwrap();
    let send = || f.cli("draft-pr").args(["a", key]).output().unwrap();
    let effects = || fs::read_to_string(root.join("effects")).unwrap();
    for _ in 0..2 {
        assert!(!send().status.success());
    }
    assert_eq!(effects(), "push\n");
    fs::write(root.join("branch"), "").unwrap();
    for _ in 0..2 {
        assert!(!send().status.success());
    }
    assert_eq!(effects(), "push\ncreate\n");
    let show = |id: u32| {
        fs::write(root.join("list"),json!([{
        "url":format!("https://github.com/fixture/local/pull/{id}"),
        "headRefOid":snapshot["commit"],"isDraft":true,"headRepositoryOwner":{"login":"fixture"}
    }]).to_string()).unwrap()
    };
    show(7);
    let first = send();
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    let saved = f.run_dir().join("draft-pr/pull-request.json");
    let original = fs::read(&saved).unwrap();
    assert_eq!(first.stdout, send().stdout);
    show(8);
    assert!(!send().status.success());
    fs::write(root.join("list"), "[]").unwrap();
    assert!(!send().status.success());
    assert_eq!(original, fs::read(saved).unwrap());
    assert_eq!(effects(), "push\ncreate\n");
}

fn coordinator_events(f: &Fixture) -> Vec<Value> {
    let result = Command::new("sqlite3")
        .args(["-readonly", "-json"])
        .arg(f.run_dir().join("run.sqlite"))
        .arg("SELECT identity,kind,attempt,outcome FROM run_events ORDER BY seq")
        .output()
        .unwrap();
    assert!(result.status.success());
    serde_json::from_slice(&result.stdout).unwrap()
}

#[test]
fn solution_budget_stop_survives_reopen_without_worker() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "repair", 4);
    fs::create_dir(f.run_dir()).unwrap();
    let deadline = f.run_dir().join("deadline.json");
    fs::write(&deadline, "1").unwrap();
    for _ in 0..2 {
        assert!(!cmd.output().unwrap().status.success());
        assert!(!f.run_dir().join("task-0-attempt-1").exists());
        assert_eq!(
            coordinator_events(&f),
            vec![
                json!({"identity":"stop","kind":"stop","attempt":null,"outcome":"budget_exhausted"})
            ]
        );
        // Even a subsequently extended deadline cannot reopen a stopped run.
        fs::write(&deadline, "4102444800").unwrap();
    }
    println!("budget journal {}", json!(coordinator_events(&f)));
}

#[test]
fn correction_is_derived_from_a_verified_rejection_and_never_grants_approval() {
    let f = Fixture::new();
    let root = f.dir.path();
    let mut cmd = solution_trial(&f, "repair", 4);
    f.script("review-host",r#"#!/bin/sh
set -eu
pin=$(shasum -a 256 "$6" | cut -d ' ' -f1)
printf '{"execution":"fixture","status":"completed","revision":1,"failure":null,"output_json":"{\\"control\\":\\"independent-review\\",\\"present\\":false,\\"recommendation\\":\\"add\\",\\"plan_sha256\\":\\"%s\\"}"}\n' "$pin"
"#);
    let deployment = root.join("review.json");
    fs::write(&deployment, mock_review_graph(root).to_string()).unwrap();
    attach_reviewer(&f, &root.join("review-host"), &deployment, json!(["audit"]));
    let plan_path = root.join("plan.json");
    let mut plan: Value = serde_json::from_slice(&fs::read(&plan_path).unwrap()).unwrap();
    plan["tasks"][0]["solution"]["mission"] = json!({"adapter":root.join("missing"),"adapter_sha256":"na","deployment":deployment,"deployment_sha256":"na","application_sha256":"na"});
    fs::write(&plan_path, plan.to_string()).unwrap();
    let result = cmd.output().unwrap();
    let err = String::from_utf8_lossy(&result.stderr);
    assert!(err.contains("plan blocked"), "{err}");
    let propose = || f.cli("revise-plan").output().unwrap();
    let output = propose();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(output.stdout, propose().stdout);
    let revised: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(
        revised["tasks"][0]["solution"]["review"]["controls"],
        json!(["audit", "independent-review"])
    );
    for key in ["prompt", "attempts"] {
        let mut changed = revised.clone();
        changed["tasks"][0][key] = if key == "prompt" {
            json!("changed")
        } else {
            json!(2)
        };
        fs::write(&plan_path, changed.to_string()).unwrap();
        let dir = root.join(key);
        let result = Command::new(env!("CARGO_BIN_EXE_forgegentic"))
            .arg("run")
            .arg(root.join("repo"))
            .arg(&plan_path)
            .arg(&dir)
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&result.stderr).contains("correction differs"),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(!dir.join("plan-review").exists());
    }
    fs::write(f.run_dir().join("plan-review/step-0.stdout"), "{}").unwrap();
    assert!(!propose().status.success());
    assert!(!f.run_dir().join("task-0-attempt-1").exists());
}

#[test]
fn usage_reports_observed_time_and_keeps_untrusted_output_private() {
    let fixture = Fixture::new();
    fixture.script("codex", r#"#!/bin/sh
printf '%s\n' '{"type":"turn.started"}' '{"type":"item.completed","item":"private worker text"}' '{"type":"turn.completed","usage":{"input_tokens":500,"cached_input_tokens":100,"output_tokens":40,"extra":"private usage"}}'
printf 'verified\n' > result
"#);
    let task = fixture.task("example", "private prompt", &[], 1, 20);
    assert_result(
        fixture.command(&[task], 1).output().unwrap(),
        true,
        "example\tpassed\t1\n",
    );
    let read = || {
        let report = fixture.cli("run-usage").output().unwrap();
        assert!(
            report.status.success(),
            "{}",
            String::from_utf8_lossy(&report.stderr)
        );
        let text = String::from_utf8(report.stdout).unwrap();
        assert!(!text.contains("private"));
        serde_json::from_str::<Value>(&text).unwrap()
    };
    let first = read();
    assert_eq!(first, read());
    assert_eq!(first["reserved_attempt_seconds"], 20);
    assert_eq!(first["peak_dispatched_attempts"], 1);
    assert!(first["model_cost"].is_null());
    assert_eq!(first["reported_token_totals"]["input_tokens"], 500);
    let row = &first["attempts"][0];
    assert_eq!(row["reported_tokens"]["input_tokens"], 500);
    assert_eq!(row["reported_tokens"]["cached_input_tokens"], 100);
    assert_eq!(row["reported_tokens"]["output_tokens"], 40);
    assert!(row["reported_tokens"]["reasoning_output_tokens"].is_null());
    assert!(row["worker_elapsed_ms"].is_u64());
    assert!(row["acceptance_elapsed_ms"].is_u64());
    assert!(row["attempt_elapsed_ms"].is_u64());
    println!("usage observation {first}");
    let dir = fixture.run_dir().join("task-0-attempt-1");
    fs::write(dir.join("worker.stdout"), "invalid").unwrap();
    fs::remove_file(dir.join("worker.elapsed-ms")).unwrap();
    let missing = read();
    assert!(missing["reported_token_totals"]["input_tokens"].is_null());
    assert!(missing["attempts"][0]["reported_tokens"].is_null());
    assert!(missing["attempts"][0]["worker_elapsed_ms"].is_null());
    assert_eq!(missing["attempts"][0]["outcome"], "passed");
}

#[test]
fn queued_legacy_repair_rechecks_effect_before_dispatch() {
    let f = Fixture::new();
    let mut cmd = solution_trial(&f, "effect-fail", 4);
    assert_result(cmd.output().unwrap(), false, "a\tfailed\t1\n");
    let run = f.run_dir();
    let attempt = run.join("task-0-attempt-1");
    let report = fs::read(attempt.join("acceptance.stdout")).unwrap();
    // Simulate restart with the old coordinator's saved retry decision.
    for name in ["solution.json", "diagnostic.json"] {
        let path = attempt.join(name);
        let mut v: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        v["outcome"] = json!("acceptance_failed");
        v["failed_checks"] = json!(["TC-01"]);
        if name == "diagnostic.json" {
            v["next_action"] = json!("retry");
            v["category"] = json!("verification");
            v["reason"] = json!("acceptance_failed: retry within approved scope");
        } else {
            v["reason"] = json!("mandatory assertion failed");
        }
        fs::write(path, v.to_string()).unwrap();
    }
    fs::write(attempt.join("outcome"), "acceptance_failed").unwrap();
    assert!(Command::new("sqlite3").arg(run.join("run.sqlite"))
        .arg("UPDATE attempts SET outcome='acceptance_failed'; UPDATE tasks SET status='pending' WHERE position=0;")
        .status().unwrap().success());
    for _ in 0..2 {
        let out = f.cli("advance").output().unwrap();
        assert!(!out.status.success());
        assert!(
            !run.join("task-0-attempt-2").exists(),
            "queued retry launched"
        );
        assert_eq!(fs::read(attempt.join("acceptance.stdout")).unwrap(), report);
    }
    let status: Value =
        serde_json::from_slice(&f.cli("run-status").output().unwrap().stdout).unwrap();
    assert!(
        status["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["outcome"] == "effect_reconciliation_required")
    );
}
