mod release_preflight;
use crate::orchestrator::{Integration, ProcessResult, Result, git, run_process};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    os::fd::AsRawFd,
    path::{Component, Path},
    process::{Command, Stdio},
    time::Instant,
};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(crate) struct Snapshot {
    pub base: String,
    pub commit: String,
    pub tree: String,
    pub files: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(crate) struct Candidate {
    pub task: String,
    pub attempt: u32,
    pub snapshot: Snapshot,
    pub acceptance: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(crate) struct Binding {
    pub candidate: Candidate,
    pub repository: String,
    pub branch: String,
    pub expected: String,
    pub scope: Vec<String>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Decision {
    pub binding: Binding,
    pub action: String,
    pub feedback: String,
    pub recorded_unix_seconds: u64,
}

#[derive(Deserialize, Serialize)]
struct Publication {
    binding: Binding,
    commit: String,
    verification: String,
}

pub(crate) fn read<T: DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn save(path: &Path, value: &impl Serialize) -> Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = File::create(&temporary)?;
    serde_json::to_writer(&mut file, value)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    fs::rename(temporary, path)?;
    File::open(path.parent().ok_or("record has no parent directory")?)?.sync_all()?;
    Ok(())
}

pub(crate) fn git_at(path: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
        ])
        .arg("-C")
        .arg(path);
    command
}

pub(crate) fn valid_scope(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\n', '\r', '\0'])
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(name) if name != ".git"))
        && !path
            .split('/')
            .any(|part| part == "." || part == ".." || part == ".git")
}

fn changed(repo: &Path, base: &str, commit: &str) -> Result<Vec<String>> {
    Ok(git(git_at(repo).args([
        "diff",
        "--name-only",
        "--no-renames",
        "-z",
        base,
        commit,
        "--",
    ]))?
    .split_terminator('\0')
    .map(str::to_owned)
    .collect())
}

fn workflow_file(path: &str) -> bool {
    let Some(name) = path.strip_prefix(".github/workflows/") else {
        return false;
    };
    let Some(stem) = name
        .strip_suffix(".yml")
        .or_else(|| name.strip_suffix(".yaml"))
    else {
        return false;
    };
    name.len() <= 200
        && stem
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn ensure_scope(files: &[String], scope: &[String]) -> Result<()> {
    let whole_project = scope.iter().any(|allowed| allowed == "./");
    if files.is_empty()
        || files.iter().any(|file| {
            !valid_scope(file)
                || if whole_project {
                    protected_project_path(file) && !(workflow_file(file) && scope.contains(file))
                } else {
                    !scope.iter().any(|allowed| {
                        file == allowed || allowed.ends_with('/') && file.starts_with(allowed)
                    })
                }
        })
    {
        return Err("candidate contains no changes or changes outside its approved scope".into());
    }
    Ok(())
}

pub(crate) fn protected_project_path(path: &str) -> bool {
    path.split('/').any(|part| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            ".git"
                | ".github"
                | ".codex"
                | ".agents"
                | ".gitmodules"
                | ".gitattributes"
                | "agents.md"
                | "agents.override.md"
        )
    })
}

fn commit(repo: &Path, tree: &str, parents: &[&str], message: &str) -> Result<String> {
    let mut cmd = git_at(repo);
    cmd.args([
        "-c",
        "user.name=Forgegentic",
        "-c",
        "user.email=forgegentic@localhost",
        "commit-tree",
        tree,
    ]);
    for parent in parents {
        cmd.args(["-p", parent]);
    }
    git(cmd.args(["-m", message]))
}

// Reuse only the exact single-parent commit against the still-current base.
pub(crate) fn restore_snapshot(
    repo: &Path,
    base: &str,
    scope: &[String],
    saved: &Snapshot,
) -> Result<Snapshot> {
    ensure_clean(repo, base)?;
    if saved.base != base
        || saved.commit.len() != base.len()
        || !saved.commit.bytes().all(|c| c.is_ascii_hexdigit())
        || git(git_at(repo).args(["show", "-s", "--format=%P", &saved.commit]))? != base
        || git(git_at(repo).args(["rev-parse", &format!("{}^{{tree}}", saved.commit)]))?
            != saved.tree
        || changed(repo, base, &saved.commit)? != saved.files
    {
        return Err("saved candidate or baseline changed".into());
    }
    ensure_scope(&saved.files, scope)?;
    git(git_at(repo).args(["checkout", "--detach", &saved.commit]))?;
    ensure_clean(repo, &saved.commit)?;
    Ok(saved.clone())
}

