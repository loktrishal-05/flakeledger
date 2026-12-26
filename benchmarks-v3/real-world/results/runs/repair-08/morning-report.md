# Morning report

- Fixed: 1 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 5 failed attempt(s) and 0 error(s); 1 test(s) still intermittent or consistently failing; 0 fixer run(s) without a verified patch.
- Needs a human: 1 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

UTC: 2026-12-26T08:52:43.491Z to 2026-12-26T16:23:19.609Z  
IST: 2026-12-26T14:22:43.491+05:30 to 2026-12-26T21:53:19.609+05:30  
Active time: 11871268 ms

Attempts run: 40 (pass: 35, fail: 5, error: 0)
Work events (attempt_done): 40 · Heartbeats: 21
Longest gap between work events: 21977597 ms  
Tirion calls reserved: 1/12 · Debited: 1

## Verdicts

intermittent: 1

| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| tests/unit/test_session.py | intermittent | 35 | 5 | 0 | 8, 9, 10, 16, 17 | 12.50% |

Tirion's shell commands ran under its operating system sandbox.

Test framework: pytest. Seed reaches FLAKE_SEED and PYTHONHASHSEED (set and str-hash order).

Sonar gate: unknown (no sonarProjectKey configured).

## Comparison with flakeledger.json

No expected verdicts provided; comparison omitted.

## Fixer

- tests/unit/test_session.py: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_89e34ae0c38f5efc
  - Verification 1: VERIFY_INTERRUPTED
  - Verification 1: REPLAY_OK
  - Receipt: 7586aa293721d95d8599dcb90c0a7f57e8ac482536ac169feafd614dced44167

## Errors

None.

## Recovery events

- resumed at 2026-12-26T15:08:17.634Z (gap since previous event: 14799412 ms)
- recovery at 2026-12-26T15:08:17.847Z: attempt seq 20, hash f68b4fc65151ec4104f3544018f292dd270cd5174f9bd8196cb5c9c3195abac4; 20 completed runKeys; dropped tail: false; restart to first attempt: 581 ms
- stale lock recovered at 2026-12-26T16:07:36.689Z
- resumed at 2026-12-26T16:07:36.689Z (gap since previous event: 365438 ms)
- recovery at 2026-12-26T16:23:19.603Z: attempt seq 40, hash fd2b511a57775c236ba12c49903fafe44712db0bf53f1e77979308ae6fc74838; 40 completed runKeys; dropped tail: false; restart to first attempt: no new attempt

## Verification

- tests/unit/test_session.py: replay seeds: 8, 9, 10, 16, 17, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94; passes: 59/59; missProbability: 0.0007386434707118223; REPLAY_OK; final: NEEDS_REVIEW
  - Clean replay rules out remaining failure rates above 5.4% (95% confidence, assuming independent runs); seed controls the failure: no

Duplicate effects: 0

## Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

## Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.
