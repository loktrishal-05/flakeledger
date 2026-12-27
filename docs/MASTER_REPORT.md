# FlakeLedger: Night Shift 2026 master report

Combined from four documents, read in full on 16 Dec 2026:

| Ref | File | What it is | Weight |
|---|---|---|---|
| **RULES** | `Night_Shift_2026_06_Official_Rules_Tools_Evaluation.pdf` | Compliance guide built from the official pages (not organizer-issued) | **Controls.** Where anything below disagrees with it, it wins. The official pages win over it. |
| **A** | `Night_Shift_2026_05_Final_Master_Report.pdf` ("NightWatch", 72 pp.) | CI-first repair plus Sonar findings. Includes the event brief, competitor research, blueprint (FR01-17, T01-12) and product research | Most careful about honesty and verification |
| **B** | `night_shift_final_master_report_5.pdf` ("Night Crew") | Sonar tech-debt crew: Fix Receipts, Integrity Guards, chaos mode, verify-run | Best differentiator ideas |
| **C** | `pdf 5.pdf` ("NightShift-Crew") | Sonar tech-debt crew: SQLite intent/commit journal, spend wallet, Tirion flags | Most concrete, but has the most unverified claims |

It also uses the existing `PLAN.md`, `ACCEPTANCE.md` and `TIRION_HANDOFF.md`. This file is the **reference document**. Where it
differs from `PLAN.md`, this file wins.

Status: **planning only. No code before 17 Dec 2026, 12:01 AM IST.** Nothing below is a result. Every number
in the finished product has to come from a real run.

---

## Part 1. Official rules, tools and judging (keep these in view for the whole build)

### 1.1 Challenge and dates

- Challenge: automate a **recurring software-engineering chore** with a **team of agents** that works overnight
  without supervision. It is **developed with Tirion**, **executed on Omega** and **verified with SonarQube**.
- It must be a working agent system, **not only a chatbot or dashboard** (A, brief p.1).
- Build window: **17 Dec 2026, 12:01 AM IST to 23 Dec 2026, 11:59 PM IST**. Results come in early January 2027.
- Online and worldwide. Solo, or a team of 2-4. Free to enter, but model usage may cost money.

### 1.2 Mandatory rules (RULES §02)

| # | Rule | What it means for FlakeLedger |
|---|---|---|
| R01 | One team per person, at most 4 members, code of conduct applies | Solo entry. Register before submitting. |
| R02 | Planning before kickoff is allowed. **Competition code, agents and the SonarQube project are created inside the window** | These planning `.md` files are fine. Create the repo code, Omega agents and Sonar project on or after Dec 17, 12:01 AM IST. |
| R03 | **Tirion is the primary build tool. Agents execute on Omega** | Tirion writes the code. Name every other tool (Claude Code, Codex and so on) in the README. |
| R04 | Public repo, open-source license, README, **no committed secrets** | Use MIT or Apache-2.0. `.env` stays ignored. Scan the git history before submitting. |
| R05 | **Main passes the prescribed SonarQube quality gate. Do not modify or weaken it** | Never change gate conditions, add exclusions to dodge them, or use `NOSONAR` to pass. |
| R06 | **At least 6 consecutive unattended hours** during the event, backed by logs | The log goes in `runs/`. **Answering an agent's question during the run breaks "unattended".** |
| R07 | Video of **3 minutes or less** showing **Tirion, agents and recovery**. Submit feedback | See the demo script in Part 9. |
| R08 | No employer code, data or secrets | Use only my own code and my own fixture. |
| R09 | **Fabricated logs, staged demos or reused competition projects disqualify** | Real runs only. Label any time compression in the video. |

Clarifications (RULES):
- Other AI coding tools are allowed if Tirion stays primary and the README names them.
- A personal repo, an open-source fork or a sample app may be the maintenance *target*. The hackathon
  implementation itself must not be recycled.
- Every member registers.

### 1.3 Mandatory tools and setup (RULES §03)

| Tool | Role | Notes |
|---|---|---|
| **Tirion** (Sonar) | Primary development agent. Desktop or terminal on Windows, Linux or macOS | Free beta; model costs are separate. Windows uses the **PowerShell installer** from the Tirion docs, not the curl script. Inside Tirion run **`/config vortex`** (SonarQube in Tirion). The headless entry point is **`tirion --prompt`**. |
| **Omega** (Future AGI) | Required agent runtime. Apache-2.0, TypeScript and Python. Provides persistence, scheduling and handoffs | **Node 22.18 or newer** (this machine has 24.18). Use the **`@future-agi` scope only. Never install `@omega/*`.** |
| **SonarQube Cloud** | Quality gate on main | Free for public projects. Connect the public GitHub repo. The main-branch gate must pass. |
| **GitHub** | Public project and evidence repo | |
| **Model provider** | API key, supported sign-in, or a local model | The organizer lists ChatGPT, GitHub Copilot and Ollama options for Tirion. |

Organizer setup commands (read every install script before running it):
```
# Tirion: Windows -> PowerShell installer from https://www.tirioncode.com/docs/
npm i -g @future-agi/omega
omega setup
omega init my-night-shift
npm install @future-agi/omega-core @future-agi/omega-sdk
npm install @future-agi/omega-memory
# inside Tirion:
/config vortex
```

Omega cookbook recipes to read before designing: **39** (crash recovery), **41** (nightly scheduling),
**45** (handoffs), **46** (planner/solver/verifier), **52** (coding-agent worker, i.e. headless Tirion).

### 1.4 How it is judged (RULES §04)

Stages:
1. WeMakeDevs checks eligibility and the required artifacts.
2. WeMakeDevs builds a shortlist.
3. The organizer and sponsors score the finalists. **Top finalists may face a judge-operated recovery test.**

| Points | Judge | Focus | Evidence they want |
|---|---|---|---|
| **25** | Sonar | Tirion central to development, visible fixes, meaningful passing gate | Real commits, Tirion sessions, Sonar analysis |
| **25** | Future AGI | Agent roles, handoffs, persistence, **no repeated completed work**, readable long-run log | Checkpoint IDs, run timeline, restart trace |
| **20** | Both sponsors | How deeply coding and verification are built into the agents' work | Tirion invoked at runtime, changes controlled by the gate |
| **20** | WeMakeDevs | Practical recurring chore, trustworthy results | Reproducible real issue, tests, safe failure path |
| **10** | WeMakeDevs | Clear video within the time limit, tools and recovery visible | A timed demo with real outputs |

- **A tied total is broken by the integration score**, so the 20-point integration dimension counts twice.
- The highest total wins the combined award. Sonar picks the Tirion award; Future AGI picks the Omega award.
- Morning report and social awards are judged separately.

**Integration ladder.** Aim for "Best":
- Good: Tirion builds the project; Omega runs it.
- Better: Omega consumes SonarQube findings and responds to them.
- **Best: Omega delegates code edits to Tirion (`tirion --prompt`, recipe 52) and blocks merges until SonarQube passes.**

### 1.5 Mandatory runtime evidence (RULES §05)

- **Six-hour test:** run the real agents for 6 uninterrupted hours with no human intervention, inside the window.
  Keep timestamped records in `runs/`. If an agent asks for input, leave it unanswered.
- **Recovery test:** kill the program mid-task, restart it, and show that it continues from the last persisted step
  **without repeating completed work**. Record it for the video. **Judges may repeat it.**
- Run the recovery demo **separately** from the six-hour run.

Recommended evidence (RULES: recommended, not extra rules; FlakeLedger treats them as P0):

