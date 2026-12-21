# Order-flake retest on current main (22 Dec 2026)

**Why:** in the [official six-hour run](../official-6h-2026-12-17/README.md), the order flake ended in `ERROR` because Tirion diagnosed it but made no edit. PR #14 then changed how no-change retries work. This shift retests the live Tirion Fixer on main at `1e4c8a4`, against the bundled fixture. The ledgers, receipts, manifest and morning report are as the run wrote them. Only this README was added.

```
node bin/flakeledger.ts run --run-dir runs/order-retest-2026-12-22 --minutes 50 --max-seed 20 --fix-timeout-sec 600 --no-publish
```

## Result (`morning-report.md`)

Verdicts matched `fixture/MANIFEST.json`. `verify-run`: PASS, on 140 attempts and 309 events.

| Flake | Fixer attempts | Outcome |
|---|---:|---|
| order | 1 | `PATCHED`, then `REPLAY_OK` on 28/28 seeds |
| timing | 1 | `PATCHED`, then `REPLAY_OK` on 30/30 seeds |
| random | 1 | `PATCHED`, then `REPLAY_OK` on 30/30 seeds |
| clock | 3 | **No verified patch; `NEEDS_REVIEW`** |

- **Order flake:** now fixed on the first attempt. In the official run it ended in `ERROR`.
- **Clock flake:** this is a new failure, and it is reported as measured.
  - Each of the 3 attempts exited 0 with an empty diff. Tirion's final text said there were no active task instructions, for example "No changes made. No active task instructions were provided."
  - FlakeLedger treated this correctly. No change means no fix, so the test went to a human.
  - The Fixer recorded no prompt hash or stderr, so this run cannot tell whether the prompt failed to load or the model misread it.
  - Tirion fixed the clock flake in the official run, and in the Arena's FlakeLedger arm.
- **Publishing:** off. No draft PRs were opened.
- **Tirion calls:** 6 of the 12-call budget were used.
