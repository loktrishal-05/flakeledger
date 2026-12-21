# SonarQube Cloud MCP for Tirion

**Status: documented, not configured by default.** These are optional user-level
stdio registrations, not changes to FlakeLedger's quality gate. The flags were
checked with `tirion mcp add --help`. See the [official SonarSource server](https://github.com/SonarSource/sonarqube-mcp-server)
for configuration and tool parameters. Neither example has been run.

## Prepare the launching environment

1. Obtain a SonarQube Cloud user token for an account with Browse access to the
   project. Have your secret manager inject it as `SONARQUBE_TOKEN` into the
   shell that will launch Tirion. Set `SONARQUBE_ORG` to the organization **key**,
   not the display name or project key. For example, in PowerShell:

   ```powershell
   $env:SONARQUBE_ORG = '<organization-key>'
   if (-not $env:SONARQUBE_TOKEN) { throw 'Load SONARQUBE_TOKEN first' }
   ```

2. The commands below target the default Cloud region. For US set
   `SONARQUBE_URL=https://sonarqube.us`; for AU set `SONARQUBE_URL=https://sonarqube.au`.
   In either region, add `--env 'SONARQUBE_URL=${SONARQUBE_URL}'` to the Docker
   or Java registration. For Docker also insert `--arg -e --arg SONARQUBE_URL`
   immediately before `--arg sonarsource/sonarqube-mcp`.

3. Choose **one** command below, using PowerShell or a POSIX shell. Single quotes
   keep the shell from expanding `${VAR}`. **Expansion by Tirion is unverified**:
   `--help` confirms the flags, not substitution. Verify with a harmless value
   first. Never substitute a token into the command, settings or prompt. Supply
   the environment again for each session. Only issue search and rule lookup
   are enabled.

### Docker

Start Docker and pull `sonarsource/sonarqube-mcp` with `docker pull sonarsource/sonarqube-mcp`.
Pass variable names, not values, to Docker. Keep stdin open without a TTY.

```sh
tirion mcp add sonar-cloud --user --transport stdio --command docker --arg run --arg --init --arg --pull=always --arg --rm --arg -i --arg -e --arg SONARQUBE_TOKEN --arg -e --arg SONARQUBE_ORG --arg sonarsource/sonarqube-mcp --env 'SONARQUBE_TOKEN=${SONARQUBE_TOKEN}' --env 'SONARQUBE_ORG=${SONARQUBE_ORG}' --enabled-tool search_sonar_issues_in_projects --enabled-tool show_rule
```

### Java JAR instead of Docker

Install **Java 21+** and check `java -version` on Tirion's PATH. Download
`sonarqube-mcp-server-<version>.jar` from the [SonarSource binaries repository](https://binaries.sonarsource.com/?prefix=Distribution%2Fsonarqube-mcp-server%2F).
Replace both path placeholders with the absolute JAR path and an absolute,
writable directory for the mandatory `STORAGE_PATH`.

```sh
tirion mcp add sonar-cloud --user --transport stdio --command java --arg -jar --arg '<absolute-path-to-server.jar>' --env 'STORAGE_PATH=<absolute-writable-directory>' --env 'SONARQUBE_TOKEN=${SONARQUBE_TOKEN}' --env 'SONARQUBE_ORG=${SONARQUBE_ORG}' --enabled-tool search_sonar_issues_in_projects --enabled-tool show_rule
```

## Verify and use in a SONAR_REPAIR round

Run `tirion mcp show sonar-cloud` and `tirion mcp test sonar-cloud` from the
prepared shell. Start Tirion there and check `/mcp` for readiness and the two
allowed tools. Confirm a read against a known analyzed project and PR; a
successful connection alone does not establish project access.

FlakeLedger's [headless worker](../src/omega/tirion.ts) filters its environment:
it does **not** forward these variables. Registration alone therefore does not
wire this into the Fixer. Use a separately launched, authorized Tirion session
for an assisted round. A future unattended integration would need a reviewed
credential boundary for the MCP process, not tokens in the worker prompt.

After a failed gate, give Tirion the project key, analyzed PR number or branch,
head SHA and changed paths. `search_sonar_issues_in_projects` accepts
`projectKeys` and `pullRequest` or `branch`, but has no head-SHA filter.
Before using its results, independently verify from the analysis metadata
that the analyzed revision matches the requested SHA. If it cannot be
confirmed, stop and request fresh evidence. Narrow new findings to the patched files and
use `show_rule` for the relevant rule keys. Request a minimal patch with file,
line and issue references. Do not substitute main's results for an unanalyzed
PR, dismiss issues or change the gate. Replay the fix and require fresh gate
evidence for the updated head. Missing evidence still means **NEEDS REVIEW**;
a model's answer never sets ledger status.
