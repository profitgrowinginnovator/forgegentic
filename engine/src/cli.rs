mod cloud;
mod codex_model;
mod github_workspace;
pub(crate) mod installed;
mod local_release;
#[cfg(unix)]
mod planning;
mod specification;
mod studio_database;
mod verifier_profile;

use anyhow::{Context, Result, bail, ensure};
use clap::{Parser, Subcommand, ValueEnum};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::{fd::AsRawFd, unix::process::CommandExt};
use std::{
    env,
    ffi::{OsStr, OsString},
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Command, ExitCode, Output},
};

#[derive(Parser)]
#[command(
    name = "forgegentic",
    version,
    about = "Run the local studio or deploy Forgegentic"
)]
struct Cli {
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    #[command(subcommand)]
    Release(local_release::Release),
    #[cfg(unix)]
    #[command(subcommand)]
    Plan(planning::Plan),
    #[cfg(unix)]
    #[command(subcommand)]
    Trace(planning::Trace),
    /// Validate a specification or inspect proposed change impact.
    #[command(subcommand)]
    Spec(specification::Spec),
    /// Check supplied policy data offline without granting execution authority.
    #[command(subcommand)]
    Mandate(specification::Policy),
    /// Review evidence, record owner decisions or qualify a signed validator SDK.
    Acceptance {
        /// Local workspace, if Studio was launched with --workspace.
        #[arg(long)]
        workspace: Option<PathBuf>,
        /// repair-intake REPORT (requires --workspace CHECKOUT) | sync-files OWNER/REPO |
        /// status | list | collect-r1 MERGE_ID CHECKOUT IMAGE | prepare-sdk COMPONENTS HOST OUTPUT |
        /// package-sdk INPUT OUTPUT | review DIR | inspect SUBJECT | owner SUBJECT | qualify-sdk DIR | import-fg DIR SHA256
        #[arg(required=true,num_args=1..=4)]
        args: Vec<OsString>,
    },
    /// Start the installed Studio on loopback.
    Studio {
        #[arg(long, default_value_t = 5173, value_parser = clap::value_parser!(u16).range(1..))]
        port: u16,
    },
    /// Start Forgegentic Studio on loopback.
    Dev {
        #[arg(long, default_value_t = 5173, value_parser = clap::value_parser!(u16).range(1..))]
        port: u16,
        /// Local Git repository to manage. Defaults to the Forgegentic checkout.
        #[arg(long)]
        workspace: Option<PathBuf>,
    },
    /// Build a committed Forgegentic revision and deploy it.
    Deploy {
        #[arg(long)]
        target: Target,
        #[arg(long, default_value_t = 0, value_parser = clap::value_parser!(i32).range(0..))]
        min: i32,
        #[arg(long, value_parser = clap::value_parser!(i32).range(1..))]
        max: Option<i32>,
        #[arg(long, default_value = "gcp-config.json")]
        config: PathBuf,
        /// Fetch from this GitHub repository, specified as OWNER/REPO.
        #[arg(long)]
        github: Option<String>,
        /// Source ref. For GitHub, use HEAD, refs/heads/BRANCH, or refs/tags/TAG.
        #[arg(long = "ref")]
        source_ref: Option<String>,
    },
    /// Copy existing Studio history into an empty GitHub state branch.
    ImportStudio {
        #[arg(long, value_enum)]
        from: ImportSource,
        #[arg(long)]
        workspace: Option<PathBuf>,
    },
    /// Remove the Cloud Run service owned by this checkout.
    Undeploy {
        #[arg(long)]
        config: Option<PathBuf>,
        /// Also delete the provisioned AlloyDB Express cluster after interactive confirmation.
        #[arg(long)]
        delete_database: bool,
    },
}

#[derive(Clone, ValueEnum)]
enum Target {
    Gcp,
}

#[derive(Clone, ValueEnum)]
enum ImportSource {
    Json,
    Postgres,
}

