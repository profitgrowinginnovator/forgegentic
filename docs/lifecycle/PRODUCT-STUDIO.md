# Product Studio candidate

Product workspaces are the first live slice of the [walking skeleton](WALKING-SKELETON.md). The sidebar lists registered workspaces alongside the examples. Each workspace has its own ideas and delivery stage view. Codex discovery uses the Forgentic scheduler and persists independently verified results and clarification answers. A user can refine discovery using the recorded answers. No task graph or Codex prompt is needed in the browser.

## Local verification

From the repo root:

```sh
bootstrap_root="$HOME/Documents/GitHub/forgentic-bootstrap"
export FORGENTIC_STUDIO_REPOSITORY="$PWD"
export FORGENTIC_STUDIO_ROOT="$bootstrap_root/lifecycle-studio"
export FORGENTIC_STUDIO_ENGINE="$bootstrap_root/lifecycle-workspaces/bin/forgentic"
cd apps/prototype
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 5185 --strictPort
```

Open `http://127.0.0.1:5185/` and choose **Add workspace**. Registration is limited to the configured repository. To permit more local repositories, set `FORGENTIC_STUDIO_REPOSITORIES` to a JSON array of absolute paths. One studio process owns the private state directory. The capability is loopback-only. Write requests must use the same origin and a JSON content type. Every discovery task is limited to one attempt, 300 seconds, one output file and a checked result schema. The app re-reads scheduler state to recover discovery results after a browser or app restart while the installed scheduler continues independently. The per-run directories preserve worker output and acceptance evidence.

Use **Stop idea** to cancel active discovery and retain its history. **Rework idea** saves a revised brief and returns the idea to the first stage. Restarting discovery is an explicit action on that revised brief. Physical cancellation requires a workspace-capable engine built from this branch. The separate v0.1.0 bootstrap installation remains available.

Product Studio dispatches discovery only. It does not create engineering plans, build an interactive prototype, deploy a release or authorize integration. The upcoming workstreams connect those capabilities to the same idea and run records without expanding the bootstrap demo.

## Implementation evidence

Stable Forgentic ran the Product Studio UI and durable store tasks in parallel in `runs/lifecycle-intake.WdTSQm`. The UI passed. The store was rejected because the worker selected an unexpected filename. Forgentic reran the task with the exact path in `runs/lifecycle-store-retry.59vW2d` and the candidate passed. The coordinator assembled the accepted outputs, wired the existing shell and stable-engine discovery bridge, and added bounded input checks, result revalidation, and clarification version binding. The v0.1.0 binaries and pilot destination were untouched by this work.

The live registration and idea submission originated in browser controls. The candidate reused the existing Git source and installed scheduler. Product and idea state are outside the repo in `lifecycle-studio/studio.json`.

Discovery run `27f38440-7067-4220-b4a8-9ca06644f377` passed on its first attempt. Chrome displayed three requirements, four clarification questions, and three acceptance criteria from the actual worker output. Reload restored the result. The local API rejected cross-origin writes and stale clarification submissions. A separate store check verified that simultaneous transactions preserve every update and that a rejected mutation leaves state untouched.

## Live workspace views

The workspace opens on **Overview** with real delivery and approval records. **Features** tracks functionality independently of ideas, and **Work** keeps the delivery stages. Feature retirement changes the catalogue and leaves the running release unchanged. In **Settings**, archive a workspace to remove it from the sidebar. Restore or delete it in **Forgentic settings**. Deletion requires its exact name and a workspace with no managed containers or pending deployment. Workspace records are removed without deleting its Git repository or run artifacts.

After discovery passes and its questions have answers, open **Work → Prototype**. Generate a revision-bound interactive walkthrough from the recorded requirements, open it on its own page, and finish or cancel the test. Approval and change requests are tied to that revision. A requested change can be applied by revising the walkthrough steps. This is a real persisted walkthrough, not an implementation of the proposed feature or a general generated application.

### Release provider

Set `FORGENTIC_STUDIO_DOCKER=1` when starting the loopback studio with an operator-owned Docker context backed by a local Unix socket. Only explicitly registered local images are eligible. The image must carry a revision label matching a commit in the workspace repository. The deployment runs by image ID, not a mutable tag. The provider exposes the container on a loopback port with a resource limit and no credentials or workspace mounts configured by Forgentic. A vanilla browser preview and the production Docker workflow are separate.

For an independently reviewed Forgentic UI revision, build a local static UI artifact:

```sh
sh deploy/local/build-ui.sh "$PWD" REVIEWED_GIT_REF forgentic-local:VERSION
```

That script archives the committed source and builds the static UI image. It requires Node 24, Go and local Docker. The static artifact includes an HTTP health endpoint and does not include the workspace service or a running Codex engine. For another application, register an existing local image whose `org.opencontainers.image.revision` label identifies its Git commit.

1. In **Releases & environments**, register a release with its version, image, full revision, container port and health path. Link features and work items included in that release. A linked work item shows its exact test build under **Work → Verify** while the test container is running.
2. Start a test build and open its loopback URL. Verify the test build and record explicit approval of the image and current destination. This authorizes that exact deployment. A changed destination or a stopped test requires new verification and approval.
3. Deploy to Local candidate. The previous container stays active until the replacement passes health checks. The application records the current release and history, then removes the old owned container. If a replacement is unhealthy it is discarded; if cleanup fails, use the cleanup control. **Resume operation** reconciles a persisted pending deployment after an interruption by reusing the operation's owned container name.
4. **Roll back release** targets the prior release with a required reason, runs the same health check before switching the recorded target, and preserves history. Stop the test build or local environment from its own control.

This slice does not automatically generate implementation plans, produce a general-purpose application from a prototype, or promote a release to production. Build and Verify use registered real artifacts. A check validates the configured HTTP endpoint and does not replace product-specific acceptance tests.

### Verification

The Docker adapter was produced by the stable Forgentic sandboxed worker in `runs/workspace-releases.R0xVFi` and independently passed its scope and syntax checks. The coordinator assembled the real workspace UI and operations, reviewed the adapter, and restricted images declaring persistent volumes. Two images built from Forgentic source commits `7fab0b3` and `105da39` were tested, explicitly approved, and deployed into a disposable local workspace. Chrome drove the rollback to the first image, which returned HTTP 200. The disposable test and deployment containers were removed. The existing workspace and installed bootstrap releases were preserved.
