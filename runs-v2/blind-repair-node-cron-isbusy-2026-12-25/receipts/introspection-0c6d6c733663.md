## SonarQube gate: unknown (not configured for this repository)

AI-authored by Tirion. Human review required.

Rollback: `git revert cc0cf54f5539002bc7cc625d5950517f08251415`

```json
{
  "change": {
    "additions": 15,
    "baseSha": "d97ce21037b4b8c97b1743896e8e3640fa2e4f03",
    "branch": "fix/introspection-0c6d6c733663",
    "candidateSha": "cc0cf54f5539002bc7cc625d5950517f08251415",
    "deletions": 6,
    "diffHash": "95cface41fd953559492a5af436f2b8a835d8662667560fd2692b10eb84e344b",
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
  "hash": "083c4727e44a49d11683519f71749e8fea3ecdaa4650edcde604cd1af66c81eb",
  "notVerified": [
    "SonarQube Cloud gate",
    "Tests outside the replay set",
    "Remaining failure rates below 8.0% (95% confidence, assuming independent runs)"
  ],
  "prevHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "receiptId": "f8bde44a2ba8c40a5bde623b8268491c2ba957b2369eb41e5f6ac4d46c4c98a3",
  "replay": {
    "assurance": {
      "confidence": 0.95,
      "maxRemainingRate": 0.07984650951989439,
      "needed": 36,
      "seeded": false,
      "sufficient": true,
      "target": 0.08065766257979806
    },
    "failingSeedsNowPass": 4,
    "freshPassed": 36,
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
      46,
      47,
      48,
      49,
      50,
      51,
      52,
      53,
      54,
      55,
      56
    ],
    "missProbability": 0.00032451855365842736,
    "p": 0.2
  },
  "revert": "git revert cc0cf54f5539002bc7cc625d5950517f08251415",
  "roles": [
    "hunter",
    "fixer",
    "verifier",
    "reporter"
  ],
  "runId": "blind-repair-node-cron-isbusy-2026-12-25",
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
  "taskId": "introspection-0c6d6c733663",
  "test": {
    "causeHypothesis": "unknown",
    "failedSeeds": [
      5,
      6,
      10,
      16
    ],
    "file": "src/tasks/introspection.test.ts",
    "id": "src/tasks/introspection.test.ts",
    "passedSeeds": [
      1,
      2,
      3,
      4,
      7,
      8,
      9,
      11,
      12,
      13,
      14,
      15,
      17,
      18,
      19,
      20
    ],
    "verdict": "intermittent"
  },
  "tirion": {
    "attempts": 1,
    "durationMs": 85166,
    "exit": 0,
    "model": "gpt-6.3-astra",
    "usage": {
      "cache_write_input_tokens": 0,
      "cached_input_tokens": 70300,
      "input_tokens": 96771,
      "output_tokens": 1400,
      "reasoning_output_tokens": 47
    },
    "version": null
  }
}
```
