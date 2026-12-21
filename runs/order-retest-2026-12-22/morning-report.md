# Morning report

- Fixed: 3 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 53 failed attempt(s) and 0 error(s); 5 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 4 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-21T19:58:32.673Z to 2026-12-21T20:11:42.799Z  
IST: 2026-12-22T01:28:32.673+05:30 to 2026-12-22T01:41:42.799+05:30  
Active time: 790126 ms

Attempts run: 140 (pass: 87, fail: 53, error: 0)
Work events (attempt_done): 140 · Heartbeats: 2
Longest gap between work events: 402 ms  
Tirion calls reserved: 6/12 · Debited: 6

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
  - Attempt 1: PATCHED; Tirion: sess_320c96d949d0e4bf
  - Verification 1: REPLAY_OK
  - Receipt: 2ff6f67d9096d2d01503ee511056fede8921c14b4cc2de24c4ccaf5478eb6cca
- fixture/flaky/timing.test.ts#uploads finish in submission order: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_f9cbabb8f86524e3
  - Verification 1: REPLAY_OK
  - Receipt: e138f647e2876c59dbfc033588692d02c1057bdfe84ad3f0c0fbaeb2066a80c9
- fixture/flaky/random.test.ts#search returns both matching titles: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_14d6180b114389ca
  - Verification 1: REPLAY_OK
  - Receipt: 0eeb479c503ccd9c3a3db877b66368bb07d1a03a6ae1224bc283b13283a8cfd5
- fixture/flaky/clock.test.ts#receipt uses the customer calendar day: 3 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: RETRY; Tirion: sess_0cfb7e977d2e950b
  - Attempt 2: RETRY; Tirion: sess_1f2b0b7df0bb1ced
  - Attempt 3: NEEDS_REVIEW; Tirion: sess_6e80679d34a52da5

## Errors

None.

## Recovery events

None.

## Verification

- fixture/flaky/order.test.ts#checkout includes the product price: replay seeds: 7, 8, 9, 12, 14, 15, 18, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 28/28; missProbability: 0.000036561584400629733; REPLAY_OK; final: NEEDS_REVIEW
- fixture/flaky/timing.test.ts#uploads finish in submission order: replay seeds: 1, 2, 3, 4, 6, 12, 13, 16, 17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: NEEDS_REVIEW
- fixture/flaky/random.test.ts#search returns both matching titles: replay seeds: 4, 5, 6, 7, 11, 12, 13, 15, 16, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: NEEDS_REVIEW

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
