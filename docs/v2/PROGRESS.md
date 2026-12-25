# V2 progress

Branch `post-hackathon-v2`, started 24 December 2026 from the submitted commit `32243ca`. Local commits only; nothing pushed.

| Step | State |
| --- | --- |
| Baseline of the submitted code | Done |
| Verification for unseeded flakes, confidence-sized replay | Done |
| Supervisor, detach, crash and hang recovery | Done; real kills on Windows and Linux |
| Vitest, Jest, pytest | Done; pytest is hunt only |
| Real open-source flakes | 3 reproduced and used to test the Verifier: [results](README.md#tested-on-real-open-source-flakes) |
| Docker sandbox | Done for Node, Vitest and Jest |
| Reproduction, radar | Done |
| Live Tirion repair of a real flake | **Blocked**: Tirion's ChatGPT sign-in was revoked. Sign in, then run the command below |

## Finish the live repair

```sh
tirion auth login openai_codex --no-browser
flakeledger supervise --repo <node-cron copy> --run-dir runs-v2/<new name> --minutes 30 --max-seed 40 --max-tirion-calls 3 --no-publish
```

## Tried, not reproduced

Pre-fix versions with a documented flaky-test fix that did not fail on this laptop:

- undici (6 cases), fastify (3) and thread-stream (1): 3 or 4 idle runs each, then under heavy CPU load about 87 runs
  for each of seven of them and 40 for each of the other three. No failures.
- A seventh undici case timed out in all 3 runs, and a fourth fastify case failed in all 3. Neither looks intermittent, so neither counts.
- es-toolkit `ebb1265d` and `783d6f16`: 60 passes each. `17944ad8` could not load its test configuration with the installed
  Vitest, so it was not tested.

## Left out on purpose

Web platform, teams, Postgres, GitHub App and failure prediction. None of them makes a fix more trustworthy.
