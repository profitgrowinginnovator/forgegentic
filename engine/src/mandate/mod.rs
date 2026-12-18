#[derive(Debug)]
pub struct Budget {
    pub workers: u32,
    pub attempts: u32,
    pub attempt_seconds: u64,
    pub worker_seconds: u64,
}
#[derive(Debug)]
pub struct Request {
    pub repository: String,
    pub baseline: String,
    pub stable_sha256: String,
    pub spec_sha256: String,
    pub spec_revision: u64,
    pub package: String,
    pub destination: String,
    pub paths: Vec<String>,
    pub verifier_sha256: String,
    pub budget: Budget,
}
#[derive(Debug)]
pub struct Mandate {
    pub scope: Request,
    pub expires_at: u64,
    pub revoked: bool,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Missing,
    Revoked,
    Expired,
    Repository,
    Baseline,
    Specification,
    Package,
    Destination,
    Scope,
    Verifier,
    Budget,
}

fn matches_sha256(value: &str, approved: &str) -> bool {
    value.len() == 64
        && value == approved
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn canonical_path(path: &str) -> bool {
    !matches!(path.as_bytes(), [b'a'..=b'z' | b'A'..=b'Z', b':', ..])
        && !path.contains(['\\', '\0'])
        && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

fn local_branch(name: &str) -> bool {
    name.starts_with("refs/heads/")
        && !name.ends_with('.')
        && !name.contains("..")
        && !name.contains("@{")
        && !name
            .bytes()
            .any(|b| b <= b' ' || b == 127 || b"~^:?*[\\".contains(&b))
        && name
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.') && !part.ends_with(".lock"))
}

impl Budget {
    fn within(&self, limit: &Self) -> bool {
        (1..=limit.workers).contains(&self.workers)
            && (1..=limit.attempts).contains(&self.attempts)
            && (1..=limit.attempt_seconds).contains(&self.attempt_seconds)
            && (1..=limit.worker_seconds).contains(&self.worker_seconds)
    }
}

/// The caller authenticates the receipt, enforces protected paths and refs,
/// and supplies fresh revocation state and time at each admission point.
pub fn admit(mandate: Option<&Mandate>, request: &Request, now: u64) -> Result<(), Refusal> {
    let mandate = mandate.ok_or(Refusal::Missing)?;
    if mandate.revoked {
        return Err(Refusal::Revoked);
    }
    if now >= mandate.expires_at {
        return Err(Refusal::Expired);
    }

    let scope = &mandate.scope;
    if request.repository.trim().is_empty() || request.repository != scope.repository {
        return Err(Refusal::Repository);
    }
    if !matches_sha256(&request.baseline, &scope.baseline)
        || !matches_sha256(&request.stable_sha256, &scope.stable_sha256)
    {
        return Err(Refusal::Baseline);
    }
    if !matches_sha256(&request.spec_sha256, &scope.spec_sha256)
        || request.spec_revision != scope.spec_revision
    {
        return Err(Refusal::Specification);
    }
    if request.package.trim().is_empty() || request.package != scope.package {
        return Err(Refusal::Package);
    }
    if request.destination != scope.destination || !local_branch(&request.destination) {
        return Err(Refusal::Destination);
    }
    if request.paths.is_empty()
        || !scope
            .paths
            .iter()
            .chain(&request.paths)
            .all(|p| canonical_path(p))
    {
        return Err(Refusal::Scope);
    }
    let approved: std::collections::BTreeSet<_> = scope.paths.iter().collect();
    if !request.paths.iter().all(|p| approved.contains(p)) {
        return Err(Refusal::Scope);
    }
    if !matches_sha256(&request.verifier_sha256, &scope.verifier_sha256) {
        return Err(Refusal::Verifier);
    }
    if !request.budget.within(&scope.budget) {
        return Err(Refusal::Budget);
    }
    Ok(())
}
