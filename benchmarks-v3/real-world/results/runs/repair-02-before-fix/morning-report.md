# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 10 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-26T16:28:41.778Z to 2026-12-26T16:36:42.430Z  
IST: 2026-12-26T21:58:41.778+05:30 to 2026-12-26T22:06:42.430+05:30  
Active time: 480652 ms

Attempts run: 40 (pass: 30, fail: 10, error: 0)
Work events (attempt_done): 40 · Heartbeats: 1
Longest gap between work events: 25344 ms  
Tirion calls reserved: 1/12 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/unplugin/vite.spec.ts | intermittent | 30 | 10 | 0 | 6, 24, 25, 27, 28, 29, 30, 36, 39, 40 | 25.00% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/unplugin/vite.spec.ts: 1 attempt(s), final: ERROR
  - Attempt 1: ERROR; Tirion: unavailable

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