| Artifact | Content |
|---|---|
| Run manifest | Run ID, start and end in UTC and IST, commit SHA, config, agent and tool versions |
| Event log | Timestamp, task ID, agent role, handoff, checkpoint, result, error, retry |
| Recovery trace | Checkpoint before the stop, real process kill, restart, resumed step, completed task IDs compared |
| Quality gate | Main-branch analysis link and commit SHA. The real gate result, not a mock |
| Verification | Tests and diff before and after. Failed or blocked tasks stay visible |

### 1.6 Submission (RULES §06)

| Item | Check |
|---|---|
| Public GitHub URL | New project, license, README, setup steps, other AI tools disclosed |
| SonarQube Cloud URL | Main gate passes, event gate unchanged |
| Six-hour log | Genuine, timestamped, readable, in the repo |
| Demo video | ≤ 3 minutes: Tirion with checks, agents working, restart recovery |
| Feedback form | Feedback on **both** sponsor tools |
| Optional bonuses | X **and** LinkedIn posts; morning report in the video; star the Omega repo for the draw |

### 1.7 Prizes (RULES §07)

- Cash: **$1,500** best use of both tools, **$1,000** best use of Tirion, **$1,000** best use of Omega.
  The cash adds up to $3,500, although the headline says "$5,000". **One cash category per team.**
- Bonuses:
  - **Morning report:** AirPods 5. It has to be useful and **candid about failures**.
  - **Social:** Keychron keyboard. Post on both X and LinkedIn before closing, name the hackathon, tag
    **Sonar, Future AGI and WeMakeDevs**, and submit both links.
  - **Random draw:** star Omega before closing.
- Official example chores: tech debt, dependency updates, **flaky test repair**, issue triage, incident
  investigation, docs drift, PR checks, alert triage, config drift. Pick one that **can be demonstrated reliably**.

### 1.8 Still unknown (confirm with the organizers or on Day 1)

- The exact quality-gate conditions. Read them in SonarQube Cloud on Dec 17. The default "Sonar way" may
  include new-code conditions such as coverage, duplication and hotspot review, and they decide what code is
  acceptable.
- The authenticated submission form fields.
- How long idle stretches in the six-hour log may be.
- Whether "at least two agents on Omega" is a hard rule (B cites an event blog snippet). FlakeLedger uses 4 roles anyway.

---

## Part 2. What the three reports agree on (high confidence, adopted)

All three reports, and the rules, converge on these points:

1. **One chore, done deeply.** Don't attempt all nine ideas.
2. **A deterministic kernel with bounded AI workers.** LLMs propose; code authorizes. Scheduling, state, git,
   publishing, verdicts and report numbers are plain code. The LLM is used for the fix (Tirion) and optional prose.
3. **Tirion is called headless at runtime** from an Omega role, inside an isolated git worktree. This is the "Best" rung.
4. **An independent verifier** runs tests on the exact candidate SHA plus Sonar analysis of that SHA. A stale or
   unknown gate result counts as a fail, never a pass.
5. **Anti-cheating guards.** Reject patches that skip, delete or weaken tests, or touch CI, Sonar config or protected paths.
6. **Intent before effect.** Write the intent to the ledger before every external side effect (push, PR). On restart,
   check GitHub by a stable branch name before retrying, so a crash never creates a duplicate PR.
   Never claim exactly-once delivery.
7. **Stable task IDs and append-only ledgers.** Every state change is checkpointed. Completed steps are never repeated.
8. **Bounded autonomy.** Attempt caps (2-3), timeouts per Tirion call, a budget cap per run, and a kill switch.
9. **Draft PR, human merge.** No auto-merge. Branch protection on main requires the Sonar check.
10. **A receipt per fix.** One evidence bundle showing what was verified and **what was not**.
11. **The morning report is built from the ledger.** It is honest about failures and lists pending approvals.
12. **The recovery demo is separate from the endurance run.** Start the first six-hour attempt early (Dec 20) so one bad night isn't fatal.
13. **Honesty discipline.** No invented metrics, no "never fails" or "fully autonomous" claims. Measure first, then report.
14. **No dashboard as the product.** A CLI and reports are enough; a UI is optional polish.

---

## Part 3. Where they disagree, and the decision

| Topic | A (NightWatch) | B (Night Crew) | C (NightShift-Crew) | **Decision for FlakeLedger** |
|---|---|---|---|---|
| Chore | CI failures first, then Sonar findings | Sonar tech debt | Sonar tech debt | **Flaky test repair** (existing plan). Reasons below. |
| State store | SQLite or Postgres plus Omega persistence; avoid two competing authorities | Omega persistence, else SQLite WAL | SQLite WAL (`state/nightshift.db`) | **Omega owns workflow progress (recipe 39). Evidence and side-effect intents go in append-only JSONL ledgers.** Fall back to SQLite only if JSONL proves too weak. |
| UI | React, Fastify API, SSE, 8 nav sections | None (CLI and Markdown) | Interactive HTML morning statement | **CLI plus Markdown report, with the same report as one static HTML file (P1).** No API or SPA. |
| Agent count | 4 roles | 5 roles | 4 roles | **4 Omega roles:** Hunter, Fixer, Verifier, Reporter |
| Max attempts | 2 retries (3 total) | ≤ N | maxRetries = 2 | **3 attempts per test, then NEEDS REVIEW** |
| Runtime Tirion | "Recommended, not mandated" | Required | Required | **Required.** It is the "Best" rung and the tie-breaker. |
| Endurance date | Dec 21-22 | Dec 20 first attempt, Dec 21 official | Dec 21 | **Dec 20 first attempt, Dec 21 retry** (existing plan) |
| Language | TypeScript | TypeScript | TypeScript | **TypeScript, Node 22.18+, `node:test`** (C's vitest is not needed). **Not Rust:** Omega agents run only in TypeScript or Python (RULES §03). See Part 13. |

### Why flaky tests and not Sonar tech debt (all three reports picked tech debt or CI)

1. **Sonar already sells the tech-debt bot.** B notes that Sonar's Remediation Agent already fixes findings on a
   schedule with verified PRs, and **Sonar employees are judges**. Most entries will build "an agent that fixes Sonar
   issues", so a flaky-test crew stands out.
2. **The six-hour run has real work in it.** Reruns across seeds and orders are genuine, useful work for hours.
   Sonar findings in a small target run out, and A flags "what if there is no work for six hours?" as an open risk.
3. **A reliable, repeatable demo.** The rules say to pick a chore that can be demonstrated reliably. Seeded flakes
   reproduce on demand, and the same seed gives the same outcome.
4. **The cheating story is strongest here.** The classic fake flake "fix" is `.skip`, a retry wrapper or a longer
   timeout. Guards that block exactly that make a clear demo moment.
5. **It replays as proof.** The seeds that failed before the patch must pass after it. That is a
   before-and-after proof, not just "tests are green".

**Covering the Sonar 25 points without making Sonar the chore:**
- Every patch branch gets a SonarQube Cloud analysis. The Verifier reads its gate and new-issue count.
  That covers the "Better" rung (Omega consumes Sonar results and responds) and the "Best" rung (gate blocks the merge).
- Main is analyzed from Day 1, and Tirion fixes the findings in FlakeLedger's own code with visible commits.
  The Sonar project history then shows real findings resolved during development.
- The receipt records Sonar issues in the touched files before and after.

**If you'd rather switch to Sonar tech debt** (all three reports' choice), everything in Parts 4-8 still applies.
Swap the Hunter for a Sonar-findings planner and use B's and C's guard lists. Switching costs nothing until Dec 17.

