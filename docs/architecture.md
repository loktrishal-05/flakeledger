# FlakeLedger architecture

Deep dive behind the [README](../README.md): workflow, fix lifecycle, ledgers, verdicts, crash recovery, engineering practices and repository layout. See also the [design decisions](design-decisions.md) and the [threat model](threat-model.md).

<img src="img/architecture.svg" alt="FlakeLedger architecture" width="100%">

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
        Hun->>Hun: run the test file (node:test, Vitest, Jest or pytest) with a seed and a timeout
        Hun->>Led: append attempt (runKey, outcome) + fsync
    end
    Hun->>Fix: handoff: intermittent tests (pass AND fail seen)
    Fix->>Tir: prompt in scratch worktree (restricted env, OS sandbox, read limits)
    Tir-->>Fix: diff
    Fix->>Led: fix_finished (diffHash, attempt)
    Fix->>Ver: handoff: candidate
    Ver->>Ver: check HEAD freshness, then guards on diff
    Ver->>Ver: base commit still fails on failing seeds?
    Ver->>Ver: candidate passes failing + 20 or more new runs?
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
    GUARD_OK --> NEEDS_REVIEW: terminal replay failure, or too few clean runs for the claim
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

## Data model: the ledgers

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

## Verdicts and verification

**Classification** ([`classify.ts`](../src/classify.ts)) is a pure function over attempts on one commit. Errors (timeouts, crashes, missing results) are counted but never count as failures.

| Seen on the same commit | Verdict |
| --- | --- |
| At least one pass **and** at least one fail | `intermittent`: eligible for repair |
| Fails and no passes (errors may also occur) | `consistently_failing`: a real bug, not a flake |
| Passes and no fails (errors may also occur) | `not_reproduced` |
| Only errors | `error` |

**Verification** ([`verifier.ts`](../src/verifier.ts)) of a candidate runs in this order:

1. **Freshness.** The repository `HEAD` must still equal the task's base commit, or the result is `STALE`.
2. **Guards.** The diff is checked against the pristine base files in a detached worktree (see [Safety](../README.md#quality-and-security)).
3. **Base re-check.** Every originally failing seed must still fail on the base commit. This proves the failure is reproducible and not a ghost. If the test ignores its seed, the base is run again until it fails once more.
4. **Replay.** The candidate commit is checked out in a clean worktree and must pass every originally failing seed plus `freshCount` new runs the Hunter never made: 20 by default, and more when the test ignores its seed or a confidence target is set ([`evidence.ts`](../src/evidence.ts)). Clean runs that are too few for the claim get the verdict `INSUFFICIENT_EVIDENCE`, and a person decides.
5. **Receipt.** With observed failure rate `p = fail / (pass + fail)`, the receipt records `missProbability = (1 − p)^freshCount`: the chance that the fresh seeds would all have passed even if the flake were still present.

The receipt also lists what was **not** verified (the SonarQube gate until it reports, and tests outside the replay set) and a one-line `git revert` command.

## Test frameworks and isolation

| Part | How it works |
| --- | --- |
| Frameworks | [`frameworks.ts`](../src/frameworks.ts) builds the command and reads the report for Vitest, Jest and pytest. Their own retries are switched off, so a retry cannot hide a flake |
| Seeds | `node:test` files receive `FLAKE_SEED`. A test that ignores it is repeated, and the report says so |
| Tests | Run on the host by default. `--sandbox docker` runs them without network, root or write access to the source ([`sandbox.ts`](../src/sandbox.ts)) |
| Tirion's writes and network | Its operating system sandbox is required: no writes outside the worktree and no network |
| Tirion's reads | [`read-limits.ts`](../src/read-limits.ts) adds the rest of your home folder to the sandbox's blocked paths, in a temporary copy of Tirion's settings. On Windows the list is cut to what the system accepts, and the ledger records how many paths were left out |
| Check | [`check-confinement.ts`](../scripts/check-confinement.ts) tries to escape, on Windows, Linux and macOS |

What this does not cover is listed under [limits](v2/README.md#limits).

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

The [pull-the-plug scripts](../README.md#pull-the-plug) reproduce this on demand, and [`scripts/check-recovery.ts`](../scripts/check-recovery.ts) asserts both hash chains are intact with zero duplicate `runKeys`.

## Quality engineering

| Practice | Detail |
| --- | --- |
| Language and runtime | TypeScript run natively by Node.js 22.18+ type stripping: no build step, no transpiler, erasable syntax only |
| Dependencies | Two runtime dependencies (`@future-agi/omega-core` and `@future-agi/omega-memory`), two dev dependencies, all pinned to exact versions |
| Tests | 97 test files and 1,018 tests with `node:test` and `node:assert/strict`; no test framework |
| Coverage | 98.47% of lines in `src/`, measured on Ubuntu in CI on 26 December 2026; run `npm run coverage` locally |
| CI | Typecheck and tests on Ubuntu and Windows, coverage on Ubuntu ([`ci.yml`](../.github/workflows/ci.yml)); macOS tests and the escape test ([`v2.yml`](../.github/workflows/v2.yml)); SonarQube analysis; CodeQL; dependency review |
| Supply chain | Every workflow declares permissions and pins every action to a commit SHA, enforced by a [test](../test/workflow-security.test.ts) |
| Acceptance | [`npm run acceptance`](../scripts/acceptance.ts) checks fixture verdicts, determinism, field completeness, kill/restart, torn tails and the gate end to end against [ACCEPTANCE.md](../ACCEPTANCE.md) |
| Red team | `flakeledger redteam` replays deliberately cheating diffs against the guards ([results](../runs/redteam.json)) |

## Repository layout

```text
bin/flakeledger.ts        CLI entry point
action.yml                GitHub Action, finding only
src/
  shift.ts, budget.ts, run-lock.ts      shift orchestration, budgets, locking
  omega/                                Omega crew, workflow, fix and verify batches, Tirion worker
  supervisor.ts                         restarts a crashed or hung shift
  runner.ts, classify.ts, target.ts     seeded test execution and verdicts
  frameworks.ts, sandbox.ts             Vitest, Jest and pytest; Docker sandbox
  fixer.ts, guards.ts, verifier.ts      repair, anti-cheat, replay
  read-limits.ts, python-guards.ts      what Tirion may read; guards for Python
  evidence.ts                           how many clean runs a claim needs
  receipt.ts, publisher.ts, effects.ts  receipts and exactly-once publication
  sonar.ts                              quality gate polling
  ledger.ts, report.ts, verify-run.ts   hash-chained evidence, report, offline audit
  repro.ts, passport.ts, radar.ts       replay a failure, export a repair, compare nights
  security/                             redaction, secret scanning, command and env policy
  agent/, tui/, session/, config/       built-in interactive coding agent and terminal UI
  learning/                             local failure memory for the agent
fixture/                  bundled flaky and stable tests with an expected-verdict manifest
examples/                 demo shop, custom agents, commands and MCP examples
scripts/                  overnight supervisors, recovery demo, acceptance, scheduling
runs/                     recorded evidence: the official 6-hour run, live publishing demo, acceptance
runs-v2/, benchmarks-v2/, benchmarks-v3/  evidence recorded after the hackathon
docs/                     user guides, security notes, research
test/                     node:test suites
```

