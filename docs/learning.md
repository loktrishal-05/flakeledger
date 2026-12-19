# Verified failure memory

FlakeLedger keeps local advice for later sessions in the same workspace. It defaults to on. To opt out, put this in your user config.json.

```json
{ "learning": { "enabled": false } }
```

Only the user file controls learning. Project files and inline environment config cannot override the switch. Disabling learning stops collection and prompt retrieval. Existing history remains available through the CLI. Headless runs with `--no-session` skip learning.

## What gets recorded

After checking the session ledger, FlakeLedger appends measured failures on exec completion, TUI session switch or TUI exit. The sources are a nonzero verification exit, a stale edit detected by the file digest check, or a denied tool request. A later success leaves the earlier failure in history. Model claims, text resembling error messages, timeouts and missing exit codes do not establish verification failures.

The native verify tool requires a receipt and records the first measured nonzero exit in its failed attempts. Shell recognition covers simple `node --test` and `node --check` commands and common npm, pnpm, yarn and bun checks such as `npm test` and `npm run typecheck`. Other commands can be missed.

Records use the user data directory at `learning/failures.jsonl`. Storage inside the workspace or a Git repository is rejected. Each hash-chained line carries an ID, UTC timestamp, workspace path hash, failure class, tool, redacted command if applicable, exit code if available, fixed lesson and a redacted excerpt of up to 300 characters. The redactor masks known credential formats, environment secrets and home paths. Avoid putting private data in commands as unusual secrets may escape detection.

## Review and control

- `flakeledger learn list [--json] [--all]` lists active records across workspaces. Include disabled records with `--all`.
- `flakeledger learn show <id> [--json]` displays one record.
- `flakeledger learn disable <id>` appends a tombstone for one record.
- `flakeledger learn clear` asks for confirmation before disabling all existing records across workspaces. Later records remain active.

Neither action erases earlier lines. Corrupt or inaccessible history supplies no advice. A busy writer lock can cause new observations to be skipped.

## What the model sees

A labelled advisory block contains at most five active lessons and 900 UTF-8 bytes. Verification ranks first, followed by stale edits and denials. Within each class the newest observations come first. The model can see IDs and regenerated lessons, but raw commands and excerpts stay local to the memory store. Advice grants no permissions and changes no trust decisions, tests, policy, gates or project instructions. Verify every repair independently.
