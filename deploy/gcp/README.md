# Cloud Run deployment

The Cloud Run image runs Studio with PostgreSQL or GitHub-backed JSON. Deploy from a committed Forgegentic revision or a pushed GitHub ref.

```sh
./forgegentic deploy --target gcp --min 0 --max 10 --config gcp-config.json
./forgegentic deploy --target gcp --github OWNER/REPO --ref refs/heads/BRANCH --config gcp-config.json
```

The launcher needs Git, Rust/Cargo, a running local Docker daemon, and the Google Cloud CLI with its beta commands. The build runs inside Docker. It pushes the image to Artifact Registry, deploys by digest, and keeps the Cloud Run service private with Invoker IAM enabled.

## Configuration

```json
{
  "credentials_file": "/path/outside/checkout/google-credentials.json",
  "project": "my-google-project",
  "region": "us-central1",
  "service": "forgegentic",
  "registry": "forgegentic"
}
```

A relative credential path resolves from the config file's directory. You can also supply a Google service account or external account credential JSON directly. The launcher uses a temporary gcloud configuration and authenticates Docker with a short-lived token in a temporary Docker configuration.

Local deployments default to committed `HEAD`. Set `source_ref` in the config or pass `--ref` to select a different local commit. GitHub deployments default to the repository's `HEAD` and accept a full branch or tag ref. Private repositories require a Git HTTPS credential helper. Deploy again after a push to release the new revision.

## PostgreSQL

- To reuse a PostgreSQL database, set `"database_secret": "forgegentic-database-url:1"`. The named Secret Manager version in the deployment project must contain a PostgreSQL connection URI. Give the Cloud Run service account Secret Accessor on that secret and network access to the database. The database user needs to create the Studio table and read and update its rows. Configure TLS for direct remote connections in the URI.
- Without `database_secret`, the first deploy provisions an AlloyDB Express cluster and primary instance and stores its connection URI in Secret Manager. Subsequent deploys from that checkout reuse the recorded cluster and history. The instance requires a connector. Cloud Run reaches it through the AlloyDB Auth Proxy using its runtime identity.
- Set `alloydb_region` to choose a supported database region. By default the database uses the Cloud Run region if supported, or `us-west1` otherwise. AlloyDB Express is a preview offering. See its [region and capacity limits](https://docs.cloud.google.com/alloydb/docs/express-overview).
- Set `runtime_service_account` to choose a Cloud Run service account. The launcher otherwise uses the project's default Compute Engine service account. For a managed cluster, the launcher grants this account AlloyDB Client, Service Usage Consumer, and access to the managed connection secret. See the [proxy IAM requirements](https://docs.cloud.google.com/alloydb/docs/auth-proxy/connect#required_iam_permissions).

Enable the Cloud Run and Artifact Registry APIs. The deployment identity needs permissions to manage Cloud Run, push registry images, and use the runtime service account. Automatic provisioning also needs permissions to enable the AlloyDB and Secret Manager APIs, manage the database and secret, and set the IAM bindings described above.

The previous `studio_url` setting must be removed when upgrading to this deployment. Cloud Studio hosts its own persistence backend. Workspace records, ideas, prototypes, and release metadata persist in PostgreSQL. Local Git worktrees, scheduler runs, and Docker operations stay with development Studio.

The CLI defaults to zero warm instances. Omitting `--max` clears the explicit service cap. See the [Cloud Run scaling limits](https://docs.cloud.google.com/run/docs/configuring/max-instances).

## GitHub-backed JSON

To use GitHub instead of PostgreSQL, include this field in the GCP config and omit the PostgreSQL settings.

```json
{
  "github_state": {
    "repository": "OWNER/HISTORY_REPO",
    "workspace_repository": "OWNER/SOURCE_REPO",
    "branch": "forgegentic-state",
    "app_secret": "forgegentic-github-app:1"
  }
}
```

Create the state branch before deploying. Studio creates `studio.json` on the first write and commits each subsequent change using the branch head to detect concurrent edits. Give a GitHub App **Contents: Read and write** on the history repository. Install the app there and put its credentials in the Secret Manager version referenced by `app_secret`. The secret is JSON with `app_id`, `installation_id`, and `private_key` (the PEM string). Grant the Cloud Run runtime service account access to that secret. [GitHub App installation authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)

Use a private history repository for internal workspace records. A public branch is public, even when it is separate from the default branch. To intentionally publish history, set `allow_public` to `true` in the cloud config and `FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC=1` in Dev. Use a branch your Studio credentials can commit to. GitHub history is intended for small workspaces and supports up to 1 MiB in `studio.json`.

Use the same workspace repository name, state repository, and branch in Dev to share the history. Local execution evidence and Docker operations stay with the local checkout.

### Import existing history

Stop the local Studio before importing. Set the same GitHub environment variables you use for Dev and run `./forgegentic import-studio --from json`, or use `--from postgres` with `FORGEGENTIC_DATABASE_URL` set. Use `--workspace` if the selected workspace is another checkout. The import preserves the source and refuses to overwrite an existing `studio.json`.

To import from Cloud Studio PostgreSQL, connect to the database from the CLI and set `FORGEGENTIC_IMPORT_DATABASE_NAMESPACE` to the SHA-256 hex digest of `PROJECT/REGION/SERVICE` without a trailing newline. For an older hosted record, set the workspace repository to its original GitHub identity. Hosted records created without a GitHub source use `forgegentic` as a placeholder repository.

## Teardown

```sh
./forgegentic undeploy
./forgegentic undeploy --delete-database
```

The first command removes the owned Cloud Run service and preserves its managed database and deployment record for reuse. The second requires you to type the exact managed cluster name before deletion. It also removes the associated connection secret. You can run it after tearing down the service. GitHub history, externally supplied databases and secrets, and registry images are retained.
