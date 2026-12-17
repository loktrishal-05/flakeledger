# FlakeLedger v2: an interactive coding agent that proves its work

Status: approved by the orchestrator on 17 Dec 2026 after three source-level research passes (see `docs/research/`).
MASTER_REPORT.md still governs the hackathon rules. This file governs the v2 scope.

## 1. Why v2

FlakeLedger v1 is an unattended flaky-test fixer with strong evidence: a hash-chained ledger, seed replay against the exact candidate, patch guards, receipts and a SonarQube gate. It has no interactive mode, so it cannot be used the way people use OpenCode, Codex CLI, Claude Code, Kimi CLI or Gemini CLI.

v2 adds a full terminal coding agent on top of the v1 kernel. The positioning is:

> Every other coding agent asks you to trust its edits. FlakeLedger records every turn in a verifiable ledger and can prove a fix with seeded replay before you accept it.

The research reports are in `docs/research/`:
- R1: OpenCode (106-row feature table)
- R2: Codex CLI, Kimi CLI and Gemini CLI, plus the terminal design brief
- R3: the Omega runtime API map

## 2. Product surface

| Command | What it does |
|---|---|
| `flakeledger` | Opens the full-screen TUI. Starts on the home screen, then moves into a chat session. |
| `flakeledger exec "<prompt>"` | Runs one prompt headless. Reads piped stdin and `--file` attachments. `--json` emits JSONL events. `--approve never\|edits\|all` controls approvals. Exit codes are meaningful. |
| `flakeledger watch <run-dir>` | Live verification desk for an unattended shift. Read-only and safe to attach and detach. |
| `flakeledger sessions` | `list`, `show`, `export`, `import`, `delete` and `verify`. `verify` checks a session's hash chain. |
| `flakeledger models` | Lists configured providers and models. |
| `flakeledger config` | Prints the resolved config and the source of each value. |
| `flakeledger mcp` | `list` and `test` for configured MCP servers. |
| `flakeledger stats` | Token usage and cost by session, model and day. |
| `run`, `resume`, `doctor`, `verify-run`, `report`, `redteam` | Unchanged from v1. The acceptance suite still passes. |

## 3. Architecture

```
bin/flakeledger.ts
src/cli.ts                    command router (extended)
src/config/                   layered config, schema validation, paths
src/agent/                    provider registry, tools, permissions, loop, prompts, compaction
src/session/                  hash-chained session store, snapshots, undo/redo, export
src/tui/term/                 screen buffer, diff renderer, input decoder, capabilities
src/tui/ui/                   layout, widgets, markdown, syntax, diff view
src/tui/app/                  home, session view, sidebar, dialogs, watch desk
src/tui/theme/                semantic tokens, built-in themes, motion policy
src/ext/                      custom commands, custom agents, MCP bridge
```

### 3.1 Agent loop on Omega

The interactive agent uses Omega's runtime: providers, streaming, function tools, approvals and MCP clients (R3). FlakeLedger owns the event contract, permissions, session ledger and UI.

- **Providers.** Use Omega `ChatCompletionsCompatibleProvider` for OpenAI-compatible services, with presets for OpenAI, Gemini, Groq, OpenRouter, DeepSeek and Ollama. Use `AnthropicMessagesProvider` for Anthropic. Add a `tirion` provider that hands a whole build turn to headless Tirion in a worktree and returns the diff. A scripted provider drives tests with no network access.
- **Tools.** `read`, `list`, `glob`, `grep`, `write`, `edit` (exact string replace), `apply_patch`, `bash` (timeout, output cap, kill-tree), `todo`, `webfetch`, `task` (subagent), `question`. FlakeLedger-native tools: `hunt` (seeded repeated test runs), `verify` (seed replay of affected tests against the working copy) and `ledger` (query receipts).
- **Permissions.** Rules are `allow`, `ask` and `deny`, with wildcard tool, path and command patterns. When rules disagree, deny beats ask, and ask beats allow. The modes are `plan` (read-only by construction), `build` (asks on writes and shell) and `auto` (allows inside the project and still denies dangerous patterns). Grants can be once, for the session or saved to project config. Headless runs fail closed on an unresolved ask.
- **Events.** One typed, versioned event union is used everywhere: session.start, turn.start, text.delta, reasoning.delta, tool.call, tool.approval, tool.result, file.changed, usage, compaction, turn.end, error and verify.*. The TUI, `exec --json` and the session ledger all consume the same stream.
- **Context.** Instructions come from AGENTS.md, CLAUDE.md and `.flakeledger/instructions.md`, plus an environment block. Compaction summarises older turns automatically near the model's context limit, or on `/compact`. Token usage and cost are tracked for every turn.

