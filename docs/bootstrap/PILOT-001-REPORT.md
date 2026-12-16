# Forgentic self-development pilot 001

## Integration gate

Alpha was a live bootstrap demonstration, separate from the three self-development tasks in pilot 001. The approved candidate checkout is at baseline `42a5e3a8b0ea4c638e6964947ece4ff770b80eca` and contains exactly one untracked file, `engine/demo-alpha.txt`, with the bytes `verified-codex-alpha\n`. There is no candidate commit. The original verifier matched the version in the baseline and passed when rerun independently. The run database recorded attempt 1 as `passed`.

The current candidate and acceptance evidence independently reproduced SHA-256 `ef5e0a58e42ea6b455166142f39753db848b5e2a30ece9e0e8b730aeb0b45857`. The decision file records `approve` for that digest at 2026-12-16 12:30:47 UTC. The record does not specify a destination ref, its expected head, or authority to integrate. The contemporaneous UI described candidate approval as recording a decision without merge or deployment. Alpha remains unintegrated. There is no integration commit.

## Bootstrap limit

The installed v0.1.0 scheduler gates dependencies on independent attempt acceptance. It stores execution state and outcomes, but has no merge action, integrated state, merge approval record, immutable accepted candidate commit, or integration-driven dependency transition. The local review UI reads completed, passed candidates and records review decisions. It does not have a separate merge approval action or show live execution and dependency progression. A review of Alpha cannot be converted to an integration grant by relabeling it.

The smallest next bootstrap change is a local promotion gate inside the existing scheduler and workspace UI:

1. On independent acceptance, freeze the candidate as an immutable Git tree or commit and persist its baseline, scoped content digest and acceptance evidence. Recheck file ownership. The review screen must show what was actually tested.
2. Offer a separate **Approve integration** action bound to that candidate commit, the acceptance digest, destination ref and expected destination head. Leave it unavailable for failed, stale, unscoped or unapproved evidence. Alpha needs a fresh candidate snapshot and a separate decision.
3. Perform promotion through the operator-owned scheduler with a compare-and-swap ref transition. Keep worker sandboxes and primary Git metadata policy intact. Persist the resulting commit and reconcile an interrupted transition idempotently.
4. Schedule a dependent task only after every prerequisite is durably integrated and visible in its pinned baseline. Preserve acceptance-only scheduling for existing v0.1 plans or version the plan contract explicitly.
5. Reuse the workspace's run panels to display activity, worker and check logs, changed files, review and integration approvals, destination commit, and the dependencies still blocking dispatch.

Acceptance for the bootstrap change should demonstrate a successful real promotion and dependent dispatch; refusal for failed acceptance, missing or stale integration approval, destination movement and out-of-scope files; and recovery before and after the ref update without duplicate promotion. This improvement needs implementation through a separately authorized Forgentic run. The production v0.2 backlog remains gated on a passing end-to-end pilot.

## Real pilot execution

Used installed Forgentic v0.1.0, source `3138ab3c124e727a1b7f0ad0189e29d126f3bdb7`, Codex CLI `0.178.0`, and model `gpt-6.2-sol`. The installation checksums passed. The launcher used a clean, detached checkout of that exact source. The primary checkout retained the existing review UI changes. All engineering candidates were produced by Forgentic's sandboxed workers.

The native plan has parallelism 3 with three independent tasks, one attempt each and a 240-second attempt deadline. Plan SHA-256 is `8193f448e8091114451d4ba57c34b5c7d3f1960670f1801543e13c0d9640fbc3`. Run state, worker events, stderr, verifier output and candidate worktrees are under `~/Documents/GitHub/forgentic-bootstrap/runs/pilot-001/state/`. SQLite showed all three tasks `running` together. The third worker's log opened 0.596 seconds after the first, and all three workers wrote real Codex thread-start events. The last launch preceded the first durable outcome by 119.839 seconds. These timings include Codex startup and independent acceptance.

Independent checks included running the candidate SQL examples read-only against the actual pilot database, feeding the two candidate wire requests to the installed binary and comparing both documented responses, and running the browser acceptance script against both current adapters. All passed. The installed pilot verifier rejected a fixture with an out-of-scope path. The real, undecided SQL candidate's review endpoint rejected a stale digest with HTTP 409 and remained undecided. Alpha's original decision was read unchanged after restarting the UI server. Five orchestration tests passed, covering sandbox flags, concurrent overlap, independent acceptance failure, dependency gating, timeout cleanup, and locked crash recovery.

These results verify execution and review behavior. They do not establish integration authorization or integration-driven dispatch.

## Final execution results

All three real workers passed independent acceptance on their first attempt. Durations are from the opening of each worker log to its durable outcome.

