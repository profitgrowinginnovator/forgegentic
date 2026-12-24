use super::{captured, checked, digest, stdout};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    env,
    ffi::OsString,
    fs::{self, File},
    path::Path,
    process::{Command, Stdio},
};
use tempfile::TempDir;

mod starter;
mod ux;

const INPUTS: &[&str] = &[
    "engine/Cargo.toml",
    "engine/Cargo.lock",
    "apps/prototype/package.json",
    "apps/prototype/package-lock.json",
];
const CONFIG: &[&str] = &[
    ".cargo/config",
    ".cargo/config.toml",
    "engine/.cargo/config",
    "engine/.cargo/config.toml",
    ".npmrc",
    "apps/.npmrc",
    "apps/prototype/.npmrc",
];
const RECIPE: &str = include_str!("verifier.Dockerfile");
const CHECKS: &[&str] = &[
    "cargo fmt --manifest-path engine/Cargo.toml --all -- --check",
    "cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked --offline -- -D warnings",
    "cargo test --manifest-path engine/Cargo.toml --locked --offline",
    "npm --prefix apps/prototype run build",
    "npm --prefix apps/prototype test",
];
const ISOLATION: &[&str] = &[
    "run",
    "--interactive",
    "--rm",
    "--pull=never",
    "--network=none",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit=256",
    "--memory=4g",
    "--cpus=2",
    "--user=1000:1000",
    "--read-only",
    "--tmpfs=/tmp:rw,exec,nosuid,nodev,mode=1777,size=1g",
    "--tmpfs=/work:rw,exec,nosuid,nodev,mode=1777,size=4g",
    "--env=HOME=/work/home",
    "--env=CARGO_HOME=/work/cargo",
    "--env=CARGO_NET_OFFLINE=true",
    "--env=npm_config_cache=/work/npm",
    "--env=npm_config_offline=true",
    "--entrypoint=timeout",
];
const LIMIT: &[&str] = &["--kill-after=10s", "14m", "sh", "-ec"];
const RUNNER: &str = r#"
mkdir -p /work/project /work/home /work/cargo
tar -xf - -C /work/project
cp -R /opt/dependencies/cargo/. /work/cargo/
rm -rf /work/project/apps/prototype/node_modules
cp -R /opt/dependencies/frontend/node_modules /work/project/apps/prototype/
cd /work/project
"#;

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
struct Profile {
    recipe: String,
    repository: String,
    inputs: Vec<(String, String)>,
}

#[derive(Deserialize, Serialize)]
struct Prepared {
    profile: Profile,
    key: String,
    image: String,
}

fn git(repo: &Path) -> Command {
    let mut git = Command::new("git");
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            git.env_remove(key);
        }
    }
    git.env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-C",
        ])
        .arg(repo);
    git
}