---

## Part 4. Product definition

**FlakeLedger: flaky-test fixes that arrive with proof.** Overnight, the crew:
1. reruns a test suite under recorded seeds and orders,
2. classifies each test from evidence: consistently failing, intermittent, not reproduced, or error,
3. hands each confirmed intermittent test to Tirion for a fix on its own branch,
4. proves the fix by replaying the exact seeds that failed, plus fresh seeds,
5. guards against fake fixes,
6. waits for the SonarQube gate,
7. opens one draft PR with a receipt,
8. survives being killed at any step without repeating work,
9. writes an honest morning report.

**A human always merges.**

Users: the maintainer (configures and merges), the reviewer (reads receipts), and the judge (runs `verify-run` and repeats the recovery test).

Out of scope for the event: web dashboard, multi-repo, auto-merge, RAG or vector DB, other chores, a GitHub App, Postgres.

---

## Part 5. Architecture

```
Omega schedule (recipe 41)
   │
   ▼
HUNTER ──runs attempts──► ledger/attempts.jsonl  (runKey = commit+testId+seed+order)
   │ verdict = intermittent (deterministic rules)
   │ handoff (recipe 45)
   ▼
FIXER ──tirion --prompt (recipe 52), git worktree fix/<testId>, timeout──► candidate diff
   │ handoff
   ▼
VERIFIER  1 guards (diff policy + test inventory)  ─fail─► back to FIXER (≤3 attempts) or NEEDS REVIEW
          2 replay failing seeds + N fresh seeds
          3 publisher: intent → push branch → intent → draft PR   (ledger/effects.jsonl)
          4 poll SonarQube Cloud gate for the PR head SHA
   │ handoff
   ▼
REPORTER ──► runs/<runId>/morning-report.md (+ .html), receipts/*.json, manifest.json
                      │
GitHub branch protection: Sonar check required on main, no auto-merge ──► HUMAN merges
```

Roles (Omega agents, recipe 46 pattern):

| Role | LLM? | Does | Never does |
|---|---|---|---|
| **Hunter** | Optional: writes a cause hypothesis from failure logs. The verdict is always rule-based | Runs one test per attempt and appends to the ledger. Classifies | Edits code |
| **Fixer** | Yes, through Tirion | Builds a bounded prompt and calls Tirion headless in a worktree | Pushes, holds the GitHub token, edits tests or config |
| **Verifier** | No | Guards, seed replay, the publisher step, Sonar polling | Accepts a model's claim of success |
| **Reporter** | Optional for prose only | Report and receipts, with every number computed from the ledger | Invents or estimates numbers |

### 5.1 Task state machine (every transition = checkpoint + ledger line)

```
DETECTED → QUEUED → PATCHING → PATCHED → GUARD_OK → REPLAY_OK → PUSH_INTENT → PUSHED
        → PR_INTENT → PR_OPEN → SONAR_PENDING → READY_FOR_REVIEW
Fails: REJECTED_BY_GUARD | REPLAY_FAILED | SONAR_FAILED → retry (attempt ≤ 3) else NEEDS_REVIEW
Other terminal states: NOT_REPRODUCED, ERROR (runner crash or timeout), STALE (base commit moved)
```

### 5.2 Ledgers (append-only JSONL, one line per event, fsync per append)

| File | Key | Fields |
|---|---|---|
| `attempts.jsonl` | `runKey = commit+testId+seed+order` | testId, commit, seed, order, startedAt, endedAt, outcome (pass, fail or error), durationMs, logHash |
| `events.jsonl` | `seq` | ts (UTC), runId, taskId, role, action, from→to state, checkpointId, evidenceRef, error, retry, `prevHash`, `hash` |
| `effects.jsonl` | `effectKey = taskId+kind+candidateSha` | kind (push or pr), phase (INTENT, DONE or RECONCILED), externalId (PR number or URL), ts |
| `receipts/<taskId>.json` | receiptId | see 5.4 |
| `runs/<runId>/manifest.json` | runId | start and end in UTC and IST, commit SHA, config hash, Node, Omega, Tirion and model versions |

Resume rules (from PLAN plus A, B and C):
- Skip runKeys that are already done.
- Drop a half-written last line.
- Compute every count from unique keys.
- For any effect with INTENT and no DONE, query GitHub by branch `fix/<testId>` (and the PR head) before acting.
  If it already exists, adopt it (RECONCILED). Otherwise do it.

`prevHash` and `hash` form a sha256 chain: `hash = sha256(prevHash + canonical line)`. It costs a few lines and
makes later edits detectable. A hash chain alone doesn't prove authenticity; cross-links to GitHub PR timestamps
and Sonar analysis IDs back it up.

### 5.3 Guards (deterministic, fail closed; the core differentiator)

Patches are rejected when any of these are true. Each rejection is logged and shown in the report:
- Adds `.skip`, `.todo`, `{ skip: true }`, `test.only`, or comments out a test.
- Adds or raises retries anywhere (runner config, wrapper loops around assertions).
- Raises a timeout beyond a set limit. This is a knob; the default is "no increase".
- The number of tests or assertions in the touched file drops. Compare the test inventory before and after.
- Touches protected paths: `.github/**`, `sonar-project.properties`, any lockfile, test-runner config, `ledger/`, `runs/`, the guard code itself,
  `package.json` scripts, `.npmrc`, `node_modules/`, or preload hooks (`--require`, `--import`, `NODE_OPTIONS`). See Part 13.
- Adds `NOSONAR`, `eslint-disable`, `@ts-ignore` or `@ts-expect-error`.
- The diff is over a set size (a knob; for example 80 lines). Oversized diffs go to NEEDS REVIEW instead of being retried forever.
- Path traversal, symlinks, or files outside the worktree.

### 5.4 Fix receipt (in the PR body and in `receipts/`)

```
receiptId, taskId, runId, roles: hunter→fixer→verifier→reporter
test:     {id, file, verdict, failedSeeds[k of N], passedSeeds, causeHypothesis (labelled as hypothesis)}
change:   {branch, baseSha, candidateSha, files, +/-, diffHash}
guards:   {result, testsBefore/After, assertionsBefore/After, rulesHit[]}
replay:   {failingSeedsNowPass k/k, freshSeeds M/M, missProbability=(1-p)^M from observed fail rate p}
sonar:    {analysisId, gate, newIssues, link}
tirion:   {version, model, attempts, durationMs, exit, cost or calls}
notVerified: [ ... ]   ← always present, even if empty
status:   READY_FOR_REVIEW | NEEDS_REVIEW, prevHash, hash
```
`missProbability` keeps the claim honest: "0 failures in M runs" is evidence, not proof that the flake is gone.

### 5.5 Morning report (`runs/<runId>/morning-report.md`, plus an HTML copy as P1)

It contains:
- Shift window (UTC and IST) and attempts run.
- Verdict counts.
- Fixes proposed with PR links and receipts.
- Guard rejections.
- Failures and errors **listed, not hidden**.
- Recovery events with duration.
- Duplicate side effects (should read 0, measured).
- Tirion calls or cost against the cap.
- Sonar status per PR and on main.
- **Pending approvals.**
- A line saying the counts reconcile with the ledger, or listing the discrepancies.

---

## Part 6. Features by priority

