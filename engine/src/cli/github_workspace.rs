use super::{captured, checked, digest, stdout};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    env,
    ffi::OsString,
    fs,
    path::Path,
    process::{Command, Output},
};
use tempfile::TempDir;

fn git() -> Command {
    let mut command = Command::new("git");
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            command.env_remove(key);
        }
    }
    command
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
        ]);
    command
}

fn clone_repository(remote: &str, destination: &Path) -> Result<()> {
    checked(
        git()
            .args([
                "-c",
                "credential.helper=",
                "-c",
                "credential.https://github.com.helper=!gh auth git-credential",
                "clone",
                "--quiet",
                "--no-recurse-submodules",
                "--",
                remote,
            ])
            .arg(destination)
            .env("GIT_TERMINAL_PROMPT", "0"),
    )
}

pub(super) fn candidate_checkout(args: &[OsString]) -> Result<()> {
    let [identity, parent] = args else {
        anyhow::bail!("Invalid candidate checkout request.")
    };
    let identity = identity.to_str().context("Invalid GitHub repository.")?;
    ensure!(
        regex::Regex::new(r"^https://github\.com/[a-z0-9][a-z0-9-]*/[a-z0-9_.-]+\z")?
            .is_match(identity)
            && !identity.ends_with("/.")
            && !identity.ends_with("/.."),
        "Invalid GitHub repository."
    );
    let parent = Path::new(parent).canonicalize()?;
    let checkout = parent.join("source");
    clone_repository(&format!("{identity}.git"), &checkout)?;
    let branch = "forgegentic/local-review";
    checked(
        git()
            .arg("-C")
            .arg(&checkout)
            .args(["branch", "--", branch]),
    )?;
    println!("{}", json!({ "checkout": checkout, "branch": branch }));
    Ok(())
}

fn github(args: &[&str]) -> Result<Output> {
    captured(
        Command::new("gh")
            .args(["api", "--hostname", "github.com"])
            .args(args),
    )
}

fn missing(output: &Output) -> bool {
    !output.status.success() && String::from_utf8_lossy(&output.stderr).contains("HTTP 404")
}

fn response(output: Output, operation: &str) -> Result<String> {
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let diagnostic = stderr
            .lines()
            .find_map(|line| line.strip_prefix("gh: "))
            .unwrap_or("Check your GitHub sign-in and repository access.");
        anyhow::bail!(
            "{operation}: {}",
            diagnostic.chars().take(360).collect::<String>()
        );
    }
    Ok(String::from_utf8(output.stdout)?.trim().to_owned())
}

pub(super) fn prepare(args: &[OsString]) -> Result<()> {
    let [root, mode, repository, visibility, history] = args else {
        anyhow::bail!("Invalid GitHub workspace setup request.");
    };
    let root = Path::new(root).canonicalize()?;
    let repository = repository
        .to_str()
        .context("Invalid GitHub repository.")?
        .to_ascii_lowercase();
    let (owner, name) = repository
        .split_once('/')
        .context("Enter a repository as OWNER/REPO.")?;
    ensure!(
        owner
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
            && owner
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !name.is_empty()
            && name != "."
            && name != ".."
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)),
        "Enter a valid GitHub repository as OWNER/REPO."
    );
    ensure!(
        root.is_dir() && root.is_absolute(),
        "Studio state directory is unavailable."
    );
    ensure!(
        visibility == "private" || visibility == "public",
        "Invalid repository visibility."
    );
    ensure!(
        history == "github" || history == "local",
        "Invalid history storage."
    );
    let workspaces = root.join("repositories");
    fs::create_dir_all(&workspaces)?;
    let checkout = workspaces.join(&digest(repository.as_bytes())[..24]);
    let remote = format!("https://github.com/{repository}.git");
    let endpoint = format!("repos/{repository}");
    let mut create = false;
    if mode == "create" {
        let existing = github(&[&endpoint])?;
        if existing.status.success() {
            anyhow::bail!(
                "{repository} already exists. Choose Connect existing repository to finish workspace setup."
            );
        }
        if !missing(&existing) {
            response(existing, "Could not check whether the repository exists")?;
        }
        let login = response(
            github(&["user", "--jq", ".login"])?,
            "Could not identify the GitHub account",
        )?;
        let target = if owner.eq_ignore_ascii_case(&login) {
            "user/repos".to_owned()
        } else {
            format!("orgs/{owner}/repos")
        };
        let private = if visibility == "private" {
            "private=true"
        } else {
            "private=false"
        };
        let created = github(&[
            "--method",
            "POST",
            &target,
            "-f",
            &format!("name={name}"),
            "-F",
            private,
            "-F",
            "auto_init=true",
        ])?;
        if !created.status.success() && github(&[&endpoint])?.status.success() {
            anyhow::bail!(
                "{repository} already exists. Choose Connect existing repository to finish workspace setup."
            );
        }
        response(created, "Could not create the GitHub repository")?;
        create = true;
    } else {
        ensure!(mode == "connect", "Invalid GitHub setup action.");
    }
    let info: Value = serde_json::from_str(&response(
        github(&[&endpoint])?,
        "Could not read the GitHub repository",
    )?)?;
    ensure!(
        info["full_name"]
            .as_str()
            .is_some_and(|full| full.eq_ignore_ascii_case(&repository)),
        "GitHub returned a different repository identity."
    );
    if !checkout.exists() {
        let staged = TempDir::new_in(&workspaces)?;
        let candidate = staged.path().join("checkout");
        clone_repository(&remote, &candidate)?;
        fs::rename(candidate, &checkout)?;
    }
    let checked_path = checkout.canonicalize()?;
    ensure!(
        checked_path == checkout && checked_path.is_dir(),
        "The managed Git checkout path changed."
    );
    ensure!(
        stdout(
            git()
                .arg("-C")
                .arg(&checkout)
                .args(["remote", "get-url", "origin"])
        )? == remote,
        "The managed checkout origin changed."
    );
    if history == "github" {
        let default = info["default_branch"]
            .as_str()
            .context("GitHub did not report a default branch.")?;
        ensure!(
            default != "forgegentic-state",
            "The history branch must be separate from the default branch."
        );
        let ref_endpoint = format!("{endpoint}/git/ref/heads/forgegentic-state");
        let existing = github(&[&ref_endpoint])?;
        if !existing.status.success() {
            if !missing(&existing) {
                response(existing, "Could not read the GitHub history branch")?;
            }
            let branch =
                percent_encoding::utf8_percent_encode(default, percent_encoding::NON_ALPHANUMERIC);
            let sha = response(
                github(&[&format!("{endpoint}/commits/{branch}"), "--jq", ".sha"])?,
                "Could not resolve the GitHub default branch",
            )?;
            ensure!(
                matches!(sha.len(), 40 | 64) && sha.bytes().all(|byte| byte.is_ascii_hexdigit()),
                "GitHub did not return a valid default branch commit."
            );
            let created = github(&[
                "--method",
                "POST",
                &format!("{endpoint}/git/refs"),
                "-f",
                "ref=refs/heads/forgegentic-state",
                "-f",
                &format!("sha={sha}"),
            ])?;
            if !created.status.success() && !github(&[&ref_endpoint])?.status.success() {
                response(created, "Could not create the GitHub history branch")?;
            }
        }
    }
    println!(
        "{}",
        json!({ "repository": format!("https://github.com/{repository}"), "checkout": checkout,
        "visibility": info["visibility"], "created": create })
    );
    Ok(())
}
