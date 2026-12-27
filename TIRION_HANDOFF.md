# Tirion handoff

After Dec 17 12:01 AM IST, open Tirion in this folder and paste:

```
Build FlakeLedger in this folder for the WeMakeDevs Night Shift hackathon.
Read README.md, docs/MASTER_REPORT.md, docs/PLAN.md and ACCEPTANCE.md first (docs/MASTER_REPORT.md wins
where they differ), then the current event rules at
https://www.wemakedevs.org/hackathons/nightshift/rules

You are the main coding agent. Start a fresh TypeScript CLI. Do not copy code from
other projects and do not touch anything outside this folder.

First check that Omega installs and runs here, and tell me before anything needs a
paid model key. Read Omega cookbook recipes 39 and 52.

Build the smallest working workflow first: fixture repo (flaky, always failing,
passing), runner that appends to a ledger, classifier, report, then kill/resume on
Omega. Add the patch step only after resume works. No dashboard.

Tests use node:test. Never invent a log or call an unrun test passed.
Do not weaken the SonarQube gate. Do not auto-merge. Ask before you push, publish,
submit, post, spend money, or change my Codex/OpenCode setup.
```
