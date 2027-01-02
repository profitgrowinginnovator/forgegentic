use super::{expand_home, home_dir, stdout};
use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::{fd::AsRawFd, unix::process::CommandExt};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

const BUNDLE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/studio.tar.gz"));

pub(super) fn has_bundle() -> bool {
    !BUNDLE.is_empty()
}

fn unpack_bundle(cache: &Path) -> Result<PathBuf> {
    let runtime = cache.join(format!("{:x}", Sha256::digest(BUNDLE)));
    if runtime.join("version.txt").is_file() {
        return Ok(runtime);
    }
    fs::create_dir_all(cache)?;
    let staging = tempfile::tempdir_in(cache)?;
    let archive = staging.path().join("studio.tar.gz");
    let extracted = staging.path().join("runtime");
    fs::write(&archive, BUNDLE)?;
    fs::create_dir(&extracted)?;
    let status = Command::new("tar")
        .arg("-xzf")
        .arg(archive)
        .arg("-C")
        .arg(&extracted)
        .status()
        .context("Could not unpack the bundled Studio runtime with tar.")?;
    ensure!(
        status.success(),
        "Could not unpack the bundled Studio runtime."
    );
    if let Err(error) = fs::rename(extracted, &runtime)
        && !runtime.join("version.txt").is_file()
    {
        return Err(error).context("Could not install the bundled Studio runtime.");
    }
    Ok(runtime)
}

pub(crate) fn installed_root() -> Result<PathBuf> {
    let state_home = if let Some(home) = env::var_os("FORGEGENTIC_HOME") {
        expand_home(Path::new(&home))?
    } else {
        env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .unwrap_or(home_dir()?.join(".local/state"))
            .join("forgegentic")
    };
    let installed = state_home.join("installed");
    Ok(installed)
}

pub(crate) fn studio_root(path: &Path) -> Result<PathBuf> {
    Ok(installed_root()?.join("local-studio").join(format!(
        "{:x}",
        Sha256::digest(path.as_os_str().as_encoded_bytes())
    )))
}

pub(super) fn run(port: u16, workspace: Option<&Path>) -> Result<()> {
    let repository = workspace
        .map(|path| -> Result<PathBuf> {
            let selected = expand_home(path)?.canonicalize()?;
            let git_root = PathBuf::from(stdout(
                Command::new("git")
                    .arg("-C")
                    .arg(&selected)
                    .args(["rev-parse", "--show-toplevel"]),
            )?)
            .canonicalize()?;
            ensure!(
                selected == git_root,
                "Select a Git repository root for installed Studio."
            );
            Ok(selected)
        })
        .transpose()?;
    let engine = env::current_exe()?.canonicalize()?;
    let installed = installed_root()?;
    if repository.is_none() && env::var_os("FORGEGENTIC_LOCAL_RESTART_TOKEN").is_none() {
        let upgrades = installed.join("studio/local-upgrades");
        if let Ok(pointer) = fs::read_to_string(upgrades.join("current.json"))
            && let Ok(path) = serde_json::from_str::<PathBuf>(&pointer)
            && let Ok(target) = path.canonicalize()
            && let Ok(upgrades) = upgrades.canonicalize()
            && target.starts_with(upgrades)
            && target != engine
        {
            let mut updated = Command::new(target);
            updated
                .args(["studio", "--port", &port.to_string()])
                .env_remove("FORGEGENTIC_STUDIO_RUNTIME");
            #[cfg(unix)]
            return Err(updated.exec().into());
            #[cfg(windows)]
            {
                let status = updated
                    .status()
                    .context("Could not start updated Studio.")?;
                ensure!(status.success(), "Studio exited with {status}.");
                return Ok(());
            }
        }
    }
    let runtime = if let Some(path) = env::var_os("FORGEGENTIC_STUDIO_RUNTIME") {
        expand_home(Path::new(&path))?
    } else if has_bundle() {
        unpack_bundle(&installed.join("runtime"))?
    } else {
        engine
            .parent()
            .context("Could not locate the installed executable.")?
            .join("forgegentic-studio")
    };
    let runtime = runtime.canonicalize().context(
        "Install the complete Forgegentic Studio archive or set FORGEGENTIC_STUDIO_RUNTIME.",
    )?;
    let version = fs::read_to_string(runtime.join("version.txt"))?;
    ensure!(
        version.trim() == env!("CARGO_PKG_VERSION"),
        "Forgegentic Studio files must match the installed executable version."
    );
    let node = stdout(Command::new("node").arg("--version"))?;
    ensure!(
        node.starts_with("v24."),
        "Forgegentic Studio requires Node.js 24."
    );

    let state = match &repository {
        Some(path) => studio_root(path)?,
        None => installed.join("studio"),
    };
    fs::create_dir_all(&state)?;
    let state = state.canonicalize()?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(state.join("studio.lock"))?;
    lock.try_lock()
        .context("Could not lock installed Studio. Check for another running instance.")?;
    let mut command = Command::new("node");
    super::codex_model::configure(&mut command);
    command.env_remove("FORGEGENTIC_SELECTED_REPOSITORY");
    if let Some(path) = repository {
        command.env("FORGEGENTIC_SELECTED_REPOSITORY", path);
    }
    command
        .arg(runtime.join("installed-studio.mjs"))
        .env("FORGEGENTIC_ENGINE_VERSION", env!("CARGO_PKG_VERSION"))
        .env("FORGEGENTIC_ENGINE_TARGET", env!("STUDIO_TARGET"))
        .env(
            "FORGEGENTIC_ENGINE_BUNDLED",
            if has_bundle() && env::var_os("FORGEGENTIC_STUDIO_RUNTIME").is_none() {
                "1"
            } else {
                "0"
            },
        )
        .env("FORGEGENTIC_STUDIO_ENGINE", engine)
        .env("FORGEGENTIC_STUDIO_ROOT", state)
        .env("FORGEGENTIC_STUDIO_PORT", port.to_string());
    #[cfg(unix)]
    {
        // SAFETY: the descriptor remains open across exec to keep the state locked.
        ensure!(
            unsafe { libc::fcntl(lock.as_raw_fd(), libc::F_SETFD, 0) } != -1,
            "Could not pass the installed Studio lock to Node."
        );
        Err(command.exec().into())
    }
    #[cfg(windows)]
    {
        let status = command
            .status()
            .context("Could not start Studio with Node.")?;
        ensure!(status.success(), "Studio exited with {status}.");
        Ok(())
    }
}

