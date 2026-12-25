use super::{ProcessResult, Result, Store, attempt_dir, load_run, lock_run, run_process_at};
use crate::integration::{self, Candidate};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    name_with_owner: String,
    default_branch_ref: DefaultBranch,
}

#[derive(Deserialize)]
struct DefaultBranch {
    name: String,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct PullRequest {
    url: String,
    head_ref_oid: String,
    is_draft: bool,
}

#[derive(Serialize)]
struct Proposal<'a> {
    repository: &'a str,
    base: &'a str,
    head: &'a str,
    candidate: &'a Candidate,
}

fn execute(cmd: &mut Command, dir: &Path, operation: &str) -> Result<String> {
    cmd.env("GH_HOST", "github.com")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    if !matches!(
        run_process_at(
            cmd,
            dir,
            dir,
            operation,
            Instant::now() + Duration::from_secs(45)
        )?,
        ProcessResult::Passed
    ) {
        return Err(format!("GitHub draft PR operation failed: {operation}").into());
    }
    Ok(fs::read_to_string(dir.join(format!("{operation}.stdout")))?
        .trim()
        .into())
}

fn remote_git(mirror: &Path) -> Command {
    let mut cmd = integration::git_at(mirror);
    for key in std::env::vars_os().map(|(name, _)| name) {
        if key.to_string_lossy().starts_with("GIT_") {
            cmd.env_remove(key);
        }
    }
    cmd.env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args([
            "-c",
            "credential.helper=",
            "-c",
            "credential.helper=!gh auth git-credential",
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
        ]);
    cmd
}

fn remote_ref(mirror: &Path, url: &str, name: &str, dir: &Path) -> Result<Option<String>> {
    let output = execute(
        remote_git(mirror).args(["ls-remote", "--refs", "--", url, name]),
        dir,
        "remote-ref",
    )?;
    if output.is_empty() {
        return Ok(None);
    }
    let (oid, reference) = output
        .split_once('\t')
        .ok_or("invalid remote ref response")?;
    if reference != name
        || !matches!(oid.len(), 40 | 64)
        || !oid.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("invalid remote ref response".into());
    }
    Ok(Some(oid.to_owned()))
}

fn existing_pr(proposal: &Proposal<'_>, dir: &Path) -> Result<Option<PullRequest>> {
    let owner = proposal.repository.split_once('/').unwrap().0;
    let output = execute(
        Command::new("gh").args([
            "pr",
            "list",
            "--repo",
            proposal.repository,
            "--state",
            "open",
            "--base",
            proposal.base,
            "--head",
            proposal.head,
            "--limit",
            "2",
            "--json",
            "url,headRefOid,isDraft,headRepositoryOwner",
        ]),
        dir,
        "find-pr",
    )?;
    let mut matches: Vec<serde_json::Value> = serde_json::from_str(&output)?;
    if matches.len() > 1 {
        return Err("multiple pull requests matched the draft branch".into());
    }
    let Some(value) = matches.pop() else {
        return Ok(None);
    };
    if !value["headRepositoryOwner"]["login"]
        .as_str()
        .is_some_and(|login| login.eq_ignore_ascii_case(owner))
    {
        return Err("draft branch pull request belongs to a different owner".into());
    }
    let pr: PullRequest = serde_json::from_value(value)?;
    if pr.head_ref_oid != proposal.candidate.snapshot.commit
        || !pr.is_draft
        || !pr
            .url
            .starts_with(&format!("https://github.com/{}/pull/", proposal.repository))
    {
        return Err("existing pull request is not the approved draft".into());
    }
    Ok(Some(pr))
}

