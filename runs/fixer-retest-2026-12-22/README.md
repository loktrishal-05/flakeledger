# Fixer retest after #100: prompt on stdin (22 Dec 2026)

**Why:** in the [order-flake retest](../order-retest-2026-12-22/README.md), Tirion made no edit on the clock flake in 3 attempts and said it had no instructions. PR #100 changed the Fixer to pipe the prompt to Tirion on stdin, and to record the prompt hash, its size and a scrubbed stderr tail. This shift ran the same command on main at `edd69ce`, after #100. The ledgers, receipts, manifest and morning report are as the run wrote them. Only this README was added.

```
node bin/flakeledger.ts run --run-dir runs/fixer-retest-2026-12-22 --minutes 50 --max-seed 20 --fix-timeout-sec 600 --no-publish
```

## Result (`morning-report.md`)

Verdicts matched `fixture/MANIFEST.json`. `verify-run`: PASS, on 140 attempts and 341 events.

| Flake | Fixer attempts | Outcome |
|---|---:|---|
| order | 1 | `PATCHED`, then `REPLAY_OK` |
| timing | 2 | Attempt 1 timed out at the 600 s limit (exit 143). Attempt 2 was `PATCHED`, then `REPLAY_OK`. |
| random | 1 | `PATCHED`, then `REPLAY_OK` |
| clock | 1 | `PATCHED`, then `REPLAY_OK` |

- **4/4 flakes verified by replay.** Each `fix_finished` event now has `promptHash` and `promptBytes`, and no attempt was flagged `promptDelivery: "suspect"`.
- **One run.** This does not prove that `@file` delivery caused the earlier clock miss. Model behavior varies between runs. What it shows is that the Fixer now works over stdin end to end, and that any future miss of this kind will leave evidence.
- **Publishing:** off. No draft PRs were opened.
