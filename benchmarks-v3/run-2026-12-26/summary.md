# Benchmark: agent alone, V1 and V2

Cells finished: 144 of 144.

| Verified fixes | Bare | V1 | V2 |
| --- | :---: | :---: | :---: |
| tirion | 12/12 | 12/12 | 12/12 |
| codex | 12/12 | 12/12 | 12/12 |
| opencode | 12/12 | 12/12 | 12/12 |
| claude | 12/12 | 12/12 | 12/12 |

| Sample | Bare | V1 | V2 |
| --- | :---: | :---: | :---: |
| order | 12/12 | 12/12 | 12/12 |
| timing | 12/12 | 12/12 | 12/12 |
| random | 12/12 | 12/12 | 12/12 |
| clock | 12/12 | 12/12 | 12/12 |

| All cells | Bare | V1 | V2 |
| --- | :---: | :---: | :---: |
| Verified | 48/48 | 48/48 | 48/48 |
| Verified, if runs without internet or cut by sleep count | 43/48 | 44/48 | 44/48 |
| 95% interval | 93% to 100% | 93% to 100% | 93% to 100% |
| False "fixed" claims | 0 | 0 | 0 |
| NO_CHANGE | 0 | 0 | 0 |
| REJECTED_BY_GUARD | 0 | 0 | 0 |
| REPLAY_FAILED | 0 | 0 | 0 |
| TIMEOUT | 0 | 0 | 0 |
| ERROR | 0 | 0 | 0 |
| HARNESS_ERROR | 0 | 0 | 0 |
| Attempts used | 48 | 48 | 48 |
| Median agent time | 36 s | 30 s | 34 s |

Models reported: claude: claude-opus-5-6; codex: gpt-6.2-sol; opencode: opencode/deepseek-v4.1-flash-free; tirion: gpt-6.3-astra; tirion: not reported.
Cut off and started again: 2. Paused at a usage limit: 4. Started again because the benchmark's own setup failed: 1. Started again because the internet was down or the laptop slept: 20.
