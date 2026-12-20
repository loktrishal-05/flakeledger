# Read-only MCP examples

All three servers start disabled. Merge only the chosen entry under `mcp` in
your **user** config, normally `~/.config/flakeledger/config.json` or
`%APPDATA%\flakeledger\config.json` on Windows. Keep it out of project config.
Only user definitions can interpolate variables listed in `envAllow`. Supply
the named variable through your environment and leave the reference intact.

Review the workspace trust prompt separately. User settings can apply across
projects, so check the current directory before setting `enabled` to `true`.
[Inspect the tool list](../../docs/integrations.md) before use. The interactive
catalog approval pins a SHA-256 digest of names, descriptions and input schemas
for this workspace and server configuration. If it changes, review again.
Set `enabled` back to `false` when done and restart the session.

## Context7

Use [context7.json](context7.json) in user settings with a dedicated
`CONTEXT7_API_KEY` and HTTPS access to [Context7](https://github.com/upstash/context7).
Send public library names, versions and questions only. At the trust prompt,
pin the catalog only for library resolution and documentation queries.
Disable the integration for private queries or if unrelated tools appear.

## GitHub

Use [github.json](github.json) at user level. Set `GITHUB_MCP_TOKEN` to a
fine-grained credential restricted to selected repositories with read access
to Issues and Pull requests plus required metadata. Keep the
[read-only header and tool selection](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md).
At the trust prompt, expect only `issue_read` and `pull_request_read` before
pinning the digest. Disable the server if extra tools appear. Leave comments,
merges and publication disabled.

## Filesystem

Use [filesystem.json](filesystem.json) in user settings only. Provide a trusted,
version-pinned [filesystem executable](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem)
on PATH that supports both flags. The process starts in the project's existing
`docs` folder. Its sole root is `.`, with writes disabled and client roots confined.
Check for sensitive files and links first. Restrict OS access to read-only
project docs since the working directory alone cannot sandbox a process.
At the trust prompt, decline digest pinning and disable the server if it offers
mutation tools or wider roots. Never drop the flags to accommodate an older release.
