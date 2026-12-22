<div align="center">

# FlakeLedger

[![CI](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml/badge.svg)](https://github.com/loktrishal-05/flakeledger/actions/workflows/ci.yml)
[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=alert_status)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=coverage)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=bugs)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=loktrishal-05_flakeledger&metric=vulnerabilities)](https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.18-339933)](package.json)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

</div>

FlakeLedger hunts intermittent tests overnight, asks Tirion for fixes, and records each step in an append-only ledger, marking a draft PR ready for review only after guards, seeded replay and the SonarQube gate pass.

- [**Official run: 6 h 25 min, 71,098 attempts.**](runs/official-6h-2026-12-17/README.md) `verify-run --official` passed.
- [**Real crash and resume: 0 duplicate attempts.**](runs/official-6h-2026-12-17/README.md#what-happened-during-the-run-nothing-hidden) Recovery kept 30,352 completed `runKeys`.
- [**Red team: 14 of 14 cheating patches blocked.**](runs/redteam.json) The legitimate fix passed.

[![Morning dashboard from the official 6-hour run](docs/img/morning-dashboard.png)](runs/official-6h-2026-12-17/morning-report.html)

**Demo video:** add the unlisted YouTube link here (under 3 minutes; shows Tirion, the Omega agents, and the real restart). [Recording script](docs/demo-script.md)

## 60-second tour

**Models propose; code and execution decide.** This is a walkthrough, not a one-minute run. See [Install and run](#install-and-run) for prerequisites. Replay and gating are automatic stages, not separate commands.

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
2. [Results at a glance](#results-at-a-glance)
3. [What a night looks like](#what-a-night-looks-like)
4. [System architecture](#system-architecture)
5. [Agent roles and handoffs](#agent-roles-and-handoffs)
6. [End-to-end workflow](#end-to-end-workflow)
7. [Fix lifecycle state machine](#fix-lifecycle-state-machine)
8. [Data model: the ledgers](#data-model-the-ledgers)
9. [Verdicts and verification](#verdicts-and-verification)
10. [Crash recovery design](#crash-recovery-design)
11. [SonarQube integration](#sonarqube-integration)
12. [Safety and anti-cheat](#safety-and-anti-cheat)
13. [Quality engineering](#quality-engineering)
14. [Repository layout](#repository-layout)
15. [Install and run](#install-and-run)
16. [Pull the plug](#pull-the-plug)
17. [Sample morning report](#sample-morning-report)
18. [Tools used](#tools-used)
19. [Agent Arena](#agent-arena)
20. [Claims and non-claims](#claims-and-non-claims)
21. [Known limits](#known-limits)
22. [License](#license)
23. [Built-in agent](#built-in-agent)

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

## What a night looks like

| Time | What happens |
| --- | --- |
| 23:00 | Hunter runs seeds and test orders, recording every attempt in the ledger. |
| 01:00 | A flake reproduces. Fixer hands the test to Tirion in a Git worktree. |
| 01:20 | Guards pass, Verifier replays failing and fresh seeds, a receipt is written, and the Publisher opens a draft PR and waits on the SonarQube gate. |
| 03:12 | The process tree dies. In the official run this was memory pressure at 11:37:43 IST. |
| 03:13 | `resume` recovers the stale lock. 30,352 completed `runKeys` are kept and no work is repeated. |
| 07:00 | The morning report lists verdicts, what failed, what awaits a human, and links to receipts. |

## System architecture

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

## Agent roles and handoffs

The crew is defined with `@future-agi/omega-core` in [`src/omega/crew.ts`](src/omega/crew.ts). Each handoff is declared up front; an undeclared handoff throws, and workflow-step handoffs are recorded once per workflow slice; repair retries also record handoffs in `events.jsonl`.

| Role | Does | May hand off to | Never does |
| --- | --- | --- | --- |
| **Hunter** | Runs unfinished `(test, seed)` attempts and records each outcome | Fixer | Decide verdicts from model output |
| **Fixer** | Hands one intermittent test to headless Tirion in a scratch worktree; bounded to the test file and its direct local imports | Verifier | Publish changes |
| **Verifier** | Guards, base re-check, replay; issues receipts | Reporter, or back to Fixer after retryable, non-repeated rejection on attempts 1 and 2 of 3 | Accept a patch without execution evidence |
| **Publisher** (deterministic code within the Verifier step) | Pushes the verified candidate SHA and opens a draft PR under the intent ledger; polls the SonarQube gate | — | Merge |
| **Reporter** | Writes one model-written recommendation, which the report labels as not evidence | — | State counts or outcomes |

The Omega workflow runs six steps: `attempts → classify → fixer → verifier → reporter → report`. Omega checkpoints after each step, and FlakeLedger mirrors every checkpoint into the hash-chained event ledger before writing the checkpoint file, so a resume always starts from a verified state.

## End-to-end workflow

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
    participant GH as GitHub
    participant Son as SonarQube

    Sup->>Hun: run / resume (time budget, max seed)
    loop each unfinished (commit, test, seed, order)
        Hun->>Hun: node --test with FLAKE_SEED, timeout
        Hun->>Led: append attempt (runKey, outcome) + fsync
    end
    Hun->>Fix: handoff: intermittent tests (pass AND fail seen)
    Fix->>Tir: prompt in scratch worktree (restricted env)
    Tir-->>Fix: diff
    Fix->>Led: fix_finished (diffHash, attempt)
    Fix->>Ver: handoff: candidate
    Ver->>Ver: check HEAD freshness, then guards on diff
    Ver->>Ver: base commit still fails on failing seeds?
    Ver->>Ver: candidate passes failing + 20 fresh seeds?
    alt replay OK
        Ver->>Led: receipt (REPLAY_OK, missProbability)
        Ver->>Pub: publish (only with --publish)
        Pub->>Led: effect INTENT (push)
        Pub->>GH: push candidate SHA to fix/<task>
        Pub->>Led: effect DONE
        Pub->>GH: gh pr create --draft
        Pub->>Son: poll gate for candidate (SONAR_PENDING)
        Son-->>Pub: pass → READY_FOR_REVIEW / fail → NEEDS_REVIEW
    else guard or replay fails
        Ver->>Fix: retry eligible non-repeated failures (up to 3 attempts) or NEEDS_REVIEW
    end
    Ver->>Led: verification_finished
    Note over Led: Reporter counts everything from the ledgers → morning-report.md
```

## Fix lifecycle state machine

<details>
<summary>Full state diagram, retries and interruptions</summary>

These are the states recorded in `events.jsonl`. Publication side effects are tracked separately in `effects.jsonl` (`INTENT → DONE | RECONCILED`).

```mermaid
stateDiagram-v2
    [*] --> PATCHING: Hunter finds an intermittent test
    PATCHING --> PATCHED: usable diff passes initial guards
    PATCHING --> REJECTED_BY_GUARD: retryable initial guard rejection
    PATCHING --> NEEDS_REVIEW: retry budget exhausted or repeated guard rejection
    PATCHING --> INTERRUPTED: stop or interruption
    INTERRUPTED --> PATCHING: attempts remain
    PATCHING --> RETRY: no edit / timeout (attempt < 3)
    PATCHING --> ERROR: no usable result
    PATCHED --> REJECTED_BY_GUARD: guard rule hit
    PATCHED --> STALE: HEAD moved
    PATCHED --> ERROR: verification error
    PATCHED --> NEEDS_REVIEW: missing candidate or terminal guard rejection
    PATCHED --> GUARD_OK
    GUARD_OK --> STALE: HEAD moved or base no longer fails
    GUARD_OK --> ERROR: execution error
    GUARD_OK --> VERIFY_INTERRUPTED: time budget exhausted
    VERIFY_INTERRUPTED --> REPLAY_OK: resumed verification passes
    GUARD_OK --> NEEDS_REVIEW: terminal replay failure
    GUARD_OK --> REPLAY_FAILED: retryable replay failure
    GUARD_OK --> REPLAY_OK: failing + fresh seeds all pass
    REJECTED_BY_GUARD --> PATCHING
    REPLAY_FAILED --> PATCHING
    RETRY --> PATCHING
    REPLAY_OK --> NEEDS_REVIEW: publishing off
    REPLAY_OK --> STALE: HEAD moved before publication
    REPLAY_OK --> SONAR_PENDING: draft PR open with gate configured
    REPLAY_OK --> WAITING_EXTERNAL: push / PR failed, retried on resume
    SONAR_PENDING --> READY_FOR_REVIEW: gate passes for candidate
    SONAR_PENDING --> SONAR_REPAIR: gate fails, new issues in patched files
    SONAR_REPAIR --> PATCHING: issues handed back to Tirion
    SONAR_PENDING --> NEEDS_REVIEW: gate fails or PR head mismatch
    SONAR_PENDING --> WAITING_EXTERNAL: publication error
    SONAR_PENDING --> SONAR_PENDING: gate unknown on resume
    READY_FOR_REVIEW --> [*]
    NEEDS_REVIEW --> [*]
```

Interrupted work is recorded as `INTERRUPTED` or `VERIFY_INTERRUPTED` and picked up on resume from the last durable state.

</details>

## Data model: the ledgers

<details>
<summary>Ledger files, records and identifiers</summary>

The four ledger files below are JSONL. Each record carries `seq`, `prevHash` and `hash = sha256(prevHash + canonicalJson(record without hash))`, starting from a 64-zero genesis hash. Writes are appended and `fsync`ed. On recovery, a torn last line (half-written JSON) is truncated, never silently parsed.

| File | One record per | Idempotency key |
| --- | --- | --- |
| `attempts.jsonl` | Test execution: `testId, commit, seed, order, startedAt, endedAt, outcome, outputTail` | `runKey = sha256(JSON.stringify([commit, testId, seed, order]))` |
| `events.jsonl` | Workflow event: handoffs, fixes, verification, publication, heartbeats, Omega checkpoints, recovery | Event `seq` (slice id on workflow handoffs) |
| `effects.jsonl` | External side effect phase: `INTENT`, `DONE`, `RECONCILED` | `effectKey = sha256(JSON.stringify([taskId, kind, candidateSha]))` |
| `receipts.jsonl` + `receipts/*.md` | Verified candidate: seeds, guards, replay, diff hash, Tirion metadata, `notVerified`, revert command | `receiptId = sha256(JSON.stringify([runId, taskId, candidateSha, failingSeeds, freshSeeds]))` |
| `omega-checkpoint.json` | Latest Omega workflow checkpoint (a cache; the authoritative copy is in `events.jsonl`) | Checkpoint id |
| `manifest.json` | Run identity: run ID, commit, dirty flag, configuration and hash, runtime/platform, expected verdict snapshot, timestamps and optional target/origin/Sonar metadata | — |
| `morning-report.md` | Human summary, recomputed from the ledgers and checked by `verify-run` | — |

`verify-run` re-reads every chain, matches each durable attempt to its completion event, recounts the report byte for byte, checks timing (maximum work gap, the six-hour span for `--official`) and scans for unredacted secrets and home paths. With `--online` it also checks PR heads on GitHub.

</details>

## Verdicts and verification

**Classification** ([`classify.ts`](src/classify.ts)) is a pure function over attempts on one commit. Errors (timeouts, crashes, missing results) are counted but never count as failures.

| Seen on the same commit | Verdict |
| --- | --- |
| At least one pass **and** at least one fail | `intermittent`: eligible for repair |
| Fails and no passes (errors may also occur) | `consistently_failing`: a real bug, not a flake |
| Passes and no fails (errors may also occur) | `not_reproduced` |
| Only errors | `error` |

**Verification** ([`verifier.ts`](src/verifier.ts)) of a candidate runs in this order:

1. **Freshness.** The repository `HEAD` must still equal the task's base commit, or the result is `STALE`.
2. **Guards.** The diff is checked against the pristine base files in a detached worktree (see [Safety](#safety-and-anti-cheat)).
3. **Base re-check.** Every originally failing seed must still fail on the base commit. This proves the failure is reproducible and not a ghost.
4. **Replay.** The candidate commit is checked out in a clean worktree and must pass every originally failing seed plus `freshCount` (default 20) seeds the Hunter never used.
5. **Receipt.** With observed failure rate `p = fail / (pass + fail)`, the receipt records `missProbability = (1 − p)^freshCount`: the chance that the fresh seeds would all have passed even if the flake were still present.

The receipt also lists what was **not** verified (the SonarQube gate until it reports, and tests outside the replay set) and a one-line `git revert` command.

## Crash recovery design

Recovery is a first-class path, tested by chaos hooks (`--chaos-kill-at attempt-appended | attempt-done | omega-checkpoint | fix-started | push-intent | pr-intent`) and by a real crash in the official run.

| Failure | How FlakeLedger recovers |
| --- | --- |
| Process killed mid-attempt | The attempt has no durable record, so it runs again with the same `runKey` inputs. Completed `runKeys` are skipped. |
| Killed after append, before the completion event | `resume` repairs the missing completion event from the durable attempt. |
| Half-written last JSONL line | The tail is truncated to the last valid record, and dropped attempt or event tails are reported in the recovery event. |
| Killed between Omega checkpoint and file write | The checkpoint is restored from `events.jsonl`, the authoritative copy, and candidates not backed by a valid fix record are dropped. |
| Killed after a push or PR intent | On resume the Publisher checks the remote branch or PR head for the exact candidate SHA and records `RECONCILED` if found; otherwise it retries the missing effect. A mismatched head is an error, not an overwrite. |
| Stale run lock | The lock stores pid, host, token and a refresh time. A same-host dead owner or a refresh older than three refresh intervals can be recovered, even if the PID is live; foreign-host locks are rejected. |
| Budget on restart | Tirion call reservations survive crashes. `resume` can lower the cap but never raise it. |

The [pull-the-plug scripts](#pull-the-plug) reproduce this on demand, and [`scripts/check-recovery.ts`](scripts/check-recovery.ts) asserts both hash chains are intact with zero duplicate `runKeys`.

## SonarQube integration

Project: <https://sonarcloud.io/project/overview?id=loktrishal-05_flakeledger>.

- Gate **`OK`** on `main` with the Sonar way quality gate.
- 96.2% line coverage on `src/`, 15,316 lines analysed, 0 bugs, 0 vulnerabilities, 0 code smells, 0.0% duplication.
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

## Quality engineering

<details>
<summary>Engineering practices and checks</summary>

| Practice | Detail |
| --- | --- |
| Language and runtime | TypeScript run natively by Node.js 22.18+ type stripping: no build step, no transpiler, erasable syntax only |
| Dependencies | Two runtime dependencies (`@future-agi/omega-core` and `@future-agi/omega-memory`), two dev dependencies, all pinned to exact versions |
| Tests | 79 test files and 846 tests with `node:test` and `node:assert/strict`; no test framework |
| Coverage | 96.8% lines and 92.6% branches locally (`npm run coverage`); 96.2% reported by SonarQube |
| CI | Typecheck and tests on Ubuntu and Windows, coverage on Ubuntu ([`ci.yml`](.github/workflows/ci.yml)); SonarQube analysis; CodeQL; dependency review |
| Supply chain | Every workflow declares permissions and pins every action to a commit SHA, enforced by a [test](test/workflow-security.test.ts) |
| Acceptance | [`npm run acceptance`](scripts/acceptance.ts) checks fixture verdicts, determinism, field completeness, kill/restart, torn tails and the gate end to end against [ACCEPTANCE.md](ACCEPTANCE.md) |
| Red team | `flakeledger redteam` replays deliberately cheating diffs against the guards ([results](runs/redteam.json)) |

</details>

## Repository layout

<details>
<summary>Directory guide</summary>

```text
bin/flakeledger.ts        CLI entry point
src/
  shift.ts, budget.ts, run-lock.ts      shift orchestration, budgets, locking
  omega/                                Omega crew, workflow, fix and verify batches, Tirion worker
  runner.ts, classify.ts, target.ts     seeded test execution and verdicts
  fixer.ts, guards.ts, verifier.ts      repair, anti-cheat, replay
  receipt.ts, publisher.ts, effects.ts  receipts and exactly-once publication
  sonar.ts                              quality gate polling
  ledger.ts, report.ts, verify-run.ts   hash-chained evidence, report, offline audit
  security/                             redaction, secret scanning, command and env policy
  agent/, tui/, session/, config/       built-in interactive coding agent and terminal UI
  learning/                             local failure memory for the agent
fixture/                  bundled flaky and stable tests with an expected-verdict manifest
examples/                 demo shop, custom agents, commands and MCP examples
scripts/                  overnight supervisors, recovery demo, acceptance, scheduling
runs/                     recorded evidence: the official 6-hour run, live publishing demo, acceptance
docs/                     user guides, security notes, research
test/                     node:test suites
```

</details>

## Install and run

Install Node.js 22.18 or newer and Git. TypeScript runs directly without a build step. From the FlakeLedger checkout:

```sh
npm ci
npm test
node bin/flakeledger.ts doctor
```

Run `npm run acceptance` to check the [acceptance checklist](ACCEPTANCE.md). Review any `MANUAL` items separately.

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

Run `node bin/flakeledger.ts --help` for every option.

</details>

## Pull the plug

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

## Sample morning report

<details>
<summary>Official run: fixes, failures and work for a human</summary>

Download the [official six-hour dashboard](runs/official-6h-2026-12-17/morning-report.html) and open it offline to review the timeline, per-test results and Tirion usage.

The first lines are the honest lead; everything after is counted from the ledger. In the official run:

```text
# Morning report

- Fixed: 3 test(s) verified by replay; 0 draft PR(s) opened.
- Failed: 28037 failed attempt(s) and 4 error(s); 5 test(s) still intermittent or consistently failing; 1 fixer run(s) without a verified patch.
- Needs a human: 3 test(s) awaiting review; 0 draft PR(s) to review and merge (nothing is auto-merged).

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

## Agent Arena

`npm run arena` runs one flaky test through two arms per agent: **bare** (the agent alone, in its own sandbox) and **FlakeLedger** (the same agent behind the Fixer's guards, replay and retries). Replay judges both arms. Before any cell runs, a preflight proves that each agent can edit a file.

| Agent | Bare verified | False "fixed" claims (bare) | FlakeLedger verified |
|---|---:|---:|---:|
| Tirion | 3/3 (1 cell interrupted) | 0 | 4/4 |
| Codex (`gpt-6.2-sol`) | 3/4 | 1 | 3/4 |
| OpenCode (`deepseek-v4.1-flash-free`) | 2/4 | 1 | 3/4 |
| Claude Code (`claude-opus-5-5`) | 4/4 | 0 | 4/4 |

**4 synthetic flaky tests x 4 agents x 2 arms, one run each; not a general coding benchmark.** The arms differ by one paired cell (12/15 vs 13/15). The firm result is narrower: two bare self-reports said "fixed" when replay showed they were not.

- **Base commit:** the run measured `21270bb` (tag `arena-r2-base`). Features merged after it are not part of this measurement.
- **Run once:** it is the only valid run and will not be rerun.
- **Interrupted cell:** one cell was killed when memory was freed mid-cell. It is recorded `interrupted` and was not retried.
- **Invalid first run:** an earlier run had harness defects. It is [kept as evidence](runs/arena-2026-12-21-harness-invalid/README.md).

Full details: [run README](runs/arena-2026-12-21-r2/README.md) · [summary](runs/arena-2026-12-21-r2/summary.md).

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
| Not a general benchmark of coding agents | The [Agent Arena](#agent-arena) is 4 synthetic flaky tests x 4 agents x 2 arms, one run each. It measured base commit `21270bb`; later features are not measured. |
| One small hosted model was used for live runs | This is not a claim about model quality. |
| Tirion was run live on the Fixer path only | The interactive agent's Tirion provider is untested live. |

## Known limits

- Tested on Windows 11 and Ubuntu (CI); macOS untested. See [Windows setup and troubleshooting](docs/windows.md) for memory, cleanup and short paths.
- SonarQube repair loop: implemented and tested with fakes; not yet triggered by a live PR.
- The [sample receipt's `notVerified`](dev-log/e2e-pipeline-2026-12-17.md#example-receipt-order-flake) lists “SonarQube Cloud gate” and “Tests outside the replay set”. Replay samples the bundled fixture; it cannot prove correctness or rule out another failure.
- A Git worktree is **not an OS sandbox**. Tirion and replayed code run with local user permissions. Environment filtering does not prevent filesystem access. Use a trusted checkout and review artifacts before sharing.
- The worker's lifetime is not tied to the parent's. A hard kill can leave a worker running; check for surviving processes before restarting. Omega's upstream Windows support is partial. A crash before manifest creation requires a fresh run.
- Hash chains help detect edits, not prove authorship. An offline audit cannot confirm remote PR state.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).

## Also included (not required for the night shift)

### Built-in agent

See [why the repo is bigger than the night shift](docs/scope.md).

<details>
<summary>Daytime console, commands and guides</summary>

- The daytime console works over the same repository and ledger, and ships `/test-flaky`.
- It supports repository exploration, editing, test execution, MCP servers and recorded sessions using Omega's model runtime.
- Run `flakeledger` for the full-screen UI or `flakeledger exec "…"` for one prompt; `flakeledger models` lists model references and `flakeledger watch runs/night` opens a read-only live desk.
- See the [terminal UI guide](docs/tui.md), [MCP integrations](docs/integrations.md), [end-of-turn review](docs/review.md), [shell completion](docs/completion.md) and [themes and sessions](docs/tui.md).

</details>