| Task | Duration | Candidate review | Document SHA-256 |
| --- | ---: | --- | --- |
| `pilot-sql` | 120.435 s | [PILOT-SQL.md](http://127.0.0.1:5183/?review=run&task=pilot-sql) | `1152704f5eba01d1e2b26f70add9532e9d94e8be8633a8a257652d282521c4c2` |
| `pilot-wire` | 131.709 s | [PILOT-WIRE.md](http://127.0.0.1:5183/?review=run&task=pilot-wire) | `f80a02a6accef12856a6dd406f30c2079f511a0f07068f1529781b39e2494324` |
| `pilot-browser` | 230.200 s | [PILOT-BROWSER.md](http://127.0.0.1:5183/?review=run&task=pilot-browser) | `3448af9348d01b5e73a5032e61dd847feb69f096d7f17d42319ded79bb428f36` |

Rerunning the installed scheduler against the same repository, plan and run directory returned the same three passing results. The stored run definition, task rows and attempt rows were identical before and after restart. No additional worker attempts started. The native plan's dependency declarations survived as part of the stored definition. The existing controlled dependency test verifies acceptance gating only.

All three linked candidates are open for review. Leave their files in the detached attempt trees until an approved integration path exists. Alpha and the pilot candidates were never manually promoted. The end-to-end pilot is blocked at integration, so the v0.2 backlog remains gated.

## v0.1.1 follow-up

The [release candidate](V011.md) introduces a separate integration decision. The previous Alpha and pilot trees and decisions remain evidence. The v0.1.1 pilot prepares fresh candidate commits by verifying the original bytes, then independently verifying the same bytes in the frozen checkouts. It will require new integration decisions and will demonstrate the downstream task only after all four prerequisites integrate.

### Release candidate execution evidence

The separately installed v0.1.1 candidate was built from `cc03a588e965934a11346faaba487685e48ab3a3`. The installed manifest and checksums verified. On 2026-12-16, four real Codex workers started within 0.955 seconds of one another and completed independent acceptance on attempt 1. The last launch preceded the first accepted outcome by 44.560 seconds. Each immutable Git commit's artifact was independently compared byte-for-byte with its prior accepted artifact.

| Candidate | Immutable commit | Acceptance SHA-256 | Elapsed |
| --- | --- | --- | --- |
| [Alpha](http://127.0.0.1:5184/?review=integration&task=alpha) | `4659eb35f2cf63779d6242da1894a1866f5a9d0e` | `42f1520e40ccd36eb157b9043e2d2263f04790c7a6fd7dcf857e3b02ae625ce8` | 48.310 s |
| [SQL](http://127.0.0.1:5184/?review=integration&task=pilot-sql) | `37167c76d62c06f9615b723cda3913fc7dc93c35` | `f51f7f1d80da157d1ec797e4aa33b9e166a1a6428a62d7d22d164e7f21f507d9` | 45.221 s |
| [Wire](http://127.0.0.1:5184/?review=integration&task=pilot-wire) | `0c1839bb49907ecd6f1a7171c2e8c20ba89be3a3` | `db8bd6b812454165c6ae21cd4fc86af8c8e1ad4aeafed2e9be05db31b97d8248` | 47.256 s |
| [Browser](http://127.0.0.1:5184/?review=integration&task=pilot-browser) | `603f0637ba15d5ac9fc1d65527d155e2cb1e3267` | `e524de0c1b6df694ddddad616b3d7b8250695592bd26be2cb599f550efa907a7` | 45.284 s |

The effective destination is `pilot/v0.1.1` at `cc03a58`. Scheduler restart reproduced the full status and decision bindings without dispatching another worker. The browser showed the frozen diff, all four approval gates and the downstream dependency list. A deliberately stale decision returned HTTP 409, and browser reload preserved the four pending decisions. No integration decision was entered. The downstream task `integrated-proof` remains pending with zero attempts.

The candidate passed 11 Rust tests, Clippy with warnings denied, 14 frontend tests, the frontend build, and both original browser walkthroughs. The deterministic integration tests verified actual Git publication, a dependent checkout containing its published prerequisite, rejection of modified and out-of-scope candidates, stale destination handling, merge conflicts, post-check failures, and publication-journal recovery. Real human-approved publication and the real dependent worker are pending. State and full logs are under `~/Documents/GitHub/forgentic-bootstrap/runs/v011-pilot/state/`.

Review and approve one candidate at a time. After publication, the UI updates the remaining candidates' expected destination head and requires that new binding to be reviewed. After the fourth publication, Forgentic can dispatch `integrated-proof` without manual scheduling. That candidate will need its own integration decision. The v0.1.0 release and the old evidence remain available. v0.2 work and promotion of v0.1.1 remain gated.

### Alpha integrated after human approval

Forgentic recorded the human integration decision for candidate `4659eb35f2cf63779d6242da1894a1866f5a9d0e` and published `95561b2b40537bb44c325d25d8f26e0853ef6dd1` to `pilot/v0.1.1` after post-integration verification passed. An independent Git read confirmed the destination ref, both merge parents, the single changed path `engine/demo-alpha.txt`, and the expected content SHA-256 `dae3a4f9c1e2016d65efc50106bc8efd7f8c446376b20a57f76322c01a7c9541`. The other three candidates now require decisions against the new destination head. `integrated-proof` remains pending.

### SQL integration verified during lifecycle transition

The pilot destination now points to `80c34cde7457190ee060017e2122c678d2bebe3b`. Its parents are Alpha's integrated commit `95561b2b40537bb44c325d25d8f26e0853ef6dd1` and SQL candidate `37167c76d62c06f9615b723cda3913fc7dc93c35`. The integrated diff adds only `docs/bootstrap/PILOT-SQL.md`. Forgentic's post-integration verifier recorded the expected SHA-256 for both Alpha and SQL. Wire, Browser and dependent verification are still pending.

### Wire integration verified before platform intake

The destination advanced to `071d5745a132beca9b734fad449ce816f488f99f`. Its first parent is `80c34cde7457190ee060017e2122c678d2bebe3b`, and its second is the approved Wire candidate `0c1839bb49907ecd6f1a7171c2e8c20ba89be3a3`. Browser still awaits its own decision at the new destination. The real platform intake work proceeds on a separate candidate branch.