pub(super) fn dispatch(root: &Path, task_id: &str, expected_key: Option<&str>) -> Result<bool> {
    let root = fs::canonicalize(root)?;
    let root = root.as_path();
    let _lock = lock_run(root)?;
    let run = load_run(root)?;
    if run.plan.integration.is_none()
        || run.plan.tasks.len() != 1
        || run.plan.tasks[0].id != task_id
    {
        return Err("draft pull requests require a single-task integration run".into());
    }
    if run.plan.tasks[0].solution.is_some() {
        return Err("local solution trials do not authorize GitHub publication".into());
    }
    let state = &Store(root.join("run.sqlite")).states()?[0];
    if state.status != "passed" {
        return Err("draft pull requests require a passing, frozen candidate".into());
    }
    let attempt = attempt_dir(root, 0, state.attempts);
    let candidate: Candidate =
        integration::read(&attempt.join("candidate.json"))?.ok_or("missing accepted candidate")?;
    if candidate.task != task_id
        || candidate.attempt != state.attempts
        || candidate.snapshot.base != run.baseline
    {
        return Err("candidate does not belong to this run".into());
    }
    integration::verify_candidate(&attempt, &candidate, &run.plan.tasks[0].scope)?;
    let origin = super::git(integration::git_at(&run.repo).args([
        "config",
        "--local",
        "--get",
        "remote.origin.url",
    ]))?;
    let slug = origin
        .strip_prefix("https://github.com/")
        .ok_or("origin must be a canonical GitHub HTTPS URL")?;
    let slug = slug.strip_suffix(".git").unwrap_or(slug);
    if !regex::Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+\z")?.is_match(slug)
        || slug.ends_with("/.")
        || slug.ends_with("/..")
    {
        return Err("invalid GitHub repository name".into());
    }
    let dir = root.join("draft-pr");
    fs::create_dir_all(&dir)?;
    let repo: Repository = serde_json::from_str(&execute(
        Command::new("gh").args([
            "repo",
            "view",
            slug,
            "--json",
            "nameWithOwner,defaultBranchRef",
        ]),
        &dir,
        "repository",
    )?)?;
    if !repo.name_with_owner.eq_ignore_ascii_case(slug) {
        return Err("GitHub repository identity changed".into());
    }
    let digest = integration::digest(&serde_json::to_vec(&(
        &repo.name_with_owner,
        &repo.default_branch_ref.name,
        &candidate,
    ))?)?;
    let head = format!("forgegentic/draft-{}", &digest[..24]);
    let proposal = Proposal {
        repository: &repo.name_with_owner,
        base: &repo.default_branch_ref.name,
        head: &head,
        candidate: &candidate,
    };
    let base_ref = format!("refs/heads/{}", proposal.base);
    let head_ref = format!("refs/heads/{}", proposal.head);
    if base_ref == head_ref || proposal.base.starts_with('-') {
        return Err("invalid draft branch destination".into());
    }
    let mirror = root.join("repo.git");
    let url = format!("https://github.com/{}.git", proposal.repository);
    if remote_ref(&mirror, &url, &base_ref, &dir)?.as_deref() != Some(run.baseline.as_str()) {
        return Err("GitHub base advanced; rerun the task from the current base".into());
    }
    let key = integration::digest(&serde_json::to_vec(&proposal)?)?;
    let Some(expected_key) = expected_key else {
        println!("{}", serde_json::json!({"key": key, "proposal": proposal}));
        return Ok(true);
    };
    if key != expected_key {
        return Err("stale draft pull request approval".into());
    }
    // A remote operation may succeed even if the CLI times out. Keep its
    // intent under the run lock until we can reconcile by observation.
    let receipt = dir.join("pull-request.json");
    let prior = integration::read::<PullRequest>(&receipt)?;
    let push = dir.join("push-intent.json");
    let create = dir.join("create-intent.json");
    let pushed = integration::read::<String>(&push)?;
    let created = integration::read::<String>(&create)?;
    if [pushed.as_ref(), created.as_ref()]
        .into_iter()
        .flatten()
        .any(|saved| saved != &key)
    {
        return Err("draft intent belongs to another proposal; reconcile first".into());
    }
    let approval = dir.join(format!("approved-{key}.json"));
    let legacy = approval.try_exists()? && pushed.is_none() && created.is_none();
    if !approval.try_exists()? {
        integration::save(&approval, &proposal)?;
    }
    match remote_ref(&mirror, &url, &head_ref, &dir)? {
        Some(oid) if oid != candidate.snapshot.commit => {
            return Err("draft branch already points to a different commit".into());
        }
        Some(_) => {}
        None if prior.is_some() || legacy || pushed.is_some() || created.is_some() => {
            return Err("draft branch missing after approval; reconcile before retry".into());
        }
        None => {
            integration::verify_candidate(&attempt, &candidate, &run.plan.tasks[0].scope)?;
            integration::save(&push, &key)?;
            execute(
                remote_git(&mirror).args([
                    // Buffer screenshot-heavy drafts to avoid chunked HTTP uploads.
                    // The isolated Git process intentionally ignores global settings.
                    "-c",
                    "http.postBuffer=16777216",
                    "push",
                    "--no-follow-tags",
                    &format!("--force-with-lease={head_ref}:"),
                    "--",
                    &url,
                    &format!("{}:{head_ref}", candidate.snapshot.commit),
                ]),
                &dir,
                "push-draft",
            )?;
        }
    }
    if remote_ref(&mirror, &url, &head_ref, &dir)?.as_deref()
        != Some(candidate.snapshot.commit.as_str())
    {
        return Err("GitHub did not retain the approved draft commit".into());
    }
    let pr = if let Some(found) = existing_pr(&proposal, &dir)? {
        found
    } else {
        if prior.is_some() || created.is_some() || legacy {
            return Err("draft PR not visible; reconcile before retry".into());
        }
        integration::save(&create, &key)?;
        let body = format!(
            "Accepted candidate: `{}`\n\nBase: `{}`\n\nAcceptance evidence SHA-256: `{}`",
            candidate.snapshot.commit, candidate.snapshot.base, candidate.acceptance
        );
        execute(
            Command::new("gh").args([
                "pr",
                "create",
                "--repo",
                proposal.repository,
                "--base",
                proposal.base,
                "--head",
                proposal.head,
                "--draft",
                "--title",
                "Forgegentic candidate",
                "--body",
                &body,
            ]),
            &dir,
            "create-pr",
        )?;
        existing_pr(&proposal, &dir)?.ok_or("GitHub did not return the draft pull request")?
    };
    match prior {
        Some(saved) if saved != pr => {
            return Err("draft PR receipt changed; reconcile before retry".into());
        }
        Some(_) => (),
        None => integration::save(&receipt, &pr)?,
    }
    println!("{}", serde_json::to_string(&pr)?);
    Ok(true)
}
