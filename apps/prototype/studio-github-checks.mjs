import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const path = '.github/workflows/forgegentic-verify.yml'
export const workflow = `name: Forgegentic verification
on:
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  verify:
    name: Verify candidate
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    env:
      REVISION: \${{ github.event.pull_request.head.sha || github.sha }}
    steps:
      - name: Select repository object format
        run: |
          if [ "\${#REVISION}" -eq 64 ]; then echo GIT_DEFAULT_HASH=sha256 >> "\$GITHUB_ENV"; fi
      - uses: actions/checkout@v5
        with:
          ref: \${{ github.event.pull_request.head.sha || github.sha }}
          persist-credentials: false
      - name: Verify the exact revision with the pinned Forgegentic CLI
        run: |
          set -eu
          test "\$(git rev-parse HEAD)" = "\$REVISION"
          archive="\$RUNNER_TEMP/forgegentic.tar.gz"
          curl --fail --silent --show-error --location --retry 3 \\
            https://github.com/profitgrowinginnovator/forgegentic/releases/download/v0.3.13/forgegentic-v0.3.13-x86_64-unknown-linux-gnu.tar.gz \\
            --output "\$archive"
          echo "f0117eb293e5bce949245037fb22fb98bc6b129a9e5b9bcdc06b0d82146bad27  \$archive" | sha256sum --check -
          tar -xzf "\$archive" -C "\$RUNNER_TEMP" forgegentic
          "\$RUNNER_TEMP/forgegentic" verifier-suite-run
`

export const releasePath = '.github/workflows/forgegentic-release.yml'
export const releaseProfile = JSON.stringify({
  trigger: 'on_merge', policy: 'observe', workflow: 'forgegentic-release.yml', artifact: 'verified-source',
}, null, 2) + '\n'

export const releaseWorkflow = `name: Forgegentic source release
on:
  push:
    branches: ['**']

permissions:
  contents: read

jobs:
  release:
    if: github.ref_name == github.event.repository.default_branch
    name: Release verified source
` + workflow.slice(workflow.indexOf('    runs-on:')).replaceAll('github.event.pull_request.head.sha || ', '') +
`      - name: Package verified revision
        run: |
          git archive --format=tar.gz --output="$RUNNER_TEMP/verified-source.tar.gz" "$GITHUB_SHA"
          cd "$RUNNER_TEMP"
          echo "$GITHUB_SHA" > revision.txt
          sha256sum verified-source.tar.gz >> revision.txt
      - uses: actions/upload-artifact@v7
        with:
          name: verified-source
          if-no-files-found: error
          path: |
            \${{ runner.temp }}/verified-source.tar.gz
            \${{ runner.temp }}/revision.txt
`

async function github(args, input) {
  const request = exec('gh', ['api', '--hostname', 'github.com', ...args], {
    timeout: 30000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1' },
  })
  if (input) request.child.stdin.on("error", () => {}).end(JSON.stringify({query:operation,variables:{input}}))
  return JSON.parse((await request).stdout)
}

const operation = `mutation($input:CreateCommitOnBranchInput!) {
  createCommitOnBranch(input:$input) { commit { oid } }
}`

// Pin both inspection and the write. Never modify an existing workflow or
// pass application text, checkout contents or credentials to a generated job.
export async function ensureChecks(repository, api = github, expectedHead) {
  const slug = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/.exec(repository)?.[1]
  if (!slug || slug.split('/').some(part => /^\.+$/.test(part))) throw Error('Invalid GitHub repository.')
  const repo = 'repos/' + slug
  async function inspect() {
    const { default_branch: branch, full_name: name } = await api([repo])
    if (name?.toLowerCase() !== slug.toLowerCase() || !branch) throw Error('Check the GitHub workspace connection.')
    const { sha } = await api([repo + '/commits/' + encodeURIComponent(branch), '--jq', '{sha: .sha}'])
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw Error('Could not pin the default branch.')
    async function list(tree) {
      const result = await api([repo + '/git/trees/' + tree])
      if (result.truncated || !Array.isArray(result.tree)) throw Error('Could not check GitHub workflow paths.')
      return result.tree
    }
    async function directory(entries, name) {
      const entry = entries.find(item => item.path === name)
      if (!entry) return []
      if (entry.type !== 'tree') throw Error('Setup path is not a directory.')
      return list(entry.sha)
    }
    const root = await list(sha)
    const files = await directory(await directory(root, '.github'), 'workflows')
    const config = await directory(root, '.forgegentic')
    const additions = []
    function add(path, text) {
      // Checkout v5 treats SHA-256 IDs as branch names. Fetch by ref
      // and keep the exact revision assertion before verification.
      if (sha.length === 64 && path.endsWith('.yml')) {
        text = text.replace(/          ref: .*/, "          ref: ${{ github.event.pull_request.number && format('refs/pull/{0}/head', github.event.pull_request.number) || github.ref }}")
      }
      additions.push({ path, contents: Buffer.from(text).toString('base64') })
    }
    if (!files.some(item => /\.ya?ml$/i.test(item.path))) add(path, workflow)
    if (!config.some(item => item.path === 'release.json') &&
        !files.some(item => /release|publish|deploy/i.test(item.path))) {
      // Empty starter projects acquire their suite in the first candidate.
      // Avoid an unverified release on the configuration-only push.
      const hasSuite = root.some(entry => entry.path === 'forgegentic.verify')
      add(releasePath, hasSuite ? releaseWorkflow : releaseWorkflow.replace("    branches: ['**']",
        "    branches: ['**']\n    paths-ignore: ['.github/workflows/forgegentic-*.yml', '.forgegentic/release.json']"))
      add('.forgegentic/release.json', releaseProfile)
    }
    return { branch, sha, additions, existing: !additions.length }
  }
  const current = await inspect()
  if (current.existing) return 'existing'
  if (expectedHead && current.sha !== expectedHead) throw Error('Default branch advanced before setup.')
  const permissions = await api([repo + '/actions/permissions'])
  if (!permissions.enabled) throw Error('Enable GitHub Actions for this repository before building.')
  const input = {
    branch: { repositoryNameWithOwner: slug, branchName: current.branch },
    expectedHeadOid: current.sha,
    message: { headline: 'Set up Forgegentic checks and verified source delivery' },
    fileChanges: { additions: current.additions },
  }
  try {
    const response = await api(['graphql', '--input', '-'], input)
    if (!response.data?.createCommitOnBranch?.commit?.oid) throw Error()
    return 'installed'
  } catch {
    if ((await inspect()).existing) return 'existing'
    throw Error('Could not install GitHub checks. Check workflow write access and branch protection, then retry the build.')
  }
}
