mod database;

use super::{Checkout, captured, checked, digest as hash, expand_home, resolve_commit, stdout};
use anyhow::{Context, Result, ensure};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tempfile::{NamedTempFile, TempDir};

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Options {
    credentials_file: Option<PathBuf>,
    project: Option<String>,
    region: Option<String>,
    service: Option<String>,
    registry: Option<String>,
    source_ref: Option<String>,
    studio_url: Option<String>,
    database_secret: Option<String>,
    alloydb_region: Option<String>,
    runtime_service_account: Option<String>,
    github_state: Option<GitHubState>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GitHubState {
    repository: String,
    workspace_repository: String,
    app_secret: String,
    branch: Option<String>,
    #[serde(default)]
    allow_public: bool,
}

#[derive(Clone, Deserialize, Eq, PartialEq, Serialize)]
struct Target {
    project: String,
    region: String,
    service: String,
}

#[derive(Deserialize, Serialize)]
struct Record {
    target: Target,
    config: PathBuf,
    owner: Option<String>,
    #[serde(default)]
    database: Option<database::ManagedDatabase>,
}

struct Config {
    path: PathBuf,
    credential: PathBuf,
    target: Target,
    registry: String,
    source_ref: String,
    studio_url: String,
    database_secret: Option<String>,
    alloydb_region: Option<String>,
    runtime_service_account: Option<String>,
    github_state: Option<GitHubState>,
}

fn is_credential(data: &Value) -> bool {
    matches!(
        data["type"].as_str(),
        Some("service_account" | "external_account")
    )
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

impl Config {
    fn load(path: &Path, legacy: bool) -> Result<Self> {
        let path = expand_home(path)?
            .canonicalize()
            .context("Could not locate the Cloud Run config.")?;
        let data: Value = read_json(&path)?;
        let (credential, options, data) = if is_credential(&data) {
            (path.clone(), Options::default(), data)
        } else {
            let options: Options = serde_json::from_value(data)?;
            let file = options
                .credentials_file
                .as_deref()
                .context("Set credentials_file or supply a Google credential JSON directly.")?;
            let credential = path
                .parent()
                .unwrap()
                .join(expand_home(file)?)
                .canonicalize()?;
            let data = read_json(&credential)?;
            ensure!(
                is_credential(&data),
                "credentials_file must contain a Google service account or external account."
            );
            (credential, options, data)
        };
        let default = if legacy { "forgentic" } else { "forgegentic" };
        let target = Target {
            project: options
                .project
                .or_else(|| data["project_id"].as_str().map(str::to_owned))
                .unwrap_or_default(),
            region: options.region.unwrap_or_else(|| "us-central1".into()),
            service: options.service.unwrap_or_else(|| default.into()),
        };
        let registry = options.registry.unwrap_or_else(|| default.into());
        let name_pattern = Regex::new(r"^[a-z][a-z0-9-]{0,61}[a-z0-9]\z")?;
        for (name, value) in [
            ("project", &target.project),
            ("region", &target.region),
            ("service", &target.service),
            ("registry", &registry),
        ] {
            ensure!(
                name_pattern.is_match(value),
                "Set a valid Google Cloud {name} in the config."
            );
        }
        let source_ref = options.source_ref.unwrap_or_else(|| "HEAD".into());
        ensure!(
            !source_ref.is_empty() && !source_ref.starts_with('-'),
            "source_ref must be a Git ref or commit."
        );
        let studio_url = options.studio_url.unwrap_or_default();
        if let Some(secret) = options.database_secret.as_deref() {
            ensure!(
                Regex::new(r"^[A-Za-z0-9_-]{1,255}:(?:[1-9][0-9]*|latest)\z")?.is_match(secret),
                "database_secret must be a Secret Manager reference in NAME:VERSION format."
            );
        }
        if let Some(account) = options.runtime_service_account.as_deref() {
            ensure!(
                Regex::new(r"^[a-z0-9][a-z0-9.-]+@[a-z0-9.-]+\.gserviceaccount\.com\z")?
                    .is_match(account),
                "Set a valid runtime_service_account email."
            );
        }
        if let Some(state) = &options.github_state {
            ensure!(
                options.database_secret.is_none() && options.alloydb_region.is_none(),
                "Select GitHub state or PostgreSQL settings."
            );
            let slug = Regex::new(r"^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+\z")?;
            for repository in [&state.repository, &state.workspace_repository] {
                ensure!(
                    slug.is_match(repository)
                        && !repository.ends_with("/.")
                        && !repository.ends_with("/.."),
                    "GitHub state and workspace repositories must be OWNER/REPO."
                );
            }
            ensure!(
                Regex::new(r"^[A-Za-z0-9_-]{1,255}:(?:[1-9][0-9]*|latest)\z")?
                    .is_match(&state.app_secret),
                "github_state.app_secret must be a Secret Manager reference in NAME:VERSION format."
            );
            if let Some(branch) = &state.branch {
                ensure!(
                    Regex::new(r"^[A-Za-z0-9_-][A-Za-z0-9_./-]*\z")?.is_match(branch),
                    "Set a valid GitHub state branch name."
                );
                checked(
                    Command::new("git").args(["check-ref-format", &format!("refs/heads/{branch}")]),
                )?;
            }
        }
        Ok(Self {
            path,
            credential,
            target,
            registry,
            source_ref,
            studio_url,
            database_secret: options.database_secret,
            alloydb_region: options.alloydb_region,
            runtime_service_account: options.runtime_service_account,
            github_state: options.github_state,
        })
    }
}

struct Cloud {
    temp: TempDir,
    credential: PathBuf,
}

impl Cloud {
    fn new(config: &Config) -> Result<Self> {
        Ok(Self {
            temp: TempDir::with_prefix("forgegentic-cloud-")?,
            credential: config.credential.clone(),
        })
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new("gcloud");
        cmd.args(args).arg("--quiet");
        for (key, _) in env::vars_os() {
            if key.to_string_lossy().starts_with("CLOUDSDK_")
                || key == "GOOGLE_APPLICATION_CREDENTIALS"
                || key == "GOOGLE_CLOUD_PROJECT"
            {
                cmd.env_remove(key);
            }
        }
        cmd.env("CLOUDSDK_CONFIG", self.temp.path())
            .env("CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE", &self.credential)
            .env("CLOUDSDK_CORE_DISABLE_PROMPTS", "1")
            .env("CLOUDSDK_CORE_DISABLE_FILE_LOGGING", "true")
            .env("CLOUDSDK_CORE_DISABLE_USAGE_REPORTING", "true");
        cmd
    }

    fn lookup(&self, args: &[&str]) -> Result<Option<String>> {
        let output = captured(&mut self.command(args))?;
        if output.status.success() {
            return Ok(Some(String::from_utf8(output.stdout)?.trim().into()));
        }
        let error = String::from_utf8_lossy(&output.stderr);
        let missing = Regex::new(
            r"(?i)\bNOT_FOUND\b|Cannot find service \[|(?:^|\s)(?:repository|service) .* (?:was not found|does not exist)\b",
        )?;
        ensure!(
            missing.is_match(&error),
            "Google Cloud lookup failed ({}): {}",
            output.status,
            error.trim()
        );
        Ok(None)
    }

    fn owner(&self, target: &Target) -> Result<Option<String>> {
        self.lookup(&[
            "run",
            "services",
            "describe",
            &target.service,
            "--project",
            &target.project,
            "--region",
            &target.region,
            "--format=json(metadata.labels)",
        ])?
        .map(|json| {
            let data: Value = serde_json::from_str(&json)?;
            let labels = &data["metadata"]["labels"];
            Ok(labels["forgegentic-owner"]
                .as_str()
                .filter(|label| !label.is_empty())
                .or_else(|| labels["forgentic-owner"].as_str())
                .unwrap_or_default()
                .to_owned())
        })
        .transpose()
    }

    fn push(&self, project: &str, host: &str, image: &str) -> Result<String> {
        let endpoint = match env::var("DOCKER_HOST").ok().filter(|value| {
            !value.is_empty() && env::var_os("DOCKER_CONTEXT").is_none_or(|value| value.is_empty())
        }) {
            Some(endpoint) => endpoint,
            None => stdout(Command::new("docker").args([
                "context",
                "inspect",
                "--format",
                "{{.Endpoints.docker.Host}}",
            ]))?,
        };
        ensure!(
            endpoint.starts_with("unix:///"),
            "Registry push requires a local Docker Unix socket."
        );
        let docker = || {
            let mut cmd = Command::new("docker");
            cmd.arg("--config")
                .arg(self.temp.path())
                .args(["--host", &endpoint]);
            for key in ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"] {
                cmd.env_remove(key);
            }
            cmd
        };
        let token =
            stdout(&mut self.command(&["auth", "print-access-token", "--project", project]))?;
        let mut login = docker()
            .args(["login", "-u", "oauth2accesstoken", "--password-stdin", host])
            .stdin(Stdio::piped())
            .spawn()?;
        let write = writeln!(login.stdin.take().unwrap(), "{token}");
        let status = login.wait()?;
        write?;
        ensure!(status.success(), "Docker login exited with {status}");
        let output = stdout(docker().args(["push", image]))?;
        let digest = Regex::new(r"digest: (sha256:[0-9a-f]{64})")?;
        Ok(digest
            .captures_iter(&output)
            .last()
            .context("Docker did not report the pushed image digest.")?[1]
            .to_owned())
    }
}

fn fetch_github(source: &Path, repository: &str, reference: &str) -> Result<&'static str> {
    ensure!(
        Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+\z")?.is_match(repository)
            && !repository.ends_with("/.")
            && !repository.ends_with("/.."),
        "--github must be a GitHub OWNER/REPO."
    );
    if reference != "HEAD" {
        ensure!(
            reference.starts_with("refs/heads/") || reference.starts_with("refs/tags/"),
            "For GitHub, use HEAD, refs/heads/BRANCH, or refs/tags/TAG."
        );
        checked(Command::new("git").args(["check-ref-format", reference]))?;
    }
    let url = format!("https://github.com/{repository}.git");
    // Clone first so Git uses the remote's object format.
    checked(
        Command::new("git")
            .args([
                "clone",
                "--quiet",
                "--no-checkout",
                "--depth=1",
                "--no-tags",
                "--",
                &url,
            ])
            .arg(source),
    )?;
    if reference == "HEAD" {
        return Ok("HEAD");
    }
    checked(Command::new("git").arg("-C").arg(source).args([
        "fetch",
        "--quiet",
        "--depth=1",
        "--no-tags",
        "--",
        "origin",
        reference,
    ]))?;
    Ok("FETCH_HEAD")
}

