# Real end-to-end pipeline run (development check, not the official 6-hour run)

Date: 2026-12-17, about 05:40 IST. Base commit a01df78 (the T09 branch). Command: `flakeledger run --minutes 50 --max-seed 20 --no-publish` with `FLAKELEDGER_TIRION` set to the real Tirion CLI. The run took 1355 s.

Pipeline: Hunter (Omega workflow) -> Fixer (Omega CommandSubagentRunner -> headless Tirion in a fresh worktree) -> guards -> Verifier (base re-check plus seed replay in a fresh worktree) -> receipt. Publishing was off (`--no-publish`), so receipts were written to disk only.

| Test | Fixer attempts | Tirion session (final) | Verifier | Replay samples |
|---|---|---|---|---|
| fixture/flaky/order.test.ts#checkout includes the product price | 2 (RETRY -> PATCHED) | sess_194f3a688992bdb9 | REPLAY_OK | 36 |
| fixture/flaky/timing.test.ts#uploads finish in submission order | 1 (PATCHED) | sess_e7a2e2bc651986d4 | REPLAY_OK | 40 |
| fixture/flaky/random.test.ts#search returns both matching titles | 1 (PATCHED) | sess_dc740b7984ad378a | REPLAY_OK | 40 |
| fixture/flaky/clock.test.ts#receipt uses the customer calendar day | 1 (PATCHED) | sess_8397ce7a7a829e7d | REPLAY_OK | 30 |

## Morning report (generated from the ledger)

## Morning report

UTC: 2026-12-16T23:55:41.758Z to 2026-12-17T00:18:13.042Z  
IST: 2026-12-17T05:25:41.758+05:30 to 2026-12-17T05:48:13.042+05:30  
Active time: 1351284 ms

Attempts run: 140 (pass: 87, fail: 53, error: 0)
Work events (attempt_done): 140 · Heartbeats: 11

### Verdicts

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

### Comparison with fixture/MANIFEST.json

MATCH

### Fixer

- fixture/flaky/order.test.ts#checkout includes the product price: 2 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: RETRY; Tirion: unavailable
  - Attempt 2: PATCHED; Tirion: sess_194f3a688992bdb9
  - Verification 2: REPLAY_OK
  - Receipt: 6af5ff136750c42ed10b57a0dc82ff9693399248a942708799cafac5196149ce
- fixture/flaky/timing.test.ts#uploads finish in submission order: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_e7a2e2bc651986d4
  - Verification 1: REPLAY_OK
  - Receipt: 80fdcc63964b8de52ebc55a9166ba959c2d15852f2bd49e85d3a02c384abe39e
- fixture/flaky/random.test.ts#search returns both matching titles: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_dc740b7984ad378a
  - Verification 1: REPLAY_OK
  - Receipt: 0651e8f978361bdd78458a8f97b163cce260fd1d8747899f8678e219a9302633
- fixture/flaky/clock.test.ts#receipt uses the customer calendar day: 1 attempt(s), final: NEEDS_REVIEW
  - Attempt 1: PATCHED; Tirion: sess_8397ce7a7a829e7d
  - Verification 1: REPLAY_OK
  - Receipt: ccdb08c7ffda565f39dcb045772f0bd1abf853d7770b91446ad38e739ff58936

### Errors

None.

### Recovery events

None.

### Pending approvals

None.

Counts reconcile with a fresh recount of the ledger.

### Reporter note (model-written, not evidence)

Echo: Review the failing seeds for details.

## Example receipt (order flake)

## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert ff5217b000177dece903415daafd680d7d7410ff`

```json
{
  "receiptId": "6af5ff136750c42ed10b57a0dc82ff9693399248a942708799cafac5196149ce",
  "taskId": "order-b9389f707ba7",
  "runId": "e2e-T09",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "test": {
    "id": "fixture/flaky/order.test.ts#checkout includes the product price",
    "file": "fixture/flaky/order.test.ts",
    "verdict": "intermittent",
    "failedSeeds": [
      7,
      8,
      9,
      12,
      14,
      15,
      18,
      19
    ],
    "passedSeeds": [
      1,
      2,
      3,
      4,
      5,
      6,
      10,
      11,
      13,
      16,
      17,
      20
    ],
    "causeHypothesis": "order"
  },
  "change": {
    "branch": "fix/order-b9389f707ba7",
    "baseSha": "a01df78317d56d4495775fe92406e8aedd156f40",
    "candidateSha": "ff5217b000177dece903415daafd680d7d7410ff",
    "files": [
      "fixture/flaky/order.test.ts",
      "fixture/flaky/order.ts"
    ],
    "additions": 15,
    "deletions": 3,
    "diffHash": "ae913e3cbee7bd852757294918c7e04b8b40742f66c328ded71c55b20dbedd9e"
  },
  "guards": {
    "result": "GUARD_OK",
    "rulesHit": [],
    "testsBefore": 1,
    "testsAfter": 1,
    "assertionsBefore": 2,
    "assertionsAfter": 2
  },
  "replay": {
    "failingSeedsNowPass": 8,
    "freshSeeds": [
      21,
      22,
      23,
      24,
      25,
      26,
      27,
      28,
      29,
      30,
      31,
      32,
      33,
      34,
      35,
      36,
      37,
      38,
      39,
      40
    ],
    "freshPassed": 20,
    "p": 0.4,
    "missProbability": 0.000036561584400629733
  },
  "sonar": {
    "analysisId": null,
    "gate": null,
    "newIssues": null,
    "link": null
  },
  "tirion": {
    "version": null,
    "model": "gpt-6.3-astra",
    "attempts": 2,
    "durationMs": 251807,
    "exit": 0,
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 82868,
      "input_tokens": 92842,
      "output_tokens": 1132,
      "reasoning_output_tokens": 45
    }
  },
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "status": "NEEDS_REVIEW",
  "revert": "git revert ff5217b000177dece903415daafd680d7d7410ff",
  "seq": 1,
  "prevHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "hash": "0b59cbc7d1f71eb5253edbbeb9f45d9e7595e51acb1e8064f7b2473afa3db07f"
}
```
