## VERIFIED: [SonarQube gate](https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=2)

AI-authored by Tirion. Human review required.

Rollback: `git revert 00e11b617afc42191deddc85b2d34b40572e10a8`

```json
{
  "change": {
    "additions": 4,
    "baseSha": "611c9aa2f8e581ee7ea8943a927b5ebd1463d4fd",
    "branch": "fix/unknown-d1f8655180a4",
    "candidateSha": "00e11b617afc42191deddc85b2d34b40572e10a8",
    "deletions": 3,
    "diffHash": "b5bf1000b7491f5e5b2585928af7fcc1e06295f1e265fde447001bd2ab994947",
    "files": [
      "src/cart.js",
      "test/cart.test.js"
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
  "hash": "d58a98c60bebc8efc69c2a464b931b7592cac5e4cf42a2f64e94d78574dbab17",
  "notVerified": [
    "Tests outside the replay set"
  ],
  "prevHash": "2ee5d3e3e29822265cf3016d5d53036f7e5e78288c9d6e4e3b1d2bdd49eef314",
  "receiptId": "d985c4f4e225676a2db08d464103b9c475ee4e3b21c349c6515003a58b96788f",
  "replay": {
    "failingSeedsNowPass": 7,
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
    "missProbability": 0.00018124545836335003,
    "p": 0.35
  },
  "revert": "git revert 00e11b617afc42191deddc85b2d34b40572e10a8",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "demo-publish-2026-12-17",
  "seq": 5,
  "sonar": {
    "analysisId": null,
    "gate": "pass",
    "link": "https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=2",
    "newIssues": null,
    "reasons": []
  },
  "status": "READY_FOR_REVIEW",
  "taskId": "unknown-d1f8655180a4",
  "test": {
    "causeHypothesis": "unknown",
    "failedSeeds": [
      2,
      5,
      8,
      11,
      14,
      17,
      20
    ],
    "file": "test/cart.test.js",
    "id": "test/cart.test.js",
    "passedSeeds": [
      1,
      3,
      4,
      6,
      7,
      9,
      10,
      12,
      13,
      15,
      16,
      18,
      19
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 2,
    "durationMs": 30557,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 37476,
      "input_tokens": 43191,
      "output_tokens": 574,
      "reasoning_output_tokens": 42
    },
    "version": null
  }
}
```
