# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 7 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T07:01:29.613Z to 2026-12-25T08:24:00.814Z  
IST: 2026-12-25T12:31:29.613+05:30 to 2026-12-25T13:54:00.814+05:30  
Active time: 4951201 ms

Attempts run: 60 (pass: 53, fail: 7, error: 0)
Work events (attempt_done): 60 · Heartbeats: 16
Longest gap between work events: 2766543 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| tests/test_optional.py | intermittent | 53 | 7 | 0 | 17, 19, 24, 25, 31, 38, 42 | 11.67% |

Tests ran in Docker (flakeledger-pytest:local): no network, read-only source, no host credentials. Tirion ran on the host.

Tirion's shell commands ran under its operating system sandbox.

Test framework: pytest. Seed reaches FLAKE_SEED and PYTHONHASHSEED (set and str-hash order).

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- tests/test_optional.py: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_1169974600eb7c9c
  - Verification 1: REPLAY_OK
  - Receipt: 7d5b51568c3e5432b84787f5899cf7c610e0afe400863078052c4d1193f8b037

## Errors

None.

## Recovery events

None.

## Verification

- tests/test_optional.py: replay seeds: 17, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126; passes: 108/108; missProbability: 0.000014115816386218413; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 2.8% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