pub(crate) fn has_installed_studio() -> bool {
    installed::has_bundle()
        || env::var_os("FORGEGENTIC_STUDIO_RUNTIME").is_some()
        || env::current_exe()
            .ok()
            .and_then(|exe| exe.canonicalize().ok())
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
            .is_some_and(|parent| parent.join("forgegentic-studio/version.txt").is_file())
}

pub(crate) fn dispatch(args: &[OsString]) -> Option<ExitCode> {
    if let Some(
        action @ ("verifier-suggest"
        | "verifier-prepare"
        | "verifier-run"
        | "verifier-starter-run"
        | "verifier-suite-run"),
    ) = args.first().and_then(|arg| arg.to_str())
    {
        return Some(match verifier_profile::dispatch(action, &args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("forgegentic: {error:#}");
                ExitCode::FAILURE
            }
        });
    }
    if args
        .first()
        .is_some_and(|arg| arg == "studio-candidate-checkout")
    {
        return Some(match github_workspace::candidate_checkout(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("forgegentic: {error:#}");
                ExitCode::FAILURE
            }
        });
    }
    if args.first().is_some_and(|arg| arg == "studio-github") {
        return Some(match github_workspace::prepare(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("forgegentic: {error:#}");
                ExitCode::FAILURE
            }
        });
    }
    if args.first().is_some_and(|arg| arg == "studio-database") {
        return Some(match studio_database::run(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("forgegentic: {error}");
                ExitCode::FAILURE
            }
        });
    }
    if !matches!(
        args.first()?.to_str()?,
        "spec"
            | "mandate"
            | "release"
            | "plan"
            | "trace"
            | "dev"
            | "studio"
            | "acceptance"
            | "deploy"
            | "undeploy"
            | "import-studio"
            | "help"
            | "--help"
            | "-h"
            | "--version"
            | "-V"
    ) {
        return None;
    }
    let cli = match Cli::try_parse_from(
        std::iter::once(OsStr::new("forgegentic")).chain(args.iter().map(OsString::as_os_str)),
    ) {
        Ok(cli) => cli,
        Err(error) => {
            let _ = error.print();
            return Some(ExitCode::from(error.exit_code() as u8));
        }
    };
    // SAFETY: this is a single-threaded CLI before any child process starts.
    #[cfg(unix)]
    unsafe {
        libc::umask(0o077)
    };
    Some(match run(cli) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("forgegentic: {error:#}");
            ExitCode::FAILURE
        }
    })
}

fn run(cli: Cli) -> Result<()> {
    match &cli.action {
        Action::Release(command) => return command.run(),
        #[cfg(unix)]
        Action::Plan(command) => return command.run(),
        #[cfg(unix)]
        Action::Trace(command) => return command.run(),
        Action::Spec(command) => return command.run(),
        Action::Mandate(command) => return command.run(),
        Action::Acceptance { workspace, args } => {
            return installed::acceptance(workspace.as_deref(), args);
        }
        Action::Studio { port } => return installed::run(*port, None),
        Action::Dev { port, workspace } if has_installed_studio() => {
            return installed::run(*port, workspace.as_deref());
        }
        _ => {}
    }
    let checkout = Checkout::load()?;
    match cli.action {
        Action::Release(_) => unreachable!(),
        #[cfg(unix)]
        Action::Plan(_) | Action::Trace(_) => unreachable!(),
        Action::Acceptance { .. }
        | Action::Studio { .. }
        | Action::Spec(_)
        | Action::Mandate(_) => unreachable!(),
        #[cfg(unix)]
        Action::Dev { port, workspace } => checkout.dev(port, workspace),
        #[cfg(not(unix))]
        Action::Dev { .. } => {
            bail!("Install a bundled Forgegentic release to start Studio on Windows.")
        }
        Action::ImportStudio { from, workspace } => {
            let workspace = expand_home(&workspace.unwrap_or_else(|| checkout.root.clone()))?;
            let repository = stdout(
                Command::new("git")
                    .arg("-C")
                    .arg(workspace)
                    .args(["rev-parse", "--show-toplevel"]),
            )?;
            let repository = PathBuf::from(repository).canonicalize()?;
            let _lock = checkout.lock("dev.lock")?;
            checked(
                Command::new("node")
                    .arg(checkout.root.join("apps/prototype/import-studio.mjs"))
                    .arg(match from {
                        ImportSource::Json => "json",
                        ImportSource::Postgres => "postgres",
                    })
                    .arg(&repository)
                    .env("FORGEGENTIC_STUDIO_ROOT", checkout.state.join("studio"))
                    .env("FORGEGENTIC_STUDIO_ENGINE", env::current_exe()?)
                    .env("FORGEGENTIC_DATABASE_NAMESPACE", &checkout.owner),
            )
        }
        Action::Deploy {
            target: Target::Gcp,
            min,
            max,
            config,
            github,
            source_ref,
        } => cloud::deploy(
            &checkout,
            &config,
            min,
            max,
            github.as_deref(),
            source_ref.as_deref(),
        ),
        Action::Undeploy {
            config,
            delete_database,
        } => cloud::undeploy(&checkout, config, delete_database),
    }
}

