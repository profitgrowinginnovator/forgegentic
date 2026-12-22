# Product Studio candidate

Product workspaces are the first live slice of the [walking skeleton](WALKING-SKELETON.md). The sidebar lists registered workspaces alongside the examples. Each workspace has its own ideas and delivery stage view. Codex discovery uses the Forgegentic scheduler and persists independently verified results and clarification answers. A user can refine discovery using the recorded answers. No task graph or Codex prompt is needed in the browser.

## Local verification

The repository, executable and active configuration names use **Forgegentic**. Existing installed bootstrap releases and their absolute-path approval records retain their original identifiers. Old Studio environment variables and Docker ownership labels remain readable for existing local state.

From the repo root:

```sh
./forgegentic dev
```

Open the loopback URL printed by Vite and choose **Add workspace**. The launcher permits the current Git repository, builds a checkout-local engine, and keeps its durable state outside the repository. One studio process owns that private state directory. The capability is loopback-only. Write requests must use the same origin and a JSON content type. Every discovery task is limited to one attempt, 300 seconds, one output file and a checked result schema. The app re-reads scheduler state to recover discovery results after a browser or app restart while the installed scheduler continues independently. The per-run directories preserve worker output and acceptance evidence.

Use **Stop idea** to cancel active discovery and retain its history. **Rework idea** saves a revised brief and returns the idea to the first stage. Restarting discovery is an explicit action on that revised brief. Physical cancellation requires a workspace-capable engine built from this branch. The separate v0.1.0 bootstrap installation remains available.

Product Studio dispatches discovery only. It does not create engineering plans, build an interactive prototype, deploy a release or authorize integration. The upcoming workstreams connect those capabilities to the same idea and run records without expanding the bootstrap demo.

## Implementation evidence

Stable Forgegentic ran the Product Studio UI and durable store tasks in parallel in `runs/lifecycle-intake.WdTSQm`. The UI passed. The store was rejected because the worker selected an unexpected filename. Forgegentic reran the task with the exact path in `runs/lifecycle-store-retry.59vW2d` and the candidate passed. The coordinator assembled the accepted outputs, wired the existing shell and stable-engine discovery bridge, and added bounded input checks, result revalidation, and clarification version binding. The v0.1.0 binaries and pilot destination were untouched by this work.

The live registration and idea submission originated in browser controls. The candidate reused the existing Git source and installed scheduler. Product and idea state are outside the repo in `lifecycle-studio/studio.json`.

Discovery run `27f38440-7067-4220-b4a8-9ca06644f377` passed on its first attempt. Chrome displayed three requirements, four clarification questions, and three acceptance criteria from the actual worker output. Reload restored the result. The local API rejected cross-origin writes and stale clarification submissions. A separate store check verified that simultaneous transactions preserve every update and that a rejected mutation leaves state untouched.

## Live workspace views

The workspace opens on **Overview** with real delivery and approval records. **Features** tracks functionality independently of ideas, and **Work** keeps the delivery stages. Feature retirement changes the catalogue and leaves the running release unchanged. In **Settings**, archive a workspace to remove it from the sidebar. Restore or delete it in **Forgegentic settings**. Deletion requires its exact name and a workspace with no managed containers or pending deployment. Workspace records are removed without deleting its Git repository or run artifacts.

After discovery passes and its questions have answers, open **Work → Prototype**. Generate a revision-bound interactive walkthrough from the recorded requirements, open it on its own page, and finish or cancel the test. Approval and change requests are tied to that revision. A requested change can be applied by revising the walkthrough steps. This is a real persisted walkthrough, not an implementation of the proposed feature or a general generated application.

### Release provider

Run `FORGEGENTIC_STUDIO_DOCKER=1 ./forgegentic dev` to enable Docker in the loopback studio with an operator-owned Docker context backed by a local Unix socket. Only explicitly registered local images are eligible. The image must carry a revision label matching a commit in the workspace repository. The deployment runs by image ID, not a mutable tag. The provider exposes the container on a loopback port with a resource limit and no credentials or workspace mounts configured by Forgegentic. A vanilla browser preview and the production Docker workflow are separate.

For an independently reviewed Forgegentic UI revision, build a local static UI artifact:

```sh
sh deploy/local/build-ui.sh "$PWD" REVIEWED_GIT_REF forgegentic-local:VERSION
```

That script archives the committed source and builds the static UI image. It requires Node 24, Go and local Docker. The static artifact includes an HTTP health endpoint and does not include the workspace service or a running Codex engine. For another application, register an existing local image whose `org.opencontainers.image.revision` label identifies its Git commit.

