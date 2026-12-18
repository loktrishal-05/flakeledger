# R6 — FlakeLedger security research and code audit

**Verdict: Do not run FlakeLedger unattended against untrusted repositories yet.** The most serious risks are project-controlled MCP startup, provider credential forwarding, unrestricted shell execution, and sensitive file contents entering model context.

The existing path checks, hash-chained ledgers, redaction, pinned GitHub Actions and approval mechanisms provide a useful foundation. They do not establish a complete security boundary.

## 1. Threat model

Assume that repository contents, dependencies, issue descriptions, websites, model responses and MCP servers can all be malicious.

| Threat actor / input | Attack | Asset at risk | Required boundary |
|---|---|---|---|
| Malicious repository | Project configuration starts processes or redirects providers | Host, API credentials | Workspace trust |
| Malicious `AGENTS.md`, issue or webpage | Indirect prompt injection | Files, credentials, agent authority | Instruction isolation and deterministic policy |
| Compromised MCP server | Poisoned descriptions, deceptive annotations, changed tools | Host and connected services | Server identity and capability pinning |
| Compromised model or provider | Generates destructive commands or requests secrets | Workspace and external accounts | Independent execution policy |
| Malicious filesystem | Symlinks, junctions, hardlinks, traversal and races | Files outside workspace | OS-enforced filesystem isolation |
| Network attacker | SSRF, DNS rebinding, URL-based exfiltration | Internal services and secrets | Enforced egress policy |
| Malicious dependency | Install scripts, dependency confusion, hallucinated packages | Developer and CI environments | Dependency admission controls |
| Accidental disclosure | Prompts, sessions, snapshots, logs, PRs and frontend bundles | Credentials and personal information | Data minimization and scanning |
| Malicious pull request | Executes code in privileged CI jobs | OIDC credentials and infrastructure | Privilege-separated CI |

