# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 14 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T09:43:38.011Z to 2026-12-25T09:47:58.134Z  
IST: 2026-12-25T15:13:38.011+05:30 to 2026-12-25T15:17:58.134+05:30  
Active time: 260123 ms

Attempts run: 40 (pass: 26, fail: 14, error: 0)
Work events (attempt_done): 40 · Heartbeats: 0
Longest gap between work events: 153401 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/funnel.test.ts | intermittent | 26 | 14 | 0 | 1, 6, 8, 9, 10, 11, 13, 22, 26, 28, 29, 37, 38, 39 | 35.00% |

Tirion's shell commands ran under its operating system sandbox.

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/funnel.test.ts: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_20be84feb212d732
  - Verification 1: REPLAY_OK
  - Receipt: de8be83c0bab8d7509821d69217ca4230f19d3528e95de68cd5222c6ff74a24b

## Errors

None.

## Recovery events

None.

## Verification

- src/funnel.test.ts: replay seeds: 1, 6, 8, 9, 10, 11, 13, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 27/27; missProbability: 0.00018124545836335003; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 13.9% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
