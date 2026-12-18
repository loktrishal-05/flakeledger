# PLAN-V3: secure, lean, learning agent

Sources: research/R4 (self-improving agents, Google Harness2), R5 (lean/reliable agents and PR pipeline, ponytail, CodeRabbit), R6 (security audit of this codebase). Rules from AGENTS.md apply to every task: models propose, code and execution decide; ledgers append-only; never weaken tests or gates; no new runtime dependencies; no secrets or home paths in files.

Order: security first (the audit says do not run unattended on untrusted repos yet), then quality, then learning. Two worker lanes run in parallel; tasks in one lane run in order.

## Security (R6)

| ID | Task | Fixes |
|---|---|---|
| S01 | Workspace trust. Unknown repositories start inspection-only. Project config may not define MCP servers, provider endpoints/credential bindings, or widen permissions until the user approves, stored OUTSIDE the repo, bound to canonical root + config hash. Project permission rules become restrictive-only; a user-level ceiling holds across modes, subagents and grants. | C1 C2 C3 H2 |
| S02 | Sensitive-file policy. One central deny list (.env*, .git internals, ssh, cloud and package-manager credentials, private keys) enforced in read, grep, glob/list, attachments, diffs, snapshots (before staging and on restore) and subprocess cwd listings. Admission check on proposed edits: block secrets or public-prefixed env vars (NEXT_PUBLIC_, VITE_, REACT_APP_, PUBLIC_) holding credentials, hardcoded keys in client code, new dependencies/registry changes/lifecycle scripts without review. | H1 H7 M1 |
| S03 | Safe execution. Minimal allowlisted child environment for bash and every subprocess (no credentials, agent sockets, shell startup controls, git hooks/filters). Auto mode no longer runs arbitrary shell unrestricted: recipes plus a parsed argv policy, destructive/install/publish always ask or stop; headless --yes cannot approve destructive actions. Approval dialogs show the real resolved command, cwd and affected paths. | C4 H3 |
| S04 | Secret firewall. One central sanitizer (extended token formats, contextual keys such as password=/DATABASE_URL, URL credentials, JWT/PEM, high-entropy strings, generic home-path normalisation) applied before model transmission of tool output and prompts, and at every persistence/publication boundary (sessions, ledgers, last-message file, receipts, reports, PR bodies). Pre-publication scan gate that fails closed. | H4 M2 |
| S05 | Network and MCP integrity. webfetch: policy before DNS, pin the validated address, revalidate redirects. MCP: annotations are informational only (never grant plan-mode access), pin tool descriptions/schemas by digest and require re-approval on change, block markdown-image and URL-query exfiltration in rendered output. | H5 H6 |
| S06 | Filesystem races. Mutations reject symlinks, junctions and hardlinks; open with checked handles and replace atomically; tests for races on Windows and POSIX. | H8 |
| S07 | CI hardening (additive only, required checks untouched): dependency-review and CodeQL workflows, pinned by SHA, least privilege; propose (do not apply) splitting OIDC out of the test job in sonar.yml. | H9 |
| S08 | Adversarial regression suite from R6 section 5 with canary secrets and local mock transports; red-team fixtures run in CI. | all |

## Quality and anti-hallucination (R5)

| ID | Task |
|---|---|
| Q01 | apply_patch enforces read-before-edit; file hashes replace the readFiles set so stale edits are rejected. |
| Q02 | Ponytail-style ladder in the system prompt (reuse, stdlib, smallest change, inspect callers); final-diff scope guard reusing guards.ts across agent edits including shell changes; never weakened tests. |
| Q03 | Completion requires verification evidence bound to the current candidate hash; invalidated by later edits. |
| Q04 | Read-only reviewer agent (max 2 rounds) and a TypeScript diagnostics tool that returns bounded file/line errors after edits. |
| Q05 | Context7 and GitHub (read-only) MCP example configs plus docs. CodeRabbit already configured (.coderabbit.yaml). |

## Learning from use (R4, Harness2)

| ID | Task |
|---|---|
| L01 | Verified failure memory: append-only, allowlisted fields, derived only from integrity-checked executions, replayed before trust; `flakeledger learn list/show/disable`. Advisory only; never touches permissions, tests, gates or AGENTS.md. |
| L02 | Evidence-backed repair playbook (allowlisted strategies promoted only by candidate-bound receipts and human approval). Later. |
| L03 | Offline prompt evolution with held-out fixtures. Deferred: highest risk, needs L01/L02 data. |

## Lanes

- Lane A (codex): S01, S03, S05, S07, Q03, L01
- Lane B (codex2): S02, S04, S06, Q01, Q02, Q04
- Then S08 and Q05 and the final Docker e2e plus live re-run.

Each task ships as one PR through scripts the orchestrator runs (commit plan, rebase, full tests, CI, merge).
