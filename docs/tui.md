# Your first five minutes in FlakeLedger

Open a terminal in the project you want to inspect. From a FlakeLedger source checkout with dependencies installed, you can substitute `npm run fl --` for `flakeledger` below.

## Choose a model

Set one environment variable in the shell that will launch FlakeLedger. Choose the one for your provider.

| Provider | Variable |
| --- | --- |
| Groq | `GROQ_API_KEY` |
| Gemini | `GEMINI_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |
| Anthropic | `ANTHROPIC_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |

For example, in Bash, enter your Groq key at the hidden prompt. Keep keys out of chat and project files.

```bash
read -rs -p "Groq key: " GROQ_API_KEY
export GROQ_API_KEY
echo
flakeledger models
```

Read the KEY column. `set` means a credential is present, `missing` means you need to supply one, and `not needed` covers local models. This checks configuration only. For a keyless session, start Ollama with a model installed and use its exact name, for example `flakeledger --model ollama/llama3.2`.

## Start a session

Run `flakeledger` to open the terminal UI. Try `/mode plan`, then type “Where are the tests and how do I run one?” Press Enter to send each line. Use Escape to interrupt a turn. Type `/exit` when finished.

| Command | Purpose |
| --- | --- |
| `flakeledger exec "Summarise the README" --mode plan` | Run one prompt headlessly. |
| `flakeledger -c` | Continue the latest session in this project. |
| `flakeledger --session <id>` | Resume a specific session. Replace `<id>` with an ID from `flakeledger sessions list`. |
| `flakeledger --model groq/llama-3.3-70b-versatile` | Select a provider/model from the model list. |
| `flakeledger --agent plan --mode plan` | Choose the agent and its permission mode. |
| `flakeledger --theme daybook --motion reduced` | Choose a light theme and quieter animation. Motion accepts `auto`, `full`, `reduced` or `off`. |

## Decide what to allow

Use **plan** for read-only exploration. Switch to **build** to review edits and commands before they run. **Auto** allows actions permitted by the rules. Denials still apply.

Check the target and proposed operation in the approval panel. Press **y** to allow once, **a** to allow for this session, **A** to save an ongoing grant to the project, or **n** to deny. Use **y** if you want to review the next request separately.

## Slash commands

| Input | Effect |
| --- | --- |
| `/help` | Show session help. |
| `/clear` | Clear displayed messages while preserving recorded events. |
| `/mode build` | Switch to `plan`, `build` or `auto`. |
| `/model provider/model` | Change models using a reference from the model list. |
| `/theme night-shift` | Switch themes by ID. |
| `/sessions` | List session IDs and titles for this project. |
| `/new` | Start a fresh session. |
| `/compact` | Request a summary of older context. The standard launcher currently reports “Compaction unavailable”. |
| `/verify` | Check the current session's event chain and display its event count. |
| `/review-turn` | Toggle [end-of-turn review](review.md) for this chat. |
| `/mcp` | Show MCP server status. |
| `/exit` | Leave the app. |

`/undo` and `/redo` are reserved names. The current session view has no handler for either. Review changes with Git before deciding what to keep.

## Check a flaky test fix

1. In build mode, ask “Use hunt on my test file with 20 seeds” and supply its relative path. Look for both passing and failing seeds before calling a result intermittent. Investigate runner errors separately.
2. Ask the agent to use `replay` with the same file and the exact failing seeds. Compare the failures with the original run.
3. After an edit, ask “Use the verify tool with the failing and passing seeds from that hunt and 20 fresh seeds.” It tests the working tree. The slash command `/verify` only checks session integrity.

Read the tool verdict first. Only a pass supports the fix for the runs shown. Check the run count, any failed seeds and errors, and keep the receipt ID with your review notes. `missProbability` estimates the chance of missing the old failure rate across the fresh runs. Even a small estimate leaves other inputs untested.

## Find and share sessions

The append-only event log lives at `sessions/<id>/events.jsonl` under the data directory. Defaults are `~/.local/share/flakeledger` on Unix and `%LOCALAPPDATA%\flakeledger` on Windows. Unix respects `XDG_DATA_HOME`. Set `FLAKELEDGER_DATA_DIR` to override the directory.

Use `flakeledger sessions list` to find an ID, then substitute it below.

- `flakeledger sessions show <id>` displays the session.
- `flakeledger sessions verify <id>` checks its hash chain.
- `flakeledger sessions export <id> --out session.json` writes an export. Inspect it before sharing.
- `flakeledger stats` summarises token usage and cost.

## Default keys

A space means a sequence. For `Ctrl+X B`, press Ctrl+X, release, then press B within 1.5 seconds. A slash separates alternatives. This table lists keymap defaults. Some actions, including undo and redo, have no active session handler yet.

Regenerate the table with `node scripts/keybinds-table.ts`.

| Action | Default keys |
| --- | --- |
| `app.exit` | Ctrl+C / Ctrl+D |
| `app.palette` | Ctrl+P |
| `app.help` | F1 |
| `session.new` | Ctrl+X N |
| `session.list` | Ctrl+X L |
| `session.interrupt` | Escape |
| `session.undo` | Ctrl+X U |
| `session.redo` | Ctrl+X R |
| `session.compact` | Ctrl+X C |
| `model.list` | Ctrl+X M |
| `agent.cycle` | Tab |
| `theme.list` | Ctrl+X T |
| `sidebar.toggle` | Ctrl+X B |
| `editor.open` | Ctrl+X E |
| `input.submit` | Enter |
| `input.newline` | Shift+Enter / Ctrl+J / Alt+Enter |
| `input.history.prev` | Up |
| `input.history.next` | Down |
| `messages.page.up` | Pageup |
| `messages.page.down` | Pagedown |
| `messages.first` | Ctrl+Home |
| `messages.last` | Ctrl+End |
| `tool.details` | Ctrl+X D |
| `diff.view` | Ctrl+X V |
