# Plan

## Rules that matter (checked Dec 16, 2026)

Source: https://www.wemakedevs.org/hackathons/nightshift/rules and /schedule, /resources.

- Window: Dec 17 12:01 AM IST to Dec 23 11:59 PM IST.
- Code, agents and the SonarQube project must be created inside the window.
- Tirion is the main coding tool; list other tools in the README. Agents run on Omega.
- SonarQube Cloud: the event quality gate passes on main, unchanged, on real code.
- Submit: public repo with open-source license and no secrets, SonarQube link,
  timestamped log of a 6-hour unattended run in `runs/`, demo of 3 minutes or less
  (Tirion, agents running, pull-the-plug), feedback form.
- "Unattended" includes not answering the agents' questions.
- Score: Tirion+Sonar 25, Omega 25, integration 20, usefulness 20, demo 10.
- Cash: $1,500 both, $1,000 Tirion, $1,000 Omega. One cash prize per team.
  Best Morning Report is a separate bonus (AirPods). Social posts have their own bonus.
- The page headline says $5,000; the breakdown of the rest is not stated.

## Local setup

| Item | State |
|---|---|
| Node | 24.18.0 (Omega needs 22.18+) |
| npm, git, gh, Docker | installed |
| Tirion | not installed; Windows command is at https://www.tirioncode.com/docs/ |
| Omega | not installed; `npm i -g @future-agi/omega`, then `omega setup` |
| sonar-scanner | not installed; not needed if SonarQube Cloud analyses automatically |
| Codex, OpenCode | installed; leave their config alone |

Not verified: that Tirion and Omega work on this Windows machine, and whether Omega
needs a paid model key. Check both first thing on Dec 17.

## Solo MVP

One CLI, two Omega agents, one append-only ledger. No dashboard.

1. **Runner agent**: runs one test per attempt and appends one JSON line:
   `runKey, testId, commit, seed, order, startedAt, endedAt, outcome`.
   Outcome is `pass`, `fail` or `error` (crash/timeout, not counted as a test failure).
2. **Classifier agent**: rules over the ledger, not model opinion.
   All fail = consistently failing. Mixed = intermittent. All pass = not reproduced.
3. **Patch step**: one intermittent test goes to Tirion with its failing and passing
   seeds. Patch on branch `fix/<testId>`, replay the same seeds, check SonarQube,
   leave for review. Any failed check marks it NEEDS REVIEW.
4. **Report**: built from the ledger: what ran, what changed, what passed, what needs attention.

Resume: `runKey = commit + testId + seed`. On start, skip keys already in the ledger,
drop a half-written last line, and compute all counts from unique keys. Use Omega's
crash-safe workflow for the steps (cookbook recipe 39); Tirion runs headless via
`tirion --prompt` (recipe 52). Read both before designing.

## File structure (to be created by Tirion in the window)

```
src/cli.ts        run | resume | report
src/ledger.ts     append, load, dedupe
src/runner.ts     run one test under a seed
src/classify.ts   three verdicts
src/report.ts     morning report
src/agents.ts     Omega agents and workflow
fixture/          flaky, always-failing and passing tests
test/             acceptance tests (node:test)
runs/             committed run logs and reports
package.json, tsconfig.json, LICENSE, README.md
```

Dependencies: TypeScript and the `@future-agi` Omega packages. Tests use `node:test`.

## Schedule (IST)

| Day | Goal | Done when |
|---|---|---|
| Dec 17 | Install Tirion and Omega, repo, SonarQube project, fixture, ledger, runner | one run is in the ledger; gate runs on main |
| Dec 18 | Classifier, report, resume on Omega | kill/restart test passes |
| Dec 19 | Tirion patch step; short 30-minute unattended rehearsal | patch branch exists with replay evidence |
| Dec 20 | **First 6-hour unattended run** | log and report in `runs/` |
| Dec 21 | Fix what the run showed; retry the run if needed | clean run, gate passing |
| Dec 22 | README, demo video, social post drafts | all ready for your review |
| Dec 23 | Buffer; you publish and submit | submitted well before 11:59 PM |

Before a long run: plug in the laptop and turn off sleep, and save the log as it goes.
