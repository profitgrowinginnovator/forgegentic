use super::{expand_home, home_dir, stdout};
use anyhow::{Context, Result, ensure};
use std::{
    env, fs,
    os::{fd::AsRawFd, unix::process::CommandExt},
    path::{Path, PathBuf},
    process::Command,
};

pub(super) fn run(port: u16) -> Result<()> {
    let engine = env::current_exe()?.canonicalize()?;
    let runtime = if let Some(path) = env::var_os("FORGEGENTIC_STUDIO_RUNTIME") {
        expand_home(Path::new(&path))?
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

    let state_home = if let Some(home) = env::var_os("FORGEGENTIC_HOME") {
        expand_home(Path::new(&home))?
    } else {
        env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .unwrap_or(home_dir()?.join(".local/state"))
            .join("forgegentic")
    };
    let state = state_home.join("installed/studio");
    fs::create_dir_all(&state)?;
    let state = state.canonicalize()?;
    let lock = fs::File::options()
        .create(true)
        .append(true)
        .open(state.join("studio.lock"))?;
    lock.try_lock()
        .context("Installed Studio is already running.")?;
    // SAFETY: the descriptor remains open across exec to keep the state locked.
    ensure!(
        unsafe { libc::fcntl(lock.as_raw_fd(), libc::F_SETFD, 0) } != -1,
        "Could not pass the installed Studio lock to Node."
    );
    Err(Command::new("node")
        .arg(runtime.join("installed-studio.mjs"))
        .env("FORGEGENTIC_STUDIO_ENGINE", engine)
        .env("FORGEGENTIC_STUDIO_ROOT", state)
        .env("FORGEGENTIC_STUDIO_PORT", port.to_string())
        .exec()
        .into())
}
