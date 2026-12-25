# Real-world test: rules

Written on 26 December 2026, before the list of candidates was built. The selection script was tried on two days of commits first
(23 and 24 December: 600 commits, 1 candidate), to check that it works.

**Question:** how often can Tirion, run through FlakeLedger, repair a flaky test in a public project it was not prepared for?

## Which projects and tests

`select.ts` builds the list. Nobody picks from it by hand.

1. Search GitHub for commits from 10 October to 24 December 2026 that match "flaky test fix". The first 300 for each day are read.
2. Keep a commit if its message mentions "flak", it has one parent, and it changes exactly one file, an existing test file
   (`*.test.*`, `*.spec.*`, `test_*.py` or `*_test.py`).
3. Keep it if the project is mainly TypeScript, JavaScript or Python, has at least 500 stars, is not a fork or archived, and has an
   MIT, Apache-2.0, BSD or ISC license.
4. Newest first, one test per project. Projects already used while building V2 are left out.

Candidates are taken in that order until **10 flakes have been reproduced** or **30 candidates have been tried**, whichever comes first.

## What happens to each one

1. **Set up:** the commit before the project's fix, as a copy with no Git history, so the fix is not in it. Dependencies are installed
   from the project's lock file, without install scripts. If that takes more than 10 minutes, needs a service such as a database,
   does not work on Windows, or the test does not use Vitest, Jest, pytest or `node:test`, the result is `not set up`, with the reason.
2. **Hunt:** FlakeLedger runs the one test file 40 times, or for 20 minutes. If it never both passes and fails, the result is
   `not reproduced`. A test that always fails is `always fails`.
3. **Repair:** one FlakeLedger shift of at most 60 minutes, with Tirion, its normal prompt and its normal number of attempts, 10 minutes each.
   Guards and replay are unchanged. Tirion is not told that a fix exists.
4. **Result:** `repaired` only if the guards pass and replay is clean. Everything else is `not repaired`, with the reason.

## Counting

- Main number: repaired out of reproduced, with its 95% interval. Reproduced out of tried is given next to it.
- Every candidate tried is published, including failures.
- Nothing is run again for a better result. A run stopped by the laptop, or by the plan's usage limit, is resumed or repeated once, and that is noted.
- The patch is compared with the project's own fix only after the result is recorded.
- Nothing is posted to these projects: no pull requests, issues or comments.

## Known limits

- The fixes are public. They are recent, but the model may still have seen them.
- Many flakes only show on slow or busy machines. A flake that is not reproduced here is still a real one.
- Tests run on one Windows laptop, outside Docker.
