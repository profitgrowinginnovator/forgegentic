# Installed Studio

## Upgrade from a published release

Validate a published version alongside trusted Stable. From outside the checkout, use a fresh install root for each release. This example pins v0.3.4. Substitute the intended published version for later upgrades.

```sh
version=0.3.4
root="$HOME/.local/opt/forgegentic/$version"
mkdir -p "$root/bin"
cargo binstall --version "=$version" --install-path "$root/bin" forgegentic
"$root/bin/forgegentic" --version
```

Compare the output with the [GitHub release](https://github.com/profitgrowinginnovator/forgegentic/releases). For manual installation, extract the matching OS and CPU archive from that release into a separate directory and check its executable with `--version`. Keep Stable and release installations outside workspace and candidate checkouts. Never overwrite Stable with a candidate.

Stop the running instance before opening the same workspace with the new version. Retain the existing state directory and environment across upgrades. Studio uses `$FORGEGENTIC_HOME/installed/studio` when configured, otherwise `$XDG_STATE_HOME/forgegentic/installed/studio`, defaulting to `~/.local/state/forgegentic/installed/studio`.

Run `"$root/bin/forgegentic" dev`, open the printed loopback URL and confirm that workspaces and history are present. After validation, point your usual launcher at the published executable. For a PATH upgrade, check `command -v forgegentic` and `forgegentic --version` before restarting.

## Build a local archive

Build a platform archive on the target host with Rust, Cargo, Node.js 24, and npm installed. Use Git Bash to run the packaging script on Windows.

```sh
sh deploy/local/package-studio.sh /tmp/forgegentic-studio.tar.gz
mkdir -p /tmp/forgegentic-studio
tar -xzf /tmp/forgegentic-studio.tar.gz -C /tmp/forgegentic-studio
/tmp/forgegentic-studio/forgegentic dev
```

Open the printed loopback URL. The runtime needs Node.js 24. The workspace workflows also use Git, SQLite, Codex, and GitHub CLI. Use `--port` to configure the loopback listener.

Archives from v0.3.1 include Studio in the executable. The first launch uses `tar` to unpack the bundled runtime into the local state directory. For v0.3.0, keep the `forgegentic-studio` directory beside the executable and launch with `forgegentic studio`. Set `FORGEGENTIC_STUDIO_RUNTIME` to use a matching external runtime.

To enable `cargo binstall forgegentic` for a version, upload archives named `forgegentic-v<VERSION>-<RUST_TARGET>.tar.gz` to the matching GitHub release before publishing the crate on crates.io.

## Configure verification in current development Studio

The following workspace and review steps describe the development build. Published v0.3.3 predates some of these controls.

Connect Codex and GitHub in Add workspace. Existing projects are cloned into Studio's state directory. GitHub history uses a dedicated branch in the same repository and follows its visibility. You can choose local history when you connect the repository.

For the built-in Rust and frontend profile, open **Workspace → Settings → Candidate verification** and detect the checks. Approving the profile prepares dependencies from the default branch's lockfiles in local Docker. Candidate checks run offline in a disposable container with no host mounts or credentials. Profile approval is kept on the operator's machine. Dependency inputs that change require a new profile.

The operator approves the verification profile, attempt limit and writable repository paths before automatic execution. For this pilot the only approved paths are `docs/workspace-memory.md` and `deploy/local/README.md`. Repository instructions and skills cannot widen that scope.

The example below assumes trusted Stable is installed in `~/.cargo/bin`. Workspaces with a different layout can still use an operator-provided verifier. Provide a JSON map keyed by lowercase GitHub owner and repository. Each value is an argument array that starts with the absolute path to the operator-owned verification program.

```sh
export FORGEGENTIC_WORKSPACE_VERIFIERS='{"profitgrowinginnovator/forgegentic":["/absolute/path/to/trusted-verifier"]}'
"$HOME/.cargo/bin/forgegentic" dev
```

The verifier runs from a frozen candidate tree. If it executes candidate code, the verifier must provide its own isolation from the operator's credentials, filesystem, and network. Store its executable outside the candidate checkout. Studio passes the configured argument array directly, with no shell expansion.

## Review and publish in current development Studio

1. Test and approve the prototype. Approval automatically starts **Build** and **Verify**. Studio pins the GitHub default branch and runs a bounded worker. Independent verification must pass on the frozen candidate before Studio opens **Review**.
2. Confirm the repository, destination branch, baseline and candidate SHA. Expand each file in **Changes** to inspect its diff. **Project documents** renders Markdown and offers **Source** and **Diff**. In **Verification**, check the results and expand the logs for evidence against the acceptance criteria.
3. For a correction, choose **Request rework** on that verified candidate. Explain what to keep and what failed. Optionally include the selected document. Submitting feedback starts a fresh build and verification. Review history retains the earlier candidate. When Review reopens, compare the replacement with the feedback and inspect its complete diff and new results.
4. If requirements changed, use **Rework idea**, enter the reason and revised brief, choose **Save rework** and restart discovery. Test and approve the revised prototype before continuing.
5. If the GitHub base has changed, stop publication. Build a fresh candidate from the updated base, repeat independent verification and review the new commit. Prior approval does not carry over.
6. Select **Approve deploy** to authorize the exact verified commit for a pull request and merge. For a candidate with an existing draft, use the same button in **Deploy**. Studio opens or reuses the PR, marks it ready, and waits for GitHub checks and required reviews. If the approved commit or its base changes, review a fresh candidate. Studio resumes pending approvals on restart. When the repository profile describes an executable release, the same approval also covers its displayed release plan. GitHub’s required checks and independent reviews still apply.

## Release authority

The operator controls release settings, credentials, target and authorized revision. A repository deployment manifest is **proposed only** and has no execution authority. Verification approval grants no deployment permission.

For Studio, an authorized maintainer tags the reviewed merged commit with the release version (`v*`). The [Studio release workflow](../../.github/workflows/studio-release.yml) checks native installation and launch on macOS, Windows and Ubuntu, publishes platform archives to GitHub Releases and then publishes the crate. Wait for publication before upgrading. Linux candidate checks cannot establish native macOS or Windows behavior.

## Pilot acceptance evidence

As a reviewer, I need to trace a change from the pinned base to the installed release. Record observed results and untested steps in the [workspace handoff](../../docs/workspace-memory.md).

| Test | Expected evidence |
| --- | --- |
| Run `git diff --name-only "$BASE" "$CANDIDATE"` and `git diff --check "$BASE" "$CANDIDATE"` with the recorded SHAs | Exactly the two approved Markdown files and no whitespace errors. Design specifications, application code, workflows, dependencies and infrastructure stay unchanged. |
| Follow the correction and changed-base cases above | Each replacement has a new SHA, independent results and fresh review. Deploy approval applies to that exact SHA. |
| Inspect [Repository verification](../../.github/workflows/repository-verification.yml) on the PR head | `engine/target/debug/forgegentic verifier-suite-run` passes code and unit checks, functional tests, scope and publication checks, and 50 correct CLI evaluations in at most 10 seconds. |
| Follow the upgrade steps on the target platform | The installed version matches the published release and existing workspace history opens. |

## Repository release handoff

Add `.forgegentic/release.json` to the GitHub default branch to tell development Studio how to release a merged change. Studio reads the profile at a pinned default branch commit and shows the release state in the idea’s **Deploy** stage. The profile defines a plan. A local operator approves each GitHub action using the connected account.

| Trigger | Profile fields | Completion evidence |
| --- | --- | --- |
| `git_tag` | `workflow`, `versionSource` with a `path` and `format` of `cargo`, `json`, or `text`, and optional `tagPrefix` | Successful workflow run and a published GitHub Release for the exact tag and commit. An optional `registry` also checks crates.io publication. |
| `github_workflow` | `workflow` and optional `artifact` name | Successful dispatch on a dedicated tag pinned to the merged commit. The workflow must accept `workflow_dispatch` on that ref. |
| `on_merge` | `workflow` and optional `artifact` name | An existing successful push run for the merged commit and base branch. |
| `external` | No additional fields | An operator-recorded HTTPS receipt. Studio displays it as recorded evidence. |

Set `policy` to `ask` to expose the approval step for a tag or dispatch. Set it to `observe` when an existing service triggers releases. Set `versioning.strategy` to `patch` to let Studio prepare and publish a version bump from the same Deploy stage. The optional `versioning.companions` list names additional version metadata such as a local Cargo.lock package entry. Approval covers the prepared release PR and the corresponding version tag after GitHub permits its merge. Use `guide` to link a tracked Markdown deployment runbook. Keep workflow definitions and permissions in GitHub. Studio does not approve environments or supply deployment credentials through the profile.

For Forgegentic, the [repository release profile](../../.forgegentic/release.json) uses the Cargo version and checks both GitHub Releases and crates.io. Successful CI on the default branch verifies installation. Release publication runs on a version tag.

### GitHub history size

Studio saves compact JSON on the dedicated state branch. Once a save exceeds 1 MiB of compact JSON, Studio writes a version 2 document with a gzip-compressed, base64-encoded payload. Upgrade all Studio clients sharing the branch before crossing this threshold. Clients through 1.0.15 cannot read version 2. The stored document must fit 1 MiB and the expanded history must fit 16 MiB. An oversized save leaves the previous commit intact.

### Cross-device attachments (Studio 1.0.17)

Install Studio 1.0.17 or newer on both machines and open the same GitHub-backed workspace. Studio stores the original idea files under `idea-files/v1/<sha256>` on the repository's dedicated `forgegentic-state` branch. **Public repositories have public attachments.** Private repositories restrict attachment access to their readers. This applies to existing submissions as well as new ones, including pending uploads and prior versions. Deleting a working copy does not erase Git history. Use local history for material that should stay on one device.

Open the workspace first on a device with the original files. Studio automatically backfills verified attachments and downloads missing files in the background. To explicitly reconcile the workspace or retry an interrupted transfer, use this command on either machine with the actual repository name.

```sh
forgegentic acceptance sync-files OWNER/REPO
```

The command reports how many attachment records were verified. Identical uploads share one stored object. Studio checks SHA-256 and byte counts, expands ZIPs under the original validation limits and builds new manifests with local paths. It refuses conflicting file contents. Each original upload can be up to 50,000,000 bytes. Files that are absent from every device and GitHub require the original bytes. Legacy files with names only must be resubmitted with checksums.

Sync covers GitHub-backed desktop Studio workspaces. It does not transfer credentials, checkouts, running processes or the local acceptance receipt store.

### Generated design recovery (Studio 1.0.19)

GitHub-backed Studio stores generated HTML under `designs/v1/<sha256>.html`
on the same workspace history branch. **Public workspaces publish the HTML
publicly**, including generated discovery drafts and previous prototype revisions.
Use local storage for designs that must remain on one device.

Upgrade both machines. Open the workspace on the machine with the original
design first, then on the new machine. To reconcile immediately, run
`forgegentic acceptance sync-files OWNER/REPO` with the same account and
workspace settings. This checks both source attachments and generated designs.

Studio checks the exact SHA-256 before uploading or restoring HTML. If neither
the cache nor GitHub contains it, Studio checks matching local candidate attempts
and the recorded discovery run. Conflicting files are preserved for inspection.
A successful transfer changes neither the prototype digest nor its approval.

### Codex model recovery (Studio 1.0.20)

Installed Studio and `forgegentic dev` ask the local Codex CLI for its configuration at startup. For a ChatGPT account using the OpenAI provider, Studio checks a pinned model against the account catalog, including hidden entries. If the pin is missing from the catalog, Studio prints the selected default and uses it for workers in that session. Tasks with an explicit model keep their selection.

The check starts no model turn and leaves Codex configuration files unchanged. If Codex is unavailable, the catalog is incomplete or the check times out, Studio keeps the existing settings. Restart Studio after changing accounts or model settings to repeat the check.

### Reviewing a candidate during GitHub rate limits (Studio 1.0.21)

If GitHub cannot confirm the release plan, Studio keeps the verified changes, project documents and verification results available for review. Deployment stays disabled. Refresh the review when GitHub access recovers to fetch the plan for the same candidate. A release lookup failure alone does not require a rebuild.

Studio still checks repository access and the workspace history branch on each read. It reuses the in-memory history document only when GitHub confirms the same branch ID and commit. If the workspace itself is unavailable, retry after access returns. Writes always fetch the remote document and check the expected branch head.

### Signed decisions in offline browser checks

For a journey that needs an independent signed file, track `forgegentic.verify/reviewer.json` in the candidate. For example, `{"4":"Signed decision"}` selects the visible file input labelled “Signed decision” before the fourth approved action. Steps start at one. Omit the file for ordinary click journeys.

Start a disposable test reviewer from `forgegentic.verify/ux.sh` in each isolated viewport. Register its fresh public key in the test workspace using the application's trust mechanism. Once the test proposal exists, sign that exact proposal and action using the application protocol and atomically rename the 64-byte binary signature to `/work/review-4.sig`. The browser waits up to five seconds for the file. It uploads the bytes through the form and checks the original expected outcome. No real reviewer credentials or production approvals belong in this environment.

Test absent, invalid and valid decisions separately. A denial test alone cannot establish a successful handoff. Use **Fix and rebuild** for an unmet journey expectation. Retrying an unchanged snapshot cannot add a missing fixture or implement a missing operation.
