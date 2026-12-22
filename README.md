<div align="center">

# FlakeLedger

**An overnight agent crew that finds flaky tests, gets them fixed, and proves every fix.**

[![CI](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml/badge.svg)](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml)
[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=alert_status)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=coverage)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=bugs)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=vulnerabilities)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933)](package.json)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Installation](#installation) · [Agent benchmark](#agent-benchmark) · [Results](#results-at-a-glance) · [Usage](#usage) · [MCP for coding agents](#use-it-from-claude-code-codex-and-other-agents) · [Architecture](docs/architecture.md)

</div>

FlakeLedger hunts intermittent tests overnight, asks Tirion for fixes, and records each step in an append-only ledger, marking a draft PR ready for review only after guards, seeded replay and the SonarQube gate pass.

- [**Official run: 6 h 25 min, 71,098 attempts.**](runs/official-6h-2026-12-17/README.md) `verify-run --official` passed.
- [**Real crash and resume: 0 duplicate attempts.**](runs/official-6h-2026-12-17/README.md#what-happened-during-the-run-nothing-hidden) Recovery kept 30,352 completed `runKeys`.
- [**Red team: 14 of 14 cheating patches blocked.**](runs/redteam.json) The legitimate fix passed.
- [**Agent benchmark: replay caught 2 false "fixed" claims**](#agent-benchmark) from bare Codex and OpenCode runs.

[![Morning dashboard from the official 6-hour run](docs/img/morning-dashboard.png)](runs/official-6h-2026-12-17/morning-report.html)

**Demo video:** add the unlisted YouTube link here (under 3 minutes; shows Tirion, the Omega agents, and the real restart). [Recording script](docs/demo-script.md)

## 60-second tour

**Models propose; code and execution decide.** This is a walkthrough, not a one-minute run. See [Installation](#installation) for prerequisites. Replay and gating are automatic stages, not separate commands.

1. **Hunt** for tests that both pass and fail on the same commit, without a model.<br>
   `node bin/flakeledger.ts run --run-dir runs/hunt --minutes 50 --max-seed 20 --no-fix`
2. **Fix with Tirion** in a fresh shift. This local example leaves publishing off.<br>
   `node bin/flakeledger.ts run --run-dir runs/repair --minutes 50 --max-seed 20 --no-publish`
3. **Challenge the guards** separately with patches that try to hide failures.<br>
   `node bin/flakeledger.ts redteam --out runs/hunt/redteam.json`
4. **Watch replay** in a second terminal during step 2. The Verifier tries the failing seeds and fresh ones.<br>
   `node bin/flakeledger.ts watch runs/repair`
5. **Check the SonarQube gate evidence** in the [published demo](runs/demo-publish-2026-12-17/README.md), not the local shift. The audit reads recorded evidence; it does not trigger a scan.<br>
   `node bin/flakeledger.ts verify-run --run-dir runs/demo-publish-2026-12-17 --max-gap-min 40`
6. **Rebuild the morning report** from the local ledgers after the shift ends.<br>
   `node bin/flakeledger.ts report --run-dir runs/repair`
7. **[Pull the plug](#pull-the-plug).** If step 2 was interrupted, resume on the same commit without repeating durable attempts.<br>
   `node bin/flakeledger.ts resume --run-dir runs/repair`

<details>
<summary>What the Omega agents do overnight</summary>

FlakeLedger runs your test suite overnight, one seed at a time, and records every attempt in an append-only, hash-chained ledger. When a test both passes and fails on the same commit, a team of **Omega** agents takes over:

- **Tirion** proposes a patch in an isolated Git worktree.
- Deterministic **guards** reject patches that cheat.
- A **replay** on the original failing seeds and on fresh seeds decides whether the fix holds.
- **SonarQube Cloud** gates the draft pull request.

In the morning a human reads a report counted from the ledger, opens a receipt for each patch, and decides what to merge. Nothing is merged automatically.

</details>

## Contents

1. [Why this exists](#why-this-exists)
2. [Agent benchmark](#agent-benchmark)
3. [Results at a glance](#results-at-a-glance)
4. [How it works](#how-it-works)
5. [SonarQube integration](#sonarqube-integration)
6. [Safety and anti-cheat](#safety-and-anti-cheat)
7. [Usage](#usage)
8. [Use it from Claude Code, Codex and other agents](#use-it-from-claude-code-codex-and-other-agents)
9. [Sample morning report](#sample-morning-report)
10. [Tools used](#tools-used)
11. [Claims and non-claims](#claims-and-non-claims)
12. [Known limits](#known-limits)
13. [What's new](#whats-new)
14. [Built-in agent](#built-in-agent)
15. [Installation](#installation)
16. [Contributing and security](#contributing-and-security)
17. [License](#license)

## Why this exists

Flaky tests are a tax every team pays and nobody owns. The usual responses all erode trust in the suite:

| Common response | What it costs |
| --- | --- |
| `.skip` the test | Coverage silently disappears. |
| Add retries | The bug stays; CI just stops reporting it. |
| Raise the timeout | Slower suite; the race still exists. |
| Let an AI agent "fix" it | The agent can claim success, weaken an assertion, or repeat work after a crash. |

FlakeLedger is built around four design principles:

1. **Evidence over assertion.** A model's text never sets a verdict or a ledger state. Verdicts come from rule-based classification of recorded attempts; fixes are accepted only after replay.
2. **Append-only, tamper-evident history.** Every attempt, event, side effect and receipt is a SHA-256 hash-chained JSONL record. Failures are preserved, never rewritten.
3. **Crash-safe by construction.** Every unit of work has a deterministic key. A restart skips what is durable and reconciles side effects against remote state before repeating them.
4. **A human merges.** Draft PRs start `UNVERIFIED`. Missing gate evidence is never a pass.

## Agent benchmark

**Agent Arena: Tirion, Codex, OpenCode and Claude Code, each with and without FlakeLedger.** `npm run arena` gives every agent the same flaky test twice: **bare** (the agent alone, in its own sandbox, reporting its own result) and **FlakeLedger** (the same agent behind the Fixer's guards, replay and retries). Seeded replay judges both arms, not the agent's own report. Before any cell runs, a preflight proves each agent can edit a file.

| Agent | Model | Bare: verified by replay | Bare: false "fixed" claims | With FlakeLedger: verified |
|---|---|---:|---:|---:|
| Tirion | `gpt-6.3-astra` (its default) | 3/3 (1 cell interrupted) | 0 | 4/4 |
| Codex CLI | `gpt-6.2-sol` | 3/4 | 1 | 3/4 |
| OpenCode | `deepseek-v4.1-flash-free` | 2/4 | 1 | 3/4 |
| Claude Code | `claude-opus-5-5` | 4/4 | 0 | 4/4 |
| **Total** | | **12/15** | **2** | **14/16** |

**What it shows:** two bare agents said "fixed" when replay showed the flake was still there. FlakeLedger never records a claim as a fix; only replay can.

**What it does not show:** that one agent is better than another, or a large accuracy gain. On the 15 paired cells the arms differ by one cell (12/15 bare vs 13/15 with FlakeLedger).

<details>
<summary>Method and disclosures</summary>

- **Scope:** 4 synthetic flaky tests (clock, random, order, timing) x 4 agents x 2 arms, one run each. Not a general coding benchmark.
- **Base commit:** the run measured `21270bb` (tag `arena-r2-base`). Features merged after it, including flake memory and the stdin prompt, are not part of this measurement.
- **Tools:** Claude Code and OpenCode ran without shell or web tools; Codex ran with `workspace-write` and the Windows MXC sandbox; Tirion ran with workspace access. Models are the ones each preflight recorded.
- **Run once:** it is the only valid run and will not be rerun.
- **Interrupted cell:** one Tirion bare cell was killed when memory was freed mid-cell. It is recorded `interrupted` and was not retried.
- **Invalid first run:** an earlier run had harness defects. It is [kept as evidence](runs/arena-2026-12-21-harness-invalid/README.md).

</details>

Full details: [run README](runs/arena-2026-12-21-r2/README.md) · [summary](runs/arena-2026-12-21-r2/summary.md) · [harness](scripts/arena.ts).

## Results at a glance

| Check | Result | Evidence |
| --- | --- | --- |
| Official unattended run (R06) | 17 Dec 2026, 08:40:37 → 15:05:39 IST (6 h 25 min). 71,098 attempts; verdicts matched the fixture manifest. | [Run log](runs/official-6h-2026-12-17/README.md) · [PR #20](https://github.com/loktrishal-05/flakeledger/pull/20) |
| `verify-run --official` | PASS. Largest work gap: 5 min; 1 clock regression of 3 ms. | [Audit](runs/official-6h-2026-12-17/README.md) |
| Recovery | Memory pressure killed the process tree at 11:37:43 IST. The build orchestrator (no human) ran `resume` at 11:40:19 IST, recovered the stale lock and kept 30,352 completed `runKeys`; 0 duplicates. | [Restart timeline](runs/official-6h-2026-12-17/README.md) |
| Tirion on the official run | 3/4 flakes `PATCHED` and `REPLAY_OK`. The order flake ended in `ERROR`: attempt 2 diagnosed it but made no edit (fixed later in PR #14). Publishing was off. | [Fixer outcomes](runs/official-6h-2026-12-17/README.md) |
| Order-flake retest on main (22 Dec) | Official run: order `ERROR`. Retest after #14: order `PATCHED` and `REPLAY_OK` on attempt 1, as were timing and random. The clock flake got no verified patch in 3 attempts: Tirion made no edit, and FlakeLedger sent it to a human. | [Retest](runs/order-retest-2026-12-22/README.md) |
| Fixer retest after #100 (prompt on stdin) | 4/4 flakes `PATCHED` and `REPLAY_OK`, clock included. One timing attempt timed out and its retry succeeded. One run only. | [Retest](runs/fixer-retest-2026-12-22/README.md) |
| Live publishing | Tirion patched 3/3 flakes; 3/3 `REPLAY_OK`. SonarQube gate OK, receipts `READY_FOR_REVIEW`, PR bodies `VERIFIED`. | [Demo run](runs/demo-publish-2026-12-17/README.md) · [PR #17](https://github.com/loktrishal-05/flakeledger/pull/17) |
| Duplicate publishing effects | 0 in the live demo. Nothing was merged automatically. | [Effects ledger](runs/demo-publish-2026-12-17/effects.jsonl) |
| `npm run acceptance` on merged `main` (`1df215a`) | 10 PASS, 1 FAIL, 3 MANUAL. The FAIL is the demo video link check, which fails until the video is linked. | [Acceptance report](runs/acceptance-main-1df215a.md) |
| Red team | Blocked 14/14 cheat patches; the legitimate fix passed. | [Guard results](runs/redteam.json) |
| Real open-source repo (pino, Hunter only) | 0 flakes reproduced in 3,500 attempts (7 test files x 500 runs); `verify-run` PASS. Tests ignore the seed, so these were plain repetitions. | [Pino run](runs/real-pino-2026-12-22/README.md) |
| Agent Arena (4 agents, bare vs FlakeLedger) | Bare agents falsely claimed "fixed" 2 times; replay caught both. Paired cells verified: 12/15 bare, 13/15 with FlakeLedger. | [Arena run](runs/arena-2026-12-21-r2/README.md) |

The [live demo](runs/demo-publish-2026-12-17/README.md) opened draft PRs [#1](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1), [#2](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2) and [#3](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3) on `loktrishal-05/flakeledger-demo-shop` and exposed a [Sonar gate recognition bug fixed in #16](https://github.com/loktrishal-05/flakeledger/pull/16).
The [official run](runs/official-6h-2026-12-17/README.md) led to fixes for [no-change retries (#14)](https://github.com/loktrishal-05/flakeledger/pull/14) and [clock-step tolerance (#19)](https://github.com/loktrishal-05/flakeledger/pull/19). A flaky test in our own suite exposed a [run-lock bug under PID reuse (#21)](https://github.com/loktrishal-05/flakeledger/pull/21).

## How it works

### What a night looks like

| Time | What happens |
| --- | --- |
| 23:00 | Hunter runs seeds and test orders, recording every attempt in the ledger. |
| 01:00 | A flake reproduces. Fixer hands the test to Tirion in a Git worktree. |
| 01:20 | Guards pass, Verifier replays failing and fresh seeds, a receipt is written, and the Publisher opens a draft PR and waits on the SonarQube gate. |
| 03:12 | The process tree dies. In the official run this was memory pressure at 11:37:43 IST. |
| 03:13 | `resume` recovers the stale lock. 30,352 completed `runKeys` are kept and no work is repeated. |
| 07:00 | The morning report lists verdicts, what failed, what awaits a human, and links to receipts. |

### System architecture

See the [design decisions](docs/design-decisions.md) behind the workflow.

FlakeLedger is a single Node.js process per shift. It needs no build step, no database and no server: durable state lives in hash-chained JSONL files inside the run directory. A supervisor script restarts the process with `resume` if it dies.

```mermaid
flowchart LR
    subgraph Operator
        CLI["flakeledger CLI<br/>run · resume · report · verify-run"]
        SUP["Supervisor<br/>overnight.ps1 / overnight.sh"]
    end

    subgraph Shift["Shift process (src/shift.ts)"]
        LOCK["Run lock<br/>pid + host + token"]
        WF["Omega workflow<br/>hunter-shift"]
        subgraph Crew["Omega crew"]
            H["Hunter<br/>seeded attempts"]
            C["Classify<br/>rule-based verdicts"]
            F["Fixer<br/>bounded patch"]
            V["Verifier<br/>guards + replay"]
            P["Publication code<br/>intent ledger"]
            R["Reporter<br/>ledger-counted report"]
        end
    end

    subgraph Evidence["Run directory (append-only)"]
        A[("attempts.jsonl")]
        E[("events.jsonl")]
        FX[("effects.jsonl")]
        RC[("receipts.jsonl<br/>receipts/")]
        CK[("omega-checkpoint.json")]
        MR["morning-report.md"]
    end

    subgraph External
        T["Tirion<br/>headless, in a Git worktree"]
        G["Git + GitHub<br/>draft PRs"]
        S["SonarQube Cloud<br/>quality gate"]
    end

    SUP --> CLI --> LOCK --> WF
    WF --> H --> C --> F --> V --> P
    P --> R
    H --> A
    WF --> E
    WF --> CK
    F <-->|"prompt / diff"| T
    P --> RC
    P --> FX
    P --> G
    G --> S
    P <-->|"poll gate"| S
    R --> MR
```

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Entry points | CLI, argument validation, health checks, supervisors | [`cli.ts`](src/cli.ts), [`doctor.ts`](src/doctor.ts), [`scripts/overnight.*`](scripts/) |
| Orchestration | Shift loop, time budget, STOP file, heartbeats, Tirion call budget | [`shift.ts`](src/shift.ts), [`budget.ts`](src/budget.ts), [`run-lock.ts`](src/run-lock.ts) |
| Agent runtime | Omega workflow, crew definition, checkpoints, declared handoffs | [`omega/shift-workflow.ts`](src/omega/shift-workflow.ts), [`omega/crew.ts`](src/omega/crew.ts) |
| Hunting | Seeded, isolated test execution and classification | [`runner.ts`](src/runner.ts), [`classify.ts`](src/classify.ts), [`target.ts`](src/target.ts) |
| Repair | Worktree scratch space, headless Tirion, retry budget | [`fixer.ts`](src/fixer.ts), [`omega/fix-batch.ts`](src/omega/fix-batch.ts), [`omega/tirion.ts`](src/omega/tirion.ts) |
| Verification | Guards, base re-check, replay, receipts | [`guards.ts`](src/guards.ts), [`verifier.ts`](src/verifier.ts), [`receipt.ts`](src/receipt.ts), [`omega/verify-batch.ts`](src/omega/verify-batch.ts) |
| Publication | Exactly-once push and PR, SonarQube gate polling | [`publisher.ts`](src/publisher.ts), [`effects.ts`](src/effects.ts), [`sonar.ts`](src/sonar.ts) |
| Evidence | Hash-chained ledgers, redaction, reports, offline audit | [`ledger.ts`](src/ledger.ts), [`security/redact.ts`](src/security/redact.ts), [`report.ts`](src/report.ts), [`verify-run.ts`](src/verify-run.ts) |

### Agent roles and handoffs

The crew is defined with `@future-agi/omega-core` in [`src/omega/crew.ts`](src/omega/crew.ts). Each handoff is declared up front; an undeclared handoff throws, and workflow-step handoffs are recorded once per workflow slice; repair retries also record handoffs in `events.jsonl`.

| Role | Does | May hand off to | Never does |
| --- | --- | --- | --- |
| **Hunter** | Runs unfinished `(test, seed)` attempts and records each outcome | Fixer | Decide verdicts from model output |
| **Fixer** | Hands one intermittent test to headless Tirion in a scratch worktree; bounded to the test file and its direct local imports | Verifier | Publish changes |
| **Verifier** | Guards, base re-check, replay; issues receipts | Reporter, or back to Fixer after retryable, non-repeated rejection on attempts 1 and 2 of 3 | Accept a patch without execution evidence |
| **Publisher** (deterministic code within the Verifier step) | Pushes the verified candidate SHA and opens a draft PR under the intent ledger; polls the SonarQube gate | — | Merge |
| **Reporter** | Writes one model-written recommendation, which the report labels as not evidence | — | State counts or outcomes |

The Omega workflow runs six steps: `attempts → classify → fixer → verifier → reporter → report`. Omega checkpoints after each step, and FlakeLedger mirrors every checkpoint into the hash-chained event ledger before writing the checkpoint file, so a resume always starts from a verified state.

**Deep dive:** the [architecture guide](docs/architecture.md) covers the end-to-end sequence, the full fix lifecycle state machine, the ledger data model, verdict and replay rules, crash recovery, engineering practices and the repository layout.

## SonarQube integration

Project: <https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger>.

- Gate **`OK`** on `main` with the Sonar way quality gate.
- 96.4% coverage (98.3% of lines) on `src/`, 15,915 lines analysed, 0 bugs, 0 vulnerabilities, 0 code smells, 0.0% duplication.
- [CI analysis](.github/workflows/sonar.yml) runs with coverage on every PR and on pushes to `main`. The gate cannot be weakened by an agent: protected-path guards reject changes to Sonar configuration.
- **Agents act on the gate.** The Publisher reads the gate result for the candidate's head SHA ([`src/sonar.ts`](src/sonar.ts)), keeps the state `SONAR_PENDING` while waiting, and only a passing gate for that candidate can produce `READY_FOR_REVIEW`. A failed gate means `NEEDS_REVIEW`; an unknown polled gate leaves `SONAR_PENDING`, while a missing target project key means `NEEDS_REVIEW`. Missing gate evidence is never a pass.
- **One repair round.** If the gate fails and all reported issues are in patched files, Tirion can repair the verified candidate within the three-attempt limit. The Verifier checks the cumulative patch before the Publisher fast-forwards the same draft PR and checks the new head’s gate again.
- The last 13 open SonarQube code smells (a top-level test assertion, an always-true dialog return value, async work started in constructors, and loop-variable reassignments) were fixed without changing behaviour.

## Safety and anti-cheat

See the [threat model](docs/threat-model.md) for trust boundaries and precautions.

- Before publication, `tirion secrets scan` checks the run directory (including untracked files) and tracked files in the candidate worktree, even with a clean index. Files over 8 MiB are logged by count and checked by FlakeLedger alone. Findings, incomplete scans and scanner errors block publication. If Tirion is missing or cannot start, the skip is logged and FlakeLedger’s own scanner still runs.
- [Guards](src/guards.ts) reject disabled, exclusive or commented-out tests, drops in test or assertion counts, swallowed assertions, retries, timeout increases beyond policy, analysis suppressions and Node preload hooks.
- The Fixer restricts changed files. Guards check protected paths (including CI, Sonar configuration, manifests and ledgers), package scripts, unsafe paths, symlinks and oversized diffs.
- Draft PRs start **UNVERIFIED**. Only a passing SonarQube gate for the candidate can make it `READY_FOR_REVIEW`. A failed gate means `NEEDS_REVIEW`; missing evidence is never a pass. **No auto-merge. A human reviews and merges.**
- Run artifacts scrub recognized secrets and home paths. The [Tirion environment allowlist](src/omega/tirion.ts) passes executable lookup, system, temporary, home, app-data, locale and timezone variables plus `TIRION_*`, excluding names ending in `_TOKEN`, `_KEY`, `_PAT` or `_SECRET`. GitHub publishing credentials are not forwarded to Tirion through that environment.
- Before publication, the draft title and body, run directory, existing repository runs and dev-log, and staged additions are scanned for secrets; a hit or scanner error blocks publication.
- Unknown workspaces start in inspection-only mode. Review project configuration before using `flakeledger trust add` or the headless `--trust-project` opt-in. See [workspace security](docs/security.md) and [CI security](docs/ci-security.md).

## Usage

Install first (see [Installation](#installation)), then check your setup. From the FlakeLedger checkout:

```sh
npm test
flakeledger doctor
```

The examples below use `node bin/flakeledger.ts`, which works from the checkout without a global install; `flakeledger` is the same command once installed. Run `npm run acceptance` to check the [acceptance checklist](ACCEPTANCE.md) and review any `MANUAL` items separately.

**Quick demo (about 25 seconds, no model account needed):** `bash scripts/demo.sh` or `.\scripts\demo.ps1` runs a one-minute Hunter-only shift on the bundled fixture, then prints the morning report and the `verify-run` audit.

### Try Hunter first

If `doctor` reports a missing Tirion executable, you can still run this block. It needs neither a model account nor GitHub publishing access. Use a fresh run directory each time. The seed and time limits below follow the [recorded pipeline command](dev-log/e2e-pipeline-2026-12-17.md).

```sh
node bin/flakeledger.ts run --run-dir runs/hunt --minutes 50 --max-seed 20 --no-fix
node bin/flakeledger.ts report --run-dir runs/hunt
node bin/flakeledger.ts verify-run --run-dir runs/hunt
node bin/flakeledger.ts redteam --out runs/hunt/redteam.json
```

Open `runs/hunt/morning-report.md` and compare the verdicts with [the fixture manifest](fixture/MANIFEST.json). `verify-run` audits local evidence, including hash chains, completion events, report counts, timing and redaction. `redteam` tries deliberately bad diffs against the guards; inspect `runs/hunt/redteam.json` for the rule behind each rejection.

### Run the Fixer and Verifier

Sign in to Tirion, put `tirion` on `PATH` or set `FLAKELEDGER_TIRION` to its executable, configure your Git identity and resolve any `doctor` failures. This step uses your Tirion account and can take longer than the Hunter demo.

```sh
node bin/flakeledger.ts run --run-dir runs/repair --minutes 50 --max-seed 20 --no-publish
node bin/flakeledger.ts report --run-dir runs/repair
node bin/flakeledger.ts verify-run --run-dir runs/repair
```

Inspect `runs/repair/receipts/` for successful replays. To publish instead, use a writable `origin`, authenticated Git and GitHub CLI, and explicitly select `--publish` on each `run` or `resume` that should publish. `verify-run --online` additionally checks PR heads against GitHub.

### Use it on your project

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

### Running overnight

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

### Command reference

<details>
<summary>Shift, recovery and audit commands</summary>

| Command | Purpose |
| --- | --- |
| `run --run-dir <dir> --minutes N` | Start a shift: hunt, fix, verify, optionally publish |
| `resume --run-dir <dir>` | Continue a shift after a stop or crash without repeating durable work |
| `report --run-dir <dir>` | Rebuild `morning-report.md` from the ledgers |
| `verify-run --run-dir <dir> [--official] [--online]` | Audit chains, completions, report, timing, redaction and PR heads |
| `doctor [--scan]` | Check Node, Git, Tirion, Omega, disk, memory, redaction and SonarQube reachability |
| `redteam [--out file]` | Run cheating patches against the guards |
| `watch <run-dir>` | Read-only live view of a running shift |
| `mcp serve [--repo <dir>]` | Serve Hunter, report and audit tools to MCP clients ([details](#use-it-from-claude-code-codex-and-other-agents)) |

Run `node bin/flakeledger.ts --help` for every option.

</details>

### Pull the plug

Run this from the checkout, separately from an overnight shift. The forced kill is intentional: the script checks that exit handlers did not run, then resumes on the same seeds. The scripts use a fresh directory and resume with fixing enabled, so set up Tirion first.

**PowerShell**

```powershell
.\scripts\recovery-demo.ps1
```

**POSIX shell**

```sh
sh scripts/recovery-demo.sh
```

Look for `OK` on both hash chains and no duplicate `runKeys`. The [checker](scripts/check-recovery.ts) matches durable attempts to completion events and reports restart latency.

For a real interruption, use `node bin/flakeledger.ts resume --run-dir runs/repair` on the same commit. Omega restores checkpoints; the append-only ledgers let Hunter skip durable attempts and repair missing completion events. For an unfinished publish intent, the [Publisher](src/publisher.ts) checks the remote branch or PR head before repeating an action.

## Use it from Claude Code, Codex and other agents

`flakeledger mcp serve` is a built-in [MCP](https://modelcontextprotocol.io) server (stdio, no extra dependency). It lets a coding agent hunt for flaky tests, rebuild a morning report and audit a run in the project it is working on.

| Tool | What it does |
| --- | --- |
| `flakeledger_doctor` | Checks Node, Git, Tirion, disk, memory, redaction and SonarQube reachability |
| `flakeledger_list_runs` | Lists run directories under `runs/` |
| `flakeledger_hunt` | Starts a bounded Hunter-only shift (1 to 60 minutes) in a new run directory |
| `flakeledger_report` | Returns a run's `morning-report.md`, building it only if it is missing |
| `flakeledger_verify_run` | Audits a run's hash chains, completions, report counts, timing and redaction |

The server never fixes, publishes, resumes, deletes or merges, and every run directory must stay inside the project. Replace `/path/to/flakeledger` with your checkout (on Windows, for example `C:/Users/you/flakeledger`).

**Claude Code**

```sh
claude mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

**Codex CLI**

```sh
codex mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

**Any MCP client** (Cursor, Windsurf, Claude Desktop, FlakeLedger's own agent and others), in its `mcpServers` config:

```json
{
  "mcpServers": {
    "flakeledger": {
      "command": "node",
      "args": ["/path/to/flakeledger/bin/flakeledger.ts", "mcp", "serve"]
    }
  }
}
```

Hunts run for minutes, longer than some clients wait by default: in Codex set `tool_timeout_sec`, in Claude Code set `MCP_TOOL_TIMEOUT`, or keep interactive hunts to 1 to 5 minutes. The server works on the client's working directory; add `--repo <dir>` to pin a project. A target project needs a `flakeledger.json` ([Use it on your project](#use-it-on-your-project)); the FlakeLedger checkout itself uses the bundled fixture. See the [MCP server guide](docs/mcp-server.md) for project-scoped `.mcp.json`, the Codex `config.toml` block and details.

## Sample morning report

<details>
<summary>Official run: fixes, failures and work for a human</summary>

Download the [official six-hour dashboard](runs/official-6h-2026-12-17/morning-report.html) and open it offline to review the timeline, per-test results and Tirion usage.

The first lines are the honest lead; everything after is counted from the ledger. In the official run:

```text
# Morning report

- Fixed: 3 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 28037 failed attempt(s) and 4 error(s); 5 test(s) still intermittent or
  consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 3 test(s) awaiting review; 0 draft PR(s) to review and merge
  (nothing is auto-merged).

Attempts run: 71098 (pass: 43057, fail: 28037, error: 4)
Verdicts: not_reproduced: 2, intermittent: 4, consistently_failing: 1
Recovery: resumed at 2026-12-17T06:10:26.790Z (gap since previous event: 163599 ms)
Duplicate effects: 0
Counts reconcile with a fresh recount of the ledger.
```

Model-written Reporter notes, when accepted, appear under `Reporter note (model-written, not evidence)`.

</details>

## Tools used

Tirion was the main tool this project was built with. The event FAQ asks for any other AI coding tools to be listed here.

- **Tirion**: primary build agent. The handoff prompt is [TIRION_HANDOFF.md](TIRION_HANDOFF.md); the [dev-log](dev-log/) records the tasks it built and [session IDs](dev-log/T08.json). At runtime the Fixer pipes the saved prompt bytes to `tirion --prompt -` on stdin as a headless Omega worker. See [actual candidate diffs](dev-log/e2e-fixer-2026-12-17.md#candidate-patches).
- **Future AGI Omega** (`@future-agi/omega-core`): runtime for the Hunter, Fixer, Verifier and Reporter: roles, handoffs and checkpoints.
- **`@future-agi/omega-memory`**: `run` and `resume` with `--memory-dir .flakeledger/flake-memory` store scrubbed change patterns from replay-verified receipts and the SonarQube gate when known. The Fixer gets up to three same-class patterns with receipt IDs; the ledger records the offered memory IDs. Off by default; reuse the directory to share patterns across shifts.
- **[Omega nightly scheduler](scripts/omega-nightly.ts)**: [tested](test/omega-nightly.test.ts) with Omega's real due-state API, an injected clock and a simulated shift launcher. Run `node scripts/omega-nightly.ts --print-timer` for 15-minute Task Scheduler and cron templates; replace the checkout path and put Node on the timer's `PATH`. Defaults: 22:00 local, `runs/nightly`, 360 minutes for a new run. Polling can delay launch by up to 15 minutes. After missed polls, the latest local slot remains eligible for six hours, including across midnight. Each slot is claimed exclusively in `<run-dir>.claims/` before launch; retry failed shifts manually. Decisions append to `omega-schedule.jsonl` in the selected directory. Only a manifest permits resume, and it requires the original commit. If HEAD changes, the scheduler selects `<run-dir>-<first eight SHA characters>`, records the rollover there and leaves the old ledger untouched. Subsequent nights resume that revision's manifest. Use one timer per directory.
- **SonarQube Cloud**: quality gate and coverage, described above.
- **[SonarQube MCP for Tirion](docs/sonarqube-mcp.md)**: documented, not configured by default. Docker and Java registration examples have not been run.
- **Other AI coding tools used alongside Tirion** (not part of the product): **Claude Code** for planning documents and build orchestration; **OpenAI Codex CLI** for code review and implementation of most v2 modules through two accounts, under orchestrator review; **OpenCode** (with a free non-OpenAI, non-Anthropic model) for code review and [source-level design research](docs/research/); **Antigravity (`agy`)** for API research.
- Live model runs used one small hosted model. The recorded runs are in `runs/`.

## Claims and non-claims

Flake memory learns only from replay-verified fixes; the Arena results predate it.

| Claim | Basis |
| --- | --- |
| Fixes are verified, not asserted | Replay on the failing seeds and fresh seeds in a clean worktree; the receipt records passes, misses and miss probability. |
| Cheating patches are rejected | Red team blocked 14/14 cheat patches; the legitimate fix passed (`runs/redteam.json`). |
| A crash does not repeat finished work | Real kill at event 30,352 in the official run; resume kept every completed `runKey` and recorded 0 duplicates. |
| The six-hour run is auditable | `verify-run --official` PASS: hash chains, completion events, report recount, timing and file safety. |
| Replay catches false "fixed" claims | Agent Arena: 2 bare claims rejected by replay ([run](runs/arena-2026-12-21-r2/README.md)). |

| Non-claim | Why |
| --- | --- |
| No real-world flake has been fixed yet | All fixes so far are on the bundled synthetic fixture. The [pino Hunter run](runs/real-pino-2026-12-22/README.md) reproduced 0 flakes, so the Fixer had nothing to fix there. |
| Not a general benchmark of coding agents | The [Agent Arena](#agent-benchmark) is 4 synthetic flaky tests x 4 agents x 2 arms, one run each. It measured base commit `21270bb`; later features are not measured. |
| One small hosted model was used for live runs | This is not a claim about model quality. |
| Tirion was run live on the Fixer path only | The interactive agent's Tirion provider is untested live. |

## Known limits

- Tested on Windows 11 and Ubuntu (CI); macOS untested. See [Windows setup and troubleshooting](docs/windows.md) for memory, cleanup and short paths.
- SonarQube repair loop: implemented and tested with fakes; not yet triggered by a live PR.
- The [sample receipt's `notVerified`](dev-log/e2e-pipeline-2026-12-17.md#example-receipt-order-flake) lists “SonarQube Cloud gate” and “Tests outside the replay set”. Replay samples the bundled fixture; it cannot prove correctness or rule out another failure.
- A Git worktree is **not an OS sandbox**. Tirion and replayed code run with local user permissions. Environment filtering does not prevent filesystem access. Use a trusted checkout and review artifacts before sharing.
- The worker's lifetime is not tied to the parent's. A hard kill can leave a worker running; check for surviving processes before restarting. Omega's upstream Windows support is partial. A crash before manifest creation requires a fresh run.
- Hash chains help detect edits, not prove authorship. An offline audit cannot confirm remote PR state.

## What's new

Changes after the official run, newest first. Each links its pull request.

| Change | Pull request |
| --- | --- |
| Built-in MCP server: `flakeledger mcp serve` for Claude Code, Codex and other MCP clients | [#105](https://github.com/loktrishal-05/flakeledger/pull/105) |
| Relicensed under Apache License 2.0 | [#104](https://github.com/loktrishal-05/flakeledger/pull/104) |
| Acceptance check fails until the README links the demo video; recording script and `scripts/demo.*` | [#102](https://github.com/loktrishal-05/flakeledger/pull/102) |
| The Fixer sends Tirion its prompt on stdin and records the prompt hash and error tail; retest fixed 4/4 | [#100](https://github.com/loktrishal-05/flakeledger/pull/100), [#101](https://github.com/loktrishal-05/flakeledger/pull/101) |
| Order-flake retest on `main` | [#99](https://github.com/loktrishal-05/flakeledger/pull/99) |
| Hunter run on a real open-source repository (pino) | [#98](https://github.com/loktrishal-05/flakeledger/pull/98) |
| Opt-in flake memory (`--memory-dir`) that learns only from replay-verified fixes; Windows cleanup retries and [Windows guide](docs/windows.md) | [#97](https://github.com/loktrishal-05/flakeledger/pull/97) |
| Agent Arena benchmark: Tirion, Codex, OpenCode and Claude Code, bare vs FlakeLedger | [#96](https://github.com/loktrishal-05/flakeledger/pull/96) |
| Omega nightly scheduler and SonarQube MCP guide | [#94](https://github.com/loktrishal-05/flakeledger/pull/94) |
| Offline morning dashboard and Tirion secret scan before publication | [#93](https://github.com/loktrishal-05/flakeledger/pull/93) |

## Built-in agent

Not required for the night shift. See [why the repo is bigger than the night shift](docs/scope.md).

<details>
<summary>Daytime console, commands and guides</summary>

- The daytime console works over the same repository and ledger, and ships `/test-flaky`.
- It supports repository exploration, editing, test execution, MCP servers and recorded sessions using Omega's model runtime.
- Run `flakeledger` for the full-screen UI or `flakeledger exec "…"` for one prompt; `flakeledger models` lists model references and `flakeledger watch runs/night` opens a read-only live desk.
- See the [terminal UI guide](docs/tui.md), [MCP integrations](docs/integrations.md), [end-of-turn review](docs/review.md), [shell completion](docs/completion.md) and [themes and sessions](docs/tui.md).

</details>

## Installation

**Requirements:** [Node.js](https://nodejs.org) 22.18 or newer and [Git](https://git-scm.com). TypeScript runs directly on Node; there is no build step. Tirion is needed only for fixing ([setup](#run-the-fixer-and-verifier)); hunting, reports and audits work without it.

Each block clones the repository, installs the two pinned dependencies, puts the `flakeledger` command on your `PATH` and checks the setup.

**macOS / Linux** (bash or zsh)

```sh
git clone https://github.com/loktrishal-05/flakeledger.git
cd flakeledger
npm ci
npm install --global .
flakeledger doctor
```

If `npm install --global` reports a permissions error, configure a user-level npm prefix rather than using `sudo`. macOS is untested; see [Known limits](#known-limits).

**Windows PowerShell**

```powershell
git clone https://github.com/loktrishal-05/flakeledger.git
Set-Location flakeledger
npm ci
npm install --global .
flakeledger doctor
```

**Windows Command Prompt (cmd)**

```bat
git clone https://github.com/loktrishal-05/flakeledger.git
cd flakeledger
npm ci
npm install --global .
flakeledger doctor
```

**Without a global install** (any shell): skip `npm install --global .` and run `node bin/flakeledger.ts <command>` from the checkout, or `npm run fl -- <command>`.

**Uninstall:** `npm uninstall --global flakeledger`, then delete the checkout.

Windows users: see [Windows setup and troubleshooting](docs/windows.md) for memory, cleanup and short paths.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
