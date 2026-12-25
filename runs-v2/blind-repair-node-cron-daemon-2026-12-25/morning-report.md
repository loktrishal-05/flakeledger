# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 12 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T04:33:21.398Z to 2026-12-25T04:45:15.954Z  
IST: 2026-12-25T10:03:21.398+05:30 to 2026-12-25T10:15:15.954+05:30  
Active time: 714556 ms

Attempts run: 40 (pass: 28, fail: 12, error: 0)
Work events (attempt_done): 40 · Heartbeats: 2
Longest gap between work events: 255901 ms  
Tirion calls reserved: 1/1 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/background-scheduled-task/daemon.test.ts | intermittent | 28 | 12 | 0 | 2, 9, 11, 13, 18, 19, 20, 22, 26, 27, 29, 35 | 30.00% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/tasks/background-scheduled-task/daemon.test.ts: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_0ea8f7ce1441df37
  - Verification 1: REPLAY_OK
  - Receipt: 0a2d373347d41416613e0b3b7cf9060a1eb837ccd3aded271387547c3dbb83b3

## Errors

None.

## Recovery events

None.

## Verification

- src/tasks/background-scheduled-task/daemon.test.ts: replay seeds: 2, 9, 11, 13, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 27/27; missProbability: 0.00018124545836335003; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 13.9% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
