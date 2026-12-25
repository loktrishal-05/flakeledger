## SonarQube gate: unknown (not configured for this repository)

AI-authored by Tirion. Human review required.

Rollback: `git revert e64aaf11bc6c99a3d11a703320ed7ce9a02a1fa3`

```json
{
  "change": {
    "additions": 15,
    "baseSha": "9a1594b4bd8bb6170a84f21153354ab611e588fe",
    "branch": "fix/introspection-c1e617cbe254",
    "candidateSha": "e64aaf11bc6c99a3d11a703320ed7ce9a02a1fa3",
    "deletions": 6,
    "diffHash": "bf311313dd96dd697aaeb0640580eb5e958a5d3bea1f2015c925ae3ebdb6deb6",
    "files": [
      "src/tasks/introspection.test.ts"
    ]
  },
  "guards": {
    "assertionsAfter": 15,
    "assertionsBefore": 15,
    "result": "GUARD_OK",
    "rulesHit": [],
    "testsAfter": 10,
    "testsBefore": 10
  },
  "hash": "b84533d8f14d8bc06deca29328830ba6ad43b4e45eba9cc21503422e047926c9",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set",
    "Remaining failure rates below 10.9% (95% confidence, assuming independent runs)"
  ],
  "prevHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "receiptId": "f9f196eaead14b15b2f1b2febb58b3b870d30f2951fe926fa095cec1728fbd42",
  "replay": {
    "assurance": {
      "confidence": 0.95,
      "maxRemainingRate": 0.1088303557607848,
      "needed": 26,
      "seeded": false,
      "sufficient": true,
      "target": 0.11186170140766569
    },
    "failingSeedsNowPass": 5,
    "freshPassed": 26,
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
      40,
      41,
      42,
      43,
      44,
      45,
      46
    ],
    "missProbability": 0.0005644075936237503,
    "p": 0.25
  },
  "revert": "git revert e64aaf11bc6c99a3d11a703320ed7ce9a02a1fa3",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "live-repair-node-cron-isbusy-2026-12-25",
  "seq": 1,
  "sonar": {
    "analysisId": null,
    "gate": "unknown",
    "issues": [],
    "link": null,
    "newIssues": null,
    "repairRounds": 0
  },
  "status": "NEEDS_REVIEW",
  "taskId": "introspection-c1e617cbe254",
  "test": {
    "causeHypothesis": "unknown",
    "failedSeeds": [
      7,
      14,
      15,
      17,
      19
    ],
    "file": "src/tasks/introspection.test.ts",
    "id": "src/tasks/introspection.test.ts",
    "passedSeeds": [
      1,
      2,
      3,
      4,
      5,
      6,
      8,
      9,
      10,
      11,
      12,
      13,
      16,
      18,
      20
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 82318,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 105210,
      "input_tokens": 122968,
      "output_tokens": 1256,
      "reasoning_output_tokens": 58
    },
    "version": null
  }
}
```
