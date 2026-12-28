# Deploy and release Forgegentic

Forgegentic publishes its installed Studio through GitHub Releases and crates.io. The [release profile](../.forgegentic/release.json) declares the version files, tag trigger, and publication checks. For other repositories, Deploy can follow an Actions workflow, watch an on-merge release, or link an external release receipt. Repositories without a release profile can keep their existing deployment process.

## Release metadata verification

Studio checks the proposed version commit with `verifier-suite-run` before pushing the release branch. This requires Docker and a working repository verification profile. The candidate checkout is temporary. A failed suite stops publication.

Studio follows tracked JSON manifests up to 1 MiB that contain a top-level `sha256` map keyed by repository-relative paths. It checks each changed input against its original digest before updating the dependent hashes, including references between manifests. A top-level version must match the previous release. Capture manifests with binary and build information retain the original version in `captureVersion`. Signed or independently versioned metadata, ambiguous replacements and dependency cycles require review. Other checksum formats need repository-specific support.

For an older failed version PR, Studio can append one verified metadata correction if the original version commit, branch and base still match. Unrelated failures remain visible for investigation. When a maintainer completes a corrected release separately, Studio can recognize the published version through the original release PR, matching base, profile, tag and successful workflow. This reconciliation cannot dispatch a workflow or install the changed commit.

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

### First GitHub build in local Studio

Starting an approved candidate installs missing pull request verification in a
repository with no workflow files. If there is no release profile or workflow
named for release, deployment or publishing, Studio also installs a default
branch workflow and an observe-only profile. The setup commit checks the
branch tip and preserves existing files. GitHub Actions must be enabled and
the connected account must be able to write workflow files to that branch.

The default release runs the Forgegentic verification suite on the pushed
commit. Download the verified-source artifact from the workflow run for the
source archive, revision and SHA-256 checksum. GitHub artifact retention
applies. Configure a project profile for registry publication or live deployment.

### Apple Silicon runner shortage

On a trusted Apple Silicon Mac with the packaging prerequisites and GitHub CLI,
review and fetch the exact workflow commit. Pull request workflows use the
GitHub merge commit. From the repository root run

```sh
bash deploy/local/stage-macos-arm64.sh OWNER/REPO FULL_REVIEWED_COMMIT
```

This builds and smoke-tests the archived checkout and stages a Git blob.
The account needs repository contents and Actions variable write access.
Only stage reviewed code. The repository variable FORGEGENTIC_MAC_ARM64
binds the source revision, blob and archive checksum. A matching main or tag push
requests a native build first. After 30 seconds without a runner, Linux
checks the staged archive and forwards it for packaging. A native build
failure still fails the release. Matching pull requests use the staged
archive directly to avoid granting workflow dispatch access to PR code. Already queued jobs
keep their original runner. Retry failed jobs after staging. Remove the
variable after publication to resume native builds for that commit.
