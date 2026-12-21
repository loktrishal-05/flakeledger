## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert c8e0b405f64d7055d447849f483235442709f9df`

```json
{
  "change": {
    "additions": 2,
    "baseSha": "edd69ce0d25c01ddd51dfc00abfa65a1dff031bf",
    "branch": "fix/random-4bd479dabeeb",
    "candidateSha": "c8e0b405f64d7055d447849f483235442709f9df",
    "deletions": 4,
    "diffHash": "39d76878281d5fcd33f5b0ef7bd4b52f35df5a9748e7223c0d1764c41d05de35",
    "files": [
      "fixture/flaky/random.ts"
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
  "hash": "fa876119824aa2454d82a8290073c7185dc02656c523c0b279f648e235448ff7",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "07e11212d4719068f30edef0151c48ddf48c59990ce1fcdcd1b986e587ebc044",
  "receiptId": "37e7d18369fa4013a2491fb00ac90b3bf93bfbaf54f0b31f8e9fb04ef67085f2",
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
  "revert": "git revert c8e0b405f64d7055d447849f483235442709f9df",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "fixer-retest-2026-12-22",
  "seq": 3,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "issues": [],
    "link": null,
    "newIssues": null,
    "repairRounds": 0
  },
  "status": "NEEDS_REVIEW",
  "taskId": "random-4bd479dabeeb",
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
    "durationMs": 558829,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 84026,
      "input_tokens": 94229,
      "output_tokens": 852,
      "reasoning_output_tokens": 38
    },
    "version": null
  }
}
```
