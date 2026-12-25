# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 11 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-24T23:53:40.298Z to 2026-12-24T23:59:27.187Z  
IST: 2026-12-25T05:23:40.298+05:30 to 2026-12-25T05:29:27.187+05:30  
Active time: 346889 ms

Attempts run: 30 (pass: 19, fail: 11, error: 0)
Work events (attempt_done): 30 · Heartbeats: 1
Longest gap between work events: 11716 ms  
Tirion calls reserved: 0/12 · Debited: 0

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/background-scheduled-task/daemon.test.ts | intermittent | 19 | 11 | 0 | 2, 9, 11, 12, 18, 19, 20, 22, 26, 27, 29 | 36.67% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

No attempts.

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
