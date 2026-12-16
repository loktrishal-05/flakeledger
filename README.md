# FlakeLedger

FlakeLedger aims to give maintainers flaky-test fixes they can verify. The planned overnight workflow records test seeds and execution order, distinguishes intermittent failures from consistent failures and runner errors, and asks Tirion to patch confirmed flakes. It will replay failing seeds, try fresh ones, check for weakened tests and report the SonarQube result alongside the evidence in a draft pull request. A human decides whether to merge.

**Status: early development, nothing measured yet.** Only CLI help and version reporting are implemented. No ledger status will be set from a model's claim.

## Quick start

Use Node.js 22.18 or newer. TypeScript runs directly in Node without a build step.

```sh
npm ci
npm test
npm run fl -- --help
node bin/flakeledger.ts --version
```

Both forms run the `flakeledger` entry point. Use `--help` or `--version` alone. Unknown commands and extra arguments exit with status 2.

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