pub(crate) fn freeze(tree: &Path, base: &str, scope: &[String], task: &str) -> Result<Snapshot> {
    if git(git_at(tree).args(["rev-parse", "HEAD"]))? != base
        || git_at(tree)
            .args(["symbolic-ref", "-q", "HEAD"])
            .output()?
            .status
            .success()
    {
        return Err("worker changed the candidate baseline".into());
    }
    git(git_at(tree).args(["add", "-A", "--", "."]))?;
    let hash = git(git_at(tree).args(["write-tree"]))?;
    let files = changed(tree, base, &hash)?;
    if files.is_empty() {
        return Err("candidate produced no changes".into());
    }
    ensure_scope(&files, scope)?;
    release_preflight::check(tree, &hash, &files)?;
    let id = commit(
        tree,
        &hash,
        &[base],
        &format!("Forgegentic candidate: {task}"),
    )?;
    git(git_at(tree).args(["reset", "--mixed", &id]))?;
    Ok(Snapshot {
        base: base.into(),
        commit: id,
        tree: hash,
        files,
    })
}

pub(crate) fn ensure_clean(repo: &Path, commit: &str) -> Result<()> {
    if git(git_at(repo).args(["rev-parse", "HEAD"]))? != commit
        || !git(git_at(repo).args(["status", "--porcelain=v1", "--untracked-files=all"]))?
            .is_empty()
    {
        return Err("checkout changed since the verified snapshot".into());
    }
    Ok(())
}

pub(crate) fn digest(bytes: &[u8]) -> Result<String> {
    let mut child = Command::new("shasum")
        .args(["-a", "256"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .ok_or("missing SHA-256 input")?
        .write_all(bytes)?;
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err("SHA-256 failed".into());
    }
    Ok(String::from_utf8(output.stdout)?
        .split_whitespace()
        .next()
        .ok_or("missing digest")?
        .into())
}

fn log_digest(dir: &Path, name: &str) -> Result<String> {
    let mut components = Vec::new();
    for extension in ["stdout", "stderr"] {
        components.push(digest(&fs::read(dir.join(format!("{name}.{extension}")))?)?);
    }
    digest(&serde_json::to_vec(&components)?)
}

pub(crate) fn attest(dir: &Path, task: &str, attempt: u32, snapshot: Snapshot) -> Result<()> {
    ensure_clean(&dir.join("tree"), &snapshot.commit)?;
    save(
        &dir.join("candidate.json"),
        &Candidate {
            task: task.into(),
            attempt,
            snapshot,
            acceptance: log_digest(dir, "acceptance")?,
        },
    )
}

pub(crate) fn verify_candidate(dir: &Path, candidate: &Candidate, scope: &[String]) -> Result<()> {
    let repo = dir.join("tree");
    let snapshot = &candidate.snapshot;
    ensure_clean(&repo, &snapshot.commit)?;
    if git(git_at(&repo).args(["rev-parse", "HEAD^{tree}"]))? != snapshot.tree
        || git(git_at(&repo).args(["show", "-s", "--format=%P", "HEAD"]))? != snapshot.base
        || changed(&repo, &snapshot.base, &snapshot.commit)? != snapshot.files
        || log_digest(dir, "acceptance")? != candidate.acceptance
    {
        return Err("candidate content or evidence changed".into());
    }
    ensure_scope(&snapshot.files, scope)
}

pub(crate) fn head(repo: &Path, policy: &Integration) -> Result<String> {
    git(git_at(repo).args([
        "rev-parse",
        "--verify",
        &format!("refs/heads/{}^{{commit}}", policy.branch),
    ]))
}

pub(crate) fn binding(
    repo: &Path,
    policy: &Integration,
    candidate: Candidate,
    scope: &[String],
) -> Result<Binding> {
    Ok(Binding {
        candidate,
        repository: repo
            .to_str()
            .ok_or("destination path must be UTF-8")?
            .into(),
        branch: policy.branch.clone(),
        expected: head(repo, policy)?,
        scope: scope.to_vec(),
    })
}

pub(crate) fn key(binding: &Binding) -> Result<String> {
    digest(&serde_json::to_vec(binding)?)
}

pub(crate) fn assert_unchecked(repo: &Path, reference: &str) -> Result<()> {
    let listing = git(git_at(repo).args(["worktree", "list", "--porcelain"]))?;
    if listing
        .lines()
        .any(|line| line.strip_prefix("branch ") == Some(reference))
    {
        return Err("integration branch is checked out; use a dedicated unchecked branch".into());
    }
    Ok(())
}

pub(crate) fn fetch_destination(repo: &Path, mirror: &Path, expected: &str) -> Result<()> {
    git(git_at(mirror)
        .args(["fetch", "--no-tags", "--no-write-fetch-head"])
        .arg(repo)
        .arg(expected))?;
    Ok(())
}

pub(crate) fn publish(
    authorize: impl Fn() -> Result<()>,
    repo: &Path,
    root: &Path,
    dir: &Path,
    binding: &Binding,
    policy: &Integration,
    deadline: Instant,
) -> Result<String> {
    let common =
        git(git_at(repo).args(["rev-parse", "--path-format=absolute", "--git-common-dir"]))?;
    // Older installed schedulers must contend on the same publication lock.
    let locks = Path::new(&common).join("forgentic-locks");
    fs::create_dir_all(&locks)?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(locks.join(digest(policy.branch.as_bytes())?))?;
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err("integration destination is currently locked".into());
    }
    authorize()?;
    let mirror = root.join("repo.git");
    let reference = format!("refs/heads/{}", policy.branch);
    let journal = dir.join(format!("publication-{}.json", key(binding)?));
    let publication = match read::<Publication>(&journal)? {
        Some(saved) => {
            if saved.binding != *binding {
                return Err("publication journal does not match approval".into());
            }
            saved
        }
        None => {
            if head(repo, policy)? != binding.expected {
                return Err("destination advanced; renew integration approval".into());
            }
            fetch_destination(repo, &mirror, &binding.expected)?;
            let tree = git(git_at(&mirror).args([
                "merge-tree",
                "--write-tree",
                &binding.expected,
                &binding.candidate.snapshot.commit,
            ]))
            .map_err(|error| format!("conflict or merge failure: {error}"))?;
            ensure_scope(&changed(&mirror, &binding.expected, &tree)?, &binding.scope)?;
            let id = commit(
                &mirror,
                &tree,
                &[&binding.expected, &binding.candidate.snapshot.commit],
                &format!("Integrate {}", binding.candidate.task),
            )?;
            let check = dir.join("integration-check");
            let checkout = check.join("tree");
            fs::create_dir_all(&check)?;
            if checkout.exists() {
                git(git_at(&mirror)
                    .args(["worktree", "remove", "--force"])
                    .arg(&checkout))?;
            }
            git(git_at(&mirror)
                .args(["worktree", "add", "--detach"])
                .arg(&checkout)
                .arg(&id))?;
            authorize()?;
            let args = &policy.verify;
            if !matches!(
                run_process(
                    Command::new(&args[0]).args(&args[1..]),
                    &check,
                    "verification",
                    deadline
                )?,
                ProcessResult::Passed
            ) {
                return Err("post-integration verification failed or timed out".into());
            }
            ensure_clean(&checkout, &id)?;
            let prepared = Publication {
                binding: binding.clone(),
                commit: id,
                verification: log_digest(&check, "verification")?,
            };
            save(&journal, &prepared)?;
            prepared
        }
    };
    let current = head(repo, policy)?;
    if current == publication.commit {
        return Ok(publication.commit);
    }
    if current != binding.expected {
        return Err("destination advanced; renew integration approval".into());
    }
    verify_candidate(dir, &binding.candidate, &binding.scope)?;
    if log_digest(&dir.join("integration-check"), "verification")? != publication.verification {
        return Err("post-integration evidence changed".into());
    }
    assert_unchecked(repo, &reference)?;
    git(git_at(repo)
        .args(["fetch", "--no-tags", "--no-write-fetch-head"])
        .arg(&mirror)
        .arg(&publication.commit))?;
    assert_unchecked(repo, &reference)?;
    authorize()?;
    git(git_at(repo).args([
        "update-ref",
        "--no-deref",
        &reference,
        &publication.commit,
        &binding.expected,
    ]))?;
    Ok(publication.commit)
}

