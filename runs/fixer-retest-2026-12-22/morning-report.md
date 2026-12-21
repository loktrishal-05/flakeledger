# Morning report

- Fixed: 4 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 53 failed attempt(s) and 0 error(s); 5 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 4 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-21T20:48:37.247Z to 2026-12-21T21:12:23.292Z  
IST: 2026-12-22T02:18:37.247+05:30 to 2026-12-22T02:42:23.292+05:30  
Active time: 1426045 ms

Attempts run: 140 (pass: 87, fail: 53, error: 0)
Work events (attempt_done): 140 · Heartbeats: 4
Longest gap between work events: 400 ms  
Tirion calls reserved: 5/12 · Debited: 5

## Verdicts

not_reproduced: 2, intermittent: 4, consistently_failing: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| fixture/flaky/order.test.ts#adding a product updates the cart | not_reproduced | 20 | 0 | 0 | — | 0.00% |
| fixture/flaky/order.test.ts#checkout includes the product price | intermittent | 12 | 8 | 0 | 7, 8, 9, 12, 14, 15, 18, 19 | 40.00% |
| fixture/flaky/timing.test.ts#uploads finish in submission order | intermittent | 10 | 10 | 0 | 1, 2, 3, 4, 6, 12, 13, 16, 17, 20 | 50.00% |
| fixture/flaky/random.test.ts#search returns both matching titles | intermittent | 10 | 10 | 0 | 4, 5, 6, 7, 11, 12, 13, 15, 16, 19 | 50.00% |
| fixture/flaky/clock.test.ts#receipt uses the customer calendar day | intermittent | 15 | 5 | 0 | 5, 7, 12, 15, 19 | 25.00% |
| fixture/stable/broken.test.ts#free shipping includes the threshold | consistently_failing | 0 | 20 | 0 | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20 | 100.00% |
| fixture/stable/control.test.ts#shipping is charged below the threshold | not_reproduced | 20 | 0 | 0 | — | 0.00% |

## Comparison with fixture/MANIFEST.json

MATCH

## Fixer

- fixture/flaky/order.test.ts#checkout includes the product price: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_e6f91fc9bb6edd31
  - Verification 1: REPLAY_OK
  - Receipt: 83d4d6720ebc7f1c8b0aeb90cb38926b73d4ee9c655155f72550fbd287e9fb1f
- fixture/flaky/timing.test.ts#uploads finish in submission order: 2 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: RETRY; Tirion: unavailable
  - Attempt 2: PATCHED; Tirion: sess_d83a583ef64701ba
  - Verification 2: REPLAY_OK
  - Receipt: d6923081d4d27c86f382ec2c73d4ba192f6f663bdb8edbbce8b9b24ef6ed51cd
- fixture/flaky/random.test.ts#search returns both matching titles: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_04bb9f6a05bd6e48
  - Verification 1: REPLAY_OK
  - Receipt: 37e7d18369fa4013a2491fb00ac90b3bf93bfbaf54f0b31f8e9fb04ef67085f2
- fixture/flaky/clock.test.ts#receipt uses the customer calendar day: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_93cb202187656295
  - Verification 1: REPLAY_OK
  - Receipt: b41e85c6eed940e6823bf7547bb00372933ee9879304c9d95fe551b936edf533

## Errors

None.

## Recovery events

None.

## Verification

- fixture/flaky/order.test.ts#checkout includes the product price: replay seeds: 7, 8, 9, 12, 14, 15, 18, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 28/28; missProbability: 0.000036561584400629733; REPLAY_OK; final: NEEDS_REVIEW
- fixture/flaky/timing.test.ts#uploads finish in submission order: replay seeds: 1, 2, 3, 4, 6, 12, 13, 16, 17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: NEEDS_REVIEW
- fixture/flaky/random.test.ts#search returns both matching titles: replay seeds: 4, 5, 6, 7, 11, 12, 13, 15, 16, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: NEEDS_REVIEW
- fixture/flaky/clock.test.ts#receipt uses the customer calendar day: replay seeds: 5, 7, 12, 15, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 25/25; missProbability: 0.0031712119389339932; REPLAY_OK; final: NEEDS_REVIEW

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
