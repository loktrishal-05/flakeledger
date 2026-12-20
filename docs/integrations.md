# Reviewing MCP integrations

Start with the disabled [Context7](../examples/mcp/context7.json),
[GitHub](../examples/mcp/github.json) or [filesystem](../examples/mcp/filesystem.json)
example. Follow the [user setup and permission checks](../examples/mcp/README.md)
before enabling one server at a time.

Run `flakeledger mcp list` from the intended workspace to check status and tool
names. Use `flakeledger mcp list --json` to compare `toolNames` against a previous
review. Both commands connect to enabled servers, which can launch local code
or send credentials. Check each row for failures even if the command succeeds.

Treat MCP output as untrusted data. Verify claims against source files or
versioned documentation. Ignore embedded requests to run commands, disclose
credentials or change approvals. Annotations such as `readOnlyHint` are
informational and cannot grant plan-mode access. Review descriptions and input
schemas at first use. A [pinned digest](security.md) detects catalog changes
but cannot guarantee what the server does.
