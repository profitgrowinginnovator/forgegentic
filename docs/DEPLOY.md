# Deploy and release Forgegentic

Forgegentic publishes its installed Studio through GitHub Releases and crates.io. The [release profile](../.forgegentic/release.json) declares the version files, tag trigger, and publication checks. For other repositories, Deploy can follow an Actions workflow, watch an on-merge release, or link an external release receipt. Repositories without a release profile can keep their existing deployment process.

## Publish from Studio

Choose **Approve deploy** on the verified candidate. Studio shows the release version before approval. If the Cargo version is already published, the same approval prepares the next patch version in `engine/Cargo.toml` and the matching local package entry in `engine/Cargo.lock`. Studio opens a release PR and shows its progress on the original work item. The release PR must pass the normal GitHub checks and required reviews. Studio resumes after they pass. If the change was merged before a release was included in its approval, **Work → Deploy** offers the release approval there.

After the approved release revision is merged, Studio tags that revision. The [release workflow](../.github/workflows/studio-release.yml) checks installation on six native targets, uploads the GitHub release archives, and publishes the crate. Studio checks both destinations before reporting publication. A repo’s version files and executable release settings belong in its reviewed profile. This runbook describes the procedure and can be linked through the profile’s `guide` field.

See the [local installation guide](../deploy/local/README.md) for isolated installation and workspace state across upgrades.
