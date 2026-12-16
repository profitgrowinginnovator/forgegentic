use super::{Checkout, captured, checked, expand_home, resolve_commit, stdout};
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
use url::Url;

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
}

#[derive(Deserialize, Eq, PartialEq, Serialize)]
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
}

struct Config {
    path: PathBuf,
    credential: PathBuf,
    target: Target,
    registry: String,
    source_ref: String,
    studio_url: String,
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
        if !studio_url.is_empty() {
            let url = Url::parse(&studio_url).context("Invalid studio_url.")?;
            ensure!(
                studio_url.starts_with("https://")
                    && url.has_host()
                    && !studio_url.contains(['@', ',', '?', '#', '\\'])
                    && !studio_url.contains(char::is_whitespace)
                    && url.path() == "/"
                    && studio_url[8..]
                        .split_once('/')
                        .is_none_or(|(_, path)| path.is_empty()),
                "studio_url must be an HTTPS origin without credentials, path or query."
            );
        }
        Ok(Self {
            path,
            credential,
            target,
            registry,
            source_ref,
            studio_url,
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
    checked(
        Command::new("sh")
            .arg(checkout.root.join("deploy/local/build-ui.sh"))
            .arg(repo)
            .args([&revision, &image])
            .env("FORGEGENTIC_IMAGE_ARCH", "amd64")
            .env(
                "FORGEGENTIC_IMAGE_BASE",
                "gcr.io/distroless/static-debian12:nonroot",
            ),
    )?;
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
        target: config.target,
        config: config.path,
        owner: Some(owner.unwrap_or_else(|| checkout.owner.clone())),
    };
    remember(&checkout.state, &record)?;
    let settings = if config.studio_url.is_empty() {
        "--remove-env-vars=FORGEGENTIC_STUDIO_UPSTREAM".to_owned()
    } else {
        format!(
            "--update-env-vars=FORGEGENTIC_STUDIO_UPSTREAM={}",
            config.studio_url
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
        "--scaling=auto",
        &format!("--min={min}"),
        &format!("--max={}", max.unwrap_or(0)),
        "--min-instances=default",
        "--max-instances=default",
        "--no-allow-unauthenticated",
        "--invoker-iam-check",
        &format!("--update-labels=forgegentic-owner={}", checkout.owner),
        &settings,
    ]))?;
    record.owner = Some(checkout.owner.clone());
    remember(&checkout.state, &record)
}

pub(super) fn undeploy(checkout: &Checkout, config: Option<PathBuf>) -> Result<()> {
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
    let mut path = config.unwrap_or(record.config);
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
    fs::remove_file(deployment)?;
    println!("Cloud Run service removed. Registry images are retained.");
    Ok(())
}
