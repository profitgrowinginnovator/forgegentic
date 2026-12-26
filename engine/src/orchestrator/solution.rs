//! Candidate-level evidence checks for an explicitly pinned solution plan.
//! A valid report still requires the normal integration and publication decisions.
use super::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Solution {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) review: Option<review::Review>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) mission: Option<mission::Mission>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) studio: Option<studio::Idea>,
    approval: PathBuf,
    pub(super) approval_sha256: String,
    contract: PathBuf,
    pub(super) contract_sha256: String,
    acceptance: PathBuf,
    pub(super) acceptance_sha256: String,
    verifier_sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContractDecision {
    contract_sha256: String,
    decision: String,
    role: String,
    release_authorized: bool,
    source: String,
    scope: String,
    date: String,
    quote: String,
}

#[derive(Deserialize)]
struct Criteria {
    schema: String,
    cases: Vec<Case>,
}
#[derive(Deserialize)]
struct Case {
    id: String,
    mandatory: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    contract_sha256: String,
    acceptance_sha256: String,
    commit: String,
    attempt: u32,
    cases: Vec<Finding>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Finding {
    id: String,
    status: Status,
    observed: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum Status {
    Pass,
    Fail,
    Blocked,
    Skipped,
}

pub(super) fn external(path: &Path, repo: &Path, root: &Path) -> Result<()> {
    let resolved = path.canonicalize()?;
    if !path.is_absolute()
        || !path.symlink_metadata()?.is_file()
        || resolved.starts_with(repo)
        || resolved.starts_with(root)
    {
        return Err("solution inputs and verifier must be external regular files".into());
    }
    Ok(())
}

// A path outside the checkout can still share a writable inode with it.
// Apply this only to protected solution inputs, not runtime databases.
fn protected_input(path: &Path, repo: &Path, root: &Path) -> Result<()> {
    use std::os::unix::fs::MetadataExt;
    external(path, repo, root)?;
    if path.symlink_metadata()?.nlink() != 1 {
        return Err("protected solution input has multiple links".into());
    }
    Ok(())
}

pub(super) fn read(path: &Path) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    File::open(path)?.take(1_048_577).read_to_end(&mut data)?;
    if data.is_empty() || data.len() > 1_048_576 {
        return Err("missing or oversized solution data".into());
    }
    Ok(data)
}

impl Solution {
    fn required(&self) -> Result<BTreeSet<String>> {
        let bytes = read(&self.acceptance)?;
        if format!("{:x}", Sha256::digest(&bytes)) != self.acceptance_sha256 {
            return Err("acceptance digest changed".into());
        }
        let criteria: Criteria = serde_json::from_slice(&bytes)?;
        let mut all = BTreeSet::new();
        let mut required = BTreeSet::new();
        for case in criteria.cases {
            if !forgegentic::valid_id(&case.id)
                || case.id.len() > 80
                || !all.insert(case.id.clone())
            {
                return Err("invalid or duplicate acceptance ID".into());
            }
            if case.mandatory {
                required.insert(case.id);
            }
        }
        if criteria.schema != "gentics.acceptance.v1" || required.is_empty() {
            return Err("expected gentics.acceptance.v1 with mandatory cases".into());
        }
        Ok(required)
    }

    pub(super) fn check(&self, run: &Run, root: &Path) -> Result<()> {
        if let Some(idea) = &self.studio {
            if self.mission.is_none() {
                return Err("Studio requires the mission approval gate".into());
            }
            idea.check(&run.repo, root)?;
        }
        if self.review.is_none() && profile::enrolled(&run.repo)? {
            return Err("enrolled checkout requires the approved extension profile".into());
        }
        if self.mission.is_some() && self.review.is_none() {
            return Err("mission requires plan review".into());
        }
        protected_input(&self.approval, &run.repo, root)?;
        let mut marker = self.approval.as_os_str().to_owned();
        marker.push(".revoked");
        if !matches!(fs::symlink_metadata(marker), Err(e) if e.kind()==io::ErrorKind::NotFound) {
            return Err("contract approval revoked or inaccessible".into());
        }
        let bytes = read(&self.approval)?;
        if format!("{:x}", Sha256::digest(&bytes)) != self.approval_sha256 {
            return Err("contract decision changed".into());
        }
        let decision: ContractDecision = serde_json::from_slice(&bytes)?;
        if decision.role != "owner" {
            return Err("exact owner contract approval required (wrong role)".into());
        }
        if decision.decision != "APPROVED" {
            return Err("exact owner contract approval required (not approved)".into());
        }
        if decision.contract_sha256 != self.contract_sha256 {
            return Err("exact owner contract approval required (stale contract)".into());
        }
        if decision.release_authorized {
            return Err("exact owner contract approval required (release outside scope)".into());
        }
        if [
            decision.source,
            decision.scope,
            decision.date,
            decision.quote,
        ]
        .iter()
        .any(|s| s.trim().is_empty())
        {
            return Err("exact owner contract approval required".into());
        }
        if let Some(review) = &self.review {
            review.validate(run, root)?;
        }
        let verifier = Path::new(&run.plan.tasks[0].acceptance[0]);
        for path in [self.contract.as_path(), self.acceptance.as_path(), verifier] {
            protected_input(path, &run.repo, root)?;
        }
        if self.contract.metadata()?.len() == 0
            || repair::digest(&self.contract)? != self.contract_sha256
            || repair::digest(verifier)? != self.verifier_sha256
        {
            return Err("solution contract or verifier digest mismatch".into());
        }
        self.required()?;
        Ok(())
    }

