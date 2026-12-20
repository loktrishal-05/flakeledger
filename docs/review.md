# End-of-turn review

Review is optional and disabled by default. Enable it in FlakeLedger config with
`{"review":{"enabled":true}}`, run `flakeledger exec --review "your task"`, or
toggle it in the TUI with `/review-turn` (also available in the command palette).

After a successful turn that changes files, the built-in reviewer receives the
original task and the accumulated turn diff (bounded to 100,000 characters).
Its only tools are read, grep and glob, subject to the parent tool
registry and permission rules. It returns a structured clear or blocking verdict
with actionable findings. FlakeLedger emits a `review.verdict` event. A valid
blocking verdict triggers one corrective message to the main agent; no recursive
review is scheduled. The resulting changes go through scope and verification checks.
Invalid reviewer output is reported as unavailable. A reviewer verdict is advice
and grants no permissions or verification.

The diagnostics tool runs FlakeLedger’s installed TypeScript compiler against the
workspace with `--noEmit --pretty false --incremental false`, a safe child
environment and a 30-second default timeout. It requires execution permission
and skips inspection-only workspaces or installs without the compiler. Output is
redacted and capped at 50 file/line diagnostics. Composite projects that require
incremental compilation may report a configuration diagnostic.

Review covers tracked textual changes captured by the existing scope guard, including
shell edits where scope capture succeeds. External changes, binary files and changes
outside the capture budget may be absent. Tirion does not support read-only model turns.