1. In **Releases & environments**, register a release with its version, image, full revision, container port and health path. Link features and work items included in that release. A linked work item shows its exact test build under **Work → Verify** while the test container is running.
2. Start a test build and open its loopback URL. Verify the test build and record explicit approval of the image and current destination. This authorizes that exact deployment. A changed destination or a stopped test requires new verification and approval.
3. Deploy to Local candidate. The previous container stays active until the replacement passes health checks. The application records the current release and history, then removes the old owned container. If a replacement is unhealthy it is discarded; if cleanup fails, use the cleanup control. **Resume operation** reconciles a persisted pending deployment after an interruption by reusing the operation's owned container name.
4. **Roll back release** targets the prior release with a required reason, runs the same health check before switching the recorded target, and preserves history. Stop the test build or local environment from its own control.

This slice does not automatically generate implementation plans, produce a general-purpose application from a prototype, or promote a release to production. Build and Verify use registered real artifacts. A check validates the configured HTTP endpoint and does not replace product-specific acceptance tests.

### Verification

The Docker adapter was produced by the stable Forgegentic sandboxed worker in `runs/workspace-releases.R0xVFi` and independently passed its scope and syntax checks. The coordinator assembled the real workspace UI and operations, reviewed the adapter, and restricted images declaring persistent volumes. Two images built from Forgegentic source commits `7fab0b3` and `105da39` were tested, explicitly approved, and deployed into a disposable local workspace. Chrome drove the rollback to the first image, which returned HTTP 200. The disposable test and deployment containers were removed. The existing workspace and installed bootstrap releases were preserved.

## Discovery answers and guidance

Revision 1 of prototype `4d5b4827-b205-401b-86e0-0e60f1ce8bef` was approved on 2026-12-22 at 18:32 UTC. Candidate base `bee2bcd19f9b04889be19d7878ed32717a0a2eeeb81da2f891fd51fe4381f772` had two-row, 500-character fields, trimmed answers and a 16 KiB request ceiling.

As an idea author I can paste complete Markdown into each required answer and add separate optional guidance. Refine Discovery saves the ordered submission and opens prototype review. To change a submitted answer, request another discovery round. Earlier submissions stay in history. The next round starts with editable inherited guidance. Only the latest guidance enters the new context.

As a returning author I can resume a draft in the same browser profile and origin. Installed Studio scopes storage to the local OS user and state directory, workspace, idea, run and questions. Browser storage is local to that profile and is unsuitable for sharing between accounts. Storage failures display a warning. Discard draft or submit successfully to remove the draft.

Configure UTF-8 byte budgets in `apps/prototype/studio-answers.mjs` and rebuild Studio. Answers and instructions default to 32 KiB each, combined to 256 KiB. A separate conservative 96 KiB serialized context budget leaves space for scheduler instructions under Linux argument limits. Oversize contexts require user action. No partial input is sent.

### Acceptance evidence

From the source root run each script in the prepared Linux verifier.

| Command | Test cases and pass criteria |
| --- | --- |
| `sh forgegentic.verify/code.sh` | Compile, check and run unit tests. Required answers, failed transport, draft restoration and repeat clicks preserve intended state. |
| `sh forgegentic.verify/functional.sh` | Run the suite and built Studio in Chromium at 390 and 1440 px. Check final edits, tab order, overflow, refresh and failed request retention. The browser uses a simulated endpoint. Separate bridge tests reopen file storage, approve, retry, rework and compare serialized refinement input and frozen clarifications. |
| `sh forgegentic.verify/security.sh` | Reject oversize or missing input atomically, retain mandatory approval despite pasted markup and reject changes to submitted revisions. |
| `sh forgegentic.verify/performance.sh` | Require 100 lossless two-answer validation and context round trips under 3000 ms alongside existing workloads. |

For the reviewed fixture set, set DISCOVERY_FIXTURE_DIR to the verified submission directory for the backlog tests. From apps/prototype run `node discovery-browser.mjs PATH_A PATH_B PATH_INSTRUCTIONS` after building to exercise the original files. The offline default uses synthetic strings.

The local candidate build passed. With the supplied fixtures the suite passed 45 tests including exact comparisons for 10911, 12271 and 4239 bytes. Two existing loopback restart tests were blocked by the sandbox. The discovery benchmark took 20 ms. Installed baseline and candidate viewport results, full offline Linux execution, live model invocation and native macOS restart remain unverified. Compare both installed revisions at the above widths before promotion.