| P | Feature | Source | Why |
|---|---|---|---|
| **P0** | Fixture: flaky tests of several real classes (shared state or order, timing race, unseeded randomness, date or timezone), plus always-failing and always-passing controls, clearly labelled | PLAN, A (12-task benchmark idea) | A reliable, reproducible demo |
| P0 | Hunter runner, ledger, deterministic verdicts, `error` kept separate | PLAN | Usefulness, trust |
| P0 | Four Omega roles with handoffs and schedule (recipes 41, 45, 46) | All | Omega 25 |
| P0 | Headless Tirion Fixer in a worktree with timeout and attempt cap (recipe 52) | All | Integration 20, tie-break |
| P0 | Guards (5.3) | B (Integrity Guards), C (Anti-Cheat Canary) | Trust, DQ protection |
| P0 | Seed replay proof | PLAN, A (counterfactual proof) | Trust |
| P0 | Publisher with intent ledger and reconciliation by branch | All | Zero duplicate PRs |
| P0 | Sonar gate polled per PR. Branch protection on main | All | Sonar 25, "Best" rung |
| P0 | Resume after a kill (recipe 39) plus `--chaos-kill-at=<STATE>` | B (chaos), C (flag) | The recovery test, which judges may repeat |
| P0 | Budget caps: Tirion calls, wall time per call, attempts | A, C | Safe overnight |
| P0 | Run manifest, event log, receipts, morning report | RULES, all | Required evidence |
| P0 | Secret redaction: replace the values of known secret env vars in every log, prompt and PR body | A, C | No secrets in logs |
| P1 | `verify-run runs/<id>`: checks the hash chain, timestamp gaps over a threshold, a span of at least 6h, receipts against GitHub PRs | B | Judges can check the logs themselves |
| P1 | `.flakeledger/STOP` kill switch (drain, checkpoint, flush report) | C | Safe ops |
| P1 | Review budget: at most N open bot PRs | B, C | Reviewer load |
| P1 | HTML morning report from the same data | C | AirPods bonus |
| P1 | `submit-check`: license, README sections, Sonar link, log span, recovery evidence present | B | Don't lose compliance points |
| P2 | omega-memory of which fix patterns worked per flake class | C | Only after P0 works |
| P2 | A second real target (my own repo or a fork with real flaky tests) | RULES clarification | Extra usefulness |
| Cut | Web dashboard/API, SQLite, Postgres, multi-repo, model router, RAG, confidence ladder, shadow or canary modes, freeze calendar, CSV spend export | A, B, C | Too much for a solo week. Cut first. |

**Never cut:** guards, receipts, intent ledger and reconciliation, recovery, the six-hour log, the passing main gate, the demo video.

---

## Part 7. Security and failure handling (minimum that is still real)

**Security:**
- The Fixer worktree gets **no tokens**. It never pushes and never gets the GitHub or Sonar token in its environment.
- Only the publisher code holds a fine-grained GitHub PAT scoped to this repo (contents on `fix/*` and PR write).
  Branch protection blocks writes to main.
- The Sonar token is read-only.
- Test output and file content go into prompts as delimited, untrusted data. Commands run as argv arrays, never as shell strings.
- Pin dependency versions, commit the lockfile, use only the `@future-agi` scope, and read install scripts before running them.
- Tirion must run **non-interactively**. It must never block waiting for an answer: an unanswered question means a
  timeout, then the attempt is counted and the run moves on. Confirm the real flag with `tirion --help`. C proposes
  `--prompt-permission-mode fail-on-ask --format result-json --timeout 300`. **These flags are now confirmed in the Tirion docs (Part 14).**

**Failure handling:**

