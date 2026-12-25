# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 11 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T04:28:24.669Z to 2026-12-25T04:33:13.740Z  
IST: 2026-12-25T09:58:24.669+05:30 to 2026-12-25T10:03:13.740+05:30  
Active time: 289071 ms

Attempts run: 40 (pass: 29, fail: 11, error: 0)
Work events (attempt_done): 40 · Heartbeats: 0
Longest gap between work events: 180085 ms  
Tirion calls reserved: 1/1 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/introspection.test.ts | intermittent | 29 | 11 | 0 | 5, 6, 10, 16, 23, 26, 30, 31, 34, 36, 39 | 27.50% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/tasks/introspection.test.ts: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_e6c7398e591fd26b
  - Verification 1: REPLAY_OK
  - Receipt: f8bde44a2ba8c40a5bde623b8268491c2ba957b2369eb41e5f6ac4d46c4c98a3

## Errors

None.

## Recovery events

None.

## Verification

- src/tasks/introspection.test.ts: replay seeds: 5, 6, 10, 16, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56; passes: 40/40; missProbability: 0.00032451855365842736; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 8.0% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
