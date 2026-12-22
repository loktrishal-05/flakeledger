# FlakeLedger over MCP

Run `flakeledger mcp serve` with Node.js 22.18+ over stdio. Use an absolute path to the CLI in each example (on Windows, <code>C:&#47;Users/you/flakeledger/bin/flakeledger.ts</code>). The server works in the client's working directory unless you append `--repo /absolute/path/to/repo` after `serve`. Choose a trusted checkout: hunting executes tests.

- `flakeledger_doctor` checks the environment.
- `flakeledger_list_runs` lists directories directly under `runs/` containing a manifest or attempts ledger.
- `flakeledger_report` reads `morning-report.md` in `runDir`, generating it only if missing.
- `flakeledger_verify_run` checks `runDir` locally and returns PASS or FAIL. Set `official: true` for official checks.
- `flakeledger_hunt` starts Hunter in a new `runDir` without Tirion. Optional integers: `minutes` (1–60, default 5) and `maxSeed` (1–200, default 20).

Run directories must stay inside the repository. No tool can fix, publish, resume, delete or merge.

A target project needs a `flakeledger.json` (see [Use it on your project](../README.md#use-it-on-your-project)). The FlakeLedger checkout itself uses the bundled fixture.

For interactive hunts, set `minutes` to 1–5. For longer hunts, increase the client timeout to allow for startup and reporting.

On POSIX, stopping the server (or a timeout) asks the shift to drain and waits up to 30 s before force-killing; Windows force-kills the process tree immediately.

## Claude Code

For long hunts, set `MCP_TOOL_TIMEOUT` (milliseconds) in Claude Code's environment before launching it, for example `MCP_TOOL_TIMEOUT=3730000`.

```sh
claude mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

Alternatively, use this project-scoped `.mcp.json`. The same generic JSON works in other clients that accept `mcpServers`:

```json
{
  "mcpServers": {
    "flakeledger": {
      "command": "node",
      "args": ["/path/to/flakeledger/bin/flakeledger.ts", "mcp", "serve"]
    }
  }
}
```

## Codex CLI

```sh
codex mcp add flakeledger -- node /path/to/flakeledger/bin/flakeledger.ts mcp serve
```

Codex defaults to a 60-second tool timeout. After `codex mcp add`, add `tool_timeout_sec = 3730` under the existing `[mcp_servers.flakeledger]` section in `~/.codex/config.toml`. Or configure the server manually:

```toml
[mcp_servers.flakeledger]
tool_timeout_sec = 3730
command = "node"
args = ["/path/to/flakeledger/bin/flakeledger.ts", "mcp", "serve"]
```
