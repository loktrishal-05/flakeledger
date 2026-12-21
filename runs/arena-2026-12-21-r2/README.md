# Arena run 2026-12-21 r2: the one valid Arena run

The harness was at base commit `21270bb` (tag `arena-r2-base`), and this run measured that commit. It ran once, on 21 Dec 2026, finishing at 23:40 IST, and it will not be rerun. `preflight.json`, `results.jsonl`, `results.json` and `summary.md` are as the harness wrote them. Only this README was added.

**Scope:** 4 synthetic flaky tests x 4 agents x 2 arms, one run each. This is not a general coding benchmark.

- **Bare arm:** the agent gets the failing test and its own sandbox, in a disposable worktree. Judgment is independent, by replay.
- **FlakeLedger arm:** the same agent, run through FlakeLedger's Fixer. That adds the guards, replay and up to 3 attempts.
- **Preflight:** before any cell ran, `preflight.json` proved that each agent could edit a file, with its exact argv, version and model.

## Results (`summary.md`)

| Agent | Bare verified | False "fixed" claims (bare) | FlakeLedger verified | FlakeLedger attempts |
|---|---:|---:|---:|---:|
| Tirion | 3/3 (order cell interrupted) | 0 | 4/4 | 4 |
| Codex (`gpt-6.2-sol`) | 3/4 | 1 | 3/4 | 6 |
| OpenCode (`deepseek-v4.1-flash-free`) | 2/4 | 1 | 3/4 | 4 |
| Claude Code (`claude-opus-5-5`) | 4/4 | 0 | 4/4 | 4 |

- **Paired cells** are those where both arms are valid. There were 15. Of those, bare verified **12/15** and FlakeLedger verified **13/15**.
- **False claims:** bare agents claimed "fixed" twice when replay showed they were not fixed. In the FlakeLedger arm, model claims never set a verdict.
  - Codex's order cell was `NO_CHANGE`.
  - OpenCode's order cell was `ERROR`.
- **Order flake:** the hardest test.
  - Codex made no change in either arm, even after 3 FlakeLedger attempts. FlakeLedger recorded `NO_CHANGE`. It did not count it as a fix.
  - OpenCode failed bare but got `REPLAY_OK` through FlakeLedger.
- **Clock flake:** OpenCode got `ERROR` in both arms and did not claim a fix.
- **Guard rejections:** 0 in this run.
- **What this shows:** the difference between arms is small, at one paired cell. The clear result is that bare self-reports were wrong 2 times, and that replay catches those claims.

## Disclosures

- **Features after the base commit:** features merged after `21270bb` are not part of this measurement. That includes the morning dashboard and Tirion secret scan (#93), the Omega nightly scheduler (#94), and flake memory, if it is built. The Arena results predate flake memory.
- **Interrupted cell:** the cell for Tirion, bare arm, order flake is recorded `interrupted` and was never retried. The orchestrator freed memory mid-cell by killing processes, and that killed the cell's process tree too. The harness was then resumed, and the resume skipped finished cells.
- **First run:** the first Arena run was invalid because of harness defects. It is kept unedited in [`../arena-2026-12-21-harness-invalid/`](../arena-2026-12-21-harness-invalid/README.md).
- **Tokens and cost:** these are partial where an agent does not report usage. They are `n/a` for Codex, which reports tokens but no price. Claude's input count is its uncached `input_tokens` field only.
- **Tools:** Claude Code and OpenCode ran without shell or web tools. Codex ran with `workspace-write` and the Windows MXC sandbox. Tirion ran with workspace access.
- **One machine:** everything ran on a single Windows 11 laptop.

Reproduce with `npm run arena -- --out <new dir>`, on a clean checkout of `arena-r2-base`.
