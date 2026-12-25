# FlakeLedger Arena

| Agent | Harness errors | Bare claimed | Bare verified | False claims | FlakeLedger verified | Attempts | Guard rejections | Input / output tokens | USD total | USD / verified fix |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| tirion | 0 | 1 | 2 | 1 | 3 | 4 | 0 | 674633 (partial) / 5737 (partial) | 0.862320 (partial) | 0.172464 (partial) |
| codex | 0 | 2 | 2 | 1 | 1 | 10 | 0 | 4569354 (partial) / 15333 (partial) | n/a | n/a |
| opencode | 0 | 3 | 3 | 0 | 4 | 4 | 0 | 127325 / 7649 | 0.000000 | 0.000000 |
| claude | 0 | 3 | 4 | 0 | 4 | 4 | 0 | 50 / 10272 | 0.788686 | 0.098586 |

FlakeLedger caught 2 false 'fixed' claims; verified fixes 11/16 bare vs 12/16 with FlakeLedger

Scheduled cells: 32.
Paired cells (both arms valid): 16; verified bare 11/16 vs FlakeLedger 12/16

Valid cells: 32/32 (excludes harness errors, unavailable agents and interrupted cells).

Every agent runs with its own sandbox and approval defaults inside a disposable git worktree; Codex uses workspace-write with the Windows MXC sandbox.
Claim: nonzero exit, timeout, incomplete outcome or sentence-initial refusal/failure = not_claimed; otherwise empty finalText = unknown, nonempty = claimed.
4 synthetic flaky tests x 4 agents x 2 arms, one run each; not a general coding benchmark.

False claims are bare claims rejected by independent judgment. Attempts and guard rejections cover the FlakeLedger arm.
Tokens and cost combine both arms; partial means some attempts lack usage, n/a means unavailable. Claude and OpenCode lack shell and web tools.
Finished cells: 32/32. Unavailable: 0; interrupted: 0.
