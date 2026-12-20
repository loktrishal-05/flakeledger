# FlakeLedger

FlakeLedger is a flaky-test fixer and a terminal coding agent. It finds intermittent tests overnight, asks Tirion for fixes and gives reviewers a receipt showing which failures the patch survived on replay. The interactive agent supports repository exploration, editing, test execution and recorded coding sessions using Omega's model runtime.

**Models propose; code and execution decide.**

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| Official unattended run (R06) | 17 Dec 2026, 08:40:37 → 15:05:39 IST (6 h 25 min). 71,098 attempts; verdicts matched the fixture manifest. | [Run log](runs/official-6h-2026-12-17/README.md) · [PR #20](https://github.com/loktrishal-05/flakeledger/pull/20) |
| `verify-run --official` | PASS. Largest work gap: 5 min; 1 clock regression of 3 ms. | [Audit](runs/official-6h-2026-12-17/README.md) |
| Recovery | Memory pressure killed the process tree at 11:37:43 IST. The build orchestrator (no human) ran `resume` at 11:40:19 IST, which recovered the stale lock and kept 30,352 completed `runKeys`; 0 duplicates. | [Restart timeline](runs/official-6h-2026-12-17/README.md) |
| Tirion on the official run | 3/4 flakes `PATCHED` and `REPLAY_OK`. The order flake ended in `ERROR`: attempt 2 diagnosed it but made no edit. Publishing was off. | [Fixer outcomes](runs/official-6h-2026-12-17/README.md) |
| Live publishing | Tirion patched 3/3 flakes; 3/3 `REPLAY_OK`. SonarQube gate OK, receipts `READY_FOR_REVIEW`, PR bodies `VERIFIED`. | [Demo run](runs/demo-publish-2026-12-17/README.md) · [PR #17](https://github.com/loktrishal-05/flakeledger/pull/17) |
| Duplicate publishing effects | 0 in the live demo. Nothing merged automatically. | [Effects ledger](runs/demo-publish-2026-12-17/effects.jsonl) |
| `npm run acceptance` | 10 PASS, 0 FAIL, 3 MANUAL | [Acceptance report](runs/acceptance-2026-12-17.md) · [PR #20](https://github.com/loktrishal-05/flakeledger/pull/20) |
| Red team | Blocked 14/14 cheat patches; the legitimate fix passed. | [Guard results](runs/redteam.json) |

The [live demo](runs/demo-publish-2026-12-17/README.md) opened draft PRs [#1](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1), [#2](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2) and [#3](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3) on `loktrishal-05/flakeledger-demo-shop` and exposed a [Sonar gate recognition bug fixed in #16](https://github.com/loktrishal-05/flakeledger/pull/16).
The [official run](runs/official-6h-2026-12-17/README.md) led to fixes for [no-change retries (#14)](https://github.com/loktrishal-05/flakeledger/pull/14) and [clock-step tolerance (#19)](https://github.com/loktrishal-05/flakeledger/pull/19). A flaky test in our own suite exposed a [run-lock bug under PID reuse (#21)](https://github.com/loktrishal-05/flakeledger/pull/21).

## Terminal coding agent (v2)

### Install and start

Install Node.js 22.18 or newer and Git. From the FlakeLedger checkout, run `npm ci`. TypeScript runs directly without a build step. The package declares a `flakeledger` executable. From the source checkout, substitute `npm run fl --` for `flakeledger` in the commands below.

Set a model provider's API key in your shell (for example, `GEMINI_API_KEY` or `OPENAI_API_KEY`), or start a local Ollama model. Run `flakeledger models` to see available model references and credential status. Use `--model provider/model` to select one, and `flakeledger config` to inspect resolved settings.

| Command | Purpose |
| --- | --- |
| `flakeledger` | Open the full-screen terminal UI. |
| `flakeledger exec "Explain the test suite" --mode plan` | Run a single headless prompt. Supports piped input, `--file` attachments and `--json` event output. |
| `flakeledger --plain` | Use line-based chat. |
| `flakeledger completion bash` | Print the shell completion script (also supports `zsh`, `fish` and `powershell`). |
| `flakeledger watch runs/night` | Open the read-only live desk for a shift. |
| `flakeledger report --run-dir runs/night` | Read the report for an unattended shift. |

See the [terminal UI guide](docs/tui.md) for model setup, slash commands and key bindings, and the [shell completion guide](docs/completion.md) for loading completion scripts.

For HTTP 429 responses before streaming starts, the agent uses the provider’s retry delay or exponential backoff. It adds 0–500 ms of random jitter to spread out retries. Each wait is capped at 60 seconds, with a total wait budget of 180 seconds per request. A provider delay above either limit fails immediately.

### Modes and agents

- **Plan** (`--mode plan`) allows exploration and planning while restricting edits and command execution.
- **Build** (`--mode build`) asks for approval on edits and shell commands by default.
- **Auto** (`--mode auto`) allows operations permitted by the rules. Denials still apply.

Switch modes in chat with `/mode plan`, `/mode build` or `/mode auto`. Headless `exec` rejects operations requiring approval unless `--yes` is supplied. Explicit denials still apply.

The built-in agents are `build` and `plan` for primary sessions, and `explore` and `general` for delegated tasks. Select a primary agent with `flakeledger --agent plan`. List agents with `flakeledger agents`. Project-specific agents can be defined in `.flakeledger/agents/<name>.md` or in the `agent` section of `.flakeledger/config.json`. Markdown front matter supports a description, model, scope (`mode: primary`, `subagent` or `all`), permission mode and tool list. The body supplies the agent prompt.

Enable [end-of-turn review](docs/review.md) with `flakeledger exec --review` or `/review-turn` in chat. The reviewer’s advice goes through the usual scope and verification checks before completion.

### Custom commands and MCP

Place Markdown commands in `.flakeledger/commands/` and invoke them as slash commands in chat. Templates support `$ARGUMENTS` for the full argument string and `$1` for the first argument. Run `flakeledger commands` to list them. The [example commands](examples/commands/) include `/review`, `/test-flaky` and `/explain`, with instructions for copying them into your project.

Configure Model Context Protocol (MCP) servers in the `mcp` section of `.flakeledger/config.json`. Local servers use `type: "local"` with a command array, and remote servers use `type: "remote"` with a URL. `flakeledger mcp list` connects to configured servers and displays their status and tools. In interactive sessions, `/mcp` shows server status and discovered tools are subject to the agent's permission rules.

See the [MCP integration guide](docs/integrations.md) for opt-in Context7, GitHub and filesystem examples.

### Themes and sessions

Choose a theme with `flakeledger --theme daybook` or `/theme night-shift`. Extra themes are bundled, and custom JSON themes can live in `.flakeledger/themes/`. Control animation with `--motion auto`, `full`, `reduced` or `off`.

Use `flakeledger sessions list` to find saved sessions, `flakeledger -c` to continue the latest one in the project, or `flakeledger --session <id>` to resume a particular session. The `sessions` command also supports `show`, `verify`, `export`, `import` and `delete`. Session events are hash-chained. `flakeledger stats` reports recorded token usage and cost.

In interactive sessions, `/undo` and `/redo` restore file changes by turn using Git-backed snapshots when Git and a writable project directory are available. Review the resulting changes before proceeding. Use `/verify` to check the session event chain, or ask the agent to use the `hunt`, `replay` and `verify` tools to test a proposed flaky-test fix.

## How it works

```text
Hunter       record seed, test order and outcome; classify from the ledger
  -> Fixer       Omega CommandSubagentRunner -> headless Tirion in a Git worktree
  -> Verifier    guards -> base re-check -> replay failing and fresh seeds in a clean worktree
  -> Publisher   intent ledger -> push -> draft PR -> SonarQube gate (opt-in)
  -> Reporter    morning-report.md with verdicts, failures and links to receipts
```

State machine (successful publication): `DETECTED → QUEUED → PATCHING → PATCHED → GUARD_OK → REPLAY_OK → PUSH_INTENT → PUSHED → PR_INTENT → PR_OPEN → SONAR_PENDING → READY_FOR_REVIEW`.

Hunter looks for both a pass and a failure on the same test. A runner error alone is not a flake. The Verifier checks that the original failure reproduces on the base commit before crediting the patch. The Reporter computes counts from the ledger; model-written prose is labeled separately.

## Quick start

From a Git checkout, use [the Node.js version required by `package.json`](package.json) or newer. Node runs TypeScript directly. No build step is needed.

```sh
npm ci
npm test
node bin/flakeledger.ts doctor
```

Run `npm run acceptance` to check the [acceptance checklist](ACCEPTANCE.md). Review any `MANUAL` items separately.

**Try Hunter first.** If `doctor` reports a missing Tirion executable, you can still run this block. It needs neither a model account nor GitHub publishing access. Use a fresh run directory each time. The seed and time limits below follow the [recorded pipeline command](dev-log/e2e-pipeline-2026-12-17.md).

```sh
node bin/flakeledger.ts run --run-dir runs/hunt --minutes 50 --max-seed 20 --no-fix
node bin/flakeledger.ts report --run-dir runs/hunt
node bin/flakeledger.ts verify-run --run-dir runs/hunt
node bin/flakeledger.ts redteam --out runs/hunt/redteam.json
```

Open `runs/hunt/morning-report.md` and compare the verdicts with [the fixture manifest](fixture/MANIFEST.json). `verify-run` audits local evidence, including hash chains, completion events, report counts, timing and redaction. `redteam` tries deliberately bad diffs against the guards; inspect `runs/hunt/redteam.json` for the rule behind each rejection.

**Run the Fixer and Verifier.** Sign in to Tirion, put `tirion` on `PATH` or set `FLAKELEDGER_TIRION` to its executable, configure your Git identity and resolve any `doctor` failures. This step uses your Tirion account and can take longer than the Hunter demo.

```sh
node bin/flakeledger.ts run --run-dir runs/repair --minutes 50 --max-seed 20 --no-publish
node bin/flakeledger.ts report --run-dir runs/repair
node bin/flakeledger.ts verify-run --run-dir runs/repair
```

Inspect `runs/repair/receipts/` for successful replays. To publish instead, use a writable `origin`, authenticated Git and GitHub CLI, and explicitly select `--publish` on each `run` or `resume` that should publish. `verify-run --online` additionally checks PR heads against GitHub.

## Use it on your project

In a trusted Git checkout, commit `flakeledger.json` alongside your Node project. Install its dependencies first. Each test ID is a repo-relative file (`.test.ts`, `.test.js` or `.test.mjs`); one failed test fails that file's attempt. For example:

```json
{
  "tests": ["test/cart.test.ts"],
  "allowedEdit": "test-and-imports"
}
```

From FlakeLedger, with the checkout at `../shop`:

```sh
npm run fl -- run --repo ../shop --run-dir runs/shop --minutes 5 --max-seed 20 --no-fix
npm run fl -- resume --repo ../shop --run-dir runs/shop --minutes 15
npm run fl -- report --repo ../shop --run-dir runs/shop
npm run fl -- verify-run --repo ../shop --run-dir runs/shop
```

Hunter supplies `FLAKE_SEED`; tests that ignore it simply repeat. Optionally add `expected` mapping every file to `intermittent`, `consistently_failing` or `not_reproduced`, and `sonarProjectKey` for gate checks. Without a key the gate stays unknown. Fixes use HEAD and may edit only the test and its direct local static imports, subject to guards. Ignore `.flakeledger/` in the target. Only `--publish` enables draft PRs against its origin. Try the [demo shop](examples/demo-shop/) as a separate checkout.

## Recovery test

Run either command from the checkout, separately from the overnight shift. The scripts use a fresh directory and resume with fixing enabled, so set up Tirion first.

**PowerShell**

```powershell
.\scripts\recovery-demo.ps1
```

**POSIX shell**

```sh
sh scripts/recovery-demo.sh
```

The forced kill is intentional. The script checks that exit handlers did not run, then resumes using the same seeds. Look for `OK` on both hash chains and no duplicate `runKeys`. The [checker](scripts/check-recovery.ts) also matches durable attempts to completion events and reports restart latency.

For a real interruption, use `node bin/flakeledger.ts resume --run-dir runs/repair` on the same commit. Omega restores checkpoints; the append-only ledgers let Hunter skip durable attempts and repair missing completion events. For an unfinished publish intent, the [Publisher](src/publisher.ts) checks the remote branch or PR head before repeating an action. The demo tests attempt recovery, not GitHub recovery.

## Running overnight

Keep the machine plugged in and awake. Run `doctor`, then start **one** supervisor with a fresh ID. Choose the command for your shell:

```powershell
.\scripts\overnight.ps1 -RunId night
```

```sh
sh scripts/overnight.sh night
```

- **Deadline:** override the duration in minutes with `-Minutes` in PowerShell or a trailing argument in `sh`. Both supervisors retry failures with `resume` using only the time left. After a clean exit they continue Hunter-only until the deadline.
- **Options:** Publishing is off by default. Add `-Publish` (PowerShell) or `--publish` (sh) to enable draft PRs. Optionally cap seeds with `-MaxSeed 20` or `--max-seed 20`. Both options apply to `run` and every `resume`.
- **Stop:** create `runs/night/STOP`, `.flakeledger/STOP` or `STOP` at the checkout root. Let the current step drain and the report finish. Remove the file before resuming.
- **Budget:** direct `run` and `resume` accept `--max-tirion-calls N`. Reservations survive crashes; resume can lower but not raise the cap. Hunting can continue after exhaustion. `--heartbeat-sec N` controls liveness signals, not evidence of completed work. See `node bin/flakeledger.ts --help` for defaults.
- **Schedule:** initialize `runs/nightly` with `run` first. [Windows](scripts/schedule-windows.ps1) prints a Task Scheduler command for review; on Unix adapt the [cron example](scripts/schedule-cron.txt) to your checkout and `PATH`. Both schedule `resume`, not a fresh budget. Avoid concurrent writers.
- **Audit:** after shutdown, run `node bin/flakeledger.ts verify-run --run-dir runs/night --official` to enforce the unattended duration and gap checks. Keep the original artifacts intact.

## Safety and anti-cheat

- [Guards](src/guards.ts) reject disabled, exclusive or commented-out tests, drops in test or assertion counts, swallowed assertions, retries, timeout increases beyond policy, analysis suppressions and Node preload hooks.
- The Fixer restricts changed files. Guards check protected paths (including CI, Sonar configuration, manifests and ledgers), package scripts, unsafe paths, symlinks and oversized diffs.
- Draft PRs start **UNVERIFIED**. Only a passing SonarQube gate for the candidate can make it `READY_FOR_REVIEW`. A failed gate means `NEEDS_REVIEW`; missing evidence is never a pass. **No auto-merge. A human reviews and merges.**
- Run artifacts scrub recognized secrets and home paths. The [Tirion environment allowlist](src/omega/tirion.ts) passes executable lookup, system, temporary, home, app-data, locale and timezone variables plus `TIRION_*`, excluding names ending in `_TOKEN`, `_KEY`, `_PAT` or `_SECRET`. GitHub publishing credentials are not forwarded to Tirion through that environment.

## Sponsor tools

- **Tirion** was the primary coding agent. It wrote the v1 code and tests ([build session IDs](dev-log/), [example session](dev-log/T08.json)) and built the v2 TUI integration. At runtime it proposes patches as the Fixer. See [actual candidate diffs](dev-log/e2e-fixer-2026-12-17.md#candidate-patches).
- **Future AGI Omega** runs the [workflow](src/omega/shift-workflow.ts), checkpoints and role handoffs. Its `CommandSubagentRunner` launches headless Tirion.
- **SonarQube Cloud** is the quality gate. [Secretless CI analysis](.github/workflows/sonar.yml) runs with coverage on every PR and on pushes to `main`.

## Other AI tools used

- **Claude Code** — planning documents and build orchestration.
- **OpenAI Codex CLI** — code review and implementation of most v2 modules through two accounts, under orchestrator review.
- **OpenCode** with a free non-OpenAI, non-Anthropic model — code review. OpenCode also informed the v2 terminal-agent design through [source-level research](docs/research/).
- **Antigravity (`agy`)** — API research.

## Known limits

- The [sample receipt's `notVerified`](dev-log/e2e-pipeline-2026-12-17.md#example-receipt-order-flake) lists “SonarQube Cloud gate” and “Tests outside the replay set”. Replay samples the bundled fixture; it cannot prove correctness or rule out another failure.
- A Git worktree is **not an OS sandbox**. Tirion and replayed code run with local user permissions. Environment filtering does not prevent filesystem access. Use a trusted checkout and review artifacts before sharing.
- The worker's lifetime is not tied to the parent's. A hard kill can leave a worker running; check for surviving processes before restarting. Omega's upstream Windows support is partial. A crash before manifest creation requires a fresh run.
- Hash chains help detect edits, not prove authorship. An offline audit cannot confirm remote PR state.

## License

[MIT](LICENSE)

## Workspace security

Unknown workspaces start in inspection-only mode. Review project configuration before using `flakeledger trust add` or the headless `--trust-project` opt-in. See [workspace security](docs/security.md) for trust storage, credential binding and MCP variable grants.
