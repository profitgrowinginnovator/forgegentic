# Forgegentic

**An agentic platform for going from idea to build, test, deploy, and continuous evolution.**

Bring an idea into Forgegentic Studio, turn it into a prototype you can review, and carry it through build and verification. Keep the decisions and evidence attached to the work so you can see what shipped, how it was tested, and what to improve in the next iteration.

The development Studio connects to a local Git checkout. It brings together idea intake, Codex-assisted discovery, prototype review, the Rust workflow engine, and local Docker release actions.

[forgegentic.com](https://forgegentic.com) · [Product vision](docs/VISION.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md)

## Run Studio locally

From the Forgegentic checkout, start Studio and open the loopback URL printed by the command.

```sh
./forgegentic dev
```

You’ll need Rust and Cargo, Node.js 24 with npm, Git, sqlite3, and an authenticated Codex CLI. Register the checkout from **Add workspace**, then submit an idea. To use a different local Git repository and enable the optional Docker release actions, set both options.

```sh
FORGEGENTIC_STUDIO_DOCKER=1 ./forgegentic dev --workspace /path/to/local/checkout
```

Docker release actions require a running Docker daemon. Use `--port` to choose a port and `FORGEGENTIC_HOME` to set the parent directory for local workspace state.

## Deploy a local container

With Docker, Go, and Node.js 24 installed, build the workspace frontend from the current committed revision and serve it on loopback.

```sh
sh deploy/local/build-ui.sh . HEAD forgegentic:local
docker run --rm -p 127.0.0.1:8080:8080 forgegentic:local
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). The image serves the frontend and exposes a health check at `/healthz`. Use the development Studio for the local engine, workspace state, and Docker controls.

## Deploy to Google Cloud Run

Push your Forgegentic revision to GitHub. With Docker, Go, Node.js 24, and the Google Cloud CLI installed, create a `gcp-config.json` that points to your Google credential file and project.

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

The CLI fetches the GitHub ref, builds the frontend image, pushes it to Artifact Registry, and deploys that image digest to a private Cloud Run service. Run the command again after a push to release the new revision. See the [Cloud Run runbook](deploy/gcp/README.md) for Google Cloud permissions, private GitHub access, connecting a Studio backend, and removing the service.

## Contributing

See the [session launch guide](docs/bootstrap/SESSIONS.md), [acceptance checklist](docs/bootstrap/ACCEPTANCE.md), and [self-development roadmap](docs/bootstrap/SELF-DEVELOPMENT.md).
