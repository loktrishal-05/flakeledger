# Acceptance — 2026-12-21T21:40:05.277Z

## 1. Fixture — PASS

```text
node bin/flakeledger.ts run --no-fix --max-seed 20 --minutes 5 --run-dir runs/acceptance-YoouMI/fixture
exit: 0
fixture/MANIFEST.json | expected | observed | pass/fail/error
fixture/flaky/order.test.ts#adding a product updates the cart | not_reproduced | not_reproduced | 20/0/0
fixture/flaky/order.test.ts#checkout includes the product price | intermittent | intermittent | 12/8/0
fixture/flaky/timing.test.ts#uploads finish in submission order | intermittent | intermittent | 10/10/0
fixture/flaky/random.test.ts#search returns both matching titles | intermittent | intermittent | 10/10/0
fixture/flaky/clock.test.ts#receipt uses the customer calendar day | intermittent | intermittent | 15/5/0
fixture/stable/broken.test.ts#free shipping includes the threshold | consistently_failing | consistently_failing | 0/20/0
fixture/stable/control.test.ts#shipping is charged below the threshold | not_reproduced | not_reproduced | 20/0/0
```

## 2. Determinism — PASS

```text
node bin/flakeledger.ts run --minutes 5 --no-fix --max-seed 10 --run-dir runs/acceptance-YoouMI/baseline
exit: 0
runs/acceptance-YoouMI/fixture/attempts.jsonl, runs/official-6h-2026-12-17/attempts.jsonl, runs/acceptance-YoouMI/baseline/attempts.jsonl by (testId, seed, order)
71098 groups (140 repeated); 0 conflicts
```

## 3. Field completeness — PASS

```text
runs/acceptance-YoouMI/fixture/attempts.jsonl, runs/official-6h-2026-12-17/attempts.jsonl: testId, commit, seed, order, startedAt, endedAt, outcome
runs/acceptance-YoouMI/fixture: 140 rows
runs/official-6h-2026-12-17: 71098 rows
```

## 4. Verdict rules — PASS

```text
node --test --test-reporter=tap test/classify.test.ts test/runner.test.ts
exit: 0
ok 1 - classifies each test independently, excluding errors from the observed rate
ok 11 - a timeout marks every test in the file as error, not fail
ok 13 - missing results, corrupted records, and crashes are not test failures
```

## 5. Kill/restart — PASS

```text
Uninterrupted comparison: runs/acceptance-YoouMI/baseline (item 2)
node --import ./scripts/exit-sentinel.ts bin/flakeledger.ts run --minutes 5 --no-fix --max-seed 10 --run-dir runs/acceptance-YoouMI/restart --chaos-kill-after 5
exit: 1
node bin/flakeledger.ts resume --no-fix --max-seed 10 --run-dir runs/acceptance-YoouMI/restart
exit: 0
Duplicate runKeys: 0; verdict counts and seeds equal: true (70 attempts)
```

## 6. Half-written last line — PASS

```text
Copy runs/acceptance-YoouMI/fixture to runs/acceptance-YoouMI/tail; append truncated JSON to attempts.jsonl
node bin/flakeledger.ts resume --no-fix --run-dir runs/acceptance-YoouMI/tail
exit: 0
Partial line removed; verdicts unchanged
```

## 7. Branch / no auto-merge — MANUAL

```text
Review src/publisher.ts, patch branch and main history; literal scan only.
git grep -IlE 'pr merge' -- src/
Matching tracked files: 0 (contents withheld)
```

## 8. NEEDS_REVIEW — PASS

```text
node --test --test-reporter=tap test/verifier.test.ts test/recovery.test.ts
exit: 0
ok 10 - stale seed, moved base, runner error and failed replay cannot publish
ok 6 - a real PATCHING kill spends the reservation and resume cleans up before attempt two
ok 20 - draft gate ERROR: persist the decision once, reconcile edits and reject changed heads
```

## 9. Report recount — PASS

```text
src/verify-run.ts: verifyRun(runs/acceptance-YoouMI/fixture, { official: false })
PASS verified 140 attempts, 152 events, effects, receipts, manifest, report and file safety; span: 35755 ms; largest gap: 397 ms; clock regressions: 0 (max 0 ms)
src/verify-run.ts: verifyRun(runs/official-6h-2026-12-17, { official: false })
PASS verified 71098 attempts, 77924 events, effects, receipts, manifest, report and file safety; span: 23101948 ms; largest gap: 300010 ms; clock regressions: 1 (max 3 ms)
```

## 10. Six-hour run — PASS

```text
src/verify-run.ts: verifyRun(runs/official-6h-2026-12-17, { official: true })
PASS verified 71098 attempts, 77924 events, effects, receipts, manifest, report and file safety; span: 23101948 ms; largest gap: 300010 ms; clock regressions: 1 (max 3 ms)
```

## 11. Main gate — PASS

```text
GET https://sonarcloud.io/api/qualitygates/project_status?projectKey=loktrishal-05_flakeledger&branch=main
Status: pass; manually confirm gate configuration unchanged.
```

## 12. No secrets — MANUAL

```text
Review history via .github/workflows/ci.yml (secrets job, gitleaks).
git grep -IlE 'ghp_|github_pat_|AKIA|xox|-----BEGIN' -- .
Matching tracked files: 21 (contents withheld)
```

## 13. Demo video link — FAIL

```text
demo video link not yet added to README
```

## 14. Demo video — MANUAL

```text
ACCEPTANCE.md: verify ≤3 minutes, Tirion, agents and restart.
```
