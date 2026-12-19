# CI security

- **Dependency review** compares dependency changes on each pull request when enabled. Newly introduced high or critical vulnerabilities fail the job. Results stay in the job summary, so the workflow needs only read access to contents.
- **CodeQL** examines JavaScript and TypeScript data flows without a build on pull requests and Tuesdays at 04:17 UTC. It writes findings to GitHub code scanning. Review alerts separately from job completion.
- **Dependabot** checks root npm dependencies and GitHub Actions weekly, grouping version updates by ecosystem. Review each group and verify updated action SHAs against upstream releases before merging.
- **Gitleaks** checks for exposed secrets. **SonarQube Cloud** evaluates code quality and coverage. Existing required checks stay unchanged.

## Enable dependency review

1. In repository Settings > Advanced Security, turn on Dependency graph.
2. In Settings > Secrets and variables > Actions > Variables, add the repository variable `DEPENDENCY_GRAPH_ENABLED` with value `true`.

The review job is skipped until the variable equals `true`.

## Proposal for isolating Sonar authentication (not applied)

The current analysis job can request an OIDC token while repository-controlled tests run. Keep the existing workflow and check names when separating these responsibilities.

1. Give the coverage job only contents read access. Run installation and tests there without secrets or OIDC. Upload only `coverage/lcov.info`.
2. On a fresh runner, give only the scan job write access to OIDC identity tokens alongside contents and pull request read access. Check out the same revision without stored credentials. Require the same run's coverage artifact and treat it as untrusted data. Never execute downloaded files, package scripts or tests in this job.
3. Restrict federation to the intended repository, trusted workflow and allowed refs or environments. Authenticate immediately before the pinned scan action. Keep credentials out of artifacts and job outputs. Verify the existing Cloud gate on a PR before adopting the split.
