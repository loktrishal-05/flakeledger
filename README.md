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

Omega runs the Hunter batch, classification and Markdown writer as code tools. The workflow records Hunter → Fixer → Verifier → Reporter handoffs in `events.jsonl`. Fixer invokes Tirion in a worktree; Verifier guards and replays candidate patches. Publishing draft PRs requires explicit `--publish` on each invocation. Only Reporter runs as a model step. Echo repeats a sentence derived from the verdicts. For generated prose, set `FLAKELEDGER_MODEL` to `groq:<model>` with `GROQ_API_KEY` or `google:<model>` with `GEMINI_API_KEY`. The reporter gets aggregate results, not logs, and has no tools. The report accepts only short plain prose without digits; code computes all counts and verdicts from the ledger.

Each Omega checkpoint is appended to `events.jsonl` and saved by atomic replacement of `omega-checkpoint.json`. To test recovery, add `--chaos-kill-at omega-checkpoint` to `run` in a fresh directory, then use `node bin/flakeledger.ts resume --run-dir <same-directory>` without the kill flag. The first checkpoint covers input; add `--chaos-kill-after 2` to stop after the Hunter batch instead. Omega skips completed nodes. An interrupted batch can run again, skipping durable attempts. Resuming a finished shift starts another slice with the same ledgers, so you can raise `--max-seed`.

## Running overnight

From the checkout, run `node bin/flakeledger.ts doctor` first. Fix any FAIL (nonzero exit); WARN includes optional GitHub publishing and public SonarQube connectivity. Put Tirion on PATH or set `FLAKELEDGER_TIRION` to its executable. Keep the machine awake and plugged in.

Start **one** supervisor with a fresh run ID and a duration in minutes:

```powershell
.\scripts\overnight.ps1 -RunId night-01 -Minutes 360
```

```sh
sh scripts/overnight.sh night-01 360
```

Both default to a unique ID and six hours. They start `run`, then wait 10 seconds after a nonzero exit and retry `resume` with only the time left before the original deadline. After a clean exit with time remaining, they continue with Hunter-only `resume --no-fix` until that same deadline, including on subsequent retries. Create an empty `runs/night-01/STOP`, `.flakeledger/STOP` or `STOP` in the checkout to drain the current step, record `shift_stopped` and finalize the report. Remove it before resuming. A crash before manifest creation requires a fresh run. Neither script enables publishing.

For direct `run` or `resume`, `--max-tirion-calls N` defaults to 12 per run. Reservations count even across crashes; resume can tighten but not raise the cap. At exhaustion hunting continues. Use `--no-fix` for hunting only. `--heartbeat-sec N` defaults to 300. Heartbeats indicate liveness, not work: the report separates active time (excluding restart gaps) from the longest gap between `attempt_done` events.

Omega has no clock. For a nightly **resume** at 23:00 local time, first initialize `runs/nightly` with `node bin/flakeledger.ts run --run-dir runs/nightly --minutes 1`. On Windows, `.\scripts\schedule-windows.ps1` only prints a `schtasks /Create` command; review it before running in cmd.exe. On Unix, adapt `scripts/schedule-cron.txt` for your checkout and PATH before adding the line to crontab. Use the same commit and run directory; the call budget does not reset nightly. Do not schedule a concurrent supervisor for that directory.

After shutdown, run `node bin/flakeledger.ts verify-run --run-dir runs/night-01`. This read-only audit checks local evidence, including ledger chains, completion events, report recount, manifest and redaction. It prints the manifest span and largest gap between completed attempts or heartbeats, including the shift boundaries. Gaps above 15 minutes fail (override with `--max-gap-min N`). Add `--official` to require at least six hours and `--online` to compare published PR heads with GitHub via `gh`. Offline checks use local receipts, effects and gate results only.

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
