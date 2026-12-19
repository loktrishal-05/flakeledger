# Verification evidence for agent turns

When an agent changes project files, FlakeLedger checks whether a verification
command completed against the resulting candidate. The candidate is a SHA-256
hash of a sorted list of project-relative changed paths and their current
SHA-256 content hashes (with a null entry for a deleted file). The baseline is
the start of the turn, so existing local edits are included in the baseline.

The built-in shell tool records the command, actual exit code, candidate hash
before execution, timestamp and whether the candidate matched after execution.
A result is eligible when the candidate still matches at the end of the command.
Common standalone checks such as `npm test`,
`npm run typecheck`, `node --test` and `tsc --noEmit` are recognized. Compound
shell commands and model-written claims are ineligible. The status reflects the
latest eligible execution and the current candidate.

- **verified** — the check exited successfully and the candidate matches.
- **failed** — the check exited unsuccessfully against the current candidate.
- **stale** — files changed during or after the latest check.
- **unverified** — evidence is missing or the candidate could not be
  safely measured.

An unverified, stale or failed completion triggers one advisory follow-up asking the
model to run the project's checks. The agent reports the final status even if
that follow-up cannot obtain evidence. `exec --json` emits `verify.record`,
`verify.status` and a verification field on `turn.end`. The interactive and plain
terminal views show the status in the turn summary. Sessions retain every record
in the existing append-only event chain. Exit codes still describe the execution
of the agent turn. Verification status describes the observed project check.

The inventory covers tracked and non-ignored Git project files, or a directory
walk for projects without Git. Explicit agent mutations are also considered.
Sensitive files, dependency and build output excluded by the inventory, and live
session storage are outside the scan.
Unavailable or unsafe snapshots cannot earn a pass. Checks are identified by
their command recipe and exit code, so a passing result establishes execution
evidence for that command. Strict isolation from concurrent writes, including
transient changes restored between snapshots, requires an isolated checkout.
This advisory status leaves existing permissions and PR quality gates in force.