| Failure | Response |
|---|---|
| Process killed or power loss | Restart → reload the Omega checkpoint → reconcile INTENT effects with GitHub → resume the next step |
| Half-written ledger line | Drop it on load |
| Tirion hangs or asks a question | Timeout, kill the process tree, count the attempt, retry until the cap, then NEEDS REVIEW |
| Same failure twice (same normalized error hash) | Stop retrying that test (C's loop watchdog) |
| Sonar down, or gate missing for this SHA | Keep the PR in SONAR_PENDING and back off. **Never mark it passed** |
| GitHub error or lost response | Look up the branch or PR before retrying. Never create a second one |
| Model API 429 or 5xx | Exponential backoff with jitter, then defer the task |
| Token expired (401/403) | Stop side effects, log, and continue the safe work (reruns) |
| Base commit moved | Mark the candidate STALE and re-verify. Never reuse old evidence |
| Runner crash or timeout during a test | Outcome `error`. It is never counted as a test failure |

---

## Part 8. Testing and acceptance

`ACCEPTANCE.md` stays the checklist. These items are added from the reports:
- [ ] Guard fixtures: a planted patch adds `.skip`, adds a retry loop, deletes an assertion, or edits `sonar-project.properties`. Each one is rejected and logged.
- [ ] `--chaos-kill-at` for every state in 5.1. Each restart leads to no repeated runKey, **no duplicate branch or PR**, and the same final counts.
- [ ] A crash between PR creation and the DONE line → restart adopts the existing PR (RECONCILED).
- [ ] Sonar unavailable or gate missing → the task stays SONAR_PENDING and the report shows it.
- [ ] Secret redaction: a fake token placed in the env never appears in any `runs/` file or PR body.
- [ ] Report numbers equal a recount of the ledger (already in ACCEPTANCE).
- [ ] `verify-run` passes on the real six-hour log and fails on a copy with one edited line.

---

## Part 9. Evidence, demo and judge questions

**Six-hour run protocol:**
- Plug in the laptop and turn off sleep (`powercfg /change standby-timeout-ac 0`, and set the lid action to do nothing).
- Commit the manifest at the start.
- Write a heartbeat event every few minutes, so idle time is visible and honest.
- Don't touch anything. Don't answer any prompt.
- Commit `runs/<runId>/` afterwards. Never edit those files.

**Three-minute video (RULES plan, merged with A, B and C):**

| Time | Show |
|---|---|
| 0:00-0:20 | The problem: flaky tests waste CI time and get "fixed" with `.skip`. FlakeLedger's goal |
| 0:20-0:55 | Tirion building the project with Vortex/Sonar checks, a real commit, the Sonar project |
| 0:55-1:30 | Omega roles and handoffs in the event log. The six-hour log timeline |
| 1:30-2:15 | **Real kill mid-task → restart → resumes at the checkpoint, no duplicate PR** (separate recording) |
| 2:15-2:45 | Receipt in a draft PR: replayed seeds, a guard rejecting a `.skip` patch, the Sonar gate. The morning report |
| 2:45-3:00 | Repo, license, main gate green, limitations |

Label any sped-up footage as sped up.

**Judge questions:**

| Question | Answer |
|---|---|
| Why not Trunk or retries? | Detection and quarantine exist (A, [13]). FlakeLedger fixes the cause, proves the fix by seed replay, and blocks fake fixes |
| How do you stop cheating? | Deterministic guards: test and assertion inventory, forbidden tokens, protected paths, gate config the Fixer cannot reach. Demo a real rejection |
| Is the fix correct? | The failing seeds now pass, plus fresh seeds, plus Sonar. That lowers risk but doesn't prove correctness, so a human merges |
| Crash after the PR was created? | The intent was written first. On restart the PR is found by branch and adopted. Zero duplicates, measured |
| Are the six hours real? | Hash-chained, timestamped, heartbeats, cross-linked to GitHub and Sonar IDs. `verify-run` checks it |
| What does the model see? | Only the test file, the code under test and the failure logs from my own public repo |

---

## Part 10. Schedule (IST): PLAN.md's, with the reports' gates

| Day | Build | Gate (must be true before moving on) |
|---|---|---|
| Dec 16 (tonight) | Planning only. Register. Decide the license | Nothing created that the rules forbid |
| **Dec 17** | Install Tirion (PowerShell) and Omega. `/config vortex`. New public repo and Sonar project. **Read the real gate conditions.** Read recipes 39/41/45/46/52 and `tirion --help`. Fixture, runner, ledger | **G1:** a real Omega handoff, one real `tirion --prompt` call, the Sonar main analysis runs, one run in the ledger |
| Dec 18 | Verdicts, Omega roles, resume plus `--chaos-kill-at` | **G2:** the kill/restart acceptance test passes |
| Dec 19 | Fixer (Tirion headless), guards, replay, publisher with intent ledger, Sonar polling, receipt. 30-minute unattended rehearsal | **G3:** one real draft PR with receipt, one guard rejection, no duplicate PR in crash tests |
| **Dec 20** | Morning report, manifest, heartbeat. **First six-hour run (evening)** | Log and report in `runs/` |
| Dec 21 | Fix what the run showed. `verify-run`, STOP, HTML report. Rerun if needed. Record the recovery demo separately | A clean six-hour log and a passing main gate |
| Dec 22 | README (setup, recovery, tool disclosure), demo video, draft social posts | Everything is ready for my review |
| Dec 23 | Buffer. Final gate check, feedback form, posts, star Omega, **submit early** | Submitted well before 11:59 PM IST |

If time runs short, follow the cut order in Part 6. Never cut verification or evidence.

---

## Part 11. Discarded or downgraded from the reports (and why)

- **Unverified statistics.** C cites "Faros +441% review time", "82% of tech leaders…", "Stanford 1,000× tokens",
  "$15-40/hr loops" and "42% of code". B cites "96% don't trust AI code" and others. C also claims "cuts review time 50%+"
  and "cuts token waste 40-60%". None of these were checked against their sources. **Keep them out of the README,
  video and posts** unless I open the source and confirm it. A's Stack Overflow and METR citations include links
  and caveats; use only those, with A's caveats.
- **Marketing language** such as "Paytm-grade", "fintech-grade", "1st-place guaranteed", "never fails" or "fully
  autonomous". B's own wording rule forbids this.
- **Invented interfaces.** (C's Tirion flags turned out to be real, see Part 14) `omega validate`/`eval` and Omega `modelRouter`; B's "Omega persistence
  if validated". **Do not code against any of them until `--help` or the docs confirm them.**
- **A's production layer** (React app, Fastify API, SSE, RBAC, OIDC, tenant isolation, SLOs) is a post-event roadmap,
  not hackathon scope.
- **C's SQLite schema and spend ledger in USD.** Providers may not report cost. Cap calls and time instead, and record usage when it is available.
- **B's "we have already done it dozens of times"** may be said in the video only if the chaos test log proves it.

---

## Part 12. Day-1 validation list (before writing the adapters)

- [ ] `node -v` ≥ 22.18. Tirion installs on Windows. `tirion --help` shows the real headless flags, the output format, and how auth works unattended.
- [ ] Omega: `omega setup`/`init` work. Whether a paid model key is needed. **Ask before spending money.**
      How checkpoints and resume work (recipe 39), how scheduling works (41), what a handoff looks like (45, 46), what the worker looks like (52).
- [ ] SonarQube Cloud: free public project. Automatic analysis vs CI analysis. **PR and branch analysis on the free plan.**
      Gate status API per PR (`api/qualitygates/project_status` with `pullRequest`). The real gate conditions.
- [ ] GitHub: fine-grained PAT scopes; branch protection requiring the Sonar check.
- [ ] The laptop stays awake and online for 6+ hours.

If a sponsor integration can't be shown, **say so and ask the organizers**. Never simulate tool output.

---

## Part 13. Lessons from CodeKiln (my earlier project), and the language choice

CodeKiln (https://github.com/loktrishal-05/CodeKiln, Python, Dec 2026) is a different product: a factory that
builds AI-agent benchmark tasks. Its trust machinery solves the same problem FlakeLedger has:
*a model proposes; only execution decides.*

**Reuse rule.** Carry over **ideas only. Do not copy code.**
- R09 disqualifies reused competition projects, and R02 requires competition code to be written inside the window.
- CodeKiln was itself built for a judged event (its ADR-002 mentions hackathon judges).
- The language changes from Python to TypeScript anyway, so Tirion writes everything fresh.

| CodeKiln idea (file) | What FlakeLedger does with it | Priority |
|---|---|---|
| "No ledger status is ever set from what a model says" (README, `states.py`) | Same rule for every state in 5.1. Use it as the README motto | P0 |
| Flaky = outcome differs across runs (`three_state_gate._flaky`) | The Hunter's intermittent verdict is exactly this, over seeds and orders. A runner crash stays `error` | P0 |
| Three-state gate A/B/C (`three_state_gate.py`) | Before patching, **re-confirm on base** that the recorded failing seeds still fail (state A). After patching, they pass ×N (state C). If base no longer fails, mark STALE and don't patch | P0 |
| Execution-guided bounded repair, max 2 (ADR-008, `repair.py`) | A retry gives Tirion capped *real* evidence (failing-seed output tail, or the guard rule hit), never "try again". Raised CodeKiln's yield from 0/6 to 5/8 | P0 |
| Red team: canned cheats must score 0 (`red_team.py`) | **`flakeledger redteam`** pushes planted cheat patches through the real Verifier: `.skip`, a retry loop, a deleted assertion, a timeout bump, a `sonar-project.properties` edit, a `package.json` test-script edit, a ledger edit. It writes `runs/redteam.json` ("N/N blocked"). This is judge evidence and the demo's guard moment | P0 |
| Verifier never reuses the worker's filesystem; grades only the diff (`verifier_sandbox.py`) | The Verifier applies Tirion's diff to a **fresh** worktree before replay. Docker with no network and dropped capabilities is P1 if Docker works on this machine | P0 (fresh worktree) |
| Forbidden verifier paths (`pyproject.toml`, `.pth`, `sitecustomize`, workflows) | Node equivalents go in the guard list (5.3): `package.json` scripts, `.npmrc`, preload files (`--require`, `--import`, `NODE_OPTIONS`), `node_modules/`, test-runner config | P0 |
| Secret and host-path scrubber (`scrubber.py`: `sk-`, `ghp_`, `AKIA`, `C:\`, `/Users/`) | Redact secret values **and** the home path (`C:\Users\<name>`) from everything in `runs/` and PR bodies. Public logs must not leak my username or paths | P0 |
| Idempotency key = sha256(repo\|commit\|mode\|slot) (`db.py`) | Same pattern as runKey and effectKey | P0 |
| Concurrency 1 by default, watchdog timeouts, temp cleanup in `finally` (ADR-005) | One worker, timeouts on every subprocess, kill the process tree on timeout | P0 |
| Budget ledger: hold → debit → release, `BudgetExceeded`, allocation kept on resume (`billing/ledger.py`) | Reserve a Tirion call (count and wall time) before it starts. The cap survives restarts. Record tokens or USD only if Tirion reports them | P0 (counts) |
| Rejected candidates kept with exact reasons; results table up top with real numbers (README) | The morning report and README lead with a real results table. Every NEEDS_REVIEW and guard rejection is listed with its reason | P0 |
| `doctor` with fix hints (`doctor.py`), `status --json` | `flakeledger doctor` checks Node, git, Tirion, Omega, tokens and Sonar reachability. Useful on Day 1 and for judges | P1 |
| Parse JUnit only after rejecting DOCTYPE/ENTITY (ADR-006) | Avoid XML altogether: use `node:test`'s `run()` API or a JSON or TAP reporter | P0 (by design) |
| 90% coverage gate in CI, CI on Windows, Linux and macOS | The Sonar gate may require **coverage on new code**. If so, send lcov from `node --test --experimental-test-coverage` through CI-based analysis. Check on Day 1 | P0 if the gate needs it |
| Self-contained `report.html` on GitHub Pages | The morning report HTML (P1). Pages hosting is P2 | P1/P2 |
| `CLAUDE.md`: branch plus PR, never commit to main, no new dependency until needed | Give Tirion an `AGENTS.md` with the same rules | P0 |

Not carried over: Harbor, mutation probing, multi-model solve rates, the portal, OIDC, the job queue, S3 storage and
MCP server. They belong to CodeKiln's product, not this chore.

### Language: TypeScript, not Rust (and not Python)

- **Omega agents run only in TypeScript or Python** (RULES §03). Rust could not host the agents. It would be a
  second binary next to them, with a second toolchain (cargo and MSVC on Windows) and more for Tirion to build in 7 days.
- **Speed isn't the bottleneck.** Time goes to running tests and waiting on Tirion and the model. The orchestrator is
  idle almost all the time.
- **Rust's safety doesn't touch this project's threats.** The risks are prompt injection, leaked tokens, fake fixes,
  shell injection and duplicate PRs. Rust's memory safety fixes none of them. Guards, least-privilege tokens, argv-only
  execution and the intent ledger do.
- **TypeScript beats Python here** (even though CodeKiln is Python) because the organizer's Omega setup is npm only
  (`@future-agi/omega-core`, `-sdk`, `-memory`), and the fixture and its runner are Node.

---

## Part 14. Verified facts (official docs read 16 Dec 2026, ~22:20 IST)

These replace the earlier "unverified" notes where they overlap. Sources: tirioncode.com/docs (automation,
providers, vortex, platforms), github.com/future-agi/omega (README, cookbook 39/41/45/46/52), docs.sonarsource.com
(plans, automatic analysis, GitHub Actions, quality gates, web API).

### Tirion (latest 0.5.0.983, released 16 Dec)

- **Install on Windows:** a PowerShell script from `raw.githubusercontent.com/tirioncode/tirion`. No admin needed.
  CLI goes to `%LOCALAPPDATA%\Programs\tirion`, data to `%LOCALAPPDATA%\Tirion`. Archives are SHA-256 checked and
  binaries are Authenticode-signed by SonarSource. Use `-NoApp` for the CLI only. Check with `tirion doctor --json`.
- **Providers (31):**
  - Sign-in: ChatGPT plan, Claude plan, Copilot, Kimi, MiniMax.
  - API key: OpenAI, Anthropic, **Gemini**, **Groq**, DeepSeek, OpenRouter and others.
  - Local: Ollama.
  - Custom OpenAI-compatible.
  - Commands: `tirion auth login --setup`, `tirion auth set <provider>`, `tirion auth status`.
  - CI with no saved sign-in: name the key variable in a provider profile in `user-settings.toml`.
- **Headless (confirmed):** `tirion --prompt "<task>"` (or `--prompt @file`).

  | Flag | Effect |
  |---|---|
  | `--format result-json` | One JSON object: `final_text`, `outcome`, `session_id`, `usage` (cost) |
  | `--format jsonl` | Events as they happen |
  | `--timeout <s>` | Exits 143 when time runs out |
  | `--cd <dir>` | Working folder |
  | `--access` | Manual, Workspace, Auto or Full |
  | `--mode ask` | Read-only |
  | `--resume <id>`, `--allow-network` | Resume a session; allow network use |
  | **`--prompt-permission-mode fail-on-ask`** | Refuses every request that would need approval; exits 1. **The default allows one such request automatically**, so use fail-on-ask |

  **Exit codes:** 0 ok, 1 failed or refused, 2 bad usage, 3 unknown name, **75 provider connection lost (safe to rerun)**, 130/143 signal or timeout.
  Not documented: a `--model` flag for headless runs, the default timeout, and what happens if the agent asks a free-form question.
- **Vortex (SonarQube in Tirion):** a three-phase process during a task: guide (rules and dependency checks before
  editing), verify (Sonar analyzes changed files), solve (the agent fixes the issues it introduced).
  - Interactive setup: `/config vortex`.
  - **Headless setup:** env vars `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_CLOUD`=eu|us, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT`,
    or save once with `tirion vortex setup --cloud eu --organization <org> --project <key>` (token on stdin).
  - Check readiness with `tirion vortex status`. Note that it sends whole changed files to SonarQube.
  - **FlakeLedger's Fixer runs Tirion with Vortex on.** Each runtime fix is then Sonar-guided as well as Sonar-gated.

### Omega (CLI 1.0.1)

- **Windows support is partial**: CI runs only the subagent tests on Windows. **Day 1 spike: run recipe 39 natively.
  If it fails, run Omega under WSL2 Ubuntu**, which is installed but stopped.
- **Setup:** `omega setup` is interactive. `omega login <vendor> --api-key --key …` works in scripts.
  The keyless `echo` model works offline.
- **Keys:** `GEMINI_API_KEY` (`google:<model>`) and **`GROQ_API_KEY`** (`groq:…`) are **already set on this machine**,
  so the Omega agents can run on free tiers. Other options: openai, anthropic, openrouter, deepseek, ollama, `openai-compatible:` plus a base URL.
- **API:**
  - `agent({id, instructions, model, tools, handoffs, handoffPolicies})`. Declaring handoffs adds an `omega_handoff` tool.
  - `tool({name, inputSchema, execute})`, `createOmega({providers, agents})`, `app.run(id, input, {maxHandoffs})`.
  - `defineWorkflow({id, steps, edges})` with `inputStep`, **`toolStep` (plain code, no LLM)**, `agentStep`, `outputStep`.
  - `AgentWorkflowRunner({runtime, agents, onEvent})` and `runner.resume(workflow, {input}, {checkpoint})`.
  - Also `DurableRunController`/`DurableRunWorker` with `FileDurableRunStore`.
- **Recipe 39 (crash-safe):** checkpoints come through `onEvent` `workflow.checkpointed`. Save them with
  write-tmp-then-rename plus a `checkpoints.jsonl` history. On resume, completed nodes are skipped. **The step that was in
  flight runs again**, so it needs an idempotency key. That is exactly why FlakeLedger has the effects ledger.
- **Recipe 41 (nightly):** Omega has no clock. Cron calls `omega durable-task due-run … --schedule-file` and then
  `omega worker`. **On Windows use Task Scheduler or a plain loop.**
- **Recipe 45:** handoffs with an allowlist and `handoffPolicies` (`requireApproval`). The handoff chain shows up in `metadata.handoffChain`.
- **Recipe 46:** `defineTeam({agents:[planner,solver,verifier], handoff:"previous"})`. It is sequential. A rejected
  verdict does not fail the run, so our own code must check the verdict.
- **Recipe 52:** `CommandSubagentRunner` with `SubagentSupervisor` (start, wait, cancel) and `FileSubagentSessionStore`
  supervises a CLI subagent. **This is how the Fixer runs `tirion --prompt`.**
  `omega subagent replay-compare` and `omega workers recovery-plan` also exist.

**FlakeLedger mapping:**
- One Omega workflow per shift.
- The Hunter, Verifier and publisher are `toolStep`s (deterministic).
- The Fixer is a recipe-52 subagent running Tirion.
- The Reporter is an `agentStep` on Groq or Gemini for prose only, with numbers computed in code.
- The roles are also declared as agents with explicit `handoffs`, so the event log shows the handoff chain.
- Checkpoints go to `.flakeledger/checkpoint.json` (tmp + rename) and the history to the events ledger.

### SonarQube Cloud

- **Free plan:**
  - Unlimited public projects. **Main-branch analysis only.**
  - **PR analysis only for PRs targeting main.** That fits, since every fix PR targets main.
  - No custom gates (fine, we must not change the gate anyway).
- **Automatic analysis does not support coverage**, while the default "Sonar way" gate includes **new-code coverage ≥ 80%**.
  The other conditions: duplication ≤ 3%, A ratings, hotspots reviewed. Coverage and duplication are ignored below
  20 new lines. Therefore:
  - **Use CI-based analysis:** GitHub Actions `SonarSource/sonarqube-scan-action@v7`, `SONAR_TOKEN` secret, and
    `sonar-project.properties` with `sonar.projectKey`, `sonar.organization` and
    `sonar.javascript.lcov.reportPaths=coverage/lcov.info` from `node --test --experimental-test-coverage --test-reporter=lcov`.
  - **Keep code coverage at 80% or above from the first commit.**
  - Never enable automatic analysis and CI analysis together.
- **Required check name:** `SonarCloud Code Analysis`. Require it in a branch ruleset on main.
- **API:** `GET https://sonarcloud.io/api/qualitygates/project_status?projectKey=…&pullRequest=<n>` returns `projectStatus.status`
  as OK, WARN, ERROR or NONE. NONE or missing means **unknown, never a pass**.
  Unconfirmed: the auth header (try a Bearer token) and how to read the analysed SHA (`api/ce/task`, `api/project_analyses/search`).
  Fallback: the GitHub check run for the PR head SHA. Its conclusion is tied to the exact SHA.

---

## Part 15. Completeness audit: items from the reports not yet captured above

Checked word by word against A, B, C, RULES and CodeKiln. These were missing or only implied:

- **A:** if Sonar needs a PR to analyze, open it as a **clearly unverified draft** and update the status after the gate.
  So the PR body is marked "UNVERIFIED: awaiting SonarQube" until the gate result is known. **Never substitute a local scan for the Cloud result.**
- **A:** a heartbeat shows the process is alive but **does not prove useful work**. The report separates heartbeat lines from work lines.
- **A:** targets, not claims: zero duplicate PRs in ≥5 injected crash cases; restart-to-resume under 120 s on healthy dependencies (measured).
- **A:** metrics to report, measured only:
  - verified fix rate (verified / eligible)
  - regression rate
  - recovery success (resumes / injected kills)
  - duplicate effects
  - median time to fix
  - Tirion calls or cost per verified fix
  - interventions (must be 0 in the six-hour run)
  - gate integrity
- **A:** benchmark idea, scaled to flaky tests. Fixture of ~10 labelled cases:
  - 5 real flake classes (order or shared state, timing, randomness, date or timezone, async leak)
  - 2 always failing
  - 2 always passing
  - 1 "stale" case (fixed on base mid-run)

  Freeze the expected verdicts in a manifest before the first run.
- **A:** human rejection of a PR → record the reason and don't automatically re-propose the same fix. Retention of
  evidence: keep everything until judging ends.
- **B:** **PR bodies state AI authorship** (Tirion, plus the model if reported).
- **B:** a failure fingerprint (normalized error hash) groups repeated failures. The same fingerprint twice means stop
  retrying (C's "3 AM loop watchdog").
- **B:** the morning statement shows **MATCH or a discrepancy list** after reconciling the ledger against GitHub PRs.
- **B:** wording rules apply to the README, video and posts. No "never fails", "fully autonomous" or "better than X".
- **C:** feed Tirion only the test file, the code under test and the failing-seed output. Put the repo rules in an
  `AGENTS.md` of 16 KB or less.
- **C:** budget warning at 75%, hard stop at 100%. Retry 429, 5xx and exit 75 with exponential backoff and jitter.
  A `WAITING_EXTERNAL` state for outages. A one-line `git revert <sha>` in each receipt.
- **RULES:** Stage 3 judges may operate the recovery test themselves. The README needs a **copy-paste recovery demo**
  (`flakeledger chaos --kill-at PATCHING` then `flakeledger resume`).
- **CodeKiln (Windows lessons):**
  - Add `.gitattributes` with `* text=auto eol=lf`. CRLF would break hash chains and diffs.
  - Always read and write files as UTF-8 with `\n` line endings.
  - Run CI on ubuntu and windows.
  - Enable CodeQL (free on public repos).
  - Add `SECURITY.md` and `CONTRIBUTING.md`.
  - Use pre-commit secret scanning (`gitleaks` in CI is enough).
- **Post-event (A):** interview 5 maintainers. Production stages: GitHub App, containers, Postgres, more chores. These
  are README roadmap lines only, not claims.

---

## Part 16. How the build is run: an orchestrated multi-agent build

**Rule R03 comes first:** Tirion is the primary builder. Every feature PR's code is written by `tirion --prompt`.
The other agents support it and are named in the README:

| Agent | Model | Job | Never |
|---|---|---|---|
| **Tirion** (headless, Vortex on) | ChatGPT plan or Gemini key | Writes all feature code and tests, one PR per task | — |
| Codex CLI: **two accounts**, `codex exec` (account 1) and `codex2 exec` (account 2, `cmd.exe /c codex2`, own `CODEX_HOME`) | ChatGPT plans | Reviews each PR diff against MASTER_REPORT and ACCEPTANCE. Reports bugs. Alternate accounts per PR; on a rate limit, switch to the other | Writes feature code |
| OpenCode (`opencode run`) | Non-GPT, non-Claude free models (e.g. `opencode/deepseek-v4.1-flash-free`, Qwen) | Second review, adversarial tests (red-team cheat patches), docs checks | Writes feature code |
| agy (`agy -p --mode auto`) | Antigravity default | Research questions; checks Omega and Tirion API usage against the docs | Writes feature code |
| Claude Code (orchestrator) | — | Plans tasks, writes Tirion prompts, runs the checks, merges green PRs, keeps the logs | Writes feature code |

**Loop per task:**
1. Write a precise task prompt.
2. `tirion --prompt @task.md --format result-json --prompt-permission-mode fail-on-ask --access workspace --timeout 1800`
   runs on branch `feat/<task>`.
3. Run `npm test` and lint locally.
4. Codex and OpenCode review.
5. Tirion fixes the review findings.
6. Push and open a PR. CI and Sonar run.
7. Squash-merge when CI and Sonar are green.

Every Tirion result JSON (session ID, usage) is kept in `dev-log/` as development evidence for the 25-point Sonar dimension.

**Laptop safety rules (enforced before every launch):**
- **Only one heavy worker at a time**, at BelowNormal priority. No local models, no Docker during the overnight build.
- **Pause when:** free RAM < 2 GB, **the charger is unplugged and battery < 40%**, or CPU sits above 90% for more than 5 minutes.
- Every subprocess has a timeout. Delete scratch clones and temp downloads after use.
- Never close the user's own apps.

## Part 17. Build status (updated after every merged task)

Every task is written by Tirion (headless, session ids in `dev-log/`), reviewed by Codex/OpenCode and merged through a PR once CI is green. A status reads "done" only when the code is merged and its tests run green in CI.

| Task | What | Status | PR | Evidence |
|---|---|---|---|---|
| T01 | Scaffold, CLI entry, CI (Ubuntu+Windows, gitleaks), AGENTS.md, license | done (6/6 tests local) | #1 | dev-log/T01.json, T01-fix.json; Codex review: 5 findings, 4 fixed, 1 not applicable (squash merges) |
| T02 | Seeded flaky fixture + runner | done (19/19 tests) | #2 | dev-log/T02.json, T02-fix.json; Codex2 review: 6 findings, 4 fixed, 2 deferred (scrubbing lives in the T03 ledger; taskkill fallback) |
| T03 | Hash-chained append-only ledger + scrubber | done (31/31 tests, ledger 100% lines) | #3 | dev-log/T03.json, T03-fix.json; OpenCode review (free non-GPT model): 10 findings, 9 fixed (runKey now includes order) |
| T04 | Hunter shift, verdicts, morning report, CLI | done (42/42 tests; 20-seed shift: MATCH vs MANIFEST, resume adds 0) | #4 | dev-log/T04.json, T04-fix.json; Codex review: 12 findings, 10 fixed (run lock, atomic manifest, two-way reconcile, verdict snapshot) |
| T05 | Chaos kill + resume recovery test | done (46/46 tests; recovery demo verified in sh and PowerShell) | #5 | dev-log/T05.json, T05-fix.json; Codex2 review: 6 findings, 5 fixed (real forced kill on Windows, --chaos-kill-at, strict checker) |
| T06 | Anti-cheat guards + redteam | done (68/68 tests; redteam blocks 14/14 cheats, legit fix passes) | #6 | dev-log/T06.json, T06-fix.json; OpenCode review: 6 findings, 4 fixed (skip variants, try/catch and forEach retries, resolved timeouts), 1 rejected (sorting is the correct fix) |
| T07 | Omega crew + checkpointed workflow | done (75/75 tests; real run: checkpoints + handoff chain on Omega, MATCH) | #7 | dev-log/T07.json, T07-fix.json; Codex review: 9 findings, 7 fixed (reporter failure isolation, model-independent fingerprint, prose cannot claim outcomes) |
| T08 | Fixer via headless Tirion in a worktree | done (96/96 tests; real E2E: real Tirion patched 4/4 flaky tests, all passed guards) | #8 | dev-log/T08*.json, dev-log/e2e-fixer-2026-12-17.md; Codex2 + Codex reviews: 26 findings, 16 fixed (env allowlist, Omega CommandSubagentRunner, real result-json parsing, Hunter/Fixer budget) |
| T09 | Verifier (replay) + publisher (intent ledger) | done (111/111 tests; real E2E: 4/4 patched by Tirion, 4/4 REPLAY_OK, receipts written) | #9 | dev-log/T09*.json, dev-log/e2e-pipeline-2026-12-17.md; Codex2 review: 11 findings, 8 fixed (sibling-test regression check, candidate identity, remote-head check, publish failure isolation) |
| T10 | SonarQube Cloud gate (secretless CI) | done (129/129 tests; gate OK on PR, new-code coverage 95.9%) | #10 | dev-log/T10.json; automatic analysis switched off; action SHAs verified upstream; all 13 main issues fixed |
| T11 | doctor, verify-run, STOP file, Tirion call budget, heartbeat, overnight supervisor + scheduling | done (160/160 tests; real doctor PASS; verify-run catches tampering at the exact seq) | #11 | dev-log/T11.json, T11-fix.json; Codex review: 10 findings, 9 fixed (official 6h check, gap threshold, publication matching, timestamp validation, full redaction scan) |
| T12 | Final README with real results, tool disclosure, known limits | done (README leads with measured results; every number cites dev-log/ or runs/) | #12 | dev-log/T12.json, runs/redteam.json |
| T13 | Overnight supervisor --publish / --max-seed passthrough | done (160/160 tests) | #13 | dev-log/T13.json |
| T14a | Fixer hardening from official-run evidence | done (162/162 tests) | #14 | dev-log/T14a.json; trigger: the official run on 9ad94ea recorded a no_change attempt as terminal ERROR |
| T14 | Target-repo mode (--repo, flakeledger.json, examples/demo-shop) | done (175/175 tests; real demo-shop hunt: 5/5 verdicts match flakeledger.json) | #15 | dev-log/T14.json, T14-fix.json; Codex2 review: 7 findings, 7 fixed; OpenCode review returned no findings (the model stopped early) |
| T15 | Live-demo fixes: real Sonar gate recognition, readable PR names | done (181/181 tests) | #16 | dev-log/T15.json; found by the live demo run (3 real draft PRs stuck in SONAR_PENDING with gate OK) |
| DEMO | Live publishing demo on loktrishal-05/flakeledger-demo-shop | done (3/3 flakes PATCHED by real Tirion, REPLAY_OK, draft PRs with Sonar gate OK, READY_FOR_REVIEW) | #17 | runs/demo-publish-2026-12-17 (verify-run --online PASS); demo PRs loktrishal-05/flakeledger-demo-shop#1-#3 |
| T16 | Acceptance runner (executes ACCEPTANCE.md, saves output) | done (183/183 tests; orchestrator run: 9 PASS, 0 FAIL, 4 MANUAL/PENDING) | #18 | dev-log/T16.json; acceptance evidence is saved with the official run |
| T17 | verify-run clock-step tolerance (from official-run evidence) | done (188/188 tests; official run verify-run --official PASS) | #19 | dev-log/T17.json |
| T18 | Run lock survives PID reuse (flaky own test, found in CI) | done (194/194 tests) | #21 | dev-log/T18.json; trigger: intermittent CI failure on PR #19 (windows, 'locked by active pid 1744') |
| T19 | README results: official run, live demo, acceptance | done | #22 | dev-log/T19.json |
| RUN6H | Official 6-hour unattended run (R06) | done: 08:40→15:05 IST, 71,098 attempts, verify-run --official PASS | #20 | runs/official-6h-2026-12-17 |

**SonarQube:** onboarded 17 Dec 2026 (org `loktrishal-05`, project `loktrishal-05_flakeledger`), secretless CI analysis with coverage; `SonarCloud Code Analysis` is a required check on main.

### v2 terminal agent (18 Dec 2026)

After the MVP and the official run, FlakeLedger grew a terminal coding agent (modes plan/build/auto, custom agents and commands, MCP, sessions with undo, headless `exec`, plain mode, `watch`, themes, completions). Built by Codex (two accounts) and Tirion under orchestrator review; every PR was reviewed, tested locally and passed CI before a rebase merge. Docs: `docs/tui.md`, `docs/completion.md`, `docs/compare.md`.

Evidence on merged `main` (unit tests: 693 pass locally):

| Check | Result |
|---|---|
| Docker sandbox, `--network none`, caps dropped (`scripts/e2e/run.sh`) | 9/9 scenarios pass |
| Live provider, code-verified (`scripts/e2e/live.ts`, groq/openai/gpt-oss-20b, one run) | 4/4 pass (`runs/v2-live-*.json`) |

The live runs found and fixed three real bugs: a mid-turn provider 429 ended the turn (now waited out, #66), a long quota wait was not failed fast (now immediate with the reset time), and a provider-rejected malformed tool call ended the turn (now corrected up to twice, #67). The Docker run found a packaging gap (completion scripts missing from the image). Limits: one small model and one run per task is evidence the agent works, not a benchmark; comparisons with other agents in `docs/compare.md` are feature inventories, not performance claims.
