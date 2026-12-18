# R5 — Reliable, lean coding agents and PR pipelines

## Executive recommendation

FlakeLedger already has much of the architecture needed to outperform a conventional coding agent. Its highest-value improvements are stronger enforcement at the editing boundary, evidence-backed completion, and independent PR review.

Prioritize these before adding more agents, frameworks or dependencies.

## 1. What Ponytail gets right

[Ponytail](https://github.com/DietrichGebert/ponytail) applies a six-step decision ladder:

1. Establish whether the code needs to exist.
2. Reuse existing repository functionality.
3. Use standard-library or platform functionality.
4. Reuse installed dependencies.
5. Use a single readable expression where sufficient.
6. Write the smallest complete implementation.

Its additional rules are particularly applicable to FlakeLedger:

- Inspect affected callers, tests, fixtures, configuration and exports.
- Reject speculative abstractions, unused options and unnecessary dependencies.
- Fix bugs in their shared implementation.
- Preserve validation, security, accessibility and error handling.
- Test new nontrivial logic.
- Document known shortcut limitations and upgrade conditions.

**Enforcement mechanisms**

- Skills inject the behavioral instructions into the model.
- Lifecycle hooks activate and maintain instructions across supported coding agents.
- Review examines connected code, callers and tests, prioritizing correctness, safety, scalability, testing, performance and simplicity.
- Audit traces repository entry points and data flows before ranking findings.
- Task-to-PR provides isolated worktrees, fresh reviewers, bounded review rounds and human-controlled merging.

Prompt compliance remains probabilistic. FlakeLedger can enforce its most important rules through deterministic tools.

Ponytail 5 reports 53% less code, 41% less time and 26% lower cost across its 39-task benchmark. Risky logic received tests in 98% of cases versus 68% without the skill. These are author-reported results requiring independent replication. [Benchmark methodology](https://github.com/DietrichGebert/ponytail/blob/main/benchmarks/results/2026-10-07-agentic.md)

## 2. Current FlakeLedger capabilities

| Capability | Repository evidence |
|---|---|
| Repository instructions | `src/agent/prompt/instructions.ts` supports AGENTS.md, CLAUDE.md and configured instruction files |
| Agent specialization | `prompt/agents.ts`, `tools/task.ts` |
| Permissions | `permissions.ts` implements plan/build/auto modes and headless failure on required approval |
| Read-before-edit | `write.ts` enforces previous reads for existing files |
| Reliable edits | `edit.ts` rejects ambiguous replacements and handles line endings |
| Structured patches | `apply-patch.ts` validates patch sections and prepares changes |
| Tool recovery | `tool-corrections.ts` |
| MCP integration | `agent/mcp.ts`, `config/schema.ts` |
| Patch safeguards | `guards.ts` defaults to 80 changed lines and protects tests and sensitive paths |
| Independent verification | `verifier.ts`, `agent/verify.ts`, Omega verification |
| Recovery | Session snapshots, append-only ledgers and candidate hashes |
| CI | Ubuntu and Windows tests, TypeScript checks, coverage, Gitleaks and SonarQube Cloud |

The master report requires verification against the candidate SHA, protected paths, recorded execution results, draft PRs and human merging. These requirements should remain central to every integration.

## 3. Ranked top 12 integrations

All proposals below require zero additional runtime npm dependencies.

### 1. Close the read-before-edit gap

**Status: Partially implemented. Priority: P0.**

`edit.ts` and `write.ts` enforce previous reads. `apply-patch.ts` reads existing files internally, bypassing that requirement.

- Touch `apply-patch.ts` and reuse `readExisting()` from `write.ts`.
- Default to requiring prior reads for updates and deletions.
- Test unread updates, unread deletions and legitimate new files.

This prevents edits based on invented file contents. Shell and external-agent writes still require isolation and final patch verification.

### 2. Detect stale file contents

**Status: Cheap to add. Priority: P0.**

`ToolContext.readFiles` records paths in a `Set`. It cannot determine whether another process subsequently changed a file.

- Replace the set with a map of canonical paths to content hashes using `node:crypto`.
- Touch `tools/types.ts`, `read.ts`, `write.ts`, `edit.ts`, `apply-patch.ts` and session initialization.
- Default to rejecting stale edits and requesting a fresh read.
- Update the hash after successful mutations.
- Test external modifications, repeated edits and concurrent sessions.

This provides optimistic concurrency protection. Stronger isolation is required for strict guarantees against simultaneous writes.

### 3. Native Ponytail instructions

**Status: Cheap to add. Priority: P0.**

Add a compact version of the decision ladder to `prompt/system.ts` and the Tirion task prompt in `fixer.ts`.

- Default to smallest complete changes, caller inspection and reuse.
- Extend prompt tests to assert the instructions are present.
- Use existing custom-agent configuration for specialized review prompts.

Keep repository-context instructions short. An empirical study found that context files increased inference costs by over 20% on average, without consistent improvements in task success. [AGENTS.md study](https://arxiv.org/abs/2602.11988)

### 4. Extend existing diff and scope controls

**Status: Already implemented for repairs. Cheap extension. Priority: P0.**

Reuse `checkPatch()` from `guards.ts`.

- Apply it to agent-generated changes before completion or publication.
- Count accumulated changes relative to the task baseline.
- Preserve the existing 80-line repair limit.
- Allow an explicitly authorized larger scope for interactive feature development.
- Test multiple small edits exceeding the combined budget, protected paths and dependency changes.

**Important:** Evaluate the final diff, including changes made through shell tools.

### 5. Mandatory verification before completion

**Status: Partially implemented. Priority: P0.**

FlakeLedger already supports seeded hunt, replay and verify operations. Strengthen the interactive agent's completion behavior.

- Touch `agent/session.ts` and `agent/verify.ts`.
- Default changed-code tasks to requiring typecheck and relevant test evidence.
- Associate verification with the current candidate hash and invalidate it after edits.
- Preserve failures in the event ledger.
- Test stale results, passing results followed by edits, and headless verification failures.

Test-driven agent workflows have encouraging empirical results, including [TDFlow](https://arxiv.org/abs/2510.23761) and [TDAD](https://arxiv.org/abs/2603.17973).

### 6. Independent scope and correctness reviewer

**Status: Cheap to add. Priority: P1.**

Reuse the existing subagent and agent-configuration mechanisms.

- Add a read-only reviewer definition in `prompt/agents.ts`.
- Require findings to identify a file, affected behavior, reproduction condition and minimal correction.
- Default to a maximum of two automated review rounds.
- Test read-only permissions and termination limits.

The reviewer identifies potential defects and unnecessary changes. Execution and existing quality gates determine verified status.

### 7. CodeRabbit PR review

**Status: Cheap external integration. Priority: P1.**

CodeRabbit reviews PR changes for logic defects, security problems, maintainability, project conventions and missing tests. It provides summaries, line-specific findings and integrated analyzer results.

Its public-repository program provides free reviews. [CodeRabbit OSS](https://www.coderabbit.ai/oss)

Proposed root `.coderabbit.yaml` using the V2 schema:

```yaml
version: 2
reviews:
  profile: chill
  auto_review:
    enabled: true
    drafts: true
  path_instructions:
    - path: "**"
      instructions: >
        Flag test weakening, unnecessary dependencies,
        speculative abstractions and unrelated changes.
        Require concrete evidence for each finding.
```

Use path instructions to enforce project conventions and validate the configuration against the published schema. Make the review advisory initially. [Configuration reference](https://docs.coderabbit.ai/reference/configuration)

### 8. GitHub Dependency Review

**Status: Cheap CI integration. Priority: P1.**

Free for public repositories. Detects newly introduced vulnerable dependencies.

- Future authorized change to `.github/workflows/dependency-review.yml`.
- Pin the official action by commit SHA.
- Fail on newly introduced high-severity vulnerabilities.
- Test against a temporary PR containing a known vulnerable dependency.

This adds dependency-level evidence beyond current tests and secret scanning. [GitHub Dependency Review](https://github.com/actions/dependency-review-action)

### 9. Compiler and LSP feedback

**Status: Cheap compiler integration. LSP needs external tooling. Priority: P1.**

Start with the installed TypeScript checker.

- Expose a bounded diagnostics operation through `tools/registry.ts`.
- Execute typechecking via `resolveExecutable`.
- Return actionable file and line diagnostics after an edit batch.
- Enable by default for TypeScript repositories.
- Test diagnostic output, timeout and cancellation.

[SWE-agent](https://arxiv.org/abs/2405.15793) demonstrates that agent-oriented interfaces improve repository repair performance. The benefit of persistent LSP integration should be measured separately.

### 10. Context7 documentation retrieval

**Status: Existing MCP support. Cheap configuration. Priority: P1.**

[Context7](https://github.com/upstash/context7) retrieves library-specific documentation, reducing reliance on remembered API signatures.

- Use existing `config.mcp` support.
- Enable explicitly for external-library research.
- Keep access read-only.
- Test unavailable servers, cancellation and misleading retrieved instructions.

No runtime dependency changes. Retrieval improves grounding, although I found no independent evidence establishing a general task-success improvement.

### 11. Repository symbol map

**Status: Cheap initial implementation. Priority: P2.**

[Aider's repository map](https://aider.chat/docs/repomap.html) exposes relevant symbols and relationships using Tree-sitter and graph ranking.

FlakeLedger can initially use its existing file enumeration, grep and read tools to produce a small task-specific index.

- Touch `prompt/environment.ts` and existing tool utilities.
- Make symbol context opt-in and token-bounded.
- Test deterministic ordering, truncation and excluded files.

Full Tree-sitter indexing requires parser dependencies. Adopt it only after measuring retrieval failures that the existing tools cannot solve.

### 12. CodeQL security scanning

**Status: Cheap CI integration. Priority: P2.**

Free for public repositories. Adds security-oriented data-flow analysis for JavaScript and TypeScript.

- Future authorized `.github/workflows/codeql.yml`.
- Use the JavaScript/TypeScript language configuration without a build.
- Pin actions and grant minimum required permissions.
- Confirm successful analysis and review findings before making it a required check.

Some findings will overlap Sonar. CodeQL supplies an additional security-analysis implementation. [GitHub code security](https://docs.github.com/en/code-security/getting-started/github-security-features)

## 4. PR review and security alternatives

| Tool | Free availability | FlakeLedger decision |
|---|---|---|
| [PR-Agent](https://github.com/The-PR-Agent/pr-agent) | Open-source MIT implementation. Model inference may cost money. | Skip initially. Self-hosted alternative to CodeRabbit |
| [Qodo](https://www.qodo.ai/pricing/) | Qualified OSS projects can apply | Skip overlapping AI review |
| [GitHub Copilot review](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review) | Requires eligible paid access or billed organizational usage | Skip given CodeRabbit |
| [Sonar AI Code Assurance](https://docs.sonarsource.com/sonarqube-cloud/) | Plan-dependent assurance features | Retain existing Sonar gate. Separate entitlement requires verification |
| [Danger JS](https://github.com/danger/danger-js) | Open source | Skip dependency. Existing TypeScript guards cover PR hygiene |
| [reviewdog](https://github.com/reviewdog/reviewdog) | Open source | Useful for inline analyzer annotations if current output becomes difficult to consume |
| [Semgrep CE](https://github.com/semgrep/semgrep) | Free open-source engine | Defer. Custom rules could complement Sonar for project-specific violations |
| [OSV-Scanner](https://github.com/google/osv-scanner) | Free and open source | Consider scheduled lockfile scanning for newly disclosed vulnerabilities |
| [Gitleaks](https://github.com/gitleaks/gitleaks) | Open-source scanner | Already integrated in CI |

## 5. Agent ecosystems and adoption decisions

| Ecosystem | Function | Decision |
|---|---|---|
| [Claude Code skills, hooks, plugins and subagents](https://code.claude.com/docs/en/hooks) | Reusable instructions, lifecycle checks and delegated contexts | Adopt pre/post-tool hook concepts through existing session and registry code |
| [Codex AGENTS.md](https://developers.openai.com/codex/guides/agents-md/) | Repository-scoped instructions | Already implemented |
| [OpenCode plugins](https://opencode.ai/docs/plugins/) and [agents](https://opencode.ai/docs/agents/) | Tool extensions, event handlers and agent roles | Existing equivalents. Avoid a general plugin SDK now |
| [Cursor rules and skills](https://cursor.com/blog/agent-best-practices) | Persistent and task-specific guidance | Existing instruction loader is sufficient |
| [Serena](https://github.com/oraios/serena) | LSP symbol discovery, references and semantic editing | Optional external MCP experiment. Requires language-server tooling |
| [Sequential Thinking](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking) | Structured reasoning and revision | Skip. Existing todo and planning tools cover its principal function |
| [Git MCP](https://github.com/modelcontextprotocol/servers/tree/main/src/git) | Repository inspection | Skip. Existing Git and snapshot utilities cover the need |
| [GitHub MCP](https://github.com/github/github-mcp-server) | Issues, PRs and repository metadata | Optional read-only integration. Keep publication in the controlled publisher |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | Browser interaction and UI verification | Skip for the terminal-first product |
| [GitHub Spec Kit](https://github.com/github/spec-kit) | Specification, implementation planning and tasks | Adopt its task-scoping principles using existing requirements |
| [Kiro](https://kiro.dev/docs/specs/) | Requirements, design and task specifications | Skip additional platform |
| [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) | Incremental syntax trees | Defer parser dependencies |

For these individual ecosystems, documentation establishes mechanisms. Independent comparative evidence of improved agent outcomes remains uneven.

## 6. Recommended PR pipeline

```mermaid
flowchart TD
    A[Task and scope] --> B[Read files and reproduce failure]
    B --> C[Tirion proposes minimal patch]
    C --> D[Diff and integrity guards]
    D --> E[Independent replay and verification]
    E --> F[Draft PR]
    F --> G[CI and Sonar gate]
    F --> H[CodeRabbit review]
    G --> I[Human review]
    H --> I
    I --> J[Human merges]
```

Require current-SHA verification evidence at each decisive gate. Keep the existing Sonar quality gate intact.

## 7. Measurement

Before adding more integrations, compare baseline agents against agents with the proposed controls using identical tasks, models and budgets.

Measure:

- Task success and regression rate.
- Added lines and unrelated files changed.
- Rejected unsafe or stale edits.
- Verification failures and recovery rates.
- Tokens, latency and PR review findings.

Use the existing seeded fixtures and scripted scenarios. A smaller patch is valuable when it delivers equivalent correctness.

## Research completion

- **Changed files:** None.
- **`npm run typecheck`:** Passed, exit code 0.
- **`npm test`:** Exit code 1. Node test workers encountered `spawn EPERM`. The escalation request for an unrestricted rerun failed.
- **Limitations:** Integrations were researched and mapped against the repository. Their effectiveness has not been benchmarked on FlakeLedger, and the full test suite remains unverified.