    pub(super) fn configure(&self, command: &mut Command, commit: &str, attempt: u32) {
        command
            .env("FORGEGENTIC_CONTRACT", &self.contract)
            .env("FORGEGENTIC_ACCEPTANCE", &self.acceptance)
            .env("FORGEGENTIC_COMMIT", commit)
            .env("FORGEGENTIC_ATTEMPT", attempt.to_string());
    }

    fn evaluate(&self, dir: &Path, commit: &str, attempt: u32) -> Result<Vec<String>> {
        let mut required = self.required()?;
        let report: Report = serde_json::from_slice(&read(&dir.join("acceptance.stdout"))?)?;
        if report.contract_sha256 != self.contract_sha256
            || report.acceptance_sha256 != self.acceptance_sha256
            || report.commit != commit
            || report.attempt != attempt
        {
            return Err("report does not match the contract, criteria, commit and attempt".into());
        }
        let mut failures = Vec::new();
        for finding in report.cases {
            if !required.remove(&finding.id) || finding.observed.trim().is_empty() {
                return Err("duplicate, unexpected or unsupported result".into());
            }
            // Legacy procurement reports embed the Fastgentic receipt in
            // observed. An unresolved effect overrides even a PASS label.
            // Never include provider data or execution IDs in the diagnosis.
            if let Ok(observed) = serde_json::from_str::<serde_json::Value>(&finding.observed) {
                let receipt = &observed["receipt"];
                if receipt["failure"] == "unknown-effect"
                    || receipt["subscription"] == "effects"
                    || observed["reason"] == "effect reconciliation required"
                {
                    return Err("effect reconciliation required".into());
                }
            }
            match finding.status {
                Status::Pass => (),
                Status::Fail => failures.push(finding.id),
                Status::Blocked | Status::Skipped => {
                    return Err(format!("mandatory case {} unresolved", finding.id).into());
                }
            }
        }
        if !required.is_empty() {
            return Err(format!("missing mandatory cases: {required:?}").into());
        }
        failures.sort();
        Ok(failures)
    }

    fn evidence(
        &self,
        dir: &Path,
        commit: &str,
        attempt: u32,
        (outcome, failed, reason): (&str, &[String], &str),
    ) -> Result<serde_json::Value> {
        Ok(json!({
            "commit":commit,"attempt":attempt,"contract_sha256":self.contract_sha256,"approval_sha256":self.approval_sha256,
            "acceptance_sha256":self.acceptance_sha256,"verifier_sha256":self.verifier_sha256,
            "report_sha256":repair::digest(&dir.join("acceptance.stdout"))?,
            "outcome":outcome,"failed_checks":failed,"reason":reason
        }))
    }
    pub(super) fn verify_retry(&self, dir: &Path, attempt: u32) -> Result<()> {
        let snapshot: integration::Snapshot =
            integration::read(&dir.join("snapshot.json"))?.ok_or("missing repair snapshot")?;
        let failed = self.evaluate(dir, &snapshot.commit, attempt)?;
        let expected = self.evidence(
            dir,
            &snapshot.commit,
            attempt,
            ("acceptance_failed", &failed, "mandatory assertion failed"),
        )?;
        let saved: serde_json::Value =
            integration::read(&dir.join("solution.json"))?.ok_or("missing repair evidence")?;
        let diagnostic: serde_json::Value =
            integration::read(&dir.join("diagnostic.json"))?.ok_or("missing repair diagnostic")?;
        if failed.is_empty()
            || saved != expected
            || diagnostic["next_action"] != "retry"
            || diagnostic["attempt"] != attempt
            || diagnostic["category"] != "verification"
            || diagnostic["outcome"] != "acceptance_failed"
            || diagnostic["failed_checks"] != expected["failed_checks"]
            || diagnostic["log_sha256"]["stdout"] != expected["report_sha256"]
            || diagnostic["candidate"] != json!(snapshot)
        {
            return Err("queued repair evidence changed".into());
        }
        Ok(())
    }

    pub(super) fn verify_pass(&self, dir: &Path, commit: &str, attempt: u32) -> Result<()> {
        let actual: serde_json::Value = serde_json::from_slice(&read(&dir.join("solution.json"))?)?;
        if !self.evaluate(dir, commit, attempt)?.is_empty()
            || actual != self.evidence(dir, commit, attempt, ("passed", &[], ""))?
        {
            return Err("solution evidence no longer matches the passing candidate".into());
        }
        Ok(())
    }

