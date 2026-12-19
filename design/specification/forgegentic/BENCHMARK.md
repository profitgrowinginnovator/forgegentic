# WP-011 Studio benchmark and promotion decision

On December 19, 2026, Forgegentic Next completed a Studio-to-deployment benchmark in a disposable warehouse project. The operator authorized completing WP-010 and WP-011 and pushing both to the GitHub review branch. Stable v0.3.2 remains the installed release.

## Benchmark results

| Measurement | Result |
| --- | --- |
| Wall time from prototype approval through verified rollback | 131 seconds |
| Scoped tasks integrated | 2 |
| Worker attempts | 3 |
| Tasks with a documented successful repair | 1 of 2 |
| Routine human interventions after the fixture mandate | 0 |
| Reported model usage | 128544 input tokens, including 113606 cached, and 721 output tokens |
| Human-active minutes and matched IDE + Codex comparison | Unmeasured |

The browser harness tested a valid stock shipment and an over-capacity shipment before approving the exact generated revision. It reopened Studio and recovered the same task graph. Two real Codex workers updated disjoint files. The frozen verifier injected one functional rejection, which produced a diagnostic tied to the captured log and a scoped retry with the same verifier.

Studio built the integrated revision as an immutable Docker image, ran its HTTP health and functional checks, and deployed it to the disposable project. Two failed observations of an intentionally stopped fixture container produced one incident. Rollback restored the prior pinned image and passed the functional check again.

## Evidence map

| Acceptance area | Evidence |
| --- | --- |
| Studio portfolio, generated preview and exact revision approval | Chromium exercised both journeys, approved the tested artifact, and reopened the durable task graph. Preview digest `23d55458aaf9f500741b394607dd4f9040db7d4da39e69115d6d41afd39674e1`. |
| Bounded runtime and repair | The task graph integrated both changes in three attempts. The immutable mandate was `dde91d07ce00471e28dab12a399133f4aa57a03b4621ad369e071eee5521d69c` and the verifier was `a4b3d75889f017ca34ef2238b01a3081f905a8f73557eb9619f47a90a29a1e08`. |
| Exact source, image provenance and functional deployment | Fixture baseline `5fb1e1a9fcdf4963c8c8bfccb02f7075e7f867f6678a37924899bb99ad4a62d1` advanced to `c4e337bca961b4dd3eddd2cd78e7e60f7f0faffec050b3de655f40c0e60cfb03`. The candidate image was `sha256:629d9ca9520f4e762805bd0b3825d3db595b00c854ad6ca5ca96ab2b99b66f0e`. |
| Incident recovery and rollback | Two stopped-container observations produced one incident. The recovered release used prior image `sha256:c753bc65613c6060d1822ea756eaf712bad9de956b437eee6468f113b6e5d377`. |
| Rejection and replay | Offline checks rejected altered candidates, mismatched specification and verifier inputs, a replaced receipt, and out-of-scope changes. Replaying publication preserved exactly one integration per accepted candidate. |
| Studio regressions | The frozen browser workflow and four-check Docker suite passed. The release form accepted a full Git SHA-256 revision and the existing manual approval path remained deployable. |

## Release metadata and rollback

- Verified Next controller source `99b4e76757d068237e546233f64996e8c8138a68233e8bba8b36de6045022fe7`, binary SHA-256 `d0d95f2caa3b0315f366e2fa7337edc71a749e0643cb4a5b3e10e05fb3dd4ba0`.
- WP-010 release and operations integration `13364f07fb195e414d876e8fc68a46d11d7991c8ab6e43ade652e3e86521f491`.
- Review publication target `refs/heads/redesign/next`. The GitHub default branch remains on the published Stable lineage.
- Installed Stable v0.3.2 source `e22beacff3b3af530dff8001d95122ee601dfee00d751d8d1569ff8053a655e9`, binary SHA-256 `fa3302c942b5c4537946d8b0d77b4088e0ecd4744c54ff3d5da08df88e460956`. Its digest matched before and after the benchmark.
- Verification used macOS arm64, headless Chromium, and local Docker with pinned offline verification images. This benchmark leaves cross-platform release qualification to the release workflow.

Keep Stable available alongside Next. If a future cutover is approved and fails, stop only the Next instance, resume the verified Stable executable with its original workspace state, and retain the Next logs and database for diagnosis. For a failed local application rollout, verify the previous image and functional contract before switching back. The benchmark exercised that application rollback on disposable services.
