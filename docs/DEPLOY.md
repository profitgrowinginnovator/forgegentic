# Deploy and release Forgegentic

Forgegentic publishes its installed Studio through GitHub Releases and crates.io. The [release profile](../.forgegentic/release.json) declares the version files, tag trigger, and publication checks. For other repositories, Deploy can follow an Actions workflow, watch an on-merge release, or link an external release receipt. Repositories without a release profile can keep their existing deployment process.

## Publish from Studio

Choose **Approve deploy** on the verified candidate. Studio shows the release version before approval. If the Cargo version is already published, the same approval prepares the next patch version in `engine/Cargo.toml` and the matching local package entry in `engine/Cargo.lock`. Studio opens a release PR and shows its progress on the original work item. The release PR must pass the normal GitHub checks and required reviews. Studio resumes after they pass. If the change was merged before a release was included in its approval, **Work → Deploy** offers the release approval there.

After the approved release revision is merged, Studio tags that revision. The [release workflow](../.github/workflows/studio-release.yml) checks installation on six native targets, uploads the GitHub release archives, and publishes the crate. Studio checks both destinations before reporting publication. A repo’s version files and executable release settings belong in its reviewed profile. This runbook describes the procedure and can be linked through the profile’s `guide` field.

## Finish a local deployment

For a local Studio deployment, publication makes the approved release available for installation. An installed Studio starting at v0.3.6 completes the following workflow for its own approved releases.

1. Run `cargo binstall` in the background to install the exact published version into a separate directory. Verify the executable version and keep the previous installation available for rollback.
2. Restart Studio with the new executable, retaining the workspace state, environment settings, and port. Once the restarted instance responds and reports the intended version, mark **Deploy** complete and move the idea to **Operate**.
3. Run a quick smoke test in **Operate**. Check that Studio serves its frontend and that the workspace and the deployed idea load from workspace history. Mark the idea **Implemented** after the smoke test passes. The candidate’s earlier verification covers feature-specific behavior.
4. If installation, restart, or the smoke test fails, restore the previous working executable and restart it with the same settings. Verify that Studio and the workspace are healthy again, record the failure and rollback, and keep the idea open for rework.

Keep Node.js 24 and cargo-binstall available to the installed launcher. Use the manual steps below to upgrade from an older launcher or to install a specific version yourself.

### Manual upgrade

Once the new release is published, leave the current Studio running while you install the new executable into a separate directory. This example installs v0.3.6. Use the version shown in the release for future upgrades.

```sh
version=0.3.6
root="$HOME/.local/opt/forgegentic/$version"
mkdir -p "$root/bin"
cargo binstall --version "=$version" --install-path "$root/bin" forgegentic
"$root/bin/forgegentic" --version
```

Confirm the version, then stop the old Studio with Ctrl+C in its terminal or through its process manager. Start the new executable with Node.js 24 active, using the same environment settings and port as before.

```sh
"$root/bin/forgegentic" dev --port 5173
```

Open the printed URL and confirm your workspaces and history are available. Keep the same `FORGEGENTIC_HOME` or `XDG_STATE_HOME` settings if you configured them. The separate installation directory preserves the previous executable for rollback.

See the [local installation guide](../deploy/local/README.md) for isolated installation and workspace state across upgrades.
