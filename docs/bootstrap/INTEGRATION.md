# Integration

B-01 completed this sequence for the first two tracks. See the [release runbook](B-01.md) and [verification evidence](B-01-EVIDENCE.md).

Start after both branches pass their independent [acceptance checks](ACCEPTANCE.md) and the coordinator verifies their ownership boundaries.

1. Create an integration branch from the pinned foundation on `master` using `git switch -c integration/v1 master`. Merge `track-a/prototype` and `track-b/engine` there, one at a time. Run both acceptance suites against the merged baseline.
2. Add a loopback HTTP bridge serving `POST /api/v1/evaluate`. Serve the built frontend on the same origin or configure a same-origin development proxy. Use the raw UTF-8 request body as stdin for one invocation of the built `forgegentic` executable. Use a configured executable path and direct process spawning. Map engine exit 0 to HTTP 200, exit 2 with a valid contract error to HTTP 400, and process failures, timeouts or unexpected output to HTTP 502. Use `application/json` for v1 responses. Define bridge limits and failure behavior alongside its implementation.
3. Add the HTTP implementation of the existing application adapter and make adapter selection explicit in local launch instructions. Render contract errors from HTTP 400 through the existing evaluation error path. Surface bridge and connection failures through the transport error path. Keep the simulator selectable for isolated development.
4. Pass all golden requests through the bridge and compare the full responses with the shared cases. Run the browser acceptance walkthrough once per adapter and compare snapshots, including reset and workflow validation. Stop the bridge and confirm the HTTP adapter displays a transport failure. Re-run both tracks' checks.
5. Record integrated launch commands and verification in the integration branch before merging it into `master`.

The coordinator owns integration commits and any shared contract changes. Track branches can be retained until integrated review is complete.