pub(crate) fn recover(repo: &Path, dir: &Path, policy: &Integration) -> Result<Option<String>> {
    let current = head(repo, policy)?;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry
            .file_name()
            .to_string_lossy()
            .starts_with("publication-")
            || entry.path().extension().and_then(|part| part.to_str()) != Some("json")
        {
            continue;
        }
        if let Some(saved) = read::<Publication>(&entry.path())?
            && saved.commit == current
        {
            return Ok(Some(saved.commit));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod starter_scope_tests {
    use super::ensure_scope;

    #[test]
    fn workflow_access_requires_an_exact_yaml_path() {
        let path = ".github/workflows/release.yml".to_owned();
        let scope = ["./".to_owned(), path.clone()];
        assert!(ensure_scope(&[path, "src/lib.rs".to_owned()], &scope).is_ok());
        assert!(ensure_scope(&[".github/workflows/check.yml".to_owned()], &scope).is_err());
        for invalid in [
            ".github/workflows/",
            ".github/settings.yml",
            ".github/workflows/a/secret.yml",
            ".github/workflows/AGENTS.md",
            ".github/workflows/x.sh",
        ] {
            let allowed = ["./".to_owned(), invalid.to_owned()];
            assert!(ensure_scope(&[invalid.to_owned()], &allowed).is_err());
        }
    }

    #[test]
    fn whole_project_scope_excludes_protected_configuration() {
        let scope = ["./".to_owned()];
        assert!(ensure_scope(&["src/main.rs".to_owned()], &scope).is_ok());
        for path in [
            ".github/workflows/release.yml",
            "src/.codex/config.toml",
            "docs/AGENTS.override.md",
        ] {
            assert!(ensure_scope(&[path.to_owned()], &scope).is_err());
        }
    }
}
