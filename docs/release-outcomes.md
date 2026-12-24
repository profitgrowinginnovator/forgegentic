# Verifying bug fixes after deployment

For GitHub deployments, a source archive confirms that a build ran. It cannot show that an installation, migration or other user operation now works. Put the original reproduction in a job that runs against the published result. For example, install from a public registry in an empty directory with compilation disabled, check the executable against the published checksum and launch it.

In `.forgegentic/release.json`, list each required job by its exact GitHub Actions display name.

```json
{
  "trigger": "github_workflow",
  "workflow": "release.yml",
  "policy": "ask",
  "dispatchDefault": true,
  "outcomeJobs": ["Install Linux", "Install macOS", "Install Windows"]
}
```

Set `dispatchDefault` only when the workflow accepts a required string input named `expected_sha`. Gate the build on `inputs.expected_sha == github.sha` and check that the branch is the protected default branch. Studio refuses to start a new release if the default branch has advanced. Without this option, workflow dispatch still uses the pinned tag.

Use unique names for terminal, read-only checks. Do not list jobs that publish, migrate data or otherwise change the deployment. A failed first run gets one automatic retry of failed jobs only when the approved revision and profile still match, the job list is complete and every unsuccessful job is a named check that failed or timed out. Missing, skipped, duplicate or wrong-revision jobs cannot prove success. Studio checks the first 100 jobs and fails closed when it cannot establish the required results.

For a bug fix without automated outcomes, provide a separate HTTPS test receipt in Deploy. The receipt is an operator assertion tied to that idea and deployment. Studio does not fetch the link or independently validate its contents. A new deployment requires fresh evidence.
