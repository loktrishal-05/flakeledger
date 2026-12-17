## VERIFIED: [SonarQube gate](https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=3)

AI-authored by Tirion. Human review required.

Rollback: `git revert 2e9629dbe8b2ff8dfcbe1a9ac80d9ba69385b46b`

```json
{
  "change": {
    "additions": 2,
    "baseSha": "611c9aa2f8e581ee7ea8943a927b5ebd1463d4fd",
    "branch": "fix/unknown-37ebbe2e7ad7",
    "candidateSha": "2e9629dbe8b2ff8dfcbe1a9ac80d9ba69385b46b",
    "deletions": 3,
    "diffHash": "19522080396f255f5dc7b9704c8a1f126dfe8aea074f04c359c8f11b7326b4c9",
    "files": [
      "src/delivery.js"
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
  "hash": "2f5daa7aba31097297172e22246463667bc3cb138a9ff2ae06b350bf65b829f5",
  "notVerified": [
    "Tests outside the replay set"
  ],
  "prevHash": "d58a98c60bebc8efc69c2a464b931b7592cac5e4cf42a2f64e94d78574dbab17",
  "receiptId": "60bef69a846f8f51671d1828a7c868506dd97429fe75c9386379a1cae55e1a49",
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
  "revert": "git revert 2e9629dbe8b2ff8dfcbe1a9ac80d9ba69385b46b",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "demo-publish-2026-12-17",
  "seq": 6,
  "sonar": {
    "analysisId": null,
    "gate": "pass",
    "link": "https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=3",
    "newIssues": null,
    "reasons": []
  },
  "status": "READY_FOR_REVIEW",
  "taskId": "unknown-37ebbe2e7ad7",
  "test": {
    "causeHypothesis": "unknown",
    "failedSeeds": [
      2,
      4,
      6,
      8,
      10,
      12,
      14,
      16,
      18,
      20
    ],
    "file": "test/delivery.test.js",
    "id": "test/delivery.test.js",
    "passedSeeds": [
      1,
      3,
      5,
      7,
      9,
      11,
      13,
      15,
      17,
      19
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 52848,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 83279,
      "input_tokens": 90587,
      "output_tokens": 806,
      "reasoning_output_tokens": 58
    },
    "version": null
  }
}
```
