# FlakeLedger Arena

| Agent | Harness errors | Bare claimed | Bare verified | False claims | FlakeLedger verified | Attempts | Guard rejections | Input / output tokens | USD total | USD / verified fix |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| tirion | 0 | 0 | 3 | 0 | 4 | 4 | 0 | 240425 (partial) / 2143 (partial) | 0.299486 (partial) | 0.042784 (partial) |
| codex | 0 | 4 | 3 | 1 | 3 | 6 | 0 | 6117713 / 11700 | n/a | n/a |
| opencode | 0 | 3 | 2 | 1 | 3 | 4 | 0 | 69622 (partial) / 5166 (partial) | 0.000000 (partial) | 0.000000 (partial) |
| claude | 0 | 3 | 4 | 0 | 4 | 4 | 0 | 52 / 11761 | 0.767369 | 0.095921 |

FlakeLedger caught 2 false 'fixed' claims; verified fixes 12/15 bare vs 14/16 with FlakeLedger

Scheduled cells: 32.
Paired cells (both arms valid): 15; verified bare 12/15 vs FlakeLedger 13/15

Valid cells: 31/32 (excludes harness errors, unavailable agents and interrupted cells).

Every agent runs with its own sandbox and approval defaults inside a disposable git worktree; Codex uses workspace-write with the Windows MXC sandbox.
Claim: nonzero exit, timeout, incomplete outcome or sentence-initial refusal/failure = not_claimed; otherwise empty finalText = unknown, nonempty = claimed.
4 synthetic flaky tests x 4 agents x 2 arms, one run each; not a general coding benchmark.

False claims are bare claims rejected by independent judgment. Attempts and guard rejections cover the FlakeLedger arm.
Tokens and cost combine both arms; partial means some attempts lack usage, n/a means unavailable. Claude and OpenCode lack shell and web tools.
Finished cells: 32/32. Unavailable: 0; interrupted: 1.
