# FlakeLedger Arena

| Agent | Bare claimed | Bare verified | False claims | FlakeLedger verified | Attempts | Guard rejections | Input / output tokens | USD / verified fix |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| tirion | 0 | 0 | 0 | 0 | 8 | 0 | — / — | — |
| codex | 3 | 0 | 3 | 0 | 10 | 0 | — / — | — |
| opencode | 0 | 0 | 0 | 0 | 4 | 0 | — / — | — |
| claude | 1 | 1 | 0 | 1 | 4 | 0 | — / — | — |

FlakeLedger caught 3 false 'fixed' claims; verified fixes 1/16 bare vs 1/16 with FlakeLedger

4 synthetic flaky tests x 4 agents x 2 arms, one run each; not a general coding benchmark.

False claims are bare claims rejected by independent judgment. Attempts and guard rejections cover the FlakeLedger arm.
Tokens and cost per verified fix combine both arms; — means unavailable. Claude and OpenCode lack shell and web tools.
Finished cells: 32/32. Unavailable: 0; interrupted: 0.
