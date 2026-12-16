# Cloud Run deployment

From the repository root:

```sh
./forgegentic deploy --target gcp --min 0 --max 10 --config gcp-config.json
./forgegentic undeploy
```

The config can be a Google service account or external account credential JSON, or a file such as:

```json
{
  "credentials_file": "/absolute/path/to/google-credentials.json",
  "project": "my-google-project",
  "region": "us-central1",
  "service": "forgegentic",
  "registry": "forgegentic"
}
```

A relative credential path is resolved from the config directory. For a raw service account file the project comes from `project_id`. With credentials that omit a project, use the config wrapper. Keep the credential JSON outside the checkout. Credentials are used by a temporary gcloud configuration. Docker authenticates to Artifact Registry with a short-lived token in a temporary Docker configuration. The image contains neither credentials nor local workspace state.

The launcher uses the committed `HEAD` by default. Set optional `source_ref` for an explicit commit. It builds a Linux amd64 image with the distroless static runtime, creates the named Docker repository if absent, pushes the image and deploys the pushed digest. Enable the Cloud Run and Artifact Registry APIs in the project, and grant the deployment identity permission to push to the repository, manage the service, and use its runtime service account. Creating a missing repository also needs repository creation access. The service is private and requires Cloud Run Invoker access.

You can omit `--min` to use zero warm instances. Omitting `--max` clears the explicit service cap, and Google still enforces its platform and quota limits. The launcher also clears legacy revision-level scaling overrides. [Cloud Run scaling limits](https://docs.cloud.google.com/run/docs/configuring/max-instances)

The image serves the workspace frontend. A locally running scheduler, Docker daemon and local state are not copied into autoscaled Cloud Run instances. To connect the hosted UI to a separately operated workspace backend, set optional `studio_url` to a trusted, reachable HTTPS origin that implements `/api/v1/studio` and accepts same-origin requests on that origin. Configure and restrict access to that backend separately. The Cloud Run service forwards Studio requests without browser credentials and rejects writes from other origins. Without an upstream, the service displays a connection notice. Use `./forgegentic dev` for the complete local studio.

`undeploy` reads the last deployment for this checkout and removes the Cloud Run service only if its ownership label matches. You can pass `--config` if the credential file moved. Registry images, shared repositories, and workspace state are retained.
