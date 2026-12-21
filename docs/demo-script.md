# FlakeLedger recording script — 2:50

Start at the repository root after [setup](../README.md#install-and-run). Use `bash scripts/demo.sh` or, in PowerShell, `.\scripts\demo.ps1`. Both run the bundled fixture with `--minutes 1 --max-seed 10 --no-fix`, rebuild the report and audit the new run. Measured wall time for the entire Git Bash command on Windows: **21.88 seconds**, including verification. Use the dashboard path printed at the end, not a previous run.

Record the local shift live. Label any cuts or speedups. From the official audit onward, label each recording with its run directory. These are separate runs; don't resume or regenerate the archived evidence.

| Time | On screen | Exact command or file | Spoken line |
| --- | --- | --- | --- |
| 0:00–0:12 | Opening problem and replay claim | `README.md` — Claims and non-claims | “A flaky test can go green without a code change. When an agent says ‘fixed’, how do we know?” |
| 0:12–0:42 | Run Hunter; hold on the intermittent verdicts and audit result | `bash scripts/demo.sh` | “Hunter varies the seeds on the same commit. Watch for tests that both pass and fail, without asking a model to judge them.” |
| 0:42–0:57 | Open the printed HTML in a browser; compare an intermittent test with the consistently failing control | `morning-report.html` in the directory printed by the script | “The morning dashboard separates flakes from tests that failed every time. This local shift stopped before fixing anything.” |
| 0:57–1:12 | Run the official audit and show its result | `node bin/flakeledger.ts verify-run --run-dir runs/official-6h-2026-12-17 --official` | “Here’s the official run: 6 h 25 min, 71,098 attempts. The audit checks the ledger and recounts the report.” |
| 1:12–1:32 | Highlight the kill, stale lock and recovery under “What happened during the run” | `runs/official-6h-2026-12-17/README.md` | “Memory pressure killed the process tree at event 30,352. The orchestrator ran resume on the same commit, kept the completed work and recorded 0 duplicates.” |
| 1:32–1:48 | Switch to the publishing demo; trace the delivery row from Hunter through Fixer to draft PR #3 | `runs/demo-publish-2026-12-17/README.md` | “In this separate run, Tirion was the Fixer. It changed delivery to use the UTC warehouse date the test expected.” |
| 1:48–2:10 | Show Tirion attribution, `replay.failingSeedsNowPass`, `freshPassed`, `sonar.gate` and `READY_FOR_REVIEW` | `runs/demo-publish-2026-12-17/receipts/unknown-37ebbe2e7ad7.md` | “The Verifier replayed failing seeds and tried fresh ones. The SonarQube gate was OK for draft PR #3. That’s not a claim that the whole suite passed.” |
| 2:10–2:37 | Show the Results table and keep the scope visible: **Scope:** 4 synthetic flaky tests x 4 agents x 2 arms, one run each. This is not a general coding benchmark. | `runs/arena-2026-12-21-r2/README.md` | “Replay caught 2 false ‘fixed’ claims from bare agents. This is a small synthetic experiment, not a general coding benchmark.” |
| 2:37–2:50 | Return to the draft PR table and the note about failing CI checks | `runs/demo-publish-2026-12-17/README.md` | “These PRs stayed drafts. FlakeLedger shows what passed and what didn’t. A human reviews the evidence and decides whether to merge.” |
