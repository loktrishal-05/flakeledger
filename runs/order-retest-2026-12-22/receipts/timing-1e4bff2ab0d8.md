## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert 2676faa80b8d412bbb98c684ff63fc9d23b940a2`

```json
{
  "change": {
    "additions": 7,
    "baseSha": "1e4c8a411810eefc8d8091ddd6b6e9e9338878aa",
    "branch": "fix/timing-1e4bff2ab0d8",
    "candidateSha": "2676faa80b8d412bbb98c684ff63fc9d23b940a2",
    "deletions": 1,
    "diffHash": "bc4b0bde09362f9ebc74c08e42d111a1d223e49108dc7b439ef735013852ebf6",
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
  "hash": "139dc82940d132d814529ce1f78510de9b6fe3274bf6c801279e100d2b11ed61",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "f136fb467f0fa4dcc605e46c581f699bbd69a2ab78601daa9863a24b0aff6878",
  "receiptId": "e138f647e2876c59dbfc033588692d02c1057bdfe84ad3f0c0fbaeb2066a80c9",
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
  "revert": "git revert 2676faa80b8d412bbb98c684ff63fc9d23b940a2",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "order-retest-2026-12-22",
  "seq": 2,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "issues": [],
    "link": null,
    "newIssues": null,
    "repairRounds": 0
  },
  "status": "NEEDS_REVIEW",
  "taskId": "timing-1e4bff2ab0d8",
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
    "durationMs": 143307,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 97144,
      "input_tokens": 107830,
      "output_tokens": 2248,
      "reasoning_output_tokens": 62
    },
    "version": null
  }
}
```
