## VERIFIED: [SonarQube gate](https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=1)

AI-authored by Tirion. Human review required.

Rollback: `git revert 7079cdfd7876c4f67fd92ecae228b8354970d83f`

```json
{
  "change": {
    "additions": 5,
    "baseSha": "611c9aa2f8e581ee7ea8943a927b5ebd1463d4fd",
    "branch": "fix/unknown-4f1875f52d0b",
    "candidateSha": "7079cdfd7876c4f67fd92ecae228b8354970d83f",
    "deletions": 1,
    "diffHash": "5dc5cc67e70e1cf34ea79ee4d850a2098cbdf8c9fe44f0668ddd55386cf19e58",
    "files": [
      "src/catalog.js"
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
  "hash": "2ee5d3e3e29822265cf3016d5d53036f7e5e78288c9d6e4e3b1d2bdd49eef314",
  "notVerified": [
    "Tests outside the replay set"
  ],
  "prevHash": "d8a4dc41564b3f3038dd658275bb1bdacabb52c3875c7a1555ad688290dddf91",
  "receiptId": "2a6b1f520bd18876d968fc8220dae4d6ea103ee24b9a663378ae02787a1250e9",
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
  "revert": "git revert 7079cdfd7876c4f67fd92ecae228b8354970d83f",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "demo-publish-2026-12-17",
  "seq": 4,
  "sonar": {
    "analysisId": null,
    "gate": "pass",
    "link": "https://sonarcloud.io/dashboard?id=loktrishal-05_flakeledger-demo-shop&pullRequest=1",
    "newIssues": null,
    "reasons": []
  },
  "status": "READY_FOR_REVIEW",
  "taskId": "unknown-4f1875f52d0b",
  "test": {
    "causeHypothesis": "unknown",
    "failedSeeds": [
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
    "file": "test/catalog.test.js",
    "id": "test/catalog.test.js",
    "passedSeeds": [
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
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 41259,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 48496,
      "input_tokens": 54742,
      "output_tokens": 545,
      "reasoning_output_tokens": 0
    },
    "version": null
  }
}
```
