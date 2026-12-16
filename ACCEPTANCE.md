# Acceptance tests

Nothing is "passed" until it has been run and the output saved.

- [ ] Fixture: over N recorded seeds the flaky test both passes and fails, the broken
      test always fails, the control always passes.
- [ ] The same seed gives the same outcome for the flaky test.
- [ ] Every ledger line has testId, commit, seed, order, both timestamps, outcome.
- [ ] Verdicts: consistently failing, intermittent, not reproduced. A timeout or
      runner crash is reported as an error, never as one of these by itself.
- [ ] Kill the process mid-job, restart: no runKey repeats, final counts equal an
      uninterrupted run with the same seeds.
- [ ] A half-written last ledger line does not break resume.
- [ ] Patch is on its own branch, main is untouched, nothing is auto-merged.
- [ ] A failing replay or SonarQube check shows NEEDS REVIEW in the report.
- [ ] Report numbers match a recount of the ledger.
- [ ] 6-hour unattended run, timestamped from start to end, committed in `runs/`.
- [ ] Event quality gate passes on main, gate unchanged.
- [ ] No secrets in the repo or its history.
- [ ] Demo is 3 minutes or less and shows Tirion, the agents and the restart.
