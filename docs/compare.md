# Coding CLI comparison

This is a feature inventory of the current FlakeLedger checkout and the implementations described in [R1 (OpenCode)](research/R1-opencode.md) and the public Codex CLI documentation (not vendored here). Claude Code has no dedicated research report here, so its entries use established public features and leave uncertain details unknown. This is a source review, with no side-by-side benchmark or live quality evaluation.

Yes means the feature is present. Partial means some of the feature area is implemented or there are known limits. No means the feature is absent. Unknown means the available evidence is insufficient. TUI polish refers to implemented presentation features such as streaming, diffs, rendering and dialogs.

| CLI | Modes / permissions | Tools | MCP | Custom agents / commands | Sessions / undo | Headless exec | Plain mode | Themes | Providers | TUI polish | Ecosystem / maturity |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FlakeLedger | Yes | Yes | Partial | Partial | Yes | Yes | Yes | Yes | Yes | Yes | Partial |
| OpenCode | Yes | Yes | Yes | Yes | Yes | Yes | Partial | Yes | Yes | Yes | Yes |
| Codex CLI | Yes | Yes | Yes | Partial | Partial | Yes | Partial | Yes | Partial | Yes | Yes |
| Claude Code | Yes | Yes | Yes | Yes | Yes | Yes | Partial | Yes | Partial | Yes | Yes |

## Evidence and limits

- FlakeLedger's CLI help exposes plan/build/auto, `exec --json`, session management, models, commands, agents, MCP listing, themes and `--plain`. The permission engine is in `src/agent/permissions.ts`, the tool registry in `src/agent/tools/registry.ts`, and provider presets in `src/agent/providers/presets.ts`. The TUI loads custom commands and agents and connects MCP servers (`src/tui/app/index.ts`). Headless `exec` uses built-in agents and its own tool registry (`src/exec.ts`), so extension availability is partial. Session persistence and snapshots are in `src/session/`, with undo/redo UI in `src/tui/app/undo.ts`. The terminal renderer, Markdown and diff renderers, dialogs and themes are in `src/tui/`. The project is a hackathon entry with a smaller extension ecosystem.
- OpenCode's inspected implementation includes wildcard permissions, custom agents and commands, plugins, local and remote MCP with OAuth, Git-backed snapshots, headless runs, provider catalogs and semantic themes (R1 sections 1–3). Headless output is available, while an equivalent line-based interactive plain mode is unconfirmed.
- Codex CLI has planning and approval policies, shell and patch tools, MCP, persisted sessions and resume, `exec --json`, agent configuration, slash commands, themes and streaming transcript rendering (R2 sections 1.1, 2.1 and the feature inventory). Custom command and filesystem undo parity are unconfirmed. Its headless output supports noninteractive use. Broader provider parity is unconfirmed.
- Claude Code supports plan and permission modes, file and shell tools, MCP, custom subagents and commands, session resume and checkpoints, print-mode execution and terminal themes. Its known provider support includes Anthropic and managed Claude endpoints. The extent of a line-based interactive plain mode is unconfirmed. These are general public capabilities, without a repository-specific feature audit.

## Where FlakeLedger is weaker

- OpenCode's research report documents a richer plugin API, MCP resource and prompt handling, OAuth and extension hooks. FlakeLedger has a narrower integration surface, including differences between its interactive and headless paths.
- Codex has dedicated OS-level sandbox policies. FlakeLedger's tool permission checks and path guards enforce application-level policy, and shell commands execute with local process permissions.
- The hackathon project has less established ecosystem and release history than the other CLIs. The reports document substantial terminal infrastructure in OpenCode and Codex. Comparative terminal compatibility, usability and reliability require measurements.

## Where it differs

- FlakeLedger's hash-chained ledgers and verification receipts record observed execution, candidate changes, guard decisions and replay outcomes. Session ledger integrity can also be checked. This gives reviewable evidence tied to specific test attempts and changes.
- Its dedicated flaky-test workflow hunts intermittent failures over seeds, classifies outcomes, proposes a repair, checks guards, and replays failing and fresh seeds before reporting review status. The native `hunt`, `verify` and `ledger` tools expose parts of that workflow to the interactive agent. The v1 shift commands remain available.

These dedicated reliability workflows are distinctive in the available comparison evidence. Their presence alone establishes no comparative repair success rate or performance advantage.
