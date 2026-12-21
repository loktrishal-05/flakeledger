## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert a421a576a0f449f72669ba132e653c5c4ce38d9e`

```json
{
  "change": {
    "additions": 14,
    "baseSha": "1e4c8a411810eefc8d8091ddd6b6e9e9338878aa",
    "branch": "fix/order-9c7043d31ab3",
    "candidateSha": "a421a576a0f449f72669ba132e653c5c4ce38d9e",
    "deletions": 2,
    "diffHash": "5dd3f5f069e657552a459d1e05c54eecfe3fc9ca69f0a6bf1dd8a59541dde8aa",
    "files": [
      "fixture/flaky/order.test.ts",
      "fixture/flaky/order.ts"
    ]
  },
  "guards": {
    "assertionsAfter": 2,
    "assertionsBefore": 2,
    "result": "GUARD_OK",
    "rulesHit": [],
    "testsAfter": 1,
    "testsBefore": 1
  },
  "hash": "f136fb467f0fa4dcc605e46c581f699bbd69a2ab78601daa9863a24b0aff6878",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "receiptId": "2ff6f67d9096d2d01503ee511056fede8921c14b4cc2de24c4ccaf5478eb6cca",
  "replay": {
    "failingSeedsNowPass": 8,
    "freshPassed": 20,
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
    "missProbability": 0.000036561584400629733,
    "p": 0.4
  },
  "revert": "git revert a421a576a0f449f72669ba132e653c5c4ce38d9e",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "order-retest-2026-12-22",
  "seq": 1,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "issues": [],
    "link": null,
    "newIssues": null,
    "repairRounds": 0
  },
  "status": "NEEDS_REVIEW",
  "taskId": "order-9c7043d31ab3",
  "test": {
    "causeHypothesis": "order",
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
    "file": "fixture/flaky/order.test.ts",
    "id": "fixture/flaky/order.test.ts#checkout includes the product price",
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
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 452084,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 105500,
      "input_tokens": 123109,
      "output_tokens": 1118,
      "reasoning_output_tokens": 25
    },
    "version": null
  }
}
```
