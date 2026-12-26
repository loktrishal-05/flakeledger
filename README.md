<div align="center">

<img src="docs/img/banner.svg" alt="FlakeLedger: finds flaky tests, gets them fixed, and proves every fix" width="100%">

<br>

[![CI](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml/badge.svg)](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml)
[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=alert_status)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=coverage)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=bugs)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=vulnerabilities)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933)](package.json)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**[Quick start](#quick-start)** · **[Features](#key-features)** · **[System design](#system-design)** · **[Benchmark](#agent-benchmark)** · **[Results](#proof-from-real-runs)** · **[Usage](#usage)** · **[Docs](docs/architecture.md)**

</div>

<br>

FlakeLedger is an overnight agent crew for flaky tests. It hunts intermittent tests with seeded runs, asks **Tirion** for a fix in an isolated Git worktree, rejects patches that cheat, **replays** the failing and fresh seeds to prove the fix, and opens a draft PR that becomes ready for review only after the **SonarQube** gate passes. Every step lands in an append-only, hash-chained ledger, so a crash never repeats work and every number in the morning report can be recounted.

<div align="center">

| 6 h 25 min | 71,098 | 0 | 14 / 14 | 2 |
| :---: | :---: | :---: | :---: | :---: |
| [unattended official run](runs/official-6h-2026-12-17/README.md) | [test attempts in the ledger](runs/official-6h-2026-12-17/README.md) | [duplicate attempts after a real crash](runs/official-6h-2026-12-17/README.md#what-happened-during-the-run-nothing-hidden) | [cheating patches blocked](runs/redteam.json) | [false "fixed" claims caught by replay](#agent-benchmark) |

</div>

**Demo video:** [watch on YouTube](https://youtu.be/pXPmHAgjHtg) (under 3 minutes; shows Tirion, the Omega agents, and the real restart). [Recording script](docs/demo-script.md)

<div align="center">

<a href="docs/morning-report.md"><img src="docs/img/morning-dashboard.png" alt="Morning dashboard from the official 6-hour run" width="88%"></a>

<sub>The morning dashboard from the official six-hour run: verdicts, timeline, per-test results and Tirion usage, all counted from the ledger. <a href="docs/morning-report.md">Read the morning report</a>.</sub>

</div>

> [!NOTE]
> **Judging the hackathon entry? Use the [submitted version](https://github.com/loktrishal-05/flakeledger/tree/32243cab0e23c493c983c4a4768a28ebadb094be) (`32243ca`, 23 December 2026).** V2 was built after the deadline and merged into `main` on 25 December 2026. It adds a supervisor, Vitest/Jest/pytest support, a Docker sandbox, confidence-sized replay, a GitHub Action and tests on real open-source flakes. None of it is part of the submitted entry, and the official run's evidence is unchanged. See the [V2 guide](docs/v2/README.md).

## V1 and V2 compared

V1 is the submitted entry ([`32243ca`](https://github.com/loktrishal-05/flakeledger/tree/32243cab0e23c493c983c4a4768a28ebadb094be)). V2 is the current code, built after the deadline, mostly with Claude Code.

| | V1 (submitted) | V2 (current) |
| --- | --- | --- |
| Test frameworks it can hunt | 1: `node:test` | 4: `node:test`, Vitest, Jest, pytest |
| Test frameworks it can repair | 1 | 4 |
| After a crash or hang | Someone runs `resume` | `supervise` restarts it |
| Fresh replays needed to accept a fix | 20 by default | Sized from the measured failure rate, for 95% confidence |
| Tests isolated from the host | No | Optional Docker sandbox |
| Tirion blocked from writing outside its worktree | No | Yes, checked on Windows, Linux and macOS |
| Tirion's commands blocked from reading the rest of your home folder | No | Yes, [with limits](docs/v2/README.md#limits); the escape test passes on Windows, Linux and macOS: [run](https://github.com/loktrishal-05/flakeledger/actions/runs/51892602045) |
| Test suite passes on | Windows, Linux | Windows, Linux, macOS: [run](https://github.com/loktrishal-05/flakeledger/actions/runs/51778235808) |
| Hunt flaky tests from GitHub Actions | No | [Yes](docs/v2/README.md#github-action), finding only |
| Replay a recorded failure with one command | No | `flakeledger repro` |
| Real open-source flakes repaired by Tirion and verified | 0 | 5, in node-cron, es-toolkit, faker and remeda: [results](docs/v2/README.md#live-repairs-by-tirion) |
| Clean replays of those five patches | None | 310 of 310 |
| [Real projects nobody picked by hand](benchmarks-v3/real-world/README.md): flakes repaired, of those reproduced | Not measured | 1 of 3 with an extra resume, 0 of 3 under the strict rules; two were not tried, because of a usage limit. 30 projects tried |
| Automated tests | 940 | 1,018 |
| Line coverage of `src/` | 98.23% | 98.47% |
| [Agent benchmark](#agent-benchmark), same tests, models and limits: verified fixes | 48 of 48 | 48 of 48, no difference; the agents alone also had 48 of 48 |
| Lines in `src/` | 18,028 | 19,467 |

V2 was measured on one Windows laptop on 25 and 26 December 2026. The test and coverage numbers come from GitHub's machines: all tests that ran passed on Windows and Linux, and 11 and 10 were skipped there
because they need a tool or system those machines do not have. The five repairs are chosen cases, not a success rate: remeda needed a
second run after replay rejected Tirion's first patch. Limits are listed in the [V2 guide](docs/v2/README.md#limits).

## Quick start

> [!TIP]
> **Requirements:** [Node.js](https://nodejs.org) 22.18+ and [Git](https://git-scm.com). No build step: TypeScript runs directly on Node. Tirion is needed only for fixing; hunting, reports and audits work without it.

**macOS / Linux** (bash or zsh)

```sh
git clone https://github.com/loktrishal-05/flakeledger.git
cd flakeledger
npm ci
npm install --global .
flakeledger doctor
```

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

**See it work in about 25 seconds** (no model account needed): `bash scripts/demo.sh` or `.\scripts\demo.ps1` runs a short Hunter shift on the bundled fixture, prints the morning report and audits the run with `verify-run`.

<sub>No global install? Run `node bin/flakeledger.ts <command>` from the checkout. Uninstall with `npm uninstall --global flakeledger`. On a permissions error, set a user-level npm prefix instead of using `sudo`. Windows tips: [docs/windows.md](docs/windows.md).</sub>

### Pull the plug

Try the crash test yourself, from the checkout (no model account needed):

```powershell
.\scripts\recovery-demo.ps1
```

```sh
sh scripts/recovery-demo.sh
```

The script force-kills a shift after five attempts, checks that exit handlers did not run, then resumes on the same seeds. Look for `OK` on both hash chains and no duplicate `runKeys` ([checker](scripts/check-recovery.ts)).

> [!NOTE]
> **This also happened for real.** During the official six-hour run the laptop ran low on memory, and the tool hosting the run killed its background processes, FlakeLedger included. The kill came from outside; it was not a FlakeLedger error. The Claude Code session overseeing the run restarted it with the normal `resume` command, and no person touched it. All 30,352 finished attempts were kept and 0 were repeated. [Full timeline](runs/official-6h-2026-12-17/README.md#what-happened-during-the-run-nothing-hidden).

### Plug it into your coding agent (MCP)

`flakeledger mcp serve` is a built-in [MCP](https://modelcontextprotocol.io) server. Add it once and your agent can hunt flaky tests, read morning reports and audit runs in the project it is working on.

**Claude Code**

```sh
claude mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

**Codex CLI**

```sh
codex mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

<details>
<summary><b>Cursor, Windsurf, Claude Desktop and other MCP clients</b></summary>

<br>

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

</details>

| Tool | What it does |
| --- | --- |
| `flakeledger_hunt` | Starts a bounded Hunter-only shift (1 to 60 minutes) in a new run directory |
| `flakeledger_report` | Returns a run's morning report, building it only if it is missing |
| `flakeledger_verify_run` | Audits hash chains, completions, report counts, timing and redaction |
| `flakeledger_list_runs` | Lists run directories under `runs/` |
| `flakeledger_doctor` | Checks Node, Git, Tirion, disk, memory, redaction and SonarQube reachability |

> [!NOTE]
> The MCP server never fixes, publishes, resumes, deletes or merges, and every run directory must stay inside the project. Use an absolute path (on Windows, for example `C:/Users/you/flakeledger`). A target project needs a [`flakeledger.json`](#use-it-on-your-project). Hunts take minutes: raise `tool_timeout_sec` in Codex or `MCP_TOOL_TIMEOUT` in Claude Code, or keep interactive hunts to 1 to 5 minutes. Details: [MCP server guide](docs/mcp-server.md).

## Why this exists

Flaky tests are a tax every team pays and nobody owns, and the usual responses erode trust in the suite:

| Common response | What it costs |
| --- | --- |
| `.skip` the test | Coverage silently disappears. |
| Add retries | The bug stays; CI just stops reporting it. |
| Raise the timeout | A slower suite, and the race still exists. |
| Let an AI agent "fix" it | The agent can claim success, weaken an assertion, or repeat work after a crash. |

FlakeLedger is built on four principles: **evidence over assertion** (a model's text never sets a verdict or a ledger state), **append-only, tamper-evident history**, **crash-safe by construction**, and **a human merges** (draft PRs start `UNVERIFIED`, and missing gate evidence is never a pass).

## Key features

<table>
<tr>
<td width="50%" valign="top">

**Seeded Hunter**<br>
Runs each test file across seeds (`FLAKE_SEED`) and test orders in isolation, with timeouts, and records every attempt before moving on. Works with `node:test`, Vitest, Jest and pytest, on the host or in a Docker sandbox.

</td>
<td width="50%" valign="top">

**Rule-based verdicts**<br>
`intermittent`, `consistently_failing`, `not_reproduced` or `error`, computed by a pure function over recorded attempts. Errors never count as failures, and no model sets a verdict.

</td>
</tr>
<tr>
<td valign="top">

**Tirion fixer in a Git worktree**<br>
Headless Tirion gets the prompt on stdin with a restricted environment. Its operating system sandbox blocks writes outside the worktree, the network, and reading the rest of your home folder ([limits](docs/v2/README.md#limits)). Edits are limited to the test and its direct local imports, with three attempts per test and a Tirion call budget that survives crashes.

</td>
<td valign="top">

**Anti-cheat guards**<br>
Reject skipped, exclusive or commented-out tests, dropped assertions, swallowed errors, retries, timeout bumps, analysis suppressions, preload hooks and edits to protected paths. The red team blocked 14 of 14 cheating patches.

</td>
</tr>
<tr>
<td valign="top">

**Seeded replay and receipts**<br>
The base commit must still fail on the failing seeds; the candidate must pass them plus at least 20 new runs in a clean worktree. If a test ignores its seed, the number of runs is sized from its measured failure rate. Each receipt records the miss probability, what was not verified and a one-line revert.

</td>
<td valign="top">

**SonarQube Cloud gate**<br>
A draft PR becomes `READY_FOR_REVIEW` only when the gate passes for that exact candidate SHA. New issues in patched files get one Tirion repair round. Missing gate evidence is never a pass.

</td>
</tr>
<tr>
<td valign="top">

**Exactly-once draft PRs**<br>
Pushes and PRs go through an intent ledger. On resume the Publisher checks the remote branch or PR head before repeating anything. Nothing is ever merged automatically.

</td>
<td valign="top">

**Hash-chained, append-only ledgers**<br>
Attempts, events, side effects and receipts are SHA-256 chained JSONL, `fsync`ed on write. A torn last line is truncated, never silently parsed. Failures are kept, never rewritten.

</td>
</tr>
<tr>
<td valign="top">

**Crash-safe resume**<br>
Every unit of work has a deterministic key and Omega checkpoints are mirrored into the ledger. A real crash in the official run resumed with 30,352 completed attempts kept and 0 repeated.

</td>
<td valign="top">

**Offline audit (`verify-run`)**<br>
Re-reads every chain, matches attempts to completion events, recounts the report byte for byte, checks timing gaps and scans for leaked secrets. `--official` enforces the six-hour rules; `--online` checks PR heads.

</td>
</tr>
<tr>
<td valign="top">

**Morning report and dashboard**<br>
A Markdown report and an offline HTML dashboard, both counted from the ledger. The one model-written note is labelled "not evidence".

</td>
<td valign="top">

**Built to run unattended**<br>
`flakeledger supervise`, or the PowerShell and POSIX scripts, restart a shift with `resume`, a STOP file drains a shift, time and Tirion budgets cap it, and the Omega nightly scheduler launches it from Task Scheduler or cron.

</td>
</tr>
<tr>
<td valign="top">

**Flake memory (opt-in)**<br>
With `--memory-dir`, `@future-agi/omega-memory` stores scrubbed change patterns from replay-verified fixes only, and offers the Fixer up to three patterns of the same cause class.

</td>
<td valign="top">

**Secret safety**<br>
`tirion secrets scan` plus FlakeLedger's own scanner gate publication. Artifacts scrub secrets and home paths, and Tirion gets an environment allowlist without tokens or keys.

</td>
</tr>
<tr>
<td valign="top">

**MCP server and Agent Arena**<br>
`flakeledger mcp serve` brings FlakeLedger into Claude Code, Codex and other MCP clients. `npm run arena` benchmarks coding agents with and without FlakeLedger.

</td>
<td valign="top">

**Built-in agent console**<br>
A daytime terminal UI over the same repository and ledger: `/test-flaky`, MCP client support, recorded sessions, undo and end-of-turn review ([guide](docs/tui.md)).

</td>
</tr>
</table>

## System design

FlakeLedger is a single Node.js process per shift: no build step, no database and no server. Durable state lives in hash-chained JSONL files in the run directory, and a supervisor restarts the process with `resume` if it dies.

### Architecture

<div align="center">

<img src="docs/img/architecture.svg" alt="FlakeLedger architecture: entry points, the Omega shift process, the append-only run directory and external services" width="100%">

</div>

| Layer | Responsibility | Key modules |
| --- | --- | --- |
| Entry points | CLI, health checks, supervisors, MCP server, GitHub Action (finding only) | [`cli.ts`](src/cli.ts) · [`doctor.ts`](src/doctor.ts) · [`supervisor.ts`](src/supervisor.ts) · [`mcp-server.ts`](src/mcp-server.ts) · [`action.yml`](action.yml) · [`scripts/overnight.*`](scripts/) |
| Orchestration | Shift loop, time budget, STOP file, heartbeats, Tirion call budget | [`shift.ts`](src/shift.ts) · [`budget.ts`](src/budget.ts) · [`run-lock.ts`](src/run-lock.ts) |
| Agent runtime | Omega workflow, crew, checkpoints, declared handoffs | [`omega/shift-workflow.ts`](src/omega/shift-workflow.ts) · [`omega/crew.ts`](src/omega/crew.ts) |
| Hunting | Seeded, isolated test execution and classification; `node:test`, Vitest, Jest and pytest; optional Docker sandbox | [`runner.ts`](src/runner.ts) · [`frameworks.ts`](src/frameworks.ts) · [`sandbox.ts`](src/sandbox.ts) · [`classify.ts`](src/classify.ts) · [`target.ts`](src/target.ts) |
| Repair | Worktree scratch space, headless Tirion in its operating system sandbox, read limits, retries, flake memory | [`fixer.ts`](src/fixer.ts) · [`read-limits.ts`](src/read-limits.ts) · [`omega/tirion.ts`](src/omega/tirion.ts) · [`flake-memory.ts`](src/flake-memory.ts) |
| Verification | Guards for JavaScript, TypeScript and Python, base re-check, replay sized from the failure rate, receipts | [`guards.ts`](src/guards.ts) · [`python-guards.ts`](src/python-guards.ts) · [`evidence.ts`](src/evidence.ts) · [`verifier.ts`](src/verifier.ts) · [`receipt.ts`](src/receipt.ts) |
| Publication | Exactly-once push and PR, SonarQube gate polling | [`publisher.ts`](src/publisher.ts) · [`effects.ts`](src/effects.ts) · [`sonar.ts`](src/sonar.ts) |
| Evidence | Hash-chained ledgers, redaction, reports, offline audit | [`ledger.ts`](src/ledger.ts) · [`security/redact.ts`](src/security/redact.ts) · [`report.ts`](src/report.ts) · [`verify-run.ts`](src/verify-run.ts) |
| After the run | Replay one recorded failure, one file per verified repair, the same failure across nights, all-runs dashboard | [`repro.ts`](src/repro.ts) · [`passport.ts`](src/passport.ts) · [`radar.ts`](src/radar.ts) · [`dashboard.ts`](src/dashboard.ts) |

### The Omega crew

The crew is defined with `@future-agi/omega-core` in [`src/omega/crew.ts`](src/omega/crew.ts). Every handoff is declared up front, and an undeclared handoff throws.

| Agent | Does | Hands off to | Never does |
| --- | --- | --- | --- |
| **Hunter** | Runs unfinished `(test, seed)` attempts and records each outcome | Fixer | Decide verdicts from model output |
| **Fixer** | Hands one intermittent test to headless Tirion in a scratch worktree | Verifier | Publish changes |
| **Verifier** | Guards, base re-check and replay; issues receipts | Reporter, or back to Fixer (up to 3 attempts) | Accept a patch without execution evidence |
| **Publisher** | Pushes the verified SHA, opens a draft PR, polls the SonarQube gate | — | Merge |
| **Reporter** | Writes one recommendation, labelled "not evidence" | — | State counts or outcomes |

### Workflow

```mermaid
sequenceDiagram
    autonumber
    participant Sup as Supervisor
    participant Hun as Hunter
    participant Led as Ledgers
    participant Fix as Fixer
    participant Tir as Tirion
    participant Ver as Verifier
    participant Pub as Publisher
    participant Son as SonarQube

    Sup->>Hun: run / resume (time budget, max seed)
    loop each unfinished (commit, test, seed, order)
        Hun->>Hun: run the test file (node:test, Vitest, Jest or pytest) with a seed and a timeout
        Hun->>Led: append attempt (runKey, outcome) + fsync
    end
    Hun->>Fix: intermittent tests (pass AND fail seen)
    Fix->>Tir: prompt on stdin, scratch worktree, OS sandbox, read limits
    Tir-->>Fix: diff
    Fix->>Ver: candidate
    Ver->>Ver: HEAD fresh? guards pass? base still fails?
    Ver->>Ver: candidate passes failing + 20 or more new runs?
    alt replay OK
        Ver->>Led: receipt (REPLAY_OK, miss probability)
        Ver->>Pub: publish (only with --publish)
        Pub->>Led: effect INTENT, then DONE
        Pub->>Son: poll gate for the candidate SHA
        Son-->>Pub: pass → READY_FOR_REVIEW · fail → NEEDS_REVIEW
    else guard or replay fails
        Ver->>Fix: retry (up to 3 attempts) or NEEDS_REVIEW
    end
    Note over Led: Reporter counts everything from the ledgers → morning report
```

### Fix lifecycle

```mermaid
stateDiagram-v2
    direction LR
    [*] --> PATCHING: intermittent test found
    PATCHING --> PATCHED: Tirion diff
    PATCHED --> GUARD_OK: guards pass
    PATCHED --> REJECTED_BY_GUARD: cheat detected
    GUARD_OK --> REPLAY_OK: failing + fresh seeds pass
    GUARD_OK --> REPLAY_FAILED: still flaky
    GUARD_OK --> NEEDS_REVIEW: clean, but too few runs allowed
    REJECTED_BY_GUARD --> PATCHING: retry
    REPLAY_FAILED --> PATCHING: retry
    REPLAY_OK --> SONAR_PENDING: draft PR opened
    SONAR_PENDING --> READY_FOR_REVIEW: gate passes
    SONAR_PENDING --> SONAR_REPAIR: new issues in the patch
    SONAR_REPAIR --> PATCHING
    PATCHING --> NEEDS_REVIEW: budget exhausted
    REPLAY_OK --> NEEDS_REVIEW: publishing off
    READY_FOR_REVIEW --> [*]: a human merges
    NEEDS_REVIEW --> [*]: a human decides
```

<sub>Simplified. The [architecture guide](docs/architecture.md) has the full state machine (stale HEAD, interruptions, external errors), the ledger data model, verdict and replay rules, crash recovery and the repository layout.</sub>

## Agent benchmark

The same four flaky tests go to Tirion, Codex CLI, OpenCode and Claude Code in three ways: the **agent alone**, with **V1** (the submitted version) and with **V2**. Every combination ran 3 times, 144 runs in all, under [rules written first](benchmarks-v3/RULES.md). Guards and seeded replay, not the agent, decide what counts as verified.

<div align="center">

<img src="docs/img/benchmark-v3.svg" alt="Verified fixes per agent: 12 of 12 for the agent alone, V1 and V2, for all four agents" width="88%">

</div>

| 25 to 26 December 2026 | Agent alone | V1 | V2 |
| --- | :---: | :---: | :---: |
| Tirion | 12/12 | 12/12 | 12/12 |
| Codex CLI | 12/12 | 12/12 | 12/12 |
| OpenCode | 12/12 | 12/12 | 12/12 |
| Claude Code | 12/12 | 12/12 | 12/12 |
| **Total verified** | **48/48** | **48/48** | **48/48** |
| False "fixed" claims | 0 | 0 | 0 |
| Median agent time | 36 s | 30 s | 34 s |

> [!IMPORTANT]
> **No difference shown.** V2 did not beat V1, and neither beat the agent alone. These small tests are now too easy: every agent fixed every one at the first attempt, so guards and replay had nothing to catch.
> [Full results](benchmarks-v3/run-2026-12-26/README.md), including the runs that had to start again.

<details>
<summary><b>Earlier runs: 21 and 25 December, one try each</b></summary>

<br>

| Agent | V1 bare | V1 with FlakeLedger | V2 bare | V2 with FlakeLedger |
| --- | :---: | :---: | :---: | :---: |
| Tirion | 3/3 <sub>(1 cell interrupted)</sub> | 4/4 | 2/4 | 3/4 |
| Codex CLI | 3/4 | 3/4 | 2/4 | 1/4 |
| OpenCode | 2/4 | 3/4 | 3/4 | 4/4 |
| Claude Code | 4/4 | 4/4 | 4/4 | 4/4 |
| **Total verified** | **12/15** | **14/16** | **11/16** | **12/16** |
| False "fixed" claims | 1 | n/a | 0 | n/a |

[V1 run](runs/arena-2026-12-21-r2/README.md), 21 December 2026 ([chart](docs/img/benchmark.svg)). [V2 run](benchmarks-v2/arena-2026-12-25/README.md), 25 December 2026 ([chart](docs/img/benchmark-v2.svg)).

- Neither run shows an accuracy gain from FlakeLedger or from V2: the gap between the arms is one paired cell each time.
- In the V1 run, one bare agent said "fixed" and replay did not confirm it. With FlakeLedger a claim never becomes a fix; only replay can.
- In the 25 December run, agents spent most of their 10 minutes on the full test suite, and Codex declined fixes that this repository's own tests forbid ([details](benchmarks-v2/arena-2026-12-25/README.md#what-went-wrong)).
  Both causes were removed for every arm before the 144 runs, so the two are not a "before and after".

</details>

<details>
<summary><b>Method and disclosures of the earlier runs</b></summary>

<br>

- **Scope:** 4 synthetic flaky tests (clock, random, order, timing) × 4 agents × 2 arms, one run each. Not a general coding benchmark.
- **Base commits:** V1 measured `21270bb` (tag `arena-r2-base`), before flake memory, the stdin prompt and the MCP server. V2 measured `2cb0ee1`.
- **Models:** Tirion `gpt-6.3-astra`, Codex `gpt-6.2-sol`, OpenCode `deepseek-v4.1-flash-free`. Claude Code used `claude-opus-5-5` in V1 and `claude-opus-5-6` in V2.
- **Correction, 25 December 2026:** this page used to say 2 false claims for V1. The harness had counted Codex's "No edits made" as a claim. The raw files are unchanged.
- **Tools:** Claude Code and OpenCode ran without shell or web tools; Codex ran with `workspace-write` and the Windows MXC sandbox; Tirion ran with workspace access. Models are the ones each preflight recorded.
- **V1 ran once:** it is the only valid V1 run. One Tirion bare cell was killed when memory was freed mid-cell; it is recorded `interrupted` and was not retried.
- **Invalid first run:** an earlier run had harness defects. It is [kept as evidence](runs/arena-2026-12-21-harness-invalid/README.md).

[Run README](runs/arena-2026-12-21-r2/README.md) · [summary](runs/arena-2026-12-21-r2/summary.md) · [harness](scripts/arena.ts)

</details>

## Proof from real runs

| Check | Result | Evidence |
| --- | --- | --- |
| Official unattended run | 17 Dec 2026, 08:40 → 15:05 IST (6 h 25 min), 71,098 attempts; verdicts matched the fixture manifest. `verify-run --official` PASS. | [Run log](runs/official-6h-2026-12-17/README.md) |
| Real crash and recovery | The laptop ran low on memory and FlakeLedger's processes were killed from outside at 11:37:43 IST. It was not a FlakeLedger error. `resume` recovered the stale lock and kept 30,352 completed `runKeys`; 0 duplicates. | [Restart timeline](runs/official-6h-2026-12-17/README.md) |
| Tirion on the official run | 3/4 flakes `PATCHED` and `REPLAY_OK`; the order flake ended in `ERROR`, fixed later in #14. | [Fixer outcomes](runs/official-6h-2026-12-17/README.md) |
| Fixer retest (prompt on stdin, #100) | 4/4 flakes `PATCHED` and `REPLAY_OK`, clock included. One run only. | [Retest](runs/fixer-retest-2026-12-22/README.md) |
| Order-flake retest | Order flake fixed on attempt 1; the clock flake got no verified patch in 3 attempts and went to a human. | [Retest](runs/order-retest-2026-12-22/README.md) |
| Live publishing | 3/3 flakes patched and `REPLAY_OK`; SonarQube gate OK; draft PRs [#1](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/1), [#2](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/2), [#3](https://github.com/loktrishal-05/flakeledger-demo-shop/pull/3); 0 duplicate effects; nothing auto-merged. | [Demo run](runs/demo-publish-2026-12-17/README.md) |
| Red team | 14/14 cheating patches blocked; the legitimate fix passed. | [Guard results](runs/redteam.json) |
| Real open-source repo (pino) | 0 flakes reproduced in 3,500 attempts; its tests ignore the seed, so these were plain repeats. | [Pino run](runs/real-pino-2026-12-22/README.md) |
| Bugs the runs exposed | The live demo exposed a [Sonar gate recognition bug (#16)](https://github.com/loktrishal-05/flakeledger/pull/16); the official run led to [no-change retries (#14)](https://github.com/loktrishal-05/flakeledger/pull/14) and [clock-step tolerance (#19)](https://github.com/loktrishal-05/flakeledger/pull/19); a flaky test in our own suite exposed a [run-lock bug under PID reuse (#21)](https://github.com/loktrishal-05/flakeledger/pull/21). | [Pull requests](https://github.com/loktrishal-05/flakeledger/pulls?q=is%3Apr+is%3Amerged) |
| Acceptance on `main` | 10 PASS, 1 FAIL, 3 MANUAL. The FAIL is the demo-video-link check: that report was made before the video was linked above. | [Report](runs/acceptance-main-1df215a.md) |

<details>
<summary><b>Sample morning report from the official run</b></summary>

<br>

Read the [short version with the dashboard](docs/morning-report.md), or download the [offline HTML](runs/official-6h-2026-12-17/morning-report.html). The first lines are the honest lead; everything after is counted from the ledger:

```text
# Morning report

- Fixed: 3 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 28037 failed attempt(s) and 4 error(s); 5 test(s) still intermittent
  or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 3 test(s) awaiting review; 0 draft PR(s) to review and merge
  (nothing is auto-merged).

Attempts run: 71098 (pass: 43057, fail: 28037, error: 4)
Verdicts: not_reproduced: 2, intermittent: 4, consistently_failing: 1
Recovery: resumed at 2026-12-17T06:10:26.790Z (gap since previous event: 163599 ms)
Duplicate effects: 0
Counts reconcile with a fresh recount of the ledger.
```

</details>

## Usage

| Command | Purpose |
| --- | --- |
| `flakeledger run --run-dir <dir> --minutes N` | Start a shift: hunt, fix, verify and optionally publish |
| `flakeledger resume --run-dir <dir>` | Continue after a stop or crash without repeating durable work |
| `flakeledger report --run-dir <dir>` | Rebuild the morning report from the ledgers |
| `flakeledger verify-run --run-dir <dir> [--official] [--online]` | Audit chains, completions, report, timing, redaction and PR heads |
| `flakeledger supervise --run-dir <dir> --minutes N [--detach]` | Keep one shift alive: restart after a crash or hang until the deadline (V2) |
| `flakeledger repro --run-dir <dir> [--out file]` | Replay one recorded failure and write a bundle (V2) |
| `flakeledger radar [runs-dir ...]` | Link the same failure across runs (V2) |
| `flakeledger dashboard <runs-dir> --out <file>` | Put every run and verified repair in a folder on one offline page (V2) |
| `flakeledger passport --run-dir <dir>` | Export one checkable file per verified repair (V2), such as [these](runs-v2/passports) |
| `flakeledger watch <dir>` | Read-only live view of a running shift |
| `flakeledger redteam [--out file]` | Run cheating patches against the guards |
| `flakeledger mcp serve [--repo <dir>]` | Serve FlakeLedger tools to MCP clients |
| `flakeledger doctor` | Check Node, Git, Tirion, Omega, disk, memory, redaction and SonarQube |

Useful options: `--no-fix` (Hunter only), `--publish` (draft PRs; off by default), `--max-seed N`, `--max-tirion-calls N`, `--memory-dir <dir>`. Run `flakeledger --help` for everything.

<details>
<summary><b>Hunt, fix and verify on the bundled fixture</b></summary>

<br>

Hunting needs no model account:

```sh
flakeledger run --run-dir runs/hunt --minutes 50 --max-seed 20 --no-fix
flakeledger report --run-dir runs/hunt
flakeledger verify-run --run-dir runs/hunt
flakeledger redteam --out runs/hunt/redteam.json
```

To fix, sign in to Tirion, put `tirion` on `PATH` (or set `FLAKELEDGER_TIRION`), configure your Git identity and resolve any `doctor` failures and its Tirion warning:

```sh
flakeledger run --run-dir runs/repair --minutes 50 --max-seed 20 --no-publish
flakeledger watch runs/repair        # in a second terminal
```

Receipts land in `runs/repair/receipts/`. To publish, use a writable `origin`, authenticated Git and GitHub CLI, and pass `--publish` explicitly.

</details>

<details>
<summary><b>Use it on your project</b></summary>

<br>

### Use it on your project

In a trusted Git checkout, commit a `flakeledger.json` next to your Node project and install its dependencies. Each test ID is a repo-relative `.test.ts`, `.test.js` or `.test.mjs` file:

```json
{
  "tests": ["test/cart.test.ts"],
  "allowedEdit": "test-and-imports"
}
```

```sh
flakeledger run --repo ../shop --run-dir runs/shop --minutes 5 --max-seed 20 --no-fix
flakeledger verify-run --repo ../shop --run-dir runs/shop
```

Hunter supplies `FLAKE_SEED`; tests that ignore it simply repeat. Optionally add `expected` verdicts and a `sonarProjectKey` for gate checks. Fixes may edit only the test and its direct local imports, subject to the guards. Ignore `.flakeledger/` in the target. Try the [demo shop](examples/demo-shop/).

</details>

<details>
<summary><b>Run it overnight</b></summary>

<br>

Keep the machine plugged in and awake, run `doctor`, then start **one** supervisor:

```powershell
.\scripts\overnight.ps1 -RunId night          # Windows
```

```sh
sh scripts/overnight.sh night                  # macOS / Linux
```

- **Stop:** create `runs/night/STOP`; the current step drains and the report is written.
- **Publish:** add `-Publish` or `--publish`. **Cap seeds:** `-MaxSeed 20` or `--max-seed 20`.
- **Schedule:** [Windows Task Scheduler](scripts/schedule-windows.ps1), [cron](scripts/schedule-cron.txt) or the [Omega nightly scheduler](scripts/omega-nightly.ts) (`node scripts/omega-nightly.ts --print-timer`).
- **Audit:** `flakeledger verify-run --run-dir runs/night --official`.

</details>

## Quality and security

| Metric (SonarQube Cloud, `main`) | Value |
| --- | --- |
| Quality gate | **Passed** ([project](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)) |
| Coverage | 96.0% overall, 97.7% of lines (26 December 2026) |
| Bugs · vulnerabilities · code smells | 0 · 0 · 0 open |
| Issues found and fixed | 35 of 35 since the project started ([history](https://sonarcloud.io/project/issues?id=loktrishal-05_flakeledger&issueStatuses=FIXED)) |
| Duplication | 0.0% of 19,385 lines |
| Tests | 1,018 `node:test` tests in 97 files; CI on Ubuntu, Windows and macOS, CodeQL, pinned actions |

- **The gate cannot be weakened by an agent:** guards reject edits to Sonar configuration, CI and other protected paths.
- **Draft PRs start `UNVERIFIED`.** Only a passing gate for the candidate SHA makes one `READY_FOR_REVIEW`. **No auto-merge: a human reviews and merges.**
- **Unknown workspaces start in inspection-only mode.** See the [threat model](docs/threat-model.md), [workspace security](docs/security.md) and [CI security](docs/ci-security.md).

## Tools used

- **Tirion**: the primary build agent ([handoff prompt](TIRION_HANDOFF.md), 67 logged sessions in the [dev-log](dev-log/), [example record](dev-log/T08.json)) and the Fixer's headless worker at runtime ([candidate diffs](dev-log/e2e-fixer-2026-12-17.md#candidate-patches)).
- **Future AGI Omega**: `@future-agi/omega-core` runs the Hunter, Fixer, Verifier and Reporter (roles, handoffs, checkpoints); `@future-agi/omega-memory` backs flake memory; the [Omega nightly scheduler](scripts/omega-nightly.ts) uses Omega's due-state API.
- **SonarQube Cloud**: quality gate and coverage; a [SonarQube MCP guide](docs/sonarqube-mcp.md) for Tirion (documented, not configured by default).
- **Other AI coding tools used alongside Tirion** (not part of the product): **Claude Code** for planning and build orchestration; **OpenAI Codex CLI** for code review, research and implementation of several modules and fixes, under orchestrator review; **OpenCode** for review and [design research](docs/research/); **Antigravity (`agy`)** for API research.
- Live model runs used one small hosted model. The recorded runs are in [`runs/`](runs/).

## Claims and non-claims

| Claim | Basis |
| --- | --- |
| Fixes are verified, not asserted | Replay on failing and fresh seeds in a clean worktree; the receipt records passes, misses and miss probability |
| Cheating patches are rejected | Red team: 14/14 blocked; the legitimate fix passed |
| A crash does not repeat finished work | Real kill in the official run; every completed `runKey` kept, 0 duplicates |
| The six-hour run is auditable | `verify-run --official` PASS |
| Replay catches false "fixed" claims | Agent Arena: 1 bare claim not confirmed by replay in the V1 run |

| Non-claim | Why |
| --- | --- |
| Few real-world flakes fixed | V1 fixed only the bundled synthetic fixture, and its pino run reproduced 0 flakes. V2 repaired [five, in node-cron, es-toolkit, faker and remeda](docs/v2/README.md#live-repairs-by-tirion). In a [test on 30 projects nobody picked by hand](benchmarks-v3/real-world/README.md), 3 flakes appeared and 1 was repaired |
| Not a general benchmark of coding agents | The Arena is 4 synthetic flaky tests × 4 agents. In the latest run every agent repaired every one, with and without FlakeLedger, so it shows no difference |
| Not a claim about model quality | The V1 live runs used one small hosted model; the V2 repairs used one model, `gpt-6.3-astra` |
| The interactive agent's Tirion provider is untested live | Tirion ran live on the Fixer path only |

## Known limits

- The test suite passes on Windows, Ubuntu and macOS, but a full repair with Tirion has only been run on Windows. See [Windows setup and troubleshooting](docs/windows.md).
- The SonarQube repair loop is implemented and tested with fakes, not yet triggered by a live PR.
- Replay samples seeds; it cannot prove correctness or rule out another failure. Each receipt lists what was not verified.
- **Hunted and replayed tests run with your user permissions** unless you use `--sandbox docker`. Tirion's commands run in its operating system sandbox, which still allows some reads ([limits](docs/v2/README.md#limits)). Use a trusted checkout.
- A hard kill can leave a worker running; check for surviving processes before restarting. A crash before the manifest is written requires a fresh run.
- Hash chains help detect edits, not prove authorship. An offline audit cannot confirm remote PR state.

<details>
<summary><b>What's new since the official run</b></summary>

<br>

| Change | Pull request |
| --- | --- |
| 144-run benchmark, test on 30 real projects, read limits for Tirion, six fixes | [#114](https://github.com/loktrishal-05/flakeledger/pull/114) |
| V2: Vitest, Jest and pytest, Docker sandbox, supervisor, `repro`, `radar`, passports, GitHub Action ([guide](docs/v2/README.md)) | [#113](https://github.com/loktrishal-05/flakeledger/pull/113) |
| Per-step budget for the end-to-end test on loaded machines | [#107](https://github.com/loktrishal-05/flakeledger/pull/107) |
| README rework and [architecture guide](docs/architecture.md) | [#106](https://github.com/loktrishal-05/flakeledger/pull/106) |
| Built-in MCP server: `flakeledger mcp serve` | [#105](https://github.com/loktrishal-05/flakeledger/pull/105) |
| Relicensed under Apache License 2.0 | [#104](https://github.com/loktrishal-05/flakeledger/pull/104) |
| Demo kit (`scripts/demo.*`, recording script) and the demo-video acceptance check | [#102](https://github.com/loktrishal-05/flakeledger/pull/102) |
| Fixer sends Tirion its prompt on stdin; retest fixed 4/4 | [#100](https://github.com/loktrishal-05/flakeledger/pull/100), [#101](https://github.com/loktrishal-05/flakeledger/pull/101) |
| Order-flake retest and a Hunter run on pino | [#99](https://github.com/loktrishal-05/flakeledger/pull/99), [#98](https://github.com/loktrishal-05/flakeledger/pull/98) |
| Opt-in flake memory and Windows cleanup hardening | [#97](https://github.com/loktrishal-05/flakeledger/pull/97) |
| Agent Arena benchmark | [#96](https://github.com/loktrishal-05/flakeledger/pull/96) |
| Omega nightly scheduler and SonarQube MCP guide | [#94](https://github.com/loktrishal-05/flakeledger/pull/94) |
| Offline morning dashboard and Tirion secret scan | [#93](https://github.com/loktrishal-05/flakeledger/pull/93) |

</details>

## Contributing, security and license

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE).

<div align="center">
<br>
<sub>Built for the WeMakeDevs Night Shift 2026 with Tirion, Future AGI Omega and SonarQube Cloud.</sub>
</div>
