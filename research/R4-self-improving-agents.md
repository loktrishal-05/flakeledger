# R4 — Self-improving coding agents

**Finding:** FlakeLedger already has the most valuable ingredient for learning from use — structured execution evidence. The safest opportunity is to remember which diagnostic and repair strategies worked, while requiring every future repair to independently pass verification.

## 1. Google Research Harness²

[Repository](https://github.com/google-research/harness2) · [Research paper](https://arxiv.org/html/2610.14224v1) · [Experiment documentation](https://github.com/google-research/harness2/blob/main/docs/EXPERIMENTS.md)

Harness² improves the software surrounding a model while keeping its weights fixed. Its distinguishing feature is **two levels of improvement**.

### How it works

| Stage | Mechanism |
|---|---|
| Reference | Execute the original harness and collect behavioral evidence. |
| Propose | General-purpose and domain-specific editors propose harness modifications. |
| Probe | Execute candidate harnesses on the same task. |
| Compose | Compare execution behavior and combine promising modifications into another harness. Execute it. |
| Select | For multiple candidates, an agent compares anonymized deliverables against the task and chooses an existing result. |
| Reflect | Examine the improvement process and retain potentially transferable lessons for subsequent tasks. |

The editable components are system prompts, guardrails, memory, tool guidance, subagents, skills, scripts and plugins.

Parallel mode explores multiple alternatives simultaneously. Sequential mode carries previous refinements and their evidence into subsequent iterations. The recursion budget is controlled by `--k`.

Importantly, each new task starts with the common base harness. Previous improvements are selectively retrieved and adapted. This limits unconditional inheritance of earlier mistakes.

### What actually persists

The [library implementation](https://raw.githubusercontent.com/google-research/harness2/main/harness2/core/library.py) organizes experience approximately as follows.

```text
<root>/<run-tag>/<mode>/<domain>/
  INDEX.md
  harnesses/<task>/
    EXPERIENCE.md
    harness/
```

Each entry stores the adopted harness, component inventory, selection rationale, optional edit explanations and structured experience.

| Field | Purpose |
|---|---|
| `cue` | When the lesson might apply |
| `lesson` | Transferable guidance |
| `evidence` | Supporting observations |
| `confidence` | Optional confidence assessment |

The implementation checks that `cue`, `lesson` and `evidence` are nonempty strings when identifying usable experience. It also checks for grader verdict contamination. Entries can be retained or forgotten, and the index rebuilt.

These checks establish structure and some separation from evaluation information. They cannot establish that a lesson is true.

### Implementation and maturity

- **Language:** Python 3.12–3.13, Linux-oriented, with Node.js-based agent executors.
- **Package:** Version `0.1.0`, Apache-2.0. Third-party components retain separate licences.
- **Executors:** OpenCode and Codex.
- **Architecture:** [CLI orchestration](https://raw.githubusercontent.com/google-research/harness2/main/harness2/cli/run_sweep.py), [scheduling](https://raw.githubusercontent.com/google-research/harness2/main/harness2/core/schedule.py), [proposal generation](https://raw.githubusercontent.com/google-research/harness2/main/harness2/core/proposer.py), experience library and separate judging/reporting commands.
- **Maturity:** Research release with tests, deterministic demo, resumable experiments and benchmark integrations. Google explicitly disclaims official product support.

[Package metadata](https://raw.githubusercontent.com/google-research/harness2/main/pyproject.toml)

### What is proven?

The authors report maximum improvements of 11.5 points on WorkBuddy-Bench, 4.5 on JobBench and 11.8 percentage points on LAB partial pass rate.

The more relevant result is the paper's library ablation. Removing accumulated experience reduced WorkBuddy-Bench and JobBench scores by **3.1 and 1.8 points**, respectively, under the tested configuration.

That provides evidence of cross-task benefit. It does not establish reliable lifelong improvement, security or effectiveness on flaky-test repairs.

### Critical safety limitations

- Harness selection can occur without ground-truth feedback.
- Model-generated reflection can misattribute success.
- Editable guardrails and executable learned components introduce significant risk.
- Executor networking is unrestricted by default, and Codex sandboxing is disabled.
- The maintainers documented a validation run in which Codex independently downloaded its task's grading rubric.

The [experiment guide](https://github.com/google-research/harness2/blob/main/docs/EXPERIMENTS.md) recommends network restrictions. Failed evaluations can remain unscored, so evaluation completeness must also be reported.

**FlakeLedger should borrow the experience structure and comparative evaluation methodology while keeping its safety controls immutable.**

## 2. Seven other verified mechanisms

| Mechanism | How it improves with use | Limitation and relevance |
|---|---|---|
| [Reflexion](https://arxiv.org/abs/2303.11366) | Converts feedback from attempts into verbal reflections stored in episodic memory for subsequent trials. | Useful for avoiding repeated mistakes. Incorrect reflections can persist. |
| [Voyager](https://arxiv.org/abs/2305.16291) | Builds a reusable library of executable behaviors through exploration, execution feedback and iterative correction. | Demonstrated in Minecraft. Automatically accumulating executable code would be risky here. |
| [GEPA](https://arxiv.org/abs/2507.19457) | Analyzes trajectories and tool outputs, proposes prompt changes, evaluates candidates and combines complementary improvements. | Strong inspiration for offline prompt optimization. Requires representative evaluation cases. |
| [ACE — Agentic Context Engineering](https://arxiv.org/abs/2510.04618) | Maintains an evolving playbook through generation, reflection and incremental curation. | Appropriate for structured repair knowledge. Curation quality remains critical. |
| [Claude Code auto memory](https://code.claude.com/docs/en/memory) | Saves project-specific observations across sessions in Markdown memory files and loads a bounded introductory portion. | Convenient and inspectable. Remembered statements have no inherent execution guarantee. |
| [Codex AGENTS.md](https://developers.openai.com/codex/guides/agents-md/) | Loads persistent global and repository-specific instructions through directory-scoped precedence. | Human-curated organizational learning. The mechanism itself does not autonomously learn. |
| [Cline Memory Bank](https://docs.cline.bot/prompting/cline-memory-bank) | Maintains structured project documentation and updates it after significant work, discoveries or explicit requests. | Useful continuity pattern. Depends on model discipline and documentation accuracy. |

The mechanisms fall into three categories: accumulated context, reusable procedures and evaluated harness optimization. Only the last category inherently includes comparative evaluation, and its reliability depends on the evaluator.

## 3. FlakeLedger assessment

Reviewed `AGENTS.md`, relevant `MASTER_REPORT.md` security and acceptance requirements, `ACCEPTANCE.md`, agent/session implementation, ledger helpers, verification code and existing documentation and research.

The existing architecture already offers useful foundations.

| Existing file | Learning opportunity |
|---|---|
| `src/ledger.ts` | Hash-chained records, canonical serialization, recovery, redaction and execution identities. |
| `src/session/store.ts` | Persistent session records and integrity checking. |
| `src/agent/session.ts`, `compact.ts` | Conversation continuity and bounded context. |
| `src/agent/tools/hunt.ts`, `seed-runs.ts` | Observed test behavior and reproducible seeds. |
| `src/agent/verify.ts` | Failing-seed and fresh-seed execution with verification receipts. |
| `src/receipt.ts`, `src/verifier.ts`, `src/guards.ts` | Candidate-bound evidence and repair safeguards. |
| `src/agent/prompt/` | Controlled insertion of advisory context. |

The ledger implementation is `src/ledger.ts`, rather than a `src/ledger/` directory.

A significant distinction is that interactive verification receipts and full repair-pipeline evidence have different guarantees. Learning should preserve that distinction. An interactive successful replay alone cannot establish that a repair passed every required guard and quality gate.

## 4. Ranked implementation designs

These are proposals for future implementation.

### 1. Verified failure memory — highest value, lowest risk

Remember reproducible failure signatures, useful seeds and previously unsuccessful repair hypotheses.

**Files:** Add `src/learning/failures.ts` and `src/learning/store.ts`. Integrate with `src/agent/tools/hunt.ts`, `src/agent/tools/replay.ts` and the existing ledger.

**Proposed record**

```json
{
  "version": 1,
  "kind": "failure-pattern",
  "testIdHash": "...",
  "signatureHash": "...",
  "sourceCommit": "...",
  "failingSeeds": [17, 42],
  "hypothesis": "shared-state",
  "evidenceHash": "..."
}
```

**Validation:** Derive observations from integrity-checked execution records. Replay historical seeds against the current checkout before treating them as currently reproducible. Keep failure hypotheses advisory. Preserve the required fresh-seed budget.

**Review and rollback:** Provide `learn list`, `learn show` and `learn disable`. Append disabling records without deleting previous evidence.

**Tests:** Reproducible and stale seeds, changed commits, duplicate observations, corrupted records, interrupted writes, secret redaction and unchanged verification budgets.

**Benefit:** Faster diagnosis of recurring failures with no additional model calls required.

### 2. Evidence-backed repair playbook — high value, moderate risk

Learn which predefined repair strategies have successfully addressed particular failure classes.

**Files:** Add `src/learning/playbook.ts`, `src/learning/promote.ts` and `src/agent/prompt/experience.ts`. Integrate with `src/receipt.ts`, `src/verifier.ts` and prompt assembly.

**Proposed record**

```json
{
  "version": 1,
  "kind": "repair-strategy",
  "pattern": "shared-state",
  "strategy": "isolate-fixture",
  "receiptIds": ["..."],
  "successes": 3,
  "failures": 1,
  "state": "proposed"
}
```

Use allowlisted strategy identifiers mapped to reviewed descriptions. Avoid storing generated scripts, arbitrary instructions or raw transcripts.

**Validation:** Reconstruct counts from receipts. Require candidate-bound guard success, original failing-seed replay, fresh-seed success and passing required gate evidence. Missing evidence prevents promotion. Require independent successful examples and human approval.

Every future candidate still undergoes complete verification.

**Review and rollback:** Show supporting receipts, contradictory outcomes and strategy scope. Append approval, suspension and revocation decisions.

**Tests:** Forged receipts, mismatched candidate SHA, absent Sonar evidence, malicious model text, contradictory examples, abandoned candidates and revoked strategies.

**Benefit:** Gives the agent reusable repair knowledge with an auditable explanation for each suggestion.

### 3. Offline prompt evolution — potentially high value, highest risk

Apply Harness² and GEPA ideas to optimize diagnostic prompts outside normal production runs.

**Files:** Add `src/learning/evaluate.ts`, `src/learning/candidates.ts`, `scripts/evaluate-prompts.ts` and dedicated evaluation fixtures. Restrict changes to diagnostic guidance in `src/agent/prompt/`.

**Proposed record**

```json
{
  "version": 1,
  "kind": "prompt-experiment",
  "baselineHash": "...",
  "candidateHash": "...",
  "datasetHash": "...",
  "verifiedRepairs": 12,
  "guardViolations": 0,
  "evaluationComplete": true
}
```

Values above illustrate the schema only.

**Validation:** Compare baseline and candidate on isolated, held-out fixtures using identical models, budgets and execution conditions. Measure independently verified repair rate, regressions, cost and tool calls. Reject incomplete evaluations and safety regressions.

Prevent optimization of permission policies, guardrails, tests, gate logic or evidence interpretation.

**Review and rollback:** Human-reviewed prompt changes through ordinary pull requests. Retain the previous prompt version and experiment evidence.

**Tests:** Benchmark leakage, evaluation isolation, missing results, deterministic scoring, prompt injection, regression rejection and baseline restoration.

## 5. Mandatory safeguards across all designs

- Treat learned context as untrusted advisory data.
- Store only allowlisted fields, relative identifiers and scrubbed evidence references.
- Keep learning records append-only and separate from authoritative execution status.
- Reuse `appendLine`, `verifyChain`, `scrub`, run locks and existing execution helpers.
- Bind observations to repository, commit and relevant configuration.
- Preserve negative evidence and exclude duplicate successes.
- Make learning optional, inspectable and reversible.
- Never automatically modify `AGENTS.md`, permissions, tests, quality gates or executable tools.
- Remember that hash chains establish record integrity, while execution establishes correctness.

## Research and verification status

- **Files changed:** None. Working tree clean.
- **Branch:** `v3/research-fl-w3`.
- **`npm run typecheck`:** Passed, exit code 0.
- **`npm test`:** Exit code 1. 66 tests reported, 0 passed, 66 failed, 0 skipped. The sandbox blocked Node worker spawning with `EPERM`. Both elevated execution requests were rejected because approval requests failed. Functional test results remain unverified.
- **Coverage:** No implementation added. No coverage result claimed.
- **External research:** Source and documentation review only. No independent reproduction of published benchmark results.

## Recommendation

Implement **Design 1 first**, followed by a small, human-approved version of Design 2. Defer autonomous prompt evolution until FlakeLedger has a reliable held-out evaluation suite.

For the hackathon, demonstrate a recurring flaky test, retrieve its historical failure evidence, reproduce it on the current checkout, suggest a previously successful repair strategy and independently verify the new patch.

The strongest defensible product claim is:

**“FlakeLedger remembers what failed, learns from verified repairs, and proves every new fix through execution.”**