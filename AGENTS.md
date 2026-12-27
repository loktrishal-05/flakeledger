# FlakeLedger coding rules

Read the relevant requirements before editing. docs/MASTER_REPORT.md wins over docs/PLAN.md; check ACCEPTANCE.md. Read any task-specific instructions first.

- Work on a branch for a pull request, never directly on main. The orchestrator commits. Do not run `git commit`, `git push` or any `gh` command.
- Do not edit docs/MASTER_REPORT.md, docs/PLAN.md, ACCEPTANCE.md or TIRION_HANDOFF.md. Leave `.github/` alone unless the task specifically authorizes a change.
- Run TypeScript natively via Node.js 22.18+ type stripping. No build step or transpiler. Use erasable syntax only: no enums, namespaces or parameter properties. Include `.ts` in local TypeScript imports.
- Use `node:test` and `node:assert/strict` in `test/**/*.test.ts`. No test frameworks. Cover new code; target at least 80% line coverage of `src/` with `npm run coverage`.
- Keep dependencies minimal and pin exact versions. Add runtime dependencies only when explicitly requested. Never install globally.
- Write UTF-8 with LF endings. Never write secrets, tokens or machine-specific absolute paths to files. Redact secrets and home paths in all `runs/` artifacts and PR bodies. Keep `runs/` trackable.
- Run `npm run typecheck` and `npm test` before finishing and make both pass. Report changed files, exact results and any unfinished work. Never fabricate output or evidence.

## Product rules

- Models propose; code and execution decide. Never set ledger status from a model's claims.
- Ledgers are append-only. Preserve failures and avoid repeating completed work on recovery.
- Never weaken tests or the quality gate. Missing gate evidence is not a pass.
- No auto-merge. A human reviews and merges.