struct Checkout {
    root: PathBuf,
    legacy_root: PathBuf,
    state: PathBuf,
    owner: String,
    legacy_owner: String,
}

impl Checkout {
    fn load() -> Result<Self> {
        let root = match env::var_os("FORGEGENTIC_CHECKOUT") {
            Some(path) => PathBuf::from(path),
            None => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."),
        }
        .canonicalize()?;
        let legacy_root = root.with_file_name("forgentic");
        let owner = digest(root.as_os_str().as_encoded_bytes())[..24].to_owned();
        let legacy_owner = digest(legacy_root.as_os_str().as_encoded_bytes())[..24].to_owned();
        let configured = env::var_os("FORGEGENTIC_HOME").or_else(|| env::var_os("FORGENTIC_HOME"));
        let home = match configured.filter(|value| !value.is_empty()) {
            Some(path) => std::path::absolute(expand_home(Path::new(&path))?)?,
            None => env::var_os("XDG_STATE_HOME")
                .map(PathBuf::from)
                .unwrap_or(home_dir()?.join(".local/state"))
                .join("forgegentic"),
        };
        let mut state = std::path::absolute(home.join(&owner))?;
        let legacy_home = if env::var_os("FORGEGENTIC_HOME")
            .or_else(|| env::var_os("FORGENTIC_HOME"))
            .is_some_and(|value| !value.is_empty())
        {
            home
        } else {
            home.with_file_name("forgentic")
        };
        let legacy_state = std::path::absolute(legacy_home.join(&legacy_owner))?;
        if !state.exists() && legacy_state.is_dir() {
            state = legacy_state;
        }
        Ok(Self {
            root,
            legacy_root,
            state,
            owner,
            legacy_owner,
        })
    }

    fn lock(&self, name: &str) -> Result<File> {
        fs::create_dir_all(&self.state)?;
        let file = File::options()
            .create(true)
            .append(true)
            .open(self.state.join(name))?;
        file.try_lock()
            .context("Could not lock this checkout. Check for another Forgegentic operation.")?;
        Ok(file)
    }

