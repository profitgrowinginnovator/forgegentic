# Forgegentic

**Describe a problem in your own words. Try a prototype. Decide what ships next.**

Vibe coding made it possible to turn a conversation into working software. We believe the next vibe coding revolution will make the whole process available to anyone, from choosing which idea deserves attention to improving a service people already use.

Forgegentic Studio lets the person who knows the problem guide the work. You manage ideas, validate prototypes and decide when a solution is ready. Forgegentic builds the changes, runs checks and brings the results back for review before deployment.

[Run Studio locally](#run-studio-locally) · [Product vision](docs/VISION.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) · [forgegentic.com](https://forgegentic.com)

## From an idea to a working service

Imagine you organise volunteers. Someone cancels a shift, and you spend the afternoon calling people to find cover. You already know enough to describe the software you need.

> When a volunteer cancels, offer the shift to the waiting list. Make sure only one person can claim it.

### Choose what to work on

Capture ideas as they come up. Attach examples, give each idea a priority and rank the ones you want to start. Leave the rest in the backlog. You can put shift reminders first and save monthly reports for later.

![Studio’s prioritised list shows shift reminders first, with shift swaps and monthly reports in the backlog.](docs/screenshots/backlog.png)

### Fix a bug

In a connected GitHub workspace, use the arrow beside **New idea** and choose **Fix bug**. Describe how to reproduce the failure, what you expected and what happened. Attach logs or examples, then choose **Submit & fix bug** or **Save for later**. You can also choose **Fix bug** on an existing work report.

Studio asks the worker to reproduce the failure, add a regression test and make a targeted correction. The existing verification checks run before review. Requested interactive prototypes still go through discovery. Review the changes and approve deployment separately. [Post-deployment checks](docs/release-outcomes.md) verify the original failure against the published result.

### Validate the solution before building it

Discovery turns the request into requirements, questions and checks. Try an interactive prototype when one is available, or review the implementation report. What happens if two people accept the same shift at once? Ask for changes, attach supporting files and approve the proposal when it handles the cases that matter.

Attach HTML (`.html` or `.htm`), CSS (`.css`) and JavaScript (`.js`) to ideas, prototype revisions and change requests. Upload them together or in a ZIP. Studio treats them as reference files and does not run them as a live website.

![Prototype review for filling cancelled shifts, with a single-claim acceptance criterion and controls to request changes or approve.](docs/screenshots/prototype.png)

### Build, verify, review and deploy

Forgegentic builds a candidate and runs the project's configured checks. Review the proposed changes and the evidence from verification. If a check fails, request a fix and rebuild in Studio. When you're satisfied, approve the release for the intended environment and check that the deployed service works.

### Turn real use into the next idea

After deployment, open **Evolve** from **Operate**. Perhaps the new system fills daytime shifts quickly, but evening shifts still go uncovered. Create a linked idea to let volunteers set their preferred hours. Start discovery now, set a prerequisite or put it in the backlog.

![Evolve shows suggested follow-ups and a form for creating a linked idea with acceptance criteria, priority and a prerequisite.](docs/screenshots/evolve.png)

*Screenshots show Forgegentic Studio v0.3.9 with a sample volunteer roster.*

## Built with Forgegentic

Forgegentic has started building its own extensions. We use the same workflow to propose improvements to Studio, review the changes and verify them before release.

We're now working on **Regentic**, with the goal of making it the first large project created entirely by Forgegentic.

## Run Studio locally

Install Node.js 24 to start Studio. On macOS and Ubuntu, install Git, SQLite, the Codex CLI, and the GitHub CLI for the discovery, build, and draft PR workflows.

Install Forgegentic from crates.io with [Cargo Binstall](https://github.com/cargo-bins/cargo-binstall) and start Studio.

```sh
cargo binstall forgegentic
forgegentic dev
```

To start it as `./forgegentic dev`, run the command from the directory containing the executable. The default is `~/.cargo/bin`. Open the loopback URL printed by Studio. For a manual installation, follow the [Studio archive instructions](deploy/local/README.md).

The release workflow checks installation and launch on macOS, Windows, and Ubuntu for x86-64 and Arm64. On Windows, use `.\forgegentic.exe dev` from the install directory. The native Windows build supports the Studio launcher and UI. Run discovery and candidate builds on macOS or Ubuntu.

### Run Studio from source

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
