# Agent alone, V1 and V2: 25 to 26 December 2026

**Result: no difference shown.** All 144 runs ended with a verified fix: 48 of 48 for the agent alone, for V1 and for V2. The 95% interval is 93% to 100% for each, so they overlap completely.
[Summary table](summary.md) · [rules](../RULES.md) · [raw ledger](results.jsonl) · runner: [`arena-compare.ts`](../../scripts/arena-compare.ts)

## What this means

- **These four tests are now too easy to tell the versions apart.** Every agent repaired every one at the first attempt, so guards, replay and retries had nothing to catch.
- **Neither V2 nor FlakeLedger made an agent more accurate here.** V2 was not faster either: the median agent time was 30 s for V1 and 34 s for V2.
- **It does not repeat the lower scores of [25 December](../../benchmarks-v2/arena-2026-12-25/README.md)** (11/16 alone, 12/16 with V2). That run had problems of its own: agents spent their time on this
  repository's full test suite, and a correct fix broke other tests here. Both were removed before this run, for all three arms, so the two runs cannot be compared as "before and after".
- For harder, real tests see the [real-world test](../real-world/README.md).

## Runs that started again

| Why | Runs |
| --- | ---: |
| The laptop had no internet | 20 |
| A usage limit was reached | 4 |
| Stopped by hand to pause the benchmark or change its runner | 2 |
| The benchmark's own setup failed before the agent started | 1 |

Runs without internet were repeated whatever their result was. Their first results stay in the ledger. With them counted, the totals would be 43/48 alone, 44/48 for V1 and 44/48 for V2, which also shows no difference.
Rules added while the run was going are dated in [RULES.md](../RULES.md).

V2 was measured at commit `0126267`. Later changes, such as the read limits, are not in it.
