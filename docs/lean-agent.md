# Lean agent

FlakeLedger's system prompt asks agents to inspect callers, reuse code and platform features, and make the smallest complete change. Required behavior, safety checks and tests still matter. The final answer should mention skipped work and known limits.

After a completed model response, the session checks the net edits recorded during that turn. Structured tools record the original and resulting text. Shell and mutating MCP tools compare safe project files before and after execution. Delegated agents contribute their edit records to the parent turn. Repeated edits and reversals are combined. Attached files and their immediate parent directories (including descendants) provide a scope hint. Without attachments, there is no outside-area threshold. The guard also flags protected paths and existing test guard findings.

Configure thresholds in personal `config.json` under `lean`:

```json
{
  "lean": {
    "maxNewDependencies": 0,
    "maxNewFiles": 5,
    "maxAdditions": 200,
    "maxAdditionRatio": 4,
    "maxOutsideFiles": 2
  }
}
```

These are the defaults. A warning fires when a limit is exceeded. Additions must exceed both the absolute limit and the ratio times removals. New dependency names are counted across the four standard dependency maps in each changed `package.json`. Project config cannot set the thresholds.

A `scope.warning` event appears in the session ledger, terminal transcript and headless output. The agent gets at most one additional model run to explain or reduce the change, using the same tool approvals. A turn already at its model turn limit only warns. The guard does not block or grant edits, change verification results or change v1 patch rejection rules.

Scope capture is best effort. Shell comparison uses the project's tracked and nonignored files (or filesystem listing outside Git), excludes sensitive, binary, linked and oversized files, and has a 32 MiB memory budget. Concurrent changes by other processes during shell execution can be attributed to that tool. An unavailable capture emits a warning and leaves the operation's result intact.
