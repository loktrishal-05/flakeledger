# Benchmark rules, written before the run

Post-hackathon. Fixed on 25 December 2026, before any cell ran. The runner is [`scripts/arena-compare.ts`](../scripts/arena-compare.ts).

## Question

Given the same flaky test and the same agent, does V2 get more fixes verified than V1, and does either beat the agent alone?

## What runs

- **Samples:** the four flaky tests in `fixture/flaky` (order, timing, random, clock).
- **Separate copies:** each sample is copied into its own small repository, outside FlakeLedger. No other test there needs it to stay flaky.
- **Agents:** Tirion (`gpt-6.3-astra`), Codex CLI (`gpt-6.2-sol`), OpenCode (`deepseek-v4.1-flash-free`), Claude Code (`claude-opus-5-6`). A version change stops the run.
- **Three arms:**
  - `bare`: one attempt by the agent alone, with V2's first prompt. V2's guards and replay judge it.
  - `v1`: the submitted code, commit `32243ca`, with its own prompt, guards, replay and up to 3 attempts.
  - `v2`: the current code, with its own prompt, guards, replay and up to 3 attempts.
- **Runs:** 3 per agent, sample and arm: 4 × 4 × 3 × 3 = 144 cells.
- **Order:** one cell at a time. The three arms of a cell run back to back, and the arm that goes first rotates.
- **Time limit:** 600 seconds per attempt, for everyone.
- **Evidence:** 50 seeds per sample, measured once and given to every arm.

## What counts

- **Verified:** the guards accept the patch, and it passes replay on every failing seed plus 20 new seeds. The agent's own word never counts.
- **False claim:** the agent says it fixed the test, and the guards or replay reject it or there is no patch. An error that stops the patch from being judged is not a false claim.
- Every other result (no change, timeout, error) counts as not verified. Nothing is removed from the totals.

## Fairness

- No cell runs again because of its result.
- A cell cut off from outside before it had a result starts again, and that is counted in the summary.
- If an agent reports a usage limit, it is set aside for 15 minutes while the others carry on, then that cell starts again. That is counted too, and it can separate the three arms of one cell in time.
- *Added during the run, 26 December 01:15, after 57 of 144 cells:* if the benchmark's own setup fails before the agent starts, the cell starts again, at most twice, and that is
  counted. It happened once: a repeat after a usage limit reused a folder that OpenCode's background server still held open. No agent had run, so there was no result to prefer.
- *Added during the run, 26 December 06:15, after 97 of 144 cells:* a cell that ran while the laptop had no internet is void and starts again, **whatever its result was**. Windows logged the
  connection as lost from 02:04:42 to 06:09:41. All 14 cells that overlap that time are void, including one that was verified. Their first results stay in the ledger, and the summary also gives the totals with them counted.
  From now on (added at 06:37) a cell starts only after three good connection checks in a row, and the connection is checked every 30 seconds while it runs.
- *Added during the run, 26 December 12:53, after 90 of 144 cells:* the same applies to a cell during which the laptop slept, for example with its lid closed. It is void whatever its result was.
- "Better" is claimed only if the 95% intervals of two arms do not overlap. Otherwise the result is "no difference shown".
- All results are published, whatever they are. The V1 run of 21 December and the V2 run of 25 December stay as they are.

## Known limits

- Four small synthetic tests on one Windows laptop. This is not a general coding benchmark.
- V2's code includes the two fixes found while preparing this run: the shorter test instruction, and patches lost to long Windows paths.
- Claude Code and OpenCode run without shell or web tools.
