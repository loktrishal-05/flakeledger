# Acceptance — 2026-12-20T09:31:55.487Z

## 1. Fixture — FAIL

```text
node bin/flakeledger.ts run --no-fix --max-seed 20 --minutes 5 --run-dir runs/acceptance-br3I1F/fixture
exit: 1
Unexpected process result
```

## 2. Determinism — PASS

```text
node bin/flakeledger.ts run --minutes 5 --no-fix --max-seed 10 --run-dir runs/acceptance-br3I1F/baseline
exit: 0
runs/acceptance-br3I1F/fixture/attempts.jsonl, runs/official-6h-2026-12-17/attempts.jsonl, runs/acceptance-br3I1F/baseline/attempts.jsonl by (testId, seed, order)
71098 groups (76 repeated); 0 conflicts
```

## 3. Field completeness — PASS

```text
runs/acceptance-br3I1F/fixture/attempts.jsonl, runs/official-6h-2026-12-17/attempts.jsonl: testId, commit, seed, order, startedAt, endedAt, outcome
runs/acceptance-br3I1F/fixture: 76 rows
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
Uninterrupted comparison: runs/acceptance-br3I1F/baseline (item 2)
node --import ./scripts/exit-sentinel.ts bin/flakeledger.ts run --minutes 5 --no-fix --max-seed 10 --run-dir runs/acceptance-br3I1F/restart --chaos-kill-after 5
exit: 1
node bin/flakeledger.ts resume --no-fix --max-seed 10 --run-dir runs/acceptance-br3I1F/restart
exit: 0
Duplicate runKeys: 0; verdict counts and seeds equal: true (70 attempts)
```

## 6. Half-written last line — FAIL

```text
Copy runs/acceptance-br3I1F/fixture to runs/acceptance-br3I1F/tail; append truncated JSON to attempts.jsonl
Incomplete fixture or runner errors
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

## 9. Report recount — FAIL

```text
src/verify-run.ts: verifyRun(runs/acceptance-br3I1F/fixture, { official: false })
FAIL verify-run: manifest
src/verify-run.ts: verifyRun(runs/official-6h-2026-12-17, { official: false })
PASS verified 71098 attempts, 77924 events, effects, receipts, manifest, report and file safety; span: 23101948 ms; largest gap: 300010 ms; clock regressions: 1 (max 3 ms)
Verification failed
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
Matching tracked files: 15 (contents withheld)
```

## 13. Demo video — MANUAL

```text
ACCEPTANCE.md: verify ≤3 minutes, Tirion, agents and restart.
```
