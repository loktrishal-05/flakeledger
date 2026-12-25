# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 8 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-25T05:51:26.642Z to 2026-12-25T06:16:15.406Z  
IST: 2026-12-25T11:21:26.642+05:30 to 2026-12-25T11:46:15.406+05:30  
Active time: 1488764 ms

Attempts run: 60 (pass: 52, fail: 8, error: 0)
Work events (attempt_done): 60 · Heartbeats: 4
Longest gap between work events: 1017538 ms  
Tirion calls reserved: 1/3 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| src/compat/function/debounce.spec.ts | intermittent | 52 | 8 | 0 | 2, 7, 22, 23, 27, 46, 48, 50 | 13.33% |

Test framework: vitest. Seed reaches FLAKE_SEED and the test shuffle order.

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- src/compat/function/debounce.spec.ts: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_56a8aa276efdc2d9
  - Verification 1: REPLAY_OK
  - Receipt: 1859a4dc47408935385f7428088b5d988fb4d07cc2dffb7146be92589aced02f

## Errors

None.

## Recovery events

None.

## Verification

- src/compat/function/debounce.spec.ts: replay seeds: 2, 7, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126; passes: 108/108; missProbability: 0.000014115816386218413; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 2.8% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