    #[cfg(unix)]
    fn dev(&self, port: u16, workspace: Option<PathBuf>) -> Result<()> {
        for program in ["node", "npm", "git", "sqlite3", "codex"] {
            ensure!(
                env::split_paths(&env::var_os("PATH").unwrap_or_default()).any(|dir| {
                    use std::os::unix::fs::PermissionsExt;
                    dir.join(program)
                        .metadata()
                        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
                }),
                "Install {program} and put it on PATH before starting development."
            );
        }
        ensure!(
            stdout(Command::new("node").arg("--version"))?.starts_with("v24."),
            "Forgegentic development requires Node.js 24."
        );
        let workspace =
            expand_home(&workspace.unwrap_or_else(|| self.root.clone()))?.canonicalize()?;
        let repository = PathBuf::from(stdout(
            Command::new("git")
                .arg("-C")
                .arg(workspace)
                .args(["rev-parse", "--show-toplevel"]),
        )?)
        .canonicalize()?;
        let lock = self.lock("dev.lock")?;
        let studio = self.root.join("apps/prototype");
        let marker = studio.join("node_modules/.forgegentic-lock");
        let lock_digest = digest(&fs::read(studio.join("package-lock.json"))?);
        let vite = studio.join("node_modules/vite/bin/vite.js");
        if fs::read_to_string(&marker).ok().as_deref() != Some(&lock_digest) || !vite.is_file() {
            checked(
                Command::new("npm")
                    .args(["ci", "--ignore-scripts"])
                    .current_dir(&studio),
            )?;
            fs::write(marker, lock_digest)?;
        }

        let engine = env::current_exe()?;
        let state = self.state.join("studio");
        let mut command = Command::new("node");
        codex_model::configure(&mut command);
        command
            .current_dir(studio)
            .arg(vite)
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .env("FORGEGENTIC_ENGINE", &engine)
            .env("FORGEGENTIC_STUDIO_ENGINE", &engine)
            .env("FORGEGENTIC_STUDIO_ROOT", &state)
            .env("FORGEGENTIC_DATABASE_NAMESPACE", &self.owner)
            .env("FORGEGENTIC_STUDIO_REPOSITORY", &repository);
        for prefix in ["FORGEGENTIC_", "FORGENTIC_"] {
            for suffix in ["STUDIO_REPOSITORIES", "REVIEW_RUN", "INTEGRATION_RUN"] {
                command.env_remove(format!("{prefix}{suffix}"));
            }
        }
        println!("Workspace: {}", repository.display());
        println!("Development state: {}", state.display());
        // SAFETY: the descriptor remains open across exec to keep the workspace locked.
        ensure!(
            unsafe { libc::fcntl(lock.as_raw_fd(), libc::F_SETFD, 0) } != -1,
            "Could not pass the development lock to Vite."
        );
        Err(command.exec().into())
    }
}

fn home_dir() -> Result<PathBuf> {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    env::var_os(variable)
        .map(PathBuf::from)
        .with_context(|| format!("{variable} is required for the default state path."))
}

fn expand_home(path: &Path) -> Result<PathBuf> {
    match path.strip_prefix("~") {
        Ok(suffix) => Ok(home_dir()?.join(suffix)),
        Err(_) => Ok(path.to_owned()),
    }
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn checked(command: &mut Command) -> Result<()> {
    let status = command
        .status()
        .with_context(|| format!("Could not start {:?}", command.get_program()))?;
    ensure!(
        status.success(),
        "{:?} exited with {status}",
        command.get_program()
    );
    Ok(())
}

fn captured(command: &mut Command) -> Result<Output> {
    command
        .output()
        .with_context(|| format!("Could not start {:?}", command.get_program()))
}

fn stdout(command: &mut Command) -> Result<String> {
    let output = captured(command)?;
    ensure!(
        output.status.success(),
        "{:?} exited with {}",
        command.get_program(),
        output.status
    );
    Ok(String::from_utf8(output.stdout)?.trim().to_owned())
}

fn resolve_commit(repo: &Path, reference: &str) -> Result<String> {
    let revision = stdout(Command::new("git").arg("-C").arg(repo).args([
        "rev-parse",
        "--verify",
        "--end-of-options",
        &format!("{reference}^{{commit}}"),
    ]))?;
    if revision.len() < 12 || !revision.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        bail!("Git did not return a commit ID.");
    }
    Ok(revision)
}
