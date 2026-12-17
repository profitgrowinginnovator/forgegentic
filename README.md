# Forgegentic

**An agentic platform for going from idea to build, test, deploy, and continuous evolution.**

Bring an idea into Forgegentic Studio, turn it into a prototype you can review, and carry it through build and verification. Keep the decisions and evidence attached to the work so you can see what shipped, how it was tested, and what to improve in the next iteration.

We’re building toward a future where anyone can describe a complex software solution in plain language, try it before it ships, and guide its deployment, operation, and evolution without needing to become a software engineer. Forgegentic puts the work and its evidence in one place so the person who understands the problem can also steer the result.

The development Studio connects to a local Git checkout. It brings together idea intake, Codex-assisted discovery, prototype review, the Rust workflow engine, and local Docker release actions.

[forgegentic.com](https://forgegentic.com) · [Product vision](docs/VISION.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md)

## Run Studio locally

Use the [installed Studio archive](deploy/local/README.md) to run the workspace outside a development checkout. It supports connecting GitHub workspaces, planning work, reviewing verified candidates, and publishing draft PRs after approval. The development entry point below runs Studio from source.

From the Forgegentic checkout, start Studio and open the loopback URL printed by the command.

```sh
./forgegentic dev
```

You’ll need Rust and Cargo, Node.js 24 with npm, Git, sqlite3, and an authenticated Codex CLI. Register the checkout from **Add workspace**, then submit an idea. Use `--workspace` to point Studio at another local Git checkout.

```sh
./forgegentic dev --workspace /path/to/local/checkout
```

Use `--port` to choose a port and `FORGEGENTIC_HOME` to set the parent directory for local workspace state. If you have a running Docker daemon, set `FORGEGENTIC_STUDIO_DOCKER=1` to enable optional release actions inside Studio.

Studio stores history in JSON by default. To use PostgreSQL locally, install the PostgreSQL client (`psql`) and provide a connection URL with `FORGEGENTIC_DATABASE_URL` when starting Studio. Studio initializes an empty database namespace for this checkout on first connection. Existing JSON history remains in its local state directory.

```sh
FORGEGENTIC_DATABASE_URL='postgresql://localhost/forgegentic' ./forgegentic dev
```

To share versioned JSON history with another Studio instance, use a dedicated branch in a GitHub repository. Sign in with `gh auth login` and create the `forgegentic-state` branch in your history repository. Start Dev with the workspace and history repository names.

```sh
FORGEGENTIC_WORKSPACE_GITHUB=OWNER/SOURCE_REPO \
FORGEGENTIC_GITHUB_STATE_REPOSITORY=OWNER/HISTORY_REPO \
./forgegentic dev
```

Set `FORGEGENTIC_GITHUB_STATE_BRANCH` to use a different non-default branch. The workspace GitHub name identifies the local checkout in shared history. The history repository can be the same repository or a private companion repository.

## Deploy to Google Cloud Run

Push your Forgegentic revision to GitHub. With Docker and the Google Cloud CLI installed, create a `gcp-config.json` that points to your Google credential file and project.

```json
{
  "credentials_file": "/path/outside/checkout/google-credentials.json",
  "project": "my-google-project",
  "region": "us-central1"
}
```

Deploy the pushed branch with the Rust CLI.

```sh
./forgegentic deploy --target gcp \
  --github OWNER/REPO --ref refs/heads/BRANCH \
  --min 0 --max 10 --config gcp-config.json
```

The CLI builds the pushed revision and deploys Studio to a private Cloud Run service. Cloud Studio uses PostgreSQL by default and supports GitHub-backed JSON via `github_state`. For PostgreSQL, configure `database_secret` or let the first deploy provision AlloyDB Express. See the [Cloud Run runbook](deploy/gcp/README.md) for GitHub App configuration, migration, and teardown.

## Contributing

See the [session launch guide](docs/bootstrap/SESSIONS.md), [acceptance checklist](docs/bootstrap/ACCEPTANCE.md), and [self-development roadmap](docs/bootstrap/SELF-DEVELOPMENT.md).
