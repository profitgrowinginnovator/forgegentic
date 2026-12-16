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