fn remember(state: &Path, record: &Record) -> Result<()> {
    let mut temporary = NamedTempFile::new_in(state)?;
    serde_json::to_writer(temporary.as_file_mut(), record)?;
    temporary.as_file().sync_all()?;
    temporary.persist(state.join("cloud-run.json"))?;
    Ok(())
}

pub(super) fn deploy(
    checkout: &Checkout,
    config: &Path,
    min: i32,
    max: Option<i32>,
    github: Option<&str>,
    source_ref: Option<&str>,
) -> Result<()> {
    ensure!(
        max.is_none_or(|max| max >= min),
        "--max must be at least --min."
    );
    let config = Config::load(config, false)?;
    ensure!(
        config.studio_url.is_empty(),
        "Cloud Run now hosts Studio directly. Remove studio_url and configure PostgreSQL."
    );
    let target = &config.target;
    let _lock = checkout.lock("cloud-run.lock")?;
    let previous: Option<Record> = match fs::read(checkout.state.join("cloud-run.json")) {
        Ok(bytes) => Some(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    ensure!(
        previous
            .as_ref()
            .is_none_or(|record| record.target == *target),
        "Undeploy the recorded service before switching this checkout to another destination."
    );
    if config.github_state.is_none() {
        database::check_config(&config, previous.as_ref())?;
    }

    let reference = source_ref.unwrap_or(&config.source_ref);
    let build = TempDir::with_prefix("forgegentic-source-")?;
    let (repo, reference) = if let Some(repository) = github {
        (
            build.path(),
            fetch_github(build.path(), repository, reference)?,
        )
    } else {
        (checkout.root.as_path(), reference)
    };
    let revision = resolve_commit(repo, reference)?;
    let cloud = Cloud::new(&config)?;
    let owner = cloud.owner(target)?;
    let previous_owner = previous
        .as_ref()
        .map(|record| record.owner.as_deref().unwrap_or(&checkout.legacy_owner));
    ensure!(
        owner
            .as_deref()
            .is_none_or(|owner| owner == checkout.owner || Some(owner) == previous_owner),
        "A Cloud Run service already uses that name and belongs to a different deployment."
    );

    let Target {
        project,
        region,
        service,
    } = target;
    let registry = &config.registry;
    let host = format!("{region}-docker.pkg.dev");
    let image_repo = format!("{host}/{project}/{registry}/{service}");
    let build_id = build.path().file_name().unwrap().to_string_lossy();
    let image = format!("{image_repo}:{}-{build_id}", &revision[..12]);
    let context = TempDir::with_prefix("forgegentic-image-")?;
    let archive = NamedTempFile::new()?;
    checked(
        Command::new("git")
            .arg("-C")
            .arg(repo)
            .args(["archive", "--format=tar", "-o"])
            .arg(archive.path())
            .arg(&revision),
    )?;
    checked(
        Command::new("tar")
            .arg("-xf")
            .arg(archive.path())
            .arg("-C")
            .arg(context.path()),
    )?;
    ensure!(
        context.path().join("deploy/gcp/Dockerfile").is_file(),
        "The deployment revision must contain the Cloud Studio Dockerfile."
    );
    checked(Command::new("docker").current_dir(context.path()).args([
        "build",
        "--platform=linux/amd64",
        "--file",
        "deploy/gcp/Dockerfile",
        "--label",
        &format!("org.opencontainers.image.revision={revision}"),
        "--tag",
        &image,
        ".",
    ]))?;
    if cloud
        .lookup(&[
            "artifacts",
            "repositories",
            "describe",
            registry,
            "--project",
            project,
            "--location",
            region,
            "--format=value(format)",
        ])?
        .is_none()
    {
        checked(&mut cloud.command(&[
            "artifacts",
            "repositories",
            "create",
            registry,
            "--project",
            project,
            "--location",
            region,
            "--repository-format=docker",
        ]))?;
    }
    let digest = cloud.push(project, &host, &image)?;
    let mut record = Record {
        target: config.target.clone(),
        config: config.path.clone(),
        owner: Some(owner.unwrap_or_else(|| checkout.owner.clone())),
        database: previous.and_then(|record| record.database),
    };
    remember(&checkout.state, &record)?;
    let (account, remove_secret, update_secret, remove_env, settings) = if let Some(state) =
        &config.github_state
    {
        let repository = state.workspace_repository.to_ascii_lowercase();
        (
            database::service_account(&cloud, &config)?,
            "--remove-secrets=FORGEGENTIC_DATABASE_URL",
            format!(
                "--update-secrets=FORGEGENTIC_GITHUB_APP={}",
                state.app_secret
            ),
            "--remove-env-vars=FORGEGENTIC_STUDIO_UPSTREAM,FORGEGENTIC_ALLOYDB_INSTANCE,FORGEGENTIC_DATABASE_NAMESPACE",
            format!(
                "--update-env-vars=FORGEGENTIC_STUDIO_REPOSITORY=https://github.com/{repository},FORGEGENTIC_GITHUB_STATE_REPOSITORY={},FORGEGENTIC_GITHUB_STATE_BRANCH={},FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC={}",
                state.repository,
                state.branch.as_deref().unwrap_or("forgegentic-state"),
                u8::from(state.allow_public)
            ),
        )
    } else {
        let connection = database::prepare(
            &cloud,
            &config,
            &mut record,
            &checkout.state,
            &checkout.owner,
        )?;
        let namespace = hash(format!("{project}/{region}/{service}").as_bytes());
        let repository = github.map_or_else(
            || "forgegentic".to_owned(),
            |slug| format!("https://github.com/{slug}"),
        );
        (
            connection.account,
            "--remove-secrets=FORGEGENTIC_GITHUB_APP",
            format!(
                "--update-secrets=FORGEGENTIC_DATABASE_URL={}",
                connection.secret
            ),
            "--remove-env-vars=FORGEGENTIC_STUDIO_UPSTREAM,FORGEGENTIC_GITHUB_STATE_REPOSITORY,FORGEGENTIC_GITHUB_STATE_BRANCH,FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC",
            format!(
                "--update-env-vars=FORGEGENTIC_DATABASE_NAMESPACE={namespace},FORGEGENTIC_STUDIO_REPOSITORY={repository},FORGEGENTIC_ALLOYDB_INSTANCE={}",
                connection.instance
            ),
        )
    };
    let Target {
        project,
        region,
        service,
    } = &record.target;
    checked(&mut cloud.command(&[
        "run",
        "deploy",
        service,
        "--project",
        project,
        "--region",
        region,
        "--image",
        &format!("{image_repo}@{digest}"),
        "--port",
        "8080",
        "--concurrency=8",
        "--scaling=auto",
        &format!("--min={min}"),
        &format!("--max={}", max.unwrap_or(0)),
        "--min-instances=default",
        "--max-instances=default",
        "--no-allow-unauthenticated",
        "--invoker-iam-check",
        &format!("--update-labels=forgegentic-owner={}", checkout.owner),
        &format!("--service-account={account}"),
        remove_secret,
        &update_secret,
        remove_env,
        &settings,
    ]))?;
    record.owner = Some(checkout.owner.clone());
    remember(&checkout.state, &record)
}

pub(super) fn undeploy(
    checkout: &Checkout,
    config: Option<PathBuf>,
    delete_database: bool,
) -> Result<()> {
    let _lock = checkout.lock("cloud-run.lock")?;
    let deployment = checkout.state.join("cloud-run.json");
    let record: Record = match fs::read(&deployment) {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            println!("No Cloud Run deployment recorded for this checkout.");
            return Ok(());
        }
        Err(error) => return Err(error.into()),
    };
    let mut path = config.unwrap_or_else(|| record.config.clone());
    if !path.exists()
        && let Ok(relative) = path.strip_prefix(&checkout.legacy_root)
    {
        path = checkout.root.join(relative);
    }
    let config = Config::load(&path, record.target.service == "forgentic")?;
    ensure!(
        config.target == record.target,
        "The config does not identify the recorded deployment."
    );
    let cloud = Cloud::new(&config)?;
    let database = if delete_database {
        let database = record
            .database
            .as_ref()
            .context("This deployment has no Forgegentic-managed database to delete.")?;
        database.confirm_delete(&config.target.project)?;
        Some(database)
    } else {
        None
    };
    if let Some(owner) = cloud.owner(&config.target)? {
        ensure!(
            owner == checkout.owner
                || owner == record.owner.as_deref().unwrap_or(&checkout.legacy_owner),
            "The service ownership label changed. The service was not removed."
        );
        let Target {
            project,
            region,
            service,
        } = &config.target;
        checked(&mut cloud.command(&[
            "run",
            "services",
            "delete",
            service,
            "--project",
            project,
            "--region",
            region,
        ]))?;
    }
    if let Some(database) = database {
        database.delete(&cloud, &config.target)?;
        println!("AlloyDB Express cluster and its connection secret removed.");
    } else if let Some(database) = &record.database {
        println!(
            "Retained AlloyDB Express cluster {} for the next deployment.",
            database.cluster
        );
    }
    if delete_database || record.database.is_none() {
        fs::remove_file(deployment)?;
    }
    println!("Cloud Run service removed. Registry images are retained.");
    Ok(())
}
