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

## Recovery test

From the repository root, run one of these demos **separately from the six-hour run**:

```powershell
.\scripts\recovery-demo.ps1
```

```sh
sh scripts/recovery-demo.sh
```

Each demo creates a fresh `runs/recovery-<id>` directory, kills the CLI after five durable attempts, then resumes with `--max-seed 4`. The initial kill (exit 137 in the shell) is expected. Look for `Duplicate runKeys: 0` and `OK` for both hash chains. The directory retains the ledgers and `morning-report.md` for inspection.

**Recovery testing only:** `run` and `resume` accept `--chaos-kill-after N` for a positive integer N. It stops the process without cleanup immediately after syncing the Nth new attempt in that invocation. Omit the flag to finish normally. The recovery event records the previous ledger tips, any discarded partial line, unique completed keys and milliseconds from shift startup to dispatching the first unfinished file (`null` if no work starts).

## Design documents

- [Master report](MASTER_REPORT.md) — requirements and design; takes precedence over the plan.
- [Acceptance checklist](ACCEPTANCE.md) — evidence required for submission.
- [Plan](PLAN.md) — setup, milestones and schedule.

## Tools used

- Tirion — primary coding agent.
- Omega — agent runtime (coming).
- SonarQube Cloud — quality gate (coming).
- Claude Code — planning documents and build orchestration.
- OpenAI Codex CLI, OpenCode and Antigravity — code review and research.

## License

[MIT](LICENSE)
