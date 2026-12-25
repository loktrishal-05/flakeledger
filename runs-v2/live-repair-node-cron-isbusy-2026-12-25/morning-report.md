# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 11 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T04:15:52.495Z to 2026-12-25T04:20:52.517Z  
IST: 2026-12-25T09:45:52.495+05:30 to 2026-12-25T09:50:52.517+05:30  
Active time: 300022 ms

Attempts run: 40 (pass: 29, fail: 11, error: 0)
Work events (attempt_done): 40 · Heartbeats: 0
Longest gap between work events: 164439 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/introspection.test.ts | intermittent | 29 | 11 | 0 | 7, 14, 15, 17, 19, 21, 22, 24, 27, 36, 39 | 27.50% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/tasks/introspection.test.ts: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_a31c5675aa27f6c1
  - Verification 1: REPLAY_OK
  - Receipt: f9f196eaead14b15b2f1b2febb58b3b870d30f2951fe926fa095cec1728fbd42

## Errors

None.

## Recovery events

None.

## Verification

- src/tasks/introspection.test.ts: replay seeds: 7, 14, 15, 17, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46; passes: 31/31; missProbability: 0.0005644075936237503; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 10.9% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
