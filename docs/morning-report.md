# What the night shift left for us

This is the morning report from our official unattended run on 17 December 2026. The Reporter agent built the dashboard below from the run ledger. We wrote the short summary around it.

**In one breath:** the crew worked for 6 h 25 min, made 71,098 test attempts, crashed once, got back up and repeated nothing. Three flaky tests were fixed. One was not.

| | |
| --- | --- |
| **Fixed** | 3 flaky tests (timing, random, clock). Each fix passed replay: the old failing seeds plus 20 fresh ones. |
| **Failed** | The order-dependent test. Attempt 1 timed out. On attempt 2 Tirion found the cause, then made no edit. The run recorded `ERROR`. |
| **Needs a human** | All 3 fixes. Publishing was off for this run, so there is no SonarQube gate result for them and nothing was merged. |
| **Woke nobody up** | The laptop ran low on memory, and the run was killed from outside at 11:37:43 IST. It was not a FlakeLedger error. The Claude Code session overseeing the run restarted it with `resume`, and no person touched it. It carried on with all 30,352 finished attempts kept and 0 repeated. |

The 28,037 failed attempts in the dashboard are expected: this suite is flaky on purpose, and the Hunter's job is to make it fail.

![Morning dashboard from the official run](img/morning-dashboard.png)

## What we changed because of it

- The failed fix led to [no-change retries (#14)](https://github.com/loktrishal-05/flakeledger/pull/14). In a [later retest](../runs/fixer-retest-2026-12-22/README.md), all 4 flaky tests were fixed. That was one run only.
- The Windows clock stepped back 3 ms during the run and our own audit rejected it. [#19](https://github.com/loktrishal-05/flakeledger/pull/19) now tolerates and reports small steps.

## Check it yourself

```sh
flakeledger verify-run --run-dir runs/official-6h-2026-12-17 --official
```

The unedited files: [run log](../runs/official-6h-2026-12-17/README.md), [full report](../runs/official-6h-2026-12-17/morning-report.md) (long, with every seed) and [dashboard HTML](../runs/official-6h-2026-12-17/morning-report.html) (download it to open offline).

## After the hackathon

This report describes the submitted version. V2, built after the deadline, repaired five flaky tests in four real open-source projects: [V2 results](v2/README.md#live-repairs-by-tirion).
