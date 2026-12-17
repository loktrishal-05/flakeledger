# Morning report

UTC: 2026-12-17T05:46:58.861Z to 2026-12-17T06:26:58.198Z  
IST: 2026-12-17T11:16:58.861+05:30 to 2026-12-17T11:56:58.198+05:30  
Active time: 591895 ms

Attempts run: 100 (pass: 53, fail: 47, error: 0)
Work events (attempt_done): 100 · Heartbeats: 1
Longest gap between work events: 306 ms  
Tirion calls reserved: 4/12 · Debited: 4

## Verdicts

intermittent: 3, consistently_failing: 1, not_reproduced: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| test/catalog.test.js | intermittent | 10 | 10 | 0 | 1, 3, 5, 7, 9, 11, 13, 15, 17, 19 | 50.00% |
| test/cart.test.js | intermittent | 13 | 7 | 0 | 2, 5, 8, 11, 14, 17, 20 | 35.00% |
| test/delivery.test.js | intermittent | 10 | 10 | 0 | 2, 4, 6, 8, 10, 12, 14, 16, 18, 20 | 50.00% |
| test/discount.test.js | consistently_failing | 0 | 20 | 0 | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20 | 100.00% |
| test/total.test.js | not_reproduced | 20 | 0 | 0 | — | 0.00% |

FLAKE_SEED supplied; seeded: unknown. Tests ignoring it are plain repetitions.

## Comparison with flakeledger.json

MATCH

## Fixer

- test/catalog.test.js: 1 attempt(s), final: READY_FOR_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_19c4d672c54fa7ba
  - Verification 1: REPLAY_OK
  - Sonar gate: pass
  - Receipt: 2a6b1f520bd18876d968fc8220dae4d6ea103ee24b9a663378ae02787a1250e9; draft: https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1
- test/cart.test.js: 2 attempt(s), final: READY_FOR_REVIEW
  - Attempt 1: RETRY; Tirion: sess_e34f700338e44684
  - Attempt 2: PATCHED; Tirion: sess_056973246b810cd4
  - Verification 2: REPLAY_OK
  - Sonar gate: pass
  - Receipt: d985c4f4e225676a2db08d464103b9c475ee4e3b21c349c6515003a58b96788f; draft: https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2
- test/delivery.test.js: 1 attempt(s), final: READY_FOR_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_f322b8f703c1e2ee
  - Verification 1: REPLAY_OK
  - Sonar gate: pass
  - Receipt: 60bef69a846f8f51671d1828a7c868506dd97429fe75c9386379a1cae55e1a49; draft: https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3

## Errors

None.

## Recovery events

- resumed at 2026-12-17T05:54:17.673Z (gap since previous event: 45360 ms)
- recovery at 2026-12-17T05:54:17.780Z: attempt seq 100, hash cedc58c04dff155c70a7878ad6bf98497eef546c4c7b10cf8530ae9c3ae16403; 100 completed runKeys; dropped tail: false; restart to first attempt: no new attempt
- resumed at 2026-12-17T06:26:44.631Z (gap since previous event: 1762082 ms)
- recovery at 2026-12-17T06:26:44.724Z: attempt seq 100, hash cedc58c04dff155c70a7878ad6bf98497eef546c4c7b10cf8530ae9c3ae16403; 100 completed runKeys; dropped tail: false; restart to first attempt: no new attempt

## Verification

- test/catalog.test.js: replay seeds: 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: READY_FOR_REVIEW
- test/cart.test.js: replay seeds: 2, 5, 8, 11, 14, 17, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 27/27; missProbability: 0.00018124545836335003; REPLAY_OK; final: READY_FOR_REVIEW
- test/delivery.test.js: replay seeds: 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40; passes: 30/30; missProbability: 9.5367431640625e-7; REPLAY_OK; final: READY_FOR_REVIEW

Duplicate effects: 0

## Pending approvals

- https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1 · test/catalog.test.js · 7079cdfd7876c4f67fd92ecae228b8354970d83f · VERIFIED
- https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2 · test/cart.test.js · 00e11b617afc42191deddc85b2d34b40572e10a8 · VERIFIED
- https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3 · test/delivery.test.js · 2e9629dbe8b2ff8dfcbe1a9ac80d9ba69385b46b · VERIFIED

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
