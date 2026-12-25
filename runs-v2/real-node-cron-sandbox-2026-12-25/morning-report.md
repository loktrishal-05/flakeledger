# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 8 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-24T23:58:30.358Z to 2026-12-25T00:03:01.360Z  
IST: 2026-12-25T05:28:30.358+05:30 to 2026-12-25T05:33:01.360+05:30  
Active time: 271002 ms

Attempts run: 20 (pass: 12, fail: 8, error: 0)
Work events (attempt_done): 20 · Heartbeats: 0
Longest gap between work events: 16806 ms  
Tirion calls reserved: 0/12 · Debited: 0

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/tasks/introspection.test.ts | intermittent | 12 | 8 | 0 | 3, 6, 8, 13, 14, 17, 18, 20 | 40.00% |

Tests ran in Docker (node:24-slim): no network, read-only source, no host credentials. Tirion ran on the host.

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
