# What belongs to the night shift?

Run `node scripts/scope.ts` from the repository root. Standard output:

| Area | Non-blank lines |
| --- | ---: |
| Night shift | 4354 |
| Built-in agent | 4177 |
| TUI | 5536 |
| Shared/other | 1806 |

The script counts physical lines containing non-whitespace in all files under `src/`, including comments and JSON assets. It follows local imports (including types, re-exports and literal dynamic imports) from the CLI, counting each file once. `bin/flakeledger.ts` delegates to `src/cli.ts`; the script includes its eager imports and selects the lazy imports for `run`, `resume`, `verify-run` (including `--online`) and `report` at `src/cli.ts:202–243`. Update the lazy list if dispatch changes. Agent and TUI directories take precedence over reachability; other reachable files count as night shift even if shared.

**Agent imports: yes. TUI imports: no.** The script reports boundary edges on stderr. The CLI eagerly imports config (`src/cli.ts:4–5`). `src/config/load.ts:5–6` imports `restrictMode` from `agent/permissions.ts` and `PRESETS` from `agent/providers/presets.ts`; `src/config/schema.ts:1–2` imports the presets and the `Mode` type from permissions. These dependencies don't launch an agent session. The TUI imports belong to other CLI branches.

The built-in agent lets a developer investigate a failure during the day using the same ledger utilities, patch guards and seeded replay machinery as the unattended run (`src/agent/session.ts`, `src/agent/guards.ts`, `src/agent/seed-runs.ts`). For example, `/test-flaky` asks the hunt tool to exercise a named file and report failing seeds and execution errors rather than guess from a log (`examples/commands/test-flaky.md`).
