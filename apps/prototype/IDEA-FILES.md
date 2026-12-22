# Local Studio idea files

The operator approved prototype 9619b5ec-f592-4f35-9363-24e1c0913edc revision 1 on 2026-12-21.

As an idea author I can add multiple source files, review names, remove individual selections and submit with or without files. I can correct a rejected selection without rewriting the brief.

Original bytes stay under the local Studio state directory in `idea-files` for later discovery runs. Workspace history can include names and derived findings. Studio does not automatically publish originals or supply them to build and deployment. Discovery can send file contents to the model. Use the original Studio machine for refinement. Text and code can appear directly in local discovery plans. Large inputs use a numbered file manifest. PDF, Word, Excel and image interpretation depends on readers available to the discovery worker. Files are untrusted data and cannot grant permission to act.

There is no default product quota. Optional positive `FORGEGENTIC_FILE_BYTES` sets the per-file byte limit. Browser and server memory constrain JSON uploads.

## Acceptance evidence

Run these scripts from the frozen checkout with the dependency image and writable /work and /tmp.

- `sh forgegentic.verify/code.sh` checks Rust formatting, Clippy, unit tests, JavaScript syntax and TypeScript.
- `sh forgegentic.verify/functional.sh` runs engine integration tests, the frontend build and Vitest. The Studio workflow submits three selections with a 16-byte test limit, checks the rejected name and preserved fields, removes one, reloads exactly two names and checks two unique markers in the discovery plan. A separate file-free idea starts discovery with neither marker. The test substitutes /bin/true for the scheduler after plan creation.
- `sh forgegentic.verify/security.sh` checks publication gates, traversal, malformed encoding, private file modes, binary fidelity and repository isolation.
- `sh forgegentic.verify/performance.sh` requires 50 CLI evaluations within 10 seconds and 50 two-file saves with exact discovery reads within 5 seconds.

Native follow-up requires installed Studio and an authenticated discovery worker. Attach a PDF, Word document, spreadsheet and image containing different labels. Check that discovery reports each label without executing any embedded instructions. Linux offline checks do not validate native pickers or model interpretation.

## Mission input integrity

Prototype 55985be0-5926-4b15-8ef0-d1e63f2dae9e revision 1 was approved on 2026-12-22. As an author I can supply a missing document in Rework and retain the prior decision while a replacement awaits approval. As a reviewer I can distinguish availability, partial retrieval, full retrieval and explicit use. Approved files stay in local storage. Discovery and implementation receive a pinned manifest and a reader import. Independent source verification runs on the host before the sandboxed checks. The container does not receive the operator's attachments.

Use one exact `Required file: name` line per required source or ZIP member. Missing or ambiguous names block processing. Workers import `openInputs` from the supplied module and pass the manifest descriptor and phase, worker and attempt identifiers. Await `entry.read()` for full bytes or pass a prefix length. Call `entry.cite(reference)` after a full read. Preserve JSON events from stderr with the worker attempt. The planner stores receipts on the idea. The verifier logs its own events on stdout. Raw path reads bypass instrumentation. A verifier receipt cannot establish a model read.

### Regression evidence and limitations

- FG1-A/D in `sh forgegentic.verify/functional.sh` pin a 40-byte standalone document, an 84132-byte ZIP and an 84020-byte member before upload. Four fresh Node processes compare bytes and digests and require REQUIREMENT-END-7341 on the last line. They check partial reads, rejection of premature citations and a subsequent distinct citation.
- FG1-B/C in `npm --prefix apps/prototype test -- studio-files.test.mjs` exercise the Studio bridge, missing mission.zip, Rework approval, planning receipts, reload with pending scope.txt replacement, version two and historical audit. Dependency tests preserve the unrelated task. Discovery output is simulated.
- FG1-E in `sh forgegentic.verify/security.sh` covers traversal, links, quotas and unsupported names. The functional suite also replaces mission.md with damaged bytes, removes it and substitutes a directory. Each verifier invocation must fail with the member name.
- FG1-F remains open. The local Codex check used macOS, Node 24.18.0 and Studio and engine 0.3.12. The configured engine SHA-256 was ae063863d5b1ffc4e95296346b2c981a909f4b45af633ee608d5e0d9b3c8efcf. Its clean build checkout and detached base were c220ec2d6fda3b487d3434f03c4eb36efd652582670e9043d6891b039f1f780d. Binary provenance was not independently attested. The installed checker emitted eight identities without a worker and lacked retrieval outcomes. Local subprocess checks passed. The 50-pair reader workload took 104 ms against 5000 ms. The expanded file suite passed in 1.52 seconds. Cost unavailable.
- Independent review must record frozen commit, environment, reviewer, duration, cost or unavailable, expected and observed digests, logs and limitations. Repeat all four commands above, then check native worker attempt logs and restart Studio with a pending replacement. Verify unrelated task evidence survives approval. Local sandbox restrictions blocked Docker and two loopback upgrade tests. No independent approval or promotion is implied.