// A Studio update changes the active engine without replacing the Cargo launcher.
// Never delegate to an older release, a pending transaction or an unverified path.
fn acceptance_upgrade(installed: &Path) -> Result<Option<PathBuf>> {
    let upgrades = installed.join("studio/local-upgrades");
    let receipt = upgrades.join("update.json");
    if !receipt.try_exists()? {
        return Ok(None);
    }
    let update: serde_json::Value = serde_json::from_slice(&fs::read(receipt)?)?;
    if update["status"] != "implemented" {
        return Ok(None);
    }
    let release = |version: &str| -> Option<[u64; 3]> {
        version
            .split('.')
            .map(str::parse)
            .collect::<Result<Vec<_>, _>>()
            .ok()?
            .try_into()
            .ok()
    };
    let version = update["version"].as_str().and_then(release);
    if version <= release(env!("CARGO_PKG_VERSION")) {
        return Ok(None);
    }
    let path: PathBuf = serde_json::from_slice(&fs::read(upgrades.join("current.json"))?)?;
    let target = path.canonicalize()?;
    ensure!(
        target.starts_with(upgrades.canonicalize()?) && target.is_file(),
        "Invalid active Studio engine path"
    );
    let hash = format!("{:x}", Sha256::digest(fs::read(&target)?));
    ensure!(
        update["expected"].as_str() == Some(hash.as_str()),
        "Active Studio engine digest mismatch"
    );
    Ok(Some(target))
}

pub(super) fn acceptance(workspace: Option<&Path>, args: &[std::ffi::OsString]) -> Result<()> {
    let installed = installed_root()?;
    if workspace.is_none()
        && has_bundle()
        && let Some(target) = acceptance_upgrade(&installed)?
    {
        ensure!(
            target != env::current_exe()?.canonicalize()?,
            "Studio receipt version mismatch"
        );
        let status = Command::new(target)
            .arg("acceptance")
            .args(args)
            .env_remove("FORGEGENTIC_STUDIO_RUNTIME")
            .status()?;
        ensure!(
            status.success(),
            "Updated Studio acceptance operation failed"
        );
        return Ok(());
    }
    let state = match workspace {
        Some(path) => studio_root(&path.canonicalize()?)?,
        None => installed.join("studio"),
    };
    let runtime = if has_bundle() {
        unpack_bundle(&installed.join("runtime"))?
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../apps/prototype")
    };
    let mut command = Command::new("node");
    command.env_remove("FORGEGENTIC_REPAIR_CHECKOUT");
    if args.first().is_some_and(|s| s == "repair-intake") {
        let path = workspace.context("Use repair-intake with --workspace CHECKOUT")?;
        command.env("FORGEGENTIC_REPAIR_CHECKOUT", path.canonicalize()?);
    }
    let status = command
        .arg(runtime.join("studio-acceptance-cli.mjs"))
        .arg(state)
        .arg(env!("CARGO_PKG_VERSION"))
        .args(args)
        .status()?;
    ensure!(status.success(), "Acceptance operation failed");
    Ok(())
}

#[cfg(test)]
mod acceptance_upgrade_tests {
    use super::*;

    #[test]
    fn only_follow_newer_committed_engine_with_matching_digest() -> Result<()> {
        let root = tempfile::tempdir()?;
        let dir = root.path().join("studio/local-upgrades");
        fs::create_dir_all(&dir)?;
        let binary = dir.join("engine");
        fs::write(&binary, b"verified")?;
        fs::write(dir.join("current.json"), serde_json::to_vec(&binary)?)?;
        let receipt = |version: &str, status: &str| {
            fs::write(dir.join("update.json"), serde_json::json!({
                "version":version,"status":status,"expected":format!("{:x}", Sha256::digest(b"verified"))
            }).to_string())
        };
        receipt("1.0.3", "implemented")?;
        assert!(acceptance_upgrade(root.path())?.is_none());
        receipt("100.0.0", "checking")?;
        assert!(acceptance_upgrade(root.path())?.is_none());
        receipt("100.0.0", "implemented")?;
        assert_eq!(
            acceptance_upgrade(root.path())?,
            Some(binary.canonicalize()?)
        );
        fs::write(binary, b"changed")?;
        assert!(acceptance_upgrade(root.path()).is_err());
        Ok(())
    }
}