### 3.2 Sessions as ledgers

Each session is `~/.local/share/flakeledger/sessions/<id>/events.jsonl`. It uses the v1 `appendLine` hash chain, fsync and torn-tail recovery, so sessions are crash-safe and their integrity can be checked. Before each turn that writes files, a snapshot goes into a shadow git dir (`snapshots/`). That gives undo and redo by turn, turn diffs and "files changed" in the sidebar. Sessions support resume, fork at a turn, export and import.

### 3.3 Terminal UI

Own renderer, zero new runtime dependencies. Node type stripping cannot run JSX, and the product needs full control of a long-running dashboard (R1 §5, R2 §4).

- **term:** a cell buffer with grapheme width (East Asian wide and emoji), a minimal diff flush, alternate screen, synchronized output (DEC 2026) where supported, cursor management, resize, and guaranteed restore on exit, crash and SIGINT. Colour depth is detected as truecolor, 256, 16 or none, and `NO_COLOR`, `FORCE_COLOR` and `TERM=dumb` are honoured.
- **input:** a decoder for CSI, SS3, modifiers, bracketed paste and focus events, Windows Terminal and conpty quirks, and optional mouse wheel. Keymap actions support chords and a leader key.
- **ui:** row and column flex layout, wrapping text, a scroll view with virtualization for long transcripts, lists, inputs, spinners, progress tracks, tables and toasts.
- **render:** markdown (headings, lists, tables, quotes, code, links), syntax highlighting for TS, JS, JSON, Python, Go, Rust, shell, YAML, Markdown and diff, and unified or split diffs chosen by width.
- **app:** the home screen, the session view (transcript, collapsible tool cards, sidebar with context meter, todos, changed files, ledger integrity and MCP), the status line (mode, model, tokens, cost, branch), the prompt editor (multiline, history, stash, external editor, `@file` and `/command` completion), dialogs (fuzzy command palette with Ctrl+P, models, sessions, themes, agents, permission prompt, help), and the watch desk (R2 §4.3 to §4.8).
- **Design system:** semantic tokens. The default themes are Night Shift (dark) and Daybook (light), plus at least six more, and JSON custom themes live in `.flakeledger/themes/`.
- **Motion:** an original "night shift" home scene. A quiet sky of drifting stars hangs above a ledger line, and the stars resolve into attempt marks (`· × ·`) when a session starts. Spinners use ledger-mark frames, and there is a shimmer on the active tool label. One policy covers `--motion auto|full|reduced|off`, `NO_COLOR` and non-TTY output. Motion stops while the user is reading or the app is idle.
- **Fallbacks:** `--plain` mode, and an append-only scrollback renderer for pipes and dumb terminals.

## 4. Task list

One task is one PR. Tirion writes the code by default; tasks marked (C) go to codex or codex2 and tasks marked (R) go to Ramya. Each PR has small logical commits, a review, and green CI and Sonar before merge.

**Milestone A: agent core**