    pub(super) fn assess(
        &self,
        dir: &Path,
        commit: &str,
        attempt: u32,
        success: bool,
    ) -> Result<&'static str> {
        let (outcome, failed, reason) = match self.evaluate(dir, commit, attempt) {
            Ok(ids) if !ids.is_empty() && success => (
                "acceptance_failed",
                ids,
                "mandatory assertion failed".to_string(),
            ),
            Ok(ids) if success => ("passed", ids, String::new()),
            Ok(_) => ("evidence_blocked", vec![], "verifier process failed".into()),
            Err(e) => ("evidence_blocked", vec![], e.to_string()),
        };
        let evidence = self.evidence(dir, commit, attempt, (outcome, &failed, &reason))?;
        integration::save(&dir.join("solution.json"), &evidence)?;
        Ok(outcome)
    }
}

#[test]
fn incomplete_or_ambiguous_evidence_never_triggers_repair_or_pass() -> Result<()> {
    let root = tempfile::tempdir()?;
    let dir = root.path();
    let acceptance = dir.join("criteria");
    fs::write(
        &acceptance,
        serde_json::to_vec(&json!({
            "schema":"gentics.acceptance.v1",
            "cases":[{"id":"A","mandatory":true},{"id":"B","mandatory":true}]
        }))?,
    )?;
    let gate = Solution {
        review: None,
        mission: None,
        studio: None,
        approval: dir.join("approval"),
        approval_sha256: "c".repeat(64),
        acceptance_sha256: repair::digest(&acceptance)?,
        acceptance,
        contract: dir.join("contract"),
        contract_sha256: "a".repeat(64),
        verifier_sha256: "b".repeat(64),
    };
    let a = json!({"id":"A","status":"FAIL","observed":"wrong value"});
    let b = json!({"id":"B","status":"PASS","observed":"right value"});
    let report = json!({"contract_sha256":gate.contract_sha256,"acceptance_sha256":gate.acceptance_sha256,
        "commit":"candidate","attempt":1,"cases":[a,b]});
    let write = |value: &serde_json::Value| -> Result<()> {
        fs::write(dir.join("acceptance.stdout"), serde_json::to_vec(value)?)?;
        Ok(())
    };
    write(&report)?;
    assert_eq!(gate.assess(dir, "candidate", 1, false)?, "evidence_blocked");
    assert_eq!(gate.assess(dir, "candidate", 2, true)?, "evidence_blocked");
    for cases in [json!([a]), json!([a, a]), json!([a, b, b]), json!([])] {
        let mut invalid = report.clone();
        invalid["cases"] = cases;
        write(&invalid)?;
        assert_eq!(gate.assess(dir, "candidate", 1, true)?, "evidence_blocked");
    }
    for (field, value) in [
        ("status", "BLOCKED"),
        ("status", "SKIPPED"),
        ("status", "UNKNOWN"),
        ("observed", " "),
        ("id", "C"),
    ] {
        let mut invalid = report.clone();
        invalid["cases"][1][field] = json!(value);
        write(&invalid)?;
        assert_eq!(gate.assess(dir, "candidate", 1, true)?, "evidence_blocked");
    }
    for marker in [
        json!({"failure":"unknown-effect"}),
        json!({"subscription":"effects"}),
    ] {
        for label in ["PASS", "FAIL"] {
            let mut effect = report.clone();
            effect["cases"][1]["status"] = json!(label);
            effect["cases"][1]["observed"] = json!(json!({"receipt":marker}).to_string());
            write(&effect)?;
            assert_eq!(gate.assess(dir, "candidate", 1, true)?, "evidence_blocked");
            assert!(gate.verify_pass(dir, "candidate", 1).is_err());
        }
    }
    for label in ["PASS", "FAIL", "BLOCKED", "SKIPPED"] {
        let mut effect = report.clone();
        effect["cases"][0]["status"] = json!("PASS");
        effect["cases"][1]["status"] = json!(label);
        effect["cases"][1]["observed"] = json!(
            json!({
                "reason":"effect reconciliation required","execution":"fixture","revision":8
            })
            .to_string()
        );
        write(&effect)?;
        assert_eq!(gate.assess(dir, "candidate", 1, true)?, "evidence_blocked");
        assert!(gate.verify_pass(dir, "candidate", 1).is_err());
    }
    let mut ordinary = report.clone();
    ordinary["cases"][1]["observed"] =
        json!(json!({"receipt":{"subscription":"review"},"note":"unknown-effect"}).to_string());
    write(&ordinary)?;
    assert_eq!(gate.assess(dir, "candidate", 1, true)?, "acceptance_failed");
    for field in ["contract_sha256", "acceptance_sha256", "commit"] {
        let mut invalid = report.clone();
        invalid[field] = json!("stale");
        write(&invalid)?;
        assert_eq!(gate.assess(dir, "candidate", 1, true)?, "evidence_blocked");
    }
    Ok(())
}
