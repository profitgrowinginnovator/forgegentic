# Installed Studio

Build a platform archive on the target host with Rust, Cargo, Node.js 24, and npm installed. Use Git Bash to run the packaging script on Windows.

```sh
sh deploy/local/package-studio.sh /tmp/forgegentic-studio.tar.gz
mkdir -p /tmp/forgegentic-studio
tar -xzf /tmp/forgegentic-studio.tar.gz -C /tmp/forgegentic-studio
/tmp/forgegentic-studio/forgegentic dev
```

Open the printed loopback URL. The runtime needs Node.js 24. The workspace workflows also use Git, SQLite, Codex, and GitHub CLI. Use `--port` to configure the loopback listener.

Archives from v0.3.1 include Studio in the executable. The first launch uses `tar` to unpack the bundled runtime into the local state directory. For v0.3.0, keep the `forgegentic-studio` directory beside the executable and launch with `forgegentic studio`. Set `FORGEGENTIC_STUDIO_RUNTIME` to use a matching external runtime. Workspace state lives under `~/.local/state/forgegentic/installed/studio` unless you set `XDG_STATE_HOME` or `FORGEGENTIC_HOME`.

To enable `cargo binstall forgegentic` for a version, upload archives named `forgegentic-v<VERSION>-<RUST_TARGET>.tar.gz` to the matching GitHub release before publishing the crate on crates.io.

## Build and publish from a workspace

Connect Codex and GitHub in Add workspace. Existing projects are cloned into Studio's state directory. GitHub history uses a dedicated branch in the same repository and follows its visibility. You can choose local history when you connect the repository.

For the built-in Rust and frontend profile, open **Workspace → Settings → Candidate verification** and detect the checks. Approving the profile prepares dependencies from the default branch's lockfiles in local Docker. Candidate checks run offline in a disposable container with no host mounts or credentials. Profile approval is kept on the operator's machine. Dependency inputs that change require a new profile.

Enable automatic builds and choose an attempt limit in the profile. When you approve a tested prototype, supply the allowed paths to start the build immediately. Leave them blank to decide scope and start the build later. Review and draft PR publication remain explicit actions.

Workspaces with a different layout can still use an operator-provided verifier. Provide a JSON map keyed by lowercase GitHub owner and repository. Each value is an argument array that starts with the absolute path to the operator-owned verification program.

```sh
export FORGEGENTIC_WORKSPACE_VERIFIERS='{"profitgrowinginnovator/forgegentic":["/absolute/path/to/trusted-verifier"]}'
./forgegentic studio
```

The verifier runs from a frozen candidate tree. If it executes candidate code, the verifier must provide its own isolation from the operator's credentials, filesystem, and network. Store its executable outside the candidate checkout. Studio passes the configured argument array directly, with no shell expansion.

After approving an interactive prototype, open **Build**, list the allowed repository-relative paths, and choose **Build approved prototype**. Studio clones the current GitHub default branch, runs the task in a bounded Codex worker, and records independent acceptance evidence. Use **Refresh candidate** to view the outcome. **Review exact candidate** shows the frozen diff and destination. **Publish draft pull request** requires approval of that commit. GitHub merge controls are separate. A changed GitHub base requires a fresh candidate.

See [workspace memory](../../docs/workspace-memory.md) for the project instructions, skills, and handoff files that carry context between runs.