| ID | Task |
|---|---|
| A01 | Config: layered loader (global, project, env, flags), schema validation, `flakeledger config` |
| A02 | Event contract: typed versioned events, JSONL codec, redaction on write |
| A03 | Provider registry on Omega: presets, API key resolution from env, scripted test provider, `flakeledger models` |
| A04 | Tools part 1: read, list, glob, grep (bounded output, safe paths, .gitignore aware) |
| A05 | Tools part 2: write, edit, apply_patch, bash (timeouts, kill-tree, output caps), todo |
| A06 | Permission engine: rules, modes, deny-wins, grants, fail-closed headless |
| A07 | Agent loop: Omega run, streaming to events, cancellation, max turns, approval suspension and resume |
| A08 | Instructions and system prompt: AGENTS.md and CLAUDE.md discovery, env block, plan and build prompts |
| A09 | Session store: hash-chained events, list, resume, fork, titles, `sessions verify` |
| A10 | `exec` headless: args, stdin, files, `--json`, `--approve`, exit codes |
| A11 | Snapshots: shadow git, undo and redo per turn, turn diff |
| A12 | Compaction and usage: token accounting, cost table, auto and manual compaction, `stats` |

**Milestone B: terminal UI**

| ID | Task |
|---|---|
| B01 | term: capabilities, cell buffer, grapheme width, diff flush, alternate screen, restore |
| B02 | input: key decoder, paste, resize, keymap with chords and leader |
| B03 | ui: layout, text wrap, scroll view, list, spinner, progress |
| B04 | theme: tokens, Night Shift and Daybook, colour downsampling, motion policy |
| B05 | markdown and syntax highlighting renderer |
| B06 | diff renderer, unified and split |
| B07 | prompt editor: multiline, history, stash, `@file` and `/` completion, external editor |
| B08 | session view: streaming transcript, tool cards, sidebar, status line |
| B09 | dialogs: command palette, model, session, theme and agent pickers, permission prompt, help |
| B10 | home screen and night-shift scene, toasts |
| B11 | watch desk for shift runs |
| B12 | plain and scrollback mode for non-TTY |

**Milestone C: extensions and FlakeLedger-native power**

| ID | Task |
|---|---|
| C01 | Custom commands: `.flakeledger/commands/*.md` with `$ARGUMENTS` and `$1` |
| C02 | Custom agents, plus a `task` subagent tool (explore and general) |
| C03 | MCP bridge (stdio and HTTP via Omega), `flakeledger mcp`, `/mcp` |
| C04 | `webfetch` and `question` tools |
| C05 | Native tools `hunt`, `verify` and `ledger`; `/verify` proves the current change with seed replay |
| C06 | `tirion` provider: delegate a build turn to headless Tirion in a worktree |

**Ramya's issues** (independent, with clear acceptance criteria):

| ID | Task |
|---|---|
| R01 | Fuzzy matcher utility with tests |
| R02 | Extra themes as JSON (at least six) |
| R03 | Shell completions for bash, zsh, fish and PowerShell |
| R04 | User guide pages in `docs/` |
| R05 | Example custom commands and agents in `examples/` |

## 5. Quality bar

- `npm run typecheck` and `npm test` pass on Windows and Ubuntu. Sonar gate is green on every PR. No new runtime dependency without a note in this file.
- Every TUI widget has a render test against a virtual terminal (buffer snapshot strings). Every tool has tests in a temp directory. The scripted provider drives end-to-end agent tests.
- Live checks with a real provider (Gemini OpenAI-compatible endpoint and Tirion) are recorded in `runs/v2-live-*`, with secrets redacted.
- v1 acceptance (`npm run acceptance`) still passes.

## 6. Risks

- Windows console quirks: test in Windows Terminal and conhost, keep the plain mode, and restore the terminal in a finally path.
- Scope: Milestone A and B01 to B08 are the release bar. C and the polish tasks follow.
- Hackathon rules: Tirion stays the primary builder, the README credits every other tool, and the Sonar gate is never weakened.
