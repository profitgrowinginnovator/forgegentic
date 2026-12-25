use super::*;
use sha2::{Digest, Sha256};
use std::os::unix::fs::MetadataExt;

#[derive(Serialize, Deserialize, PartialEq)]
pub(super) struct Authority {
    path: PathBuf,
    approved: String,
    plan_sha256: String,
    acceptance_sha256: Vec<String>,
    definition_sha256: String,
    device: u64,
    inode: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    repository: String,
    baseline: String,
    spec_sha256: String,
    branch: String,
    plan_sha256: String,
    verifier_sha256: String,
    expires_at: u64,
    max_workers: usize,
    max_attempts: u64,
    max_attempt_seconds: u64,
    max_worker_seconds: u64,
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn now() -> Result<u64> {
    Ok(std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_secs())
}

impl Authority {
    pub(super) fn limits(&self) -> Result<(u64, u64)> {
        let bytes = fs::read(&self.path)?;
        if hash(&bytes) != self.approved {
            return Err("receipt digest mismatch".into());
        }
        let receipt: Receipt = serde_json::from_slice(&bytes)?;
        Ok((receipt.max_worker_seconds, receipt.expires_at))
    }

    pub(super) fn new(path: &Path, approved: &OsString, bytes: &[u8]) -> Result<Self> {
        let metadata = fs::symlink_metadata(path)?;
        if !metadata.is_file() {
            return Err("expected regular receipt file".into());
        }
        let value: serde_json::Value = serde_json::from_slice(bytes)?;
        let plan: Plan = serde_json::from_slice(bytes)?;
        validate(&plan)?;
        let acceptance_sha256 = plan
            .tasks
            .iter()
            .map(|t| repair::digest(Path::new(&t.acceptance[0])))
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            acceptance_sha256,
            definition_sha256: hash(&serde_json::to_vec(&plan)?),
            path: path.canonicalize()?,
            approved: approved.to_str().ok_or("invalid digest")?.into(),
            plan_sha256: hash(&serde_json::to_vec(&value)?),
            device: metadata.dev(),
            inode: metadata.ino(),
        })
    }

    pub(super) fn check(
        &self,
        root: &Path,
        repo: &Path,
        plan: &Plan,
        baseline: &str,
    ) -> Result<()> {
        let policy = plan
            .integration
            .as_ref()
            .ok_or("missing integration policy")?;
        if self.path.canonicalize()? != self.path
            || self.path.starts_with(repo)
            || self.path.starts_with(root)
        {
            return Err("receipt must stay outside repository and run".into());
        }
        let mut file = File::open(&self.path)?;
        let metadata = file.metadata()?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        if metadata.dev() != self.device
            || metadata.ino() != self.inode
            || hash(&bytes) != self.approved
        {
            return Err("receipt replaced or digest mismatch".into());
        }
        let receipt: Receipt = serde_json::from_slice(&bytes)?;
        if self.definition_sha256 != hash(&serde_json::to_vec(plan)?)
            || receipt.repository != repo.to_str().ok_or("invalid repository")?
            || baseline.len() != 64
            || receipt.baseline != baseline
            || receipt.branch != "redesign/next"
            || policy.branch != receipt.branch
            || receipt.plan_sha256 != self.plan_sha256
            || plan.parallelism > receipt.max_workers
            || plan.tasks.iter().any(|t| {
                u64::from(t.attempts) > receipt.max_attempts
                    || t.timeout_secs > receipt.max_attempt_seconds
                    || t.scope
                        .iter()
                        .any(|p| p == "./" || integration::protected_project_path(p))
            })
            || plan
                .tasks
                .iter()
                .map(|t| t.timeout_secs * u64::from(t.attempts))
                .sum::<u64>()
                > receipt.max_worker_seconds
        {
            return Err("mandate identity, scope or budget mismatch".into());
        }
        for command in plan
            .tasks
            .iter()
            .map(|t| &t.acceptance)
            .chain([&policy.verify])
        {
            let path = Path::new(&command[0]).canonicalize()?;
            if path.starts_with(repo) || path.starts_with(root) || !path.is_file() {
                return Err("policy: expected external verifier".into());
            }
        }
        if self.acceptance_sha256.len() != plan.tasks.len() {
            return Err("missing verifier pins".into());
        }
        for (task, pin) in plan.tasks.iter().zip(&self.acceptance_sha256) {
            if repair::digest(Path::new(&task.acceptance[0]))? != *pin {
                return Err("policy: acceptance verifier changed".into());
            }
        }
        let spec = format!("{baseline}:design/specification/forgegentic");
        if git(integration::git_at(repo).args(["cat-file", "-t", &spec]))? != "tree"
            || git(integration::git_at(repo).args(["rev-parse", "--verify", &spec]))?
                != receipt.spec_sha256
        {
            return Err("specification: frozen tree mismatch".into());
        }
        if repair::digest(Path::new(&policy.verify[0]))? != receipt.verifier_sha256 {
            return Err("policy: verifier mismatch".into());
        }
        let reference = "refs/heads/redesign/next";
        integration::assert_unchecked(repo, reference)?;
        if integration::git_at(repo)
            .args(["symbolic-ref", "-q", reference])
            .output()?
            .status
            .code()
            != Some(1)
        {
            return Err("expected direct local branch".into());
        }
        let mut marker = self.path.as_os_str().to_owned();
        marker.push(".revoked");
        if !matches!(fs::symlink_metadata(marker),Err(e) if e.kind()==io::ErrorKind::NotFound)
            || now()? >= receipt.expires_at
        {
            return Err("mandate revoked or expired".into());
        }
        Ok(())
    }
}

impl Run {
    pub(super) fn check(&self, root: &Path) -> Result<()> {
        if let Some(gate) = self.plan.tasks.first().and_then(|t| t.solution.as_ref()) {
            gate.check(self, root)?;
        }
        if let Some(a) = &self.authority {
            a.check(root, &self.repo, &self.plan, &self.baseline)?;
        }
        Ok(())
    }
}

impl Store {
    pub(super) fn expected(&self) -> Result<String> {
        let id = self.sql("SELECT head FROM authorized_head")?;
        let id = id.trim();
        if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("invalid authorized head".into());
        }
        Ok(id.into())
    }

    pub(super) fn integrated(&self, position: usize, commit: &str, automatic: bool) -> Result<()> {
        if !automatic {
            return self.set_status(position, "integrated");
        }
        if commit.len() != 64 || !commit.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("invalid publication".into());
        }
        self.sql(&format!("BEGIN; UPDATE authorized_head SET head='{commit}'; UPDATE tasks SET status='integrated' WHERE position={position}; COMMIT;"))?;
        Ok(())
    }
}
