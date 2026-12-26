# V2 progress

Branch `post-hackathon-v2`, started 24 December 2026 from the submitted commit `32243ca`. Merged into `main` on 25 December 2026, after the deadline.

| Step | State |
| --- | --- |
| Baseline of the submitted code | Done |
| Verification for unseeded flakes, confidence-sized replay | Done |
| Supervisor, detach, crash and hang recovery | Done; real kills on Windows and Linux |
| Vitest, Jest, pytest | Done, hunting and repair |
| Real open-source flakes | 3 reproduced and used to test the Verifier: [results](README.md#tested-on-real-open-source-flakes) |
| Docker sandbox | Done for Node, Vitest, Jest and pytest |
| Tirion confined to its worktree | Done; checked on Windows, Linux and macOS |
| Repair Passport, cost estimate | Done |
| All-runs dashboard | Done, as one offline page |
| GitHub Action, macOS and Linux checks | Done: [workflow](../../.github/workflows/v2.yml) |
| Reproduction, radar | Done |
| Tirion's reads limited to the repository and tools | Done, [with limits](README.md#limits); checked on Windows, Linux and macOS |
| Benchmark: agent alone, V1 and V2 | Done, 144 runs, no difference shown: [results](../../benchmarks-v3/run-2026-12-26/README.md) |
| Test on 30 real projects | Done: 3 flakes reproduced, 1 repaired with an extra resume: [results](../../benchmarks-v3/real-world/README.md) |
| Live Tirion repair of a real flake | Done for five flakes in node-cron, es-toolkit, faker and remeda: [results](README.md#live-repairs-by-tirion) |

## Tried, not reproduced

Pre-fix versions with a documented flaky-test fix that did not fail on this laptop:

- undici (6 cases), fastify (3) and thread-stream (1): 3 or 4 idle runs each, then under heavy CPU load about 87 runs
  for each of seven of them and 40 for each of the other three. No failures.
- A seventh undici case timed out in all 3 runs, and a fourth fastify case failed in all 3. Neither looks intermittent, so neither counts.
- reasoning-gym `d0b2364a` (pytest): 60 passes in Docker ([run](../../runs-v2/hunt-reasoning-gym-2026-12-25/morning-report.md)). Its
  maintainers found 2 failing seeds in 132 for one of the tests.
- es-toolkit `ebb1265d` and `783d6f16`: 60 passes each. `17944ad8` could not load its test configuration with the installed
  Vitest, so it was not tested.

## Left out on purpose

Web platform, teams, Postgres, GitHub App and failure prediction. None of them makes a fix more trustworthy.
