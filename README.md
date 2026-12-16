# FlakeLedger

FlakeLedger aims to give maintainers flaky-test fixes they can verify. The planned overnight workflow records test seeds and execution order, distinguishes intermittent failures from consistent failures and runner errors, and asks Tirion to patch confirmed flakes. It will replay failing seeds, try fresh ones, check for weakened tests and report the SonarQube result alongside the evidence in a draft pull request. A human decides whether to merge.

**Status: early development, nothing measured yet.** The CLI can run seeded fixtures, resume interrupted runs and generate a morning report. No ledger status will be set from a model's claim.

## Quick start

Use Node.js 22.18 or newer. TypeScript runs directly in Node without a build step.

```sh
npm ci
npm test
npm run fl -- --help
node bin/flakeledger.ts --version
```

Both forms run the `flakeledger` entry point. Use `--help` or `--version` alone. Unknown commands and extra arguments exit with status 2.

## How FlakeLedger uses Future AGI Omega

`run` and `resume` use `@future-agi/omega-core` 1.4.2. Try a bounded shift with the default offline `echo` model:

```sh
node bin/flakeledger.ts run --run-dir runs/omega-demo --minutes 2 --max-seed 4
node bin/flakeledger.ts report --run-dir runs/omega-demo
```

Omega runs the Hunter batch, classification and Markdown writer as code tools. The workflow records Hunter → Fixer → Verifier → Reporter handoffs in `events.jsonl`. Fixer and Verifier are placeholders: they do not patch, replay, retry or publish. Only Reporter runs as a model step. Echo repeats a sentence derived from the verdicts. For generated prose, set `FLAKELEDGER_MODEL` to `groq:<model>` with `GROQ_API_KEY` or `google:<model>` with `GEMINI_API_KEY`. The reporter gets aggregate results, not logs, and has no tools. The report accepts only short plain prose without digits; code computes all counts and verdicts from the ledger.

Each Omega checkpoint is appended to `events.jsonl` and saved by atomic replacement of `omega-checkpoint.json`. To test recovery, add `--chaos-kill-at omega-checkpoint` to `run` in a fresh directory, then use `node bin/flakeledger.ts resume --run-dir <same-directory>` without the kill flag. The first checkpoint covers input; add `--chaos-kill-after 2` to stop after the Hunter batch instead. Omega skips completed nodes. An interrupted batch can run again, skipping durable attempts. Resuming a finished shift starts another slice with the same ledgers, so you can raise `--max-seed`.

## Recovery test

From the repository root, run one of these demos **separately from the six-hour run**:

```powershell
.\scripts\recovery-demo.ps1
```

```sh
sh scripts/recovery-demo.sh
```

Each demo creates a fresh `runs/recovery-<id>` directory, kills the CLI after five durable attempts, then resumes with `--max-seed 4`. The initial kill must terminate abnormally without running the exit handler. Look for `Duplicate runKeys: 0` and `OK` for both hash chains. The directory retains the ledgers and `morning-report.md` for inspection.

**Recovery testing only:** `run` and `resume` accept `--chaos-kill-at attempt-appended` (after syncing the attempt, before its work event) or `--chaos-kill-at attempt-done` (after syncing the event). Add `--chaos-kill-after N` to select the Nth new attempt in this invocation (default 1). The count alone selects `attempt-appended`. Omit both flags to finish normally. Use `resume` for an existing run; it restores missing work events without repeating durable attempts. The recovery event records the previous ledger tips, any discarded partial line, unique completed keys and milliseconds from shift startup to dispatching the first unfinished file (`null` if no work starts).

## Design documents

- [Master report](MASTER_REPORT.md) — requirements and design; takes precedence over the plan.
- [Acceptance checklist](ACCEPTANCE.md) — evidence required for submission.
- [Plan](PLAN.md) — setup, milestones and schedule.

## Tools used

- Tirion — primary coding agent.
- Future AGI Omega — shift workflow and reporter runtime.
- SonarQube Cloud — quality gate (coming).
- Claude Code — planning documents and build orchestration.
- OpenAI Codex CLI, OpenCode and Antigravity — code review and research.

## License

[MIT](LICENSE)
