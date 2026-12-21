# Real open-source repo: pino, Hunter only (22 Dec 2026)

FlakeLedger's Hunter ran on [pino](https://github.com/pinojs/pino), a widely used Node.js logger. It used the user's fork `loktrishal-05/pino`, branch `flakeledger-hunt`, commit `dd8ad36`. That commit is upstream `ca5d0c8` plus one added `flakeledger.json` that lists the tests; no test was changed. The ledgers, `manifest.json` and the morning report are as the run wrote them. Only this README was added.

```
node bin/flakeledger.ts run --repo <pino checkout> --run-dir runs/real-pino-2026-12-22 --minutes 110 --max-seed 500 --no-fix --no-publish
```

## Result

**0 flakes reproduced in 3,500 attempts:** 7 test files x 500 runs each, with 3,500 passes, 0 failures and 0 errors. All 7 tests are `not_reproduced`. The shift finished every seed in 57 minutes (00:29 to 01:27 IST), inside its 110-minute budget. The Fixer did not run (`--no-fix`), and nothing was published.

`verify-run`: PASS. It checked 3,500 attempts and 3,763 events. The largest gap between work events was 2,980 ms, with 0 clock regressions.

## What this does and does not show

- **Shows:** FlakeLedger runs unchanged against a real third-party repo and test runner, and its ledger and audit hold up there.
- **Does not show:** that pino has no flaky tests. pino's tests ignore `FLAKE_SEED`, so these were 500 plain repetitions on one Windows 11 laptop, not seeded variations. A flake that needs CI load, another OS or another Node version would not appear here.
- **Test selection:** the 7 files were chosen because transport and `sync: false` tests use worker threads and asynchronous flushing, the code most likely to be timing-sensitive.
- **Excluded tests:** `test/core.test.js` and `test/bundlers-support.test.js` were left out because a single run exceeded Hunter's 10-second limit per file.
