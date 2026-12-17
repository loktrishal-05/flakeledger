## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert c40702930b8614e5fd5f21f92e61f0e178d77311`

```json
{
  "change": {
    "additions": 3,
    "baseSha": "9ad94ea35fcc0b30f6bcdde6ede0df95b2cf4b83",
    "branch": "fix/random-9e5ad49a9103",
    "candidateSha": "c40702930b8614e5fd5f21f92e61f0e178d77311",
    "deletions": 3,
    "diffHash": "322b250aa5790a7e150943ad4b5d8f5f49531837d0937aa7f5f2d653c55a5813",
    "files": [
      "fixture/flaky/random.test.ts"
    ]
  },
  "guards": {
    "assertionsAfter": 2,
    "assertionsBefore": 1,
    "result": "GUARD_OK",
    "rulesHit": [],
    "testsAfter": 1,
    "testsBefore": 1
  },
  "hash": "2274ae2bccc15a95d7fbcc07fa9e286e9847f39fc4354f34ba100a3b25802f97",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "7653040bebe410de13e59cd7aaa325fdb3a471a5ad2c0af8cdae3898c5956b3e",
  "receiptId": "2ddb3bf3c6a8dd04277f56644f2172f65561cbcd481a8e999610b2889d4f295b",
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
  "revert": "git revert c40702930b8614e5fd5f21f92e61f0e178d77311",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "official-6h-2026-12-17",
  "seq": 2,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "link": null,
    "newIssues": null
  },
  "status": "NEEDS_REVIEW",
  "taskId": "random-9e5ad49a9103",
  "test": {
    "causeHypothesis": "random",
    "failedSeeds": [
      4,
      5,
      6,
      7,
      11,
      12,
      13,
      15,
      16,
      19
    ],
    "file": "fixture/flaky/random.test.ts",
    "id": "fixture/flaky/random.test.ts#search returns both matching titles",
    "passedSeeds": [
      1,
      2,
      3,
      8,
      9,
      10,
      14,
      17,
      18,
      20
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 249697,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 85803,
      "input_tokens": 96013,
      "output_tokens": 970,
      "reasoning_output_tokens": 35
    },
    "version": null
  }
}
```
