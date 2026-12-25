# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 9 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-24T23:41:29.042Z to 2026-12-24T23:43:26.100Z  
IST: 2026-12-25T05:11:29.042+05:30 to 2026-12-25T05:13:26.100+05:30  
Active time: 117058 ms

Attempts run: 40 (pass: 31, fail: 9, error: 0)
Work events (attempt_done): 40 · Heartbeats: 0
Longest gap between work events: 4656 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/introspection.test.ts | intermittent | 31 | 9 | 0 | 4, 5, 6, 10, 18, 20, 24, 26, 35 | 22.50% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/tasks/introspection.test.ts: 1 attempt(s), final: ERROR
  - Attempt 1: ERROR; Tirion: sess_513cf4c61bee4aa2

## Errors

None.

## Recovery events

None.

## Verification

None.

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
