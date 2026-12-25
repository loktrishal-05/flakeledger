# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 16 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T09:33:18.919Z to 2026-12-25T09:38:48.610Z  
IST: 2026-12-25T15:03:18.919+05:30 to 2026-12-25T15:08:48.610+05:30  
Active time: 329691 ms

Attempts run: 40 (pass: 24, fail: 16, error: 0)
Work events (attempt_done): 40 · Heartbeats: 1
Longest gap between work events: 226677 ms  
Tirion calls reserved: 2/3 · Debited: 2

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/funnel.test.ts | intermittent | 24 | 16 | 0 | 2, 3, 6, 8, 12, 13, 14, 16, 21, 24, 25, 29, 30, 32, 37, 39 | 40.00% |

Tirion's shell commands ran under its operating system sandbox.

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/funnel.test.ts: 2 attempt(s), final: ERROR
  - Attempt 1: PATCHED; Tirion: sess_0b602e544f1e3c18
  - Attempt 2: ERROR; Tirion: sess_27a8442277a063ec
  - Verification 1: REPLAY_FAILED

## Errors

None.

## Recovery events

None.

## Verification

- src/funnel.test.ts: replay seeds: 2, 3, 6, 8, 12, 13; passes: 5/6; missProbability: 0.000036561584400629733; REPLAY_FAILED; final: ERROR

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
