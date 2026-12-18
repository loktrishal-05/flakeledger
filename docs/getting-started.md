# Getting started with FlakeLedger

## 1. Run from a clone

You need Node.js 22.18 or newer, npm, and Git (used for undo snapshots).
Open a terminal in your FlakeLedger clone and run:

```sh
npm ci
node bin/flakeledger.ts --help
```

This guide uses `flakeledger` as the command name. From the clone, replace
it with `node bin/flakeledger.ts` in each terminal command below.

## 2. Choose a model and start

You'll need an API key from your model provider. For example, FlakeLedger
reads a Groq key from the environment variable `GROQ_API_KEY`. In Bash, enter
your own key at the hidden prompt:

```sh
read -rs -p "Groq API key: " GROQ_API_KEY
export GROQ_API_KEY
```

In PowerShell 7, the equivalent is:

```powershell
$env:GROQ_API_KEY = Read-Host "Groq API key" -MaskInput
```

Keep your key out of source files and chat prompts. Then run
`flakeledger models` and look for `set` in the KEY column for your provider.
This confirms the key is present. The Default model line shows the model
FlakeLedger will try to use.

Run `flakeledger` to open an interactive session. Press Enter to send a
prompt. If you want another model, select it with `/model provider/model`,
using a model reference from the list.

## 3. Pick a mode

- **Plan** is read-only, so use it to explore files and ask questions.
- **Build** asks for approval of edits and shell commands, so use it when you are ready to change code.
- **Auto** is the riskiest mode, allowing actions with fewer prompts, so use it only when you are comfortable with the agent acting more independently.

## 4. Try a small task and undo it

Use a clean checkout for this exercise. Enter these lines in the session,
waiting for the agent to finish each turn before continuing.

1. Type `/mode plan` and then `Explain what package.json does.`
2. Type `/mode build` and then `Add a short sentence about the Node.js requirement to README.md. Change only that file.`
3. Review the requested edit and approve it once if it looks right.
4. After the turn finishes, type `/undo` to restore the files to their pre-turn state.

Check that your edit has been reversed. Type `/exit` when you are done.

## 5. Use a script or a simple terminal

For a single prompt in a script, run
`flakeledger exec "Explain what package.json does." --mode plan`.
Exec runs headlessly and exits when finished. Add `--json` for JSONL events.

Use `flakeledger --plain` for line-based interactive chat in a screen reader
or a simple terminal. You can still send prompts and slash commands.

## 6. Where next?

- [Terminal UI and keyboard shortcuts](tui.md)
- [Shell completion](completion.md)
- [Feature comparison](compare.md)
- [Security](security.md)
