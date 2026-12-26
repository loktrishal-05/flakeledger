# Night-shift threat model

Protect the base branch, test and gate integrity, candidate commits, run evidence, credentials, host files and compute budget. Treat target code, dependencies, test output, issue text and model responses as untrusted. A test log can contain instructions for the fixer; a passing replay can still execute malicious code. Trust the operator's FlakeLedger installation, executable search path and isolation boundary, not the target checkout.

## Who can do what?

These are logical roles, **not separate OS identities**. Unless the operator isolates them, they share the launching user's filesystem and network rights.

| Component | Execution and authority |
| --- | --- |
| Hunter | Starts Node test processes in the checkout. `src/runner.ts:116–124` builds the environment from an empty base with a restricted PATH, seed, file-mode flag and system root. Tests still run arbitrary code as the user. |
| Tirion fixer | `src/fixer.ts` prepares a scratch Git worktree and prompt. `src/omega/tirion.ts:40–80` launches a local command with cancellation and a timeout. Tirion runs as the user and contacts its provider. Its sandbox blocks its commands from writing outside the worktree, using the network and reading most of the home folder ([limits](v2/README.md#limits)). |
| Guards | Local code reads snapshots and diffs and rejects candidates. It doesn't mediate filesystem calls or undo side effects. See `src/guards.ts` and the allowed-file check in `src/verifier.ts:52–81`. |
| Verifier replay | Creates and removes detached worktrees, runs failing seeds against the base and replays the candidate with known and fresh seeds. Same test-process permissions as Hunter, now also executing proposed changes (`src/verifier.ts:33–50,83–148`). This is distinct from auditing saved evidence with `verify-run`. |
| Publisher | When enabled, runs Git and `gh` with the filtered environment plus `GH_TOKEN` (fallback `GITHUB_TOKEN`) and prompt controls. It checks the remote, pushes a candidate ref, reads PRs and creates or updates a draft. The token and Git credential configuration determine actual authority (`src/publisher.ts:35–64,71–124`; `src/omega/verify-batch.ts:66–97`). |
| SonarQube reader | Reads PR issues and gate evidence over the network, using `SONAR_TOKEN` unless public-only; can read GitHub checks via `gh` for the candidate SHA. No gate configuration writes (`src/sonar.ts:32–43,54–70,92–107,118–164`). |

**Tirion environment.** `src/omega/tirion.ts:7–33` allows `PATH`, `PATHEXT`, `SystemRoot`, `ComSpec`, `TEMP`, `TMP`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `LANG`, `TZ` and `TIRION_*`, case-insensitively, excluding names ending in `_TOKEN`, `_KEY`, `_PAT` or `_SECRET`. It also masks implicit Node coverage and Windows login variables during spawn. A differently named secret or credentials in a readable home directory can still leak.

**Patch and publication checks.** `src/guards.ts:26–30,40–50,248–299` protects `.github/`, `node_modules/`, `runs/`, `ledger/`, guard and import code, `flakeledger.json` and `fixture/manifest.json`, Sonar settings, lockfiles, `.npmrc` and recognized test-runner configs. It checks paths, diff size, package scripts, skips, inventory loss, retries and timeout changes. These checks cannot prove semantic equivalence. FlakeLedger's own scanner (`src/security/scan.ts:8–82`, `src/security/redact.ts`) checks run artifacts, `dev-log/`, PR text and staged additions before publication. Findings and scanner errors block publication. The staged-diff scanner examines staged additions and does not independently scan the complete committed candidate. It isn't a full history scan and can miss novel encodings or leaks sent directly over the network.

## Deployment boundary

**Updated 26 December 2026:** Tirion's commands now run in its operating system sandbox, without network, without writes outside the worktree and with [limited reads](v2/README.md#limits). Hunted and replayed tests can run in Docker (`--sandbox docker`). By default they still run on the host, so the rest of this section applies to them.

**A Git worktree is not an OS sandbox.** Worktrees share Git metadata. Same-user code can tamper with evidence or read local credentials; a hash chain alone cannot authenticate a rewritten history. Keep an independent copy of evidence. Use a dedicated low-privilege OS user or disposable container/VM, a clean home, limited egress and no secrets in the target repo environment. Never mount a developer home, SSH agent or Docker socket. For hostile targets, keep publication outside the worker: review exported changes in a clean environment before pushing. Use a fork-scoped fine-grained GitHub token with only necessary contents and PR writes and check reads, a read-only SonarQube token and protected branches requiring human review. Don't inject either token into an untrusted shift merely because child environments are filtered.

### Offline Hunter example

This illustrative recipe runs the bundled fixture only. It creates a disposable Git snapshot, not evidence about the original commit. The build needs registry access; runtime has no network, Tirion or publisher credentials. The Node version follows `package.json:7–9`; the example limits follow the Hunter example in `README.md:390–402`.

1. In a clean, trusted copy of FlakeLedger, use this example as the build context's `Dockerfile`. Keep credentials and private files out of the build context. The full Debian Node image supplies Git.

   ```dockerfile
   FROM node:22.18.0-bookworm
   RUN install -d -o node -g node /work
   WORKDIR /work
   COPY --chown=node:node package.json package-lock.json .gitignore ./
   USER node
   RUN npm ci --ignore-scripts --omit=dev
   COPY --chown=node:node bin/ bin/
   COPY --chown=node:node src/ src/
   COPY --chown=node:node fixture/ fixture/
   RUN git init && git add .gitignore package.json package-lock.json bin src fixture && git -c user.name=Hunter -c user.email=hunter@example.invalid commit -m snapshot
   ENTRYPOINT ["node", "bin/flakeledger.ts"]
   ```

2. Build the image from that directory:

   ```sh
   docker build -t flakeledger-hunter .
   ```

3. Run without host mounts, extra capabilities or network. Leave the stopped container in place for export:

   ```sh
   docker run --name flake-hunt --network none --cap-drop ALL --security-opt no-new-privileges flakeledger-hunter run --run-dir runs/hunt --minutes 50 --max-seed 20 --no-fix --no-publish
   ```

4. Inspect the log, copy evidence to a new directory and remove the worker. Treat exported files as untrusted data.

   ```sh
   docker logs flake-hunt
   docker cp flake-hunt:/work/runs/hunt ./hunt-evidence
   docker rm flake-hunt
   ```

Project platform scope: the test suite and the escape test pass on Windows, Ubuntu and macOS. The Docker recipe itself was not exercised here.
