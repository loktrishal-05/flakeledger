# Arena run on V2, 25 December 2026

Post-hackathon. Same harness, four sample tests, agents and limits as the [V1 run](../../runs/arena-2026-12-21-r2/README.md), run on V2 commit `2cb0ee1`. `preflight.json`, `results.jsonl`, `results.json` and `summary.md` are as the harness wrote them.

| Agent | Version and model | Bare: verified | With FlakeLedger: verified |
| --- | --- | :---: | :---: |
| Tirion | 0.5.0.983, `gpt-6.3-astra` | 2/4 | 3/4 |
| Codex CLI | 0.180.0, `gpt-6.2-sol` | 2/4 | 1/4 |
| OpenCode | 2.6.7, `deepseek-v4.1-flash-free` | 3/4 | 4/4 |
| Claude Code | 2.1.358, `claude-opus-5-6` | 4/4 | 4/4 |
| **Total** | | **11/16** | **12/16** |

One run per cell on one busy laptop. A gap of one cell is noise: this does not show that V2 repairs better or worse than V1.

## What went wrong

- **Time.** This repository's `AGENTS.md` tells agents to run the full test suite, and on this laptop that uses most of the 10-minute limit. 8 of 32 cells hit the limit. Replay still judged any edit left behind.
- **Tirion, random test.** In both arms Tirion exited normally and reported a fix, but the harness recorded `ERROR` with no patch, so nothing was replayed. It did not record why. **Found later:** Windows had left a cache folder named `%SystemDrive%` in the worktree. Its path was too long for Git, so the patch was lost. A repeat of one attempt showed the error, and it is fixed in V2.
- **Codex.** Five of its cells were not verified. In four it made no edit: this repository's own tests require the sample tests to stay flaky, so it declined.
- **The false-claim counter is wrong.** It counts any normal finish as "claimed fixed", even "No files changed". `summary.md` lists two false claims. One is Codex saying it could not make the fix. The other is Tirion's random test, whose patch was never judged. Neither is a proven false claim, so the count here is **0**.

## How it ran

- The harness stopped after 5 cells, when a `git` command timed out on the busy laptop. It was resumed with the same settings. No cell was interrupted or repeated.
- Claude Code used a newer model than in the V1 run (`claude-opus-5-6`, was `claude-opus-5-5`), so its two runs are not like for like.
- Claude Code and OpenCode ran without shell or web tools.
