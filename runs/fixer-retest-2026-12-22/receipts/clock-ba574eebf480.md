## UNVERIFIED: awaiting SonarQube

AI-authored by Tirion. Human review required.

Rollback: `git revert 5ca0d013be5a9a22c3653f2a02bc9362f2d58c59`

```json
{
  "change": {
    "additions": 1,
    "baseSha": "edd69ce0d25c01ddd51dfc00abfa65a1dff031bf",
    "branch": "fix/clock-ba574eebf480",
    "candidateSha": "5ca0d013be5a9a22c3653f2a02bc9362f2d58c59",
    "deletions": 1,
    "diffHash": "6842a35add4ae101b3fadbda53287a6a1bd7522655ccd7597829a203e0ef7e51",
    "files": [
      "fixture/flaky/clock.ts"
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
  "hash": "156f1e88a2e6d231817310c5cda4c3af2c5cbbfd3657343bcf05bf5a7983e4a5",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set"
  ],
  "prevHash": "fa876119824aa2454d82a8290073c7185dc02656c523c0b279f648e235448ff7",
  "receiptId": "b41e85c6eed940e6823bf7547bb00372933ee9879304c9d95fe551b936edf533",
  "replay": {
    "failingSeedsNowPass": 5,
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
    "missProbability": 0.0031712119389339932,
    "p": 0.25
  },
  "revert": "git revert 5ca0d013be5a9a22c3653f2a02bc9362f2d58c59",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "fixer-retest-2026-12-22",
  "seq": 4,
  "sonar": {
    "analysisId": null,
    "gate": null,
    "issues": [],
    "link": null,
    "newIssues": null,
    "repairRounds": 0
  },
  "status": "NEEDS_REVIEW",
  "taskId": "clock-ba574eebf480",
  "test": {
    "causeHypothesis": "clock",
    "failedSeeds": [
      5,
      7,
      12,
      15,
      19
    ],
    "file": "fixture/flaky/clock.test.ts",
    "id": "fixture/flaky/clock.test.ts#receipt uses the customer calendar day",
    "passedSeeds": [
      1,
      2,
      3,
      4,
      6,
      8,
      9,
      10,
      11,
      13,
      14,
      16,
      17,
      18,
      20
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 43780,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 54652,
      "input_tokens": 62384,
      "output_tokens": 492,
      "reasoning_output_tokens": 31
    },
    "version": null
  }
}
```
