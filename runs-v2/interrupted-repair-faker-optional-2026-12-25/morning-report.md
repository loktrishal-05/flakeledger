# Morning report

- Fixed: 0 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 2 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 0 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T06:32:33.327Z to 2026-12-25T06:58:42.631Z  
IST: 2026-12-25T12:02:33.327+05:30 to 2026-12-25T12:28:42.631+05:30  
Active time: 1432154 ms

Attempts run: 20 (pass: 18, fail: 2, error: 0)
Work events (attempt_done): 20 · Heartbeats: 3
Longest gap between work events: 49399 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| tests/test_optional.py | intermittent | 18 | 2 | 0 | 13, 16 | 10.00% |

Tests ran in Docker (flakeledger-pytest:local): no network, read-only source, no host credentials. Tirion ran on the host.

Tirion's shell commands ran under its operating system sandbox.

Test framework: pytest. Seed reaches FLAKE_SEED and PYTHONHASHSEED (set and str-hash order).

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- tests/test_optional.py: 1 attempt(s), final: ERROR
  - Attempt 1: PATCHED; Tirion: sess_a3ed8cf2580d4f99
  - Verification 1: ERROR

## Errors

None.

## Recovery events

- stale lock recovered at 2026-12-25T06:47:55.601Z
- resumed at 2026-12-25T06:47:55.601Z (gap since previous event: 61392 ms)
- stale lock recovered at 2026-12-25T06:58:42.016Z
- resumed at 2026-12-25T06:58:42.016Z (gap since previous event: 75758 ms)

## Verification

- tests/test_optional.py: replay seeds: none; passes: 0/0; missProbability: N/A; ERROR; final: ERROR

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