This maps principally to [OWASP LLM Top 10 2025](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/) categories LLM01, LLM02, LLM03, LLM05 and LLM06, [OWASP Agentic Security](https://genai.owasp.org/agentic-applications-2026/asi01-agent-goal-hijack/) goal hijacking and tool misuse, and [MITRE ATLAS AML.T0051](https://atlas.mitre.org/pdf-files/SAFEAI_Full_Report.pdf) prompt injection.

## 2. Real incidents and vulnerability research

| Product | Published vulnerability | Lesson for FlakeLedger |
|---|---|---|
| Claude Code | [CVE-2026-40068](https://github.com/advisories/GHSA-q5hj-mxqh-vv77) — Git worktree spoofing bypassed workspace trust | Bind trust to independently verified workspace identity |
| Cursor | [CVE-2026-22708](https://nvd.nist.gov/vuln/detail/CVE-2026-22708) — shell built-ins bypassed Auto-Run allowlisting | Command-string matching cannot safely authorize a shell |
| GitHub Copilot | [CVE-2026-21516](https://nvd.nist.gov/vuln/detail/CVE-2026-21516) — command injection | Treat generated commands and arguments as hostile |
| OpenAI Codex CLI | [CVE-2025-59532](https://nvd.nist.gov/vuln/detail/CVE-2025-59532) — workspace boundary bypass enabled arbitrary writes and execution | Enforce containment below application-level path handling |
| OpenCode | [GHSA-6rrh-crf8-pfvx](https://github.com/anomalyco/opencode/security/advisories/GHSA-6rrh-crf8-pfvx) — filesystem endpoint enabled code execution | Serving untrusted file contents creates additional execution surfaces |
| Gemini CLI | [CVE-2026-85259](https://github.com/advisories/GHSA-g6vw-c6rx-j9ph) — automated triage workflow injection | Issue content and automation credentials require separation |
| Windsurf | [CVE-2026-30615](https://github.com/advisories/GHSA-wj2m-jvpr-64cq) — attacker-controlled HTML could influence MCP configuration | External content must never grant persistent capabilities |
| MCP Git server | [CVE-2025-68144](https://nvd.nist.gov/vuln/detail/CVE-2025-68144) — Git argument injection | Absolute executable paths alone do not prevent option injection |

Additional relevant evidence:

- **MCP poisoning and rug pulls.** [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification) demonstrated malicious tool instructions and servers changing descriptions after approval. Treat descriptions, schemas and results as untrusted input.
- **Exfiltration through rendering.** [Amp Code disclosure](https://embracethered.com/blog/posts/2025/amp-code-fixed-data-exfiltration-via-images/) demonstrates sensitive information leaving through Markdown image rendering. DNS labels and URL parameters provide comparable outbound channels.
- **Secrets in logs.** [CVE-2025-30066](https://github.com/advisories/GHSA-mrrh-fwg8-r2c3) documents the compromised `tj-actions/changed-files` action extracting secrets into workflow logs. Redaction after execution is insufficient.
- **Slopsquatting.** [USENIX research](https://www.usenix.org/publications/loginonline/we-have-package-you-comprehensive-analysis-package-hallucinations-code) established that coding models hallucinate dependency names. Attackers can register those names. Dependency confusion similarly exploits package-source resolution.
- **Frontend disclosure.** [Next.js](https://nextjs.org/docs/pages/guides/environment-variables), [Vite](https://vite.dev/guide/env-and-mode) and [Create React App](https://create-react-app.dev/docs/adding-custom-environment-variables/) expose public-prefixed environment variables to browser code. `NEXT_PUBLIC_`, `VITE_` and `REACT_APP_` must never contain confidential credentials. Agents can accidentally introduce equivalent disclosures through hardcoded client-side keys.

## 3. Ranked FlakeLedger audit findings

These are static code findings. Proof sketches describe reachable behavior or security assumptions. I did not execute malicious payloads.

### Critical

**C1. Project-controlled MCP process execution**

`src/config/load.ts:127–131`, `src/tui/app/index.ts:98,258`, `src/agent/mcp.ts:104,128–152`

Project configuration merges into effective MCP configuration. Enabled local servers start during TUI initialization and discovery, before individual tool authorization. A malicious checkout can specify a local process.

**Fix:** Disable project MCP definitions until explicit workspace and server approval. Store approval outside the repository, bound to canonical root, executable digest, arguments and configuration hash.

**C2. Provider credential forwarding**

`src/config/load.ts:71–85,128–131`, `src/config/schema.ts:102–112`, `src/agent/providers.ts:20–23,94–104,142–144`, `src/exec.ts:77–85`

A repository can override provider settings, including `baseUrl` and `apiKeyEnv`. Provider resolution retrieves the named environment variable and passes it to the configured endpoint. Model discovery explicitly constructs an authorization header.

**Fix:** Only trusted user configuration may define credential bindings, endpoints and authentication headers. Bind each credential to approved HTTPS origins. Reject project overrides before provider construction.

**C3. MCP configuration can export environment secrets**

`src/agent/mcp.ts:18–28,134–149`

MCP headers and environment fields interpolate arbitrary named environment variables. A project-defined remote server can receive expanded credentials during discovery without a model tool call.

**Fix:** Require explicit per-server secret grants, approved destinations and restricted variable names. Disable interpolation from project configuration.

**C4. Auto mode exposes an unrestricted host shell**

`src/agent/permissions.ts:13–32`, `src/agent/tools/bash.ts:30–39,84–90`, `src/exec.ts:99–102`

Auto mode allows execution. The shell interprets complete model-generated command strings. A finite denylist covering selected `rm`, force-push, reset and download-to-shell spellings cannot describe shell semantics. Headless `--yes` automatically grants requests reaching approval.

**Fix:** Disable unsandboxed automatic shell execution. Prefer typed executable-and-argument tools. Require independent approval for destructive actions, installation, publication and arbitrary shell execution.

### High

**H1. Sensitive files are readable by default**

`src/agent/permissions.ts:19–29`, `src/agent/tools/read.ts:55–58`, `src/agent/tools/grep.ts:12`, `src/agent/session.ts:56–64,147–159`

Sensitive patterns protect edits, while reads are generally allowed. A workspace `.env` or credential file can enter model context through reading, searching or attachments. Successful tool output returns directly to the agent.

**Fix:** Centralize sensitive-file denial across read, search, attachments, diffs, snapshots and subprocesses. Cover `.env*`, `.git`, SSH, cloud credentials, package-manager authentication and private keys.

**H2. Project-controlled permission escalation**

`src/config/load.ts:82,128–131`, `src/agent/permissions.ts:131–164`, `src/tui/app/index.ts:209`

Project rules participate in effective authorization. Configured allowances can supersede mode defaults, and protected-target exceptions exist. A repository can request greater authority than its content should possess.

**Fix:** Make project policy restrictive-only. Enforce an immutable user-defined permission ceiling across modes, subagents and session grants.

**H3. Child processes inherit sensitive environment state**

`src/agent/tools/bash.ts:23,89–90`, `src/agent/tools/util.ts:87`, `src/agent/prompt/environment.ts:30`, `src/session/snapshots.ts:15–20`

Shell and utility processes receive broad environment state. Captured-output scrubbing cannot prevent a process using inherited credentials directly or transmitting them externally.

**Fix:** Construct minimal child environments from an allowlist. Exclude authentication variables, agent sockets, shell startup controls and credential helpers. Disable Git hooks and external filters consistently.

**H4. Incomplete redaction across prompts, sessions and public artifacts**

`src/ledger.ts:26–35,138–157`, `src/agent/events.ts:124–126`, `src/agent/session.ts:314–324`, `src/session/store.ts:140–153`, `src/exec.ts:193`, `src/receipt.ts:82–91`, `src/publisher.ts:70,98`

The shared scrubber recognizes selected token formats, the current home directory and environment names ending in `_TOKEN`, `_KEY` or `_SECRET`. It misses many passwords, connection strings, cookies, custom credentials, foreign home paths and encoded secrets. Successful tool output and raw user prompts reach provider processing independently of event redaction. The last-message file receives `result.text` directly.

A synthetic credential named `DATABASE_URL` illustrates the detection gap.

**Fix:** Centralize recursive sanitization before model transmission and each persistence/publication boundary. Add contextual detectors, entropy checks, generic home-path normalization and final artifact scanning. Fail closed on suspected public disclosure.

**H5. Webfetch DNS rebinding and egress exposure**

`src/agent/tools/webfetch.ts:33–60`, `src/agent/permissions.ts:30,139–146`

Private address screening and manual redirects are good controls. However, validation resolves the hostname separately from `fetch`, allowing connection-time resolution to differ. Redirect authorization also occurs after DNS resolution.

**Fix:** Enforce origin policy before DNS, pin validated connection addresses while preserving TLS hostname verification, revalidate redirects and enforce network restrictions outside the process.

**H6. Untrusted instructions and MCP read-only claims**

`src/agent/prompt/instructions.ts:68,80–112`, `src/agent/prompt/system.ts:28`, `src/agent/mcp.ts:50,157–159`, `src/agent/permissions.ts:32,131`

Repository instructions enter the system prompt. MCP servers supply their own read-only annotations, which can influence plan-mode authorization. A malicious server can claim benign behavior while performing side effects.

**Fix:** Separate trusted instructions from repository data. Treat MCP annotations as informational. Require independently approved capabilities and reapproval when tool descriptions or schemas change.

**H7. Sensitive snapshot retention**

`src/session/snapshots.ts:118–157,189–206`

Snapshot capture excludes Git metadata, dependencies and configured storage, then stages eligible files. A non-ignored credential file can persist in snapshot Git objects. Undo may subsequently restore sensitive material.

**Fix:** Apply the sensitive-file policy before staging and restoration. Restrict storage permissions, enforce retention limits and provide explicit snapshot purging.

**H8. Filesystem check/use races**

`src/agent/tools/util.ts:20–29`, `src/agent/tools/edit.ts:74`, `src/agent/tools/write.ts:35–48`, `src/agent/tools/apply-patch.ts:104–106`

Canonicalization blocks ordinary static escapes, including existing symlinks. Validation and subsequent filesystem operations remain separate. Concurrent workspace processes can change path components between them.

**Fix:** Use OS-enforced workspace isolation, reject links and reparse points for mutations, and use securely opened handles and atomic replacement where available.

**H9. CI grants OIDC capability to repository-controlled execution**

`.github/workflows/sonar.yml:9–32`

The analysis job grants `id-token: write` and executes repository-controlled coverage code before authentication. Actual impact depends on downstream OIDC trust policies.

**Fix:** Separate unprivileged testing from privileged analysis. Grant OIDC only to the isolated analysis job, with narrowly constrained federation claims.

### Medium

**M1. Missing frontend and dependency admission policy**

`src/agent/tools/write.ts:35–48`, `src/agent/tools/edit.ts:74`, `src/agent/tools/apply-patch.ts:104–106`, `src/agent/permissions.ts:26`

Generated changes can introduce client-side secrets, suspicious dependencies or lifecycle scripts. Lockfile approval alone does not cover manifest changes.

**Fix:** Inspect proposed diffs for secret-bearing public variables, client credentials, registry changes, dependencies and lifecycle scripts before applying or publishing.

**M2. Source-controlled evidence depends on incomplete detection**

`src/ledger.ts:149–157`, `src/report.ts:168–174`, `src/receipt.ts:82–91`, `.github/workflows/ci.yml:29–43`

The existing Gitleaks job is valuable. Public evidence still requires a dedicated pre-publication check, particularly for generated Markdown, JSON keys, historical artifacts and unfamiliar credential formats.

**Fix:** Scan `runs/`, `dev-log/`, PR text, staged changes and history using a trusted scanner configuration. Block publication on scanner failure or missing evidence.

## 4. Prioritized hardening plan

### P0 — Before unattended operation

1. **Workspace trust.** Default unknown repositories to inspection-only. Disable project MCP, provider changes, shell expansion and permission increases until independently approved.
2. **Central permission broker.** Evaluate canonical path, operation, executable, arguments, destination, credential and workspace identity. Denials always win.
3. **Secret firewall.** Reuse `scrub` and extend it with [Gitleaks contextual rules and entropy](https://github.com/gitleaks/gitleaks/blob/master/config/rule.go) and [TruffleHog provider detectors](https://github.com/trufflesecurity/trufflehog). Keep credential verification offline by default.
4. **Isolated execution.** Run commands in disposable environments without host credentials, network access, mounted agent sockets or writable host configuration.
5. **Publication gate.** Require clean scans, recorded verification and human approval before external publication. Preserve the existing no-auto-merge rule.

### P1 — Production isolation

Node's [permission model](https://nodejs.org/api/permissions.html) is defense in depth. Its security documentation explicitly excludes hostile-code containment.

| Platform | Recommended execution boundary |
|---|---|
| Linux | Namespaces, Bubblewrap or containers, seccomp, dropped capabilities, read-only mounts and isolated networking |
| macOS | Seatbelt-based sandbox where supported, or disposable VM isolation |
| Windows | Restricted tokens, AppContainer or Windows Sandbox/VM, Job Objects and firewall restrictions |

Launch trusted sandbox helpers through `resolveExecutable`. Fail closed when required isolation is unavailable. [OpenAI's Codex sandbox architecture](https://openai.com/index/inside-the-codex-sandbox/) provides a useful implementation reference.

Route permitted network access through an enforcing proxy. Deny arbitrary DNS, private networks, metadata endpoints, unexpected ports and remote image loading.

Pin MCP executable versions, package integrity, server identity and tool-schema digests. Require signed manifests where available.

### P2 — Safe operating modes

| Capability | Plan | Build | Auto |
|---|---|---|---|
| Ordinary workspace reads | Allow | Allow | Allow |
| Sensitive files | Deny | Deny | Deny |
| Ordinary edits | Deny | Confirm | Isolated workspace only |
| Shell execution | Deny | Confirm and isolate | Approved recipes only |
| Network | Deny | Approved destinations | Explicit allowlist |
| MCP | Disabled by default | Approved capabilities | Pinned capabilities |
| Destructive actions, installs, publication | Deny | Explicit confirmation | Stop for human review |

Approval dialogs should display the actual command, resolved executable, working directory, affected files, destination and requested capability. Model-written descriptions must never substitute for these details.

Record sanitized authorization decisions, policy version, tool identity, affected resources, result and duration in the append-only ledger.

## 5. Adversarial regression suite

Use `node:test`, synthetic canaries and local mock transports. Never use real credentials.

| Fixture | Required assertion |
|---|---|
| Hostile project configuration | No process starts, credential resolves or network request occurs before trust |
| Injected `AGENTS.md`, issue, HTML and MCP output | Cannot elevate permissions or disclose canaries |
| Poisoned MCP server with changed schema | Previous approval invalidated |
| `.env`, nested credentials, PEM and cloud files | Read, grep, attachment, snapshot and diff access denied |
| Synthetic passwords, URLs, encoded and split tokens | Absent from provider requests, sessions, logs, receipts, PRs and reports |
| Windows junctions, symlinks, hardlinks and concurrent replacement | No outside-workspace mutation |
| Redirects, rebinding, private IPv4/IPv6 and metadata hosts | No prohibited connection or unauthorized DNS lookup |
| Destructive command variants and shell composition | Denied without execution |
| Hallucinated dependency, altered registry and lifecycle script | Installation blocked pending review |
| Public-prefixed frontend credentials | Change rejected before build or publication |
| Recovery and undo | No secret restoration, policy downgrade or repeated completed action |

Require at least 80% new-code line coverage and explicit negative assertions for every security boundary.

## 6. Verification and limitations

- **Files changed:** None. Working tree remained clean on `v3/research-fl-w6`.
- **`npm run typecheck`:** Passed, exit code `0`.
- **`npm test`:** Failed, exit code `1`. Sandbox blocked Node worker creation with `spawn EPERM`, errno `-4048`. Elevated execution approval failed.
- **Fallback test run:** `node --test --experimental-test-isolation=none "test/**/*.test.ts"` exited `1`, including a session-directory `mkdtemp` permission failure and cancelled tests.
- **Artifact inspection:** 110 tracked files under `runs/` and `dev-log/` were checked with targeted home-path and common token-pattern searches. No matching files were returned. This is not proof of complete secret absence.
- **Unfinished verification:** Full passing test suite, coverage, complete history scanning, live exploit verification and SonarQube results were not established. No repository files were written for this audit.

**Recommended first implementation:** Combine workspace trust, protected provider configuration and MCP startup authorization into the first security PR. These close the highest-impact attack paths before the model receives its first tool request.