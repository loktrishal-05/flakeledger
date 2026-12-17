# Live publishing demo: 17 Dec 2026

A real FlakeLedger run against [`loktrishal-05/flakeledger-demo-shop`](https://github.com/loktrishal-05/flakeledger-demo-shop), a deliberately flaky standalone repository with its own CI and SonarQube Cloud project (`loktrishal-05_flakeledger-demo-shop`).

Command: `node bin/flakeledger.ts run --repo <demo-shop checkout> --run-dir runs/demo-publish-2026-12-17 --minutes 75 --max-seed 20 --publish`

| Test | Hunter verdict | Fixer (real Tirion) | Verifier | Draft PR | SonarQube gate |
| --- | --- | --- | --- | --- | --- |
| test/catalog.test.js | intermittent | PATCHED, attempt 1 (tie-break equal prices by SKU) | REPLAY_OK | [#1](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1) | OK, so READY_FOR_REVIEW |
| test/cart.test.js | intermittent | attempt 1 `no_change` and retried; PATCHED on attempt 2 (cart state moved out of module scope) | REPLAY_OK | [#2](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2) | OK, so READY_FOR_REVIEW |
| test/delivery.test.js | intermittent | PATCHED, attempt 1 (use the UTC warehouse date as the test specifies) | REPLAY_OK | [#3](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3) | OK, so READY_FOR_REVIEW |
| test/discount.test.js | consistently failing | not sent to the Fixer (not a flake) | — | — | — |
| test/total.test.js | not reproduced | — | — | — | — |

The PRs stay drafts. FlakeLedger never merges; a human reviews. Their `test` checks fail by design, because the demo repository's CI runs the whole suite, including the consistently failing test and the flakes fixed in the *other* PRs.

## Timeline, with an honest note on the gap

1. 11:16–11:23 IST, first shift: hunt, three fixes, three replays and three draft PRs. The receipts stayed `SONAR_PENDING` even though SonarQube reported the gate **OK**. The live run exposed a FlakeLedger bug: the GitHub check-run app slug is now `sonarqubecloud`, and `project_status` returns no revision.
2. 11:24, a resume on the same code confirmed the bug, still `SONAR_PENDING`.
3. The fix shipped in [PR #16](https://github.com/loktrishal-05/flakeledger/pull/16): a head-bound `project_pull_requests` lookup.
4. 11:56, a resume on the fixed code read all three gates as OK, giving `READY_FOR_REVIEW` and PR bodies marked **VERIFIED**. No PR, branch or push was duplicated across the three invocations (see `effects.jsonl`).

`verify-run --online --max-gap-min 40` passes. The largest gap, about 35 minutes, is the deliberate pause between steps 2 and 4 while the bug was fixed. Receipt file names from the first shift still use the old `unknown-<hash>` task ids; ids are never rewritten on resume.
