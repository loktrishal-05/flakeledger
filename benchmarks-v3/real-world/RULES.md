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

## Changed before the first candidate was tried (26 December 2026, 12:53)

- Set-up and hunt run on GitHub's Windows machines (`.github/workflows/real-world.yml`), because the laptop is often closed. They need no login. All 30 candidates are hunted, ten at a time, so all of them are
  tried, and the first 10 reproduced in list order go to repair.
- Repair runs on the laptop, because Tirion's login is there. It starts with its own hunt, with the same limits. If the flake does not appear there, the result is `reproduced, but not on the laptop`, and it does not count as a repair attempt.
  The 10 minutes for installing are counted in the cloud only, because the laptop's connection is slow (added before the first repair began).
- A Python project without a lock file is installed from its own list of dependencies. In a monorepo, FlakeLedger is started in the test's package first, then in the whole repository.
- FlakeLedger does not take `.tsx` tests, because its guards cannot read JSX text reliably. The list was built without knowing this. Such a candidate counts as tried, with the result `not set up`.
  This line was added at 13:11, after the list was built and before anything was hunted.

## Changed after the first cloud hunt had started (26 December 2026)

The first results showed mistakes in `setup.ts`, not in the projects: GitHub's archives leave out some folders, projects that read their version from Git could not be installed without it, and some lists of
test dependencies, Git submodules and required `uv` versions were missed. These are fixed. Candidates that ended as `not set up` for a reason other than `.tsx` or Bun are set up once more. A candidate whose test did run is never hunted again.
Both rounds are published.

**Python version (14:21):** the cloud machines used Python 3.12, but the first repair, `requests-cache`, was set up on the laptop with 3.14. Its hunt passed 32 times out of 32 and was then stopped because the
laptop ran out of memory, before Tirion was started. Every candidate now uses Python 3.12, as in the cloud, and this one starts again. The stopped hunt is published too.

**Two faults of FlakeLedger itself (14:24):** `dask` could not be loaded because FlakeLedger removed the `flaky` marker together with pytest's retry plugin, and `prefect` was stopped because it prints more than 1 MB.
Both are fixed, with tests. No test of these two had run, so they are hunted once more on Windows with the fixed version. Their first results are published too.

## Linux round, added after both Windows rounds (26 December 2026, 13:59)

Windows gave 2 reproduced flakes out of 30 candidates. 23 candidates were not set up, most of them because the project does not support Windows. This round was added **after seeing that**, so it is reported separately,
and the Windows result stays as it is.

- Same list, same limits. The candidates that could not be set up on Windows, and the one that always fails there because its database has no Windows version, are hunted once on GitHub's Linux machines.
- Left out: the `.tsx` tests, the test for another test runner, and every candidate whose test ran on Windows. Nothing gets a second chance to be flaky.
- What is reproduced is repaired on the same laptop, in its Ubuntu (WSL), where Tirion is also signed in. The rules for a repair do not change.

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
- Hunts run on GitHub's Windows machines and repairs on one Windows laptop, outside Docker.

## Repair of requests-cache was stopped twice (26 December 2026, 21:40)

Its replay was stopped first when the laptop slept, and again when it ran out of memory. The rules allow one resume, and that was used. So its official result is `not repaired: replay not finished`, although no replay run of the patch had failed.
It is resumed once more, outside the rules, only to learn the outcome. That outcome is reported separately and is not in the main number.

## Repair of vuejs/router failed inside FlakeLedger (26 December 2026, 22:15)

The flake appeared on the laptop (30 pass, 10 fail), but Tirion was never started: FlakeLedger could not create its worktree, because two of the project's file paths pass 260 characters on Windows. This is fixed, with a test.
Its official result stays `not repaired: FlakeLedger failed before Tirion started`. It is repeated once with the fixed version, and that result is reported separately, like the second resume of requests-cache.

So two numbers are published. The **main number** counts only what finished under the rules as first written. The **second number** also counts these two repeats, and says so. Both were decided before the repeat was started.

**22:31:** in that repeat Tirion did start, but the plan's usage limit was reached before it read or changed anything. As the rules allow for a usage limit, it is started once more after the limit resets at 01:36 on 27 December.

**23:20:** the test was ended here to finish the release. That last try, and the repair of kumo-engine, were not made. Both count as not repaired.
