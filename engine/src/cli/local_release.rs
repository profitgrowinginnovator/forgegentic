use super::*;
use std::process::Stdio;

#[derive(Subcommand)]
pub(super) enum Release {
    /// Build an accepted Git tree with an external operator profile.
    BuildLocal {
        repo: PathBuf,
        commit: String,
        profile: PathBuf,
    },
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    accepted_commit: String,
    dockerfile: String,
    port: u16,
    health_path: String,
    functional_path: String,
    functional_body: String,
}

fn read(command: &mut Command) -> Result<String> {
    let output = command.output()?;
    ensure!(
        output.status.success(),
        "Release command failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(String::from_utf8(output.stdout)?.trim().to_owned())
}

impl Release {
    pub(super) fn run(&self) -> Result<()> {
        let Self::BuildLocal {
            repo,
            commit,
            profile,
        } = self;
        let repo = repo.canonicalize()?;
        let profile = profile.canonicalize()?;
        ensure!(!profile.starts_with(&repo), "Profile must be external");
        let bytes = fs::read(profile)?;
        let p: Profile = serde_json::from_slice(&bytes)?;
        let hash = format!("{:x}", Sha256::digest(&bytes));
        ensure!(
            commit == &p.accepted_commit
                && regex::Regex::new("^[0-9a-f]{40}([0-9a-f]{24})?$")?.is_match(commit),
            "Expected full accepted commit"
        );
        let path = regex::Regex::new("^/[A-Za-z0-9_/-]*$")?;
        ensure!(
            p.port != 0
                && p.health_path != p.functional_path
                && [&p.health_path, &p.functional_path]
                    .iter()
                    .all(|s| path.is_match(s) && !s.contains("//") && s.len() <= 150)
                && !p.functional_body.is_empty()
                && p.functional_body.len() <= 65536,
            "Invalid HTTP contract"
        );
        ensure!(
            p.dockerfile
                .split('/')
                .all(|part| !matches!(part, "" | "." | "..")
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)))
                && p.dockerfile != "-",
            "Invalid Dockerfile"
        );
        let git = || {
            let mut cmd = Command::new("git");
            for (key, _) in env::vars_os() {
                if key.to_string_lossy().starts_with("GIT_") {
                    cmd.env_remove(key);
                }
            }
            cmd.current_dir(&repo).arg("--no-replace-objects");
            cmd
        };
        ensure!(
            Path::new(&read(git().args(["rev-parse", "--show-toplevel"]))?).canonicalize()? == repo
                && read(git().args(["rev-parse", "--verify", &format!("{commit}^{{commit}}")]))?
                    == *commit,
            "Repository or commit mismatch"
        );
        let tmp = tempfile::tempdir()?;
        let archive = tmp.path().join("source.tar");
        let iid = tmp.path().join("image");
        ensure!(
            git()
                .args(["archive", "--format=tar", commit])
                .stdout(File::create(&archive)?)
                .status()?
                .success(),
            "Git archive failed"
        );
        let endpoint = match env::var("DOCKER_HOST") {
            Ok(value) if env::var_os("DOCKER_CONTEXT").is_none() => value,
            _ => read(Command::new("docker").args([
                "context",
                "inspect",
                "--format",
                "{{.Endpoints.docker.Host}}",
            ]))?,
        };
        ensure!(
            endpoint.starts_with("unix:///"),
            "Local Docker socket required"
        );
        let docker = || {
            let mut cmd = Command::new("docker");
            cmd.env_remove("DOCKER_CONTEXT")
                .env_remove("DOCKER_HOST")
                .args(["--host", &endpoint]);
            cmd
        };
        ensure!(
            docker()
                .args([
                    "build",
                    "--network=none",
                    "--label",
                    &format!("org.opencontainers.image.revision={commit}"),
                    "--label",
                    &format!("io.forgegentic.studio.profile={hash}"),
                    "--iidfile"
                ])
                .arg(&iid)
                .args(["-f", &p.dockerfile, "-"])
                .stdin(File::open(archive)?)
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .status()?
                .success(),
            "Docker build failed"
        );
        let id = fs::read_to_string(iid)?;
        let id = id.trim();
        ensure!(
            regex::Regex::new("^sha256:[0-9a-f]{64}$")?.is_match(id),
            "Invalid image ID"
        );
        let image: serde_json::Value =
            serde_json::from_str(&read(docker().args(["image", "inspect", id]))?)?;
        ensure!(
            image[0]["Id"] == id
                && image[0]["Config"]["Labels"]["org.opencontainers.image.revision"]
                    == commit.as_str(),
            "Image provenance mismatch"
        );
        println!(
            "{}",
            serde_json::json!({"revision":commit,"image_id":id,"profile_sha256":hash,"contract":p})
        );
        Ok(())
    }
}
