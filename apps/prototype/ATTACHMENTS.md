# Local Studio idea files and Rework

Prototype 506c6d01-a575-4f82-ad2d-286022faee80 revision 2 was approved on 2026-12-22 at 09:00:39 UTC. Its digest is `9589eac67361a28b6f09656709f525c8f8c1209978ed2b6dd46afaa696bf2549`.

## Reproduction and user stories

On checkout f7b7051d6a176de0959b9e7ace24728c76bc55275978881020f5116c2714a40c (engine source 0.3.6, Node 24.18), the original Studio bridge returned HTTP 400 instead of 200 for Rework with the idea upload header. The UI had no Rework picker. A POST without that header discarded the files. No ZIP digest reached discovery. The installed Regentic build and original pack were unavailable for comparison.

As a mission owner I can add supporting material with the brief, or recover a blocked idea by choosing Rework idea, selecting a ZIP and saving the revised brief. To declare a mandatory source, put `Required file: mission.zip` on its own line. Discovery must name the absent file and stop. New idea submission accepts its initial inputs. Rework keeps matching filenames pending as new revisions and other names as supplements until I choose Approve files. Prior approved bytes and metadata remain under the same idea. Local Studio assumes the operator is the owner.

As a reviewer I can see which tasks consume changed inputs. The controller's optional `taskSources` maps task IDs to filename arrays. Undeclared tasks consume every source. Dependencies propagate reassessment transitively. Rework archives discovery and prototype results and requires fresh approval. The assessment does not authorize automatic reuse of any previous commit.

As a worker I can follow the manifest's absolute paths outside Git. Each approved source records the idea, submission, name, version, approval time, size and SHA-256. ZIP documents include individual paths, sizes and digests. Single-candidate verification checks the manifest pin and every file in a separate process before running supplemental checks. Planned controllers receive FORGEGENTIC_MANIFEST and FORGEGENTIC_MANIFEST_SHA256.

## Acceptance evidence

Run `npm --prefix apps/prototype test -- studio-files.test.mjs` with Node 24. The previous candidate failed twice with `spawnSync zip ENOENT` when the verifier lacked Info-ZIP. The tests now construct stored and deflated ZIPs in memory using Node buffers and zlib. From `apps/prototype`, run `env -i HOME="$HOME" PATH=/nonexistent "$(command -v node)" node_modules/vitest/vitest.mjs run studio-files.test.mjs` to reproduce the tool-free check. All three tests must pass. The fixtures use a local bridge, jsdom, a file-backed store and a stub scheduler. They check the following conditions.

- Initial uploads survive reload, invalid names and oversized files fail, and another idea cannot resolve the same records.
- A named prerequisite blocks discovery. Rework uploads a ZIP with 90,000 characters before the final mapping. After reload and approval, the same idea's discovery plan names the manifest. The source digest equals the original ZIP digest and the extracted bytes include the complete final mapping. A separate checker fails after tampering.
- Both submission paths reject traversal, symlinks and oversized members. A replacement and supplement preserve the prior revision and identify the changed task and dependent review while excluding the independent task.

The default FORGEGENTIC_ZIP_BYTES, FORGEGENTIC_ZIP_ENTRIES, FORGEGENTIC_ZIP_EXPANDED_BYTES, FORGEGENTIC_ZIP_MEMBER_BYTES and FORGEGENTIC_ZIP_DEPTH limits are 50000000, 250, 250000000, 50000000 and 10 respectively. Stored and deflated entries use numeric storage slots. Nested ZIPs, encrypted archives and unsupported entries fail. PDF and Office documents retain original bytes and require an appropriate worker reader.

The Linux verifier runs `sh forgegentic.verify/code.sh`, `functional.sh`, `security.sh` and `performance.sh` from the frozen root. Performance requires 50 CLI evaluations within 10 seconds and 50 two-file submit/read cycles within 5 seconds. A live worker retry, semantic mapping review, planned mission resumption, installed macOS upgrade and independent Docker acceptance still require operator evidence.

## FG-01 incremental Rework

Prototype f04b4483-6aba-4928-8759-8f8fccdeb3e1 revision 1 was approved on 2026-12-22 at 20:26:17 UTC. As an author I can approve a partial submission while waiting for a second required file. Approval checks the integrity of every present source and member. Discovery still requires the complete set.

Baseline 86fc6f9058c60bac576f07ee7157f4a91931216ce81f4cdb750c08d450ee6f14 matched the installed 0.3.10 Studio bridge and file module byte for byte. The installed Cargo CLI and engine reported 0.3.10. Binary provenance was unavailable. Node 24.18 on macOS ran the bridge regression above. With scope.txt and mission.zip required, approving scope.txt returned 409 and left a pending submission that prevented a second upload. The candidate returns 200. The test checks that discovery names mission.zip before and during the second submission, then verifies both files, the original approval and the final REQ-821 mapping after approval. The ZIP safety test also requires a named digest failure for altered note.md during submission validation.

This is local implementation evidence. FG1-F remains open pending independent replay against a frozen candidate. Record reviewer, source and candidate pins, fixture hashes, environment, expected and observed results, elapsed time, cost if available and limitations. Check actual phase reads and citations separately from manifest validation. Verify selective invalidation and restart with a real planned run before declaring readiness.
