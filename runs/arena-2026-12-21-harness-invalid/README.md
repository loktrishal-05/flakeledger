# Arena run 2026-12-21: invalid, kept as evidence

This is the first real Agent Arena run (32/32 cells, base commit `7412f51`, 300 s per attempt). Its results are **not** used as a benchmark: the harness had defects, and the ledger shows them. The files here are unedited, as recorded. Only this README was added, and the directory was renamed from `arena-2026-12-21`.

| Defect | Evidence in `results.jsonl` | Fix |
|---|---|---|
| All agents and arms shared one scratch worktree path per test. When a timed-out agent left files locked, the Windows cleanup failed with `EPERM`, and every later cell for that test failed before the agent started. | 16 cells: `verdict: "ERROR"`, `promptHash: null`, `workerMs: null` | T21-fix4: a unique worktree per (agent, arm, attempt), process-tree kill on timeout, and failures before the agent starts recorded as `HARNESS_ERROR` |
| Codex in `workspace-write` mode could not write on Windows. It answered that the approval request failed, and the harness counted its exit 0 as a "fixed" claim. | codex cells: `NO_CHANGE`, `claimedFixed: true` | T21-fix4: claims are read from the agent's final message. T21-fix5: Codex uses `-c features.prefer_mxc=true`, so the sandbox stays on and writes are allowed in the workspace. The preflight must prove every agent edits a file. |
| The 300 s per attempt was shorter than FlakeLedger's own 600 s fixer default. | Several `TIMEOUT` cells at 300 s | T21-fix4: the default is now 600 s |
| Token totals showed "—" whenever any attempt lacked usage. | `summary.md` | T21-fix4: totals sum the values present and are marked partial |

The valid run is the next Arena directory, made after these fixes. It was run once and published as measured.
