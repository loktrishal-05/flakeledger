# Official unattended run (rule R06): 17 Dec 2026

| | |
| --- | --- |
| Window | **08:40:37 → 15:05:39 IST** (03:10:37Z → 09:35:39Z), a span of 6 h 25 min |
| Code | commit `9ad94ea`, in a separate git worktree, unchanged during the run |
| Command | `scripts/overnight.ps1 -RunId official-6h-2026-12-17 -Minutes 370` (fixing on, publishing off) |
| Attempts | 71,098 (43,057 pass, 28,037 fail, 4 error), 75 heartbeats |
| Verdicts | 4 intermittent, 1 consistently failing, 2 not reproduced: **MATCH** with `fixture/MANIFEST.json` |
| Fixer (real Tirion) | timing, random and clock: PATCHED, then REPLAY_OK. Order: attempt 1 timed out (300 s), attempt 2 diagnosed the cause but made no edit, giving `ERROR` (this run found that bug; fixed later in PR #14) |
| Final states | the patched flakes are `NEEDS_REVIEW`, because publishing was off, so there is no SonarQube gate result for them |
| Audit | `verify-run --official`: PASS. Span 23,101,948 ms; largest gap between work events 300,010 ms; 1 clock regression (3 ms) |
| Acceptance | [`../acceptance-2026-12-17.md`](../acceptance-2026-12-17.md): 10 PASS, 0 FAIL, 3 MANUAL |

## What happened during the run (nothing hidden)

- **11:37:43 IST:** the host ran low on memory, and Claude Code reaped background shells. The run's supervisor and process tree died, with the last ledger line at seq 30,352.
- **11:40:19 IST:** the orchestrator, with no human involved, restarted it as a detached process with `resume` on the same run directory and commit. The ledger records `stale lock recovered`, then `resumed (gap since previous event: 163,599 ms)`, then `recovery: 30,352 completed runKeys; dropped tail: false`. No attempt was repeated: duplicate runKeys = 0.
- **09:15:31Z:** the Windows clock stepped back 3 ms (seq 74,210). `verify-run` originally rejected that; PR #19 now tolerates and reports steps up to 2 s.
- Four 10-second timeouts (seeds 654 and 655) are reported as `error`, never as verdicts.

Nobody answered a prompt or touched the run during these 6 h 25 min. The files here are byte-for-byte what the run wrote, plus this README.
