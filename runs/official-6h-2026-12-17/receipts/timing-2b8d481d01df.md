## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert defef1c3d14b59162846eb3700a0e98c84edc0b2`

```json
{
  "change": {
    "additions": 6,
    "baseSha": "9ad94ea35fcc0b30f6bcdde6ede0df95b2cf4b83",
    "branch": "fix/timing-2b8d481d01df",
    "candidateSha": "defef1c3d14b59162846eb3700a0e98c84edc0b2",
    "deletions": 1,
    "diffHash": "63fa5861561a7109bdf3c1b262c08b1f5f9dbb4d388fc4d362f96cff62e419e3",
    "files": [
      "fixture/flaky/timing.ts"
    ]
  },
  "guards": {
    "assertionsAfter": 1,
    "assertionsBefore": 1,
    "result": "GUARD_OK",
    "rulesHit": [],
    "testsAfter": 1,
    "testsBefore": 1
  },
  "hash": "7653040bebe410de13e59cd7aaa325fdb3a471a5ad2c0af8cdae3898c5956b3e",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "receiptId": "243f25802108db530ec380df697702c452b93c53257df8f04ee5f1615150375b",
  "replay": {
    "failingSeedsNowPass": 10,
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
    "missProbability": 9.5367431640625e-7,
    "p": 0.5
  },
  "revert": "git revert defef1c3d14b59162846eb3700a0e98c84edc0b2",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "official-6h-2026-12-17",
  "seq": 1,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "link": null,
    "newIssues": null
  },
  "status": "NEEDS_REVIEW",
  "taskId": "timing-2b8d481d01df",
  "test": {
    "causeHypothesis": "timing",
    "failedSeeds": [
      1,
      2,
      3,
      4,
      6,
      12,
      13,
      16,
      17,
      20
    ],
    "file": "fixture/flaky/timing.test.ts",
    "id": "fixture/flaky/timing.test.ts#uploads finish in submission order",
    "passedSeeds": [
      5,
      7,
      8,
      9,
      10,
      11,
      14,
      15,
      18,
      19
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 295497,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 84491,
      "input_tokens": 94551,
      "output_tokens": 1097,
      "reasoning_output_tokens": 89
    },
    "version": null
  }
}
```