fn valid_oid(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn checkout(repo: &Path, commit: &str) -> Result<Vec<(String, Vec<u8>)>> {
    ensure!(valid_oid(commit), "Provide a full Git commit ID.");
    let resolved =
        stdout(git(repo).args(["rev-parse", "--verify", &format!("{commit}^{{commit}}")]))?;
    ensure!(
        resolved == commit,
        "The verifier base must identify a commit."
    );
    let mut files = Vec::new();
    for file in INPUTS.iter().chain(CONFIG) {
        let tree = stdout(git(repo).args(["ls-tree", commit, "--", file]))?;
        if CONFIG.contains(file) {
            ensure!(
                tree.is_empty(),
                "The built-in verifier cannot use a repository-specific package manager configuration: {file}"
            );
            continue;
        }
        ensure!(
            tree.starts_with("100644 blob ") || tree.starts_with("100755 blob "),
            "The Rust and frontend verifier requires a regular tracked {file}."
        );
        let reference = format!("{commit}:{file}");
        let size: u64 = stdout(git(repo).args(["cat-file", "-s", &reference]))?.parse()?;
        ensure!(
            size <= 4 * 1024 * 1024,
            "Verifier input is too large: {file}"
        );
        let output = captured(git(repo).args(["cat-file", "blob", &reference]))?;
        ensure!(
            output.status.success(),
            "Could not read verifier input: {file}"
        );
        files.push((file.to_string(), output.stdout));
    }
    Ok(files)
}

fn profile(repository: String, files: &[(String, Vec<u8>)]) -> Profile {
    Profile {
        recipe: digest(
            format!(
                "{RECIPE}\n{RUNNER}\n{}\n{}\n{}",
                CHECKS.join("\n"),
                ISOLATION.join("\n"),
                LIMIT.join("\n")
            )
            .as_bytes(),
        ),
        repository,
        inputs: files
            .iter()
            .map(|(name, bytes)| (name.clone(), digest(bytes)))
            .collect(),
    }
}

fn origin(repo: &Path) -> Result<String> {
    let origin = stdout(git(repo).args(["config", "--local", "--get", "remote.origin.url"]))?;
    let origin = origin.to_ascii_lowercase();
    let slug = origin.strip_prefix("https://github.com/").unwrap_or("");
    let slug = slug.strip_suffix(".git").unwrap_or(slug);
    ensure!(
        regex::Regex::new(r"^[a-z0-9][a-z0-9-]*/[a-z0-9_.-]+\z")?.is_match(slug)
            && !slug.ends_with("/.")
            && !slug.ends_with("/.."),
        "Use the managed workspace's GitHub checkout."
    );
    Ok(format!("https://github.com/{slug}"))
}

fn docker(config: &Path) -> Result<Command> {
    let active = env::var("DOCKER_HOST").ok().filter(|host| {
        !host.is_empty() && env::var_os("DOCKER_CONTEXT").is_none_or(|context| context.is_empty())
    });
    let host = match active {
        Some(host) => host,
        None => stdout(Command::new("docker").args([
            "context",
            "inspect",
            "--format",
            "{{.Endpoints.docker.Host}}",
        ]))?,
    };
    ensure!(
        host.starts_with("unix:///"),
        "The built-in verifier needs a local Docker socket."
    );
    let mut command = Command::new("docker");
    command.arg("--config").arg(config).arg("--host").arg(host);
    for key in [
        "DOCKER_CONFIG",
        "DOCKER_CONTEXT",
        "DOCKER_HOST",
        "DOCKER_TLS_VERIFY",
        "DOCKER_CERT_PATH",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ] {
        command.env_remove(key);
    }
    Ok(command)
}

fn client_config() -> Result<TempDir> {
    let client = TempDir::with_prefix("forgegentic-verifier-client-")?;
    // Keep registry auth, proxy settings and contexts out of the verifier while
    // allowing Docker Desktop's system-installed Buildx to be discovered.
    fs::write(
        client.path().join("config.json"),
        r#"{"cliPluginsExtraDirs":["/Applications/Docker.app/Contents/Resources/cli-plugins"]}"#,
    )?;
    Ok(client)
}

fn prepare(files: Vec<(String, Vec<u8>)>, profile: Profile, key: String) -> Result<Prepared> {
    let source = TempDir::with_prefix("forgegentic-verifier-deps-")?;
    for (name, contents) in files {
        let path = source.path().join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::write(path, contents)?;
    }
    fs::write(source.path().join("Dockerfile"), RECIPE)?;
    let output = TempDir::with_prefix("forgegentic-verifier-image-")?;
    let id = output.path().join("id");
    let client = client_config()?;
    checked(
        docker(client.path())?
            .args(["build", "--iidfile"])
            .arg(&id)
            .args(["--label", &format!("forgegentic.verifier={key}")])
            .arg(source.path())
            .stdout(Stdio::null()),
    )?;
    let image = fs::read_to_string(id)?.trim().to_owned();
    ensure!(
        image
            .strip_prefix("sha256:")
            .is_some_and(|value| value.len() == 64 && valid_oid(value)),
        "Docker did not return an immutable verifier image ID."
    );
    Ok(Prepared {
        profile,
        key,
        image,
    })
}

fn verify(prepared_file: &Path) -> Result<()> {
    let prepared: Prepared = serde_json::from_slice(&fs::read(prepared_file)?)?;
    let repo = env::current_dir()?;
    let commit = stdout(git(&repo).args(["rev-parse", "HEAD"]))?;
    let files = checkout(&repo, &commit)?;
    ensure!(
        prepared.profile == profile(prepared.profile.repository.clone(), &files)
            && prepared.key == digest(&serde_json::to_vec(&prepared.profile)?),
        "The candidate changed the verifier inputs. Prepare and approve updated checks before publishing."
    );
    ensure!(
        prepared
            .image
            .strip_prefix("sha256:")
            .is_some_and(|value| value.len() == 64 && valid_oid(value)),
        "The approved verifier image must use an immutable Docker image ID."
    );
    let client = client_config()?;
    let label = stdout(docker(client.path())?.args([
        "image",
        "inspect",
        "--format",
        "{{index .Config.Labels \"forgegentic.verifier\"}}",
        &prepared.image,
    ]))?;
    ensure!(
        label == prepared.key,
        "The prepared verifier image does not match the approved profile."
    );

    let scratch = TempDir::with_prefix("forgegentic-verifier-source-")?;
    let archive = scratch.path().join("candidate.tar");
    checked(
        git(&repo)
            .args(["archive", "--format=tar", "-o"])
            .arg(&archive)
            .arg(commit),
    )?;
    let runner = format!("{RUNNER}\n{}", CHECKS.join("\n"));
    checked(
        docker(client.path())?
            .args(ISOLATION)
            .arg(&prepared.image)
            .args(LIMIT)
            .arg(&runner)
            .stdin(Stdio::from(File::open(archive)?)),
    )
}

pub(super) fn dispatch(action: &str, args: &[OsString]) -> Result<()> {
    if action == "verifier-suite-run" {
        let (ux, args) = match args {
            [mode, plan, sha, rest @ ..] if mode == "--ux" => (
                Some((Path::new(plan), sha.to_str().context("Invalid UX digest")?)),
                rest,
            ),
            _ => (None, args),
        };
        starter::verify(true, ux)?;
        if let Some((program, arguments)) = args.split_first() {
            ensure!(
                Path::new(program).is_absolute(),
                "Use an absolute verifier command."
            );
            checked(Command::new(program).args(arguments))?;
        }
        return Ok(());
    }
    if action == "verifier-starter-run" {
        ensure!(args.is_empty(), "Usage: forgegentic verifier-starter-run");
        return starter::verify(false, None);
    }
    if action == "verifier-run" {
        let [prepared] = args else {
            anyhow::bail!("Usage: forgegentic verifier-run <prepared-profile.json>")
        };
        return verify(Path::new(prepared));
    }
    let Some([repo, commit]) = args.get(..2) else {
        anyhow::bail!("Provide the managed checkout path and full base commit.");
    };
    let repo = Path::new(repo).canonicalize()?;
    let commit = commit.to_str().context("Invalid Git commit ID.")?;
    ensure!(
        stdout(git(&repo).args(["rev-parse", "--verify", "refs/remotes/origin/HEAD"]))? == commit,
        "Propose checks from the managed checkout's pinned GitHub default branch."
    );
    let files = checkout(&repo, commit)?;
    let profile = profile(origin(&repo)?, &files);
    let key = digest(&serde_json::to_vec(&profile)?);
    match args {
        [_, _] if action == "verifier-suggest" => println!(
            "{}",
            serde_json::json!({
                "key": key, "base": commit, "profile": profile, "checks": CHECKS,
                "checkNetwork": "disabled", "dependencyPreparationNetwork": "enabled",
            })
        ),
        [_, _, approval] if action == "verifier-prepare" => {
            ensure!(
                approval.to_str() == Some(key.as_str()),
                "The verifier profile changed. Approve the current profile first."
            );
            println!("{}", serde_json::to_string(&prepare(files, profile, key)?)?);
        }
        _ => anyhow::bail!("Invalid verifier command or arguments."),
    }
    Ok(())
}
