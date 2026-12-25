# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 6 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T00:04:40.256Z to 2026-12-25T00:11:54.898Z  
IST: 2026-12-25T05:34:40.256+05:30 to 2026-12-25T05:41:54.898+05:30  
Active time: 434642 ms

Attempts run: 60 (pass: 54, fail: 6, error: 0)
Work events (attempt_done): 60 · Heartbeats: 1
Longest gap between work events: 8495 ms  
Tirion calls reserved: 0/12 · Debited: 0

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/compat/function/debounce.spec.ts | intermittent | 54 | 6 | 0 | 8, 17, 21, 22, 41, 57 | 10.00% |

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
