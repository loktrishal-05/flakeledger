## Protected files and proposed changes (S02)

The agent checks both the requested path and its resolved destination. It protects environment files, Git internals, SSH and cloud credentials, package manager credentials, Docker and Kubernetes config, private keys and Terraform state and variables. .env.example, .env.sample and .env.template remain readable. Windows comparisons ignore case.

To add project-relative glob patterns or grant access to an exact resolved relative path, create sensitive.json in your FlakeLedger user config directory outside the checkout. For example,

    {
      "extra": ["**/*.private", "internal/credentials/**"],
      "allow": ["fixtures/demo.key"]
    }

These settings apply across workspaces. Only grant access to synthetic fixtures. The agent can send allowed contents to a provider. Project permissions and session approvals cannot override protection. Snapshots ignore exceptions even on restore. Existing snapshot objects remain on disk.

Search skips protected files and listings mark them. Writes, edits and patch sections are checked before mutation. Public frontend variables can reach browsers. Keep credentials in a server-side environment variable or secret manager and ignore local .env files in Git. Use empty values, changeme or your-key-here in templates.

Dependency and lifecycle changes, registry settings and package manager configuration require explicit review even in auto mode. Headless execution fails closed, including with --yes. Editing .npmrc also requires an exact user exception.

The scanner uses known formats, assignment names and entropy. It can miss constructed values and flag legitimate random strings. Literal shell path checks cannot contain arbitrary programs, shell expansion or filesystem races. Use a trusted checkout and review shell commands.
## Workspace trust (S01)


Unknown workspaces start in inspection-only mode. Interactive startup offers
Trust once, Trust and remember, or Inspect only. Project configuration is
ignored until approval. Review MCP command lines, endpoint overrides, custom
agents and permission rules before trusting a checkout.

Use `flakeledger trust status`, `flakeledger trust add`, `flakeledger trust remove`
or `flakeledger trust list` from the workspace. The list reports hashed workspace
identities. Remembered approvals live in the user data directory alongside
sessions, under workspace-trust. The append-only chain binds the canonical
workspace identity and the configuration digest. Changed config and discovered
agent/command documents invalidate the approval. Corrupt records fail closed.

For automation, `exec --trust-project` or `FLAKELEDGER_TRUST_PROJECT=1` explicitly
approves the current configuration for the invocation. This can enable arbitrary
project MCP processes and trusted project extensions. Only use it with
repositories you have reviewed. Headless --yes alone does not establish trust.

Project rules can add ask or deny requirements. Project endpoint overrides may
use a user-configured credential only when the endpoint has an explicitly
approved HTTPS origin. Preset endpoints retain their own credential bindings
when the project does not override the endpoint. Remote model discovery uses
the same resolution policy.

User MCP servers must explicitly list environment variables they may interpolate.
For example, in the user config:

```json
{
  "mcp": {
    "example": {
      "type": "remote",
      "url": "https://example.com/mcp",
      "envAllow": ["EXAMPLE_TOKEN"],
      "headers": { "Authorization": "Bearer ${EXAMPLE_TOKEN}" }
    }
  }
}
```

Both `${VAR}` and the legacy `{env:VAR}` form require an explicit grant.
Project MCP definitions cannot interpolate environment variables. Workspace
trust is an application policy; trusted subprocesses still need OS-level
isolation and safe execution policies.

## Secret firewall and publication checks

Before sharing evidence, run `flakeledger doctor --scan` in the Git worktree. It checks runs/, dev-log/ and added lines in the staged diff. The publisher also checks draft text. A finding reports the file, line and kind without printing the matched value. Unsupported files, unreadable input and Git errors block publication. Investigate the original privately and rotate exposed credentials. Preserve the append-only evidence and withhold affected artifacts from publication.

Tool results receive full filtering before model use. Prompts and attachments receive narrower provider-token filtering with a warning. Other sensitive input may still reach the provider. Keep private material out of prompts. Stream fragments can be delayed until a line or response completes. MCP stderr is discarded.

The shared sanitizer handles nested data and keys, credential syntax, private keys, home paths, sensitive environment values and common encodings. It also checks assigned strings of at least 24 characters for high entropy, allowing labelled hashes and known evidence identifiers. Typed markers identify the detection kind. Existing ledger readers retain their original markers.

Detection is heuristic. Arbitrary transformations, secrets split across independent events, Git history and unstaged source outside evidence directories are outside the scan guarantee. Review changes and retain independent secret scanning and human approval.


## Workspace file mutations

Write, edit, patch, restore, undo and redo check each destination against the real workspace root. They refuse linked path components and multiply linked files. Windows also checks the reparse attribute through Windows PowerShell and fails closed if that check cannot run. Read and grep can follow links within the workspace and check the opened file identity before reading.

Replacement writes and syncs an exclusive sibling file, preserves ordinary permission bits and checks the destination again before rename. New files require filesystem support for exclusive hard-link publication. Deletes also recheck identity. Snapshot restore uses raw Git blobs so binary data and line endings survive.

Atomicity applies per file. A later failure can leave earlier changes in place. Portable Node APIs cannot lock the directory hierarchy across the final check and rename or unlink. Keep untrusted concurrent writers isolated. Ownership, ACLs and extended attributes may change on replacement.

## Agent child execution (S03)

The agent shell and Git utilities receive an allowlisted child environment.
Credential and startup-control variables are removed, and Git receives a
temporary empty hooks directory, disabled system/global configuration,
disabled filesystem monitor and credential helper, and noninteractive settings.
MCP stdio additionally accepts explicitly configured server environment values.

The session checks shell commands before authorization. Recognized recipes
can run in auto mode. Build recipes require approval. Destructive, external
and ambiguous commands are stopped in auto and headless modes; interactive
build mode can request review subject to existing permission rules.
Approval displays include the parsed arguments, executable lookup, working
directory, candidate paths and reason. Decision events include policy S03.1.

This remains an application-level policy. Test and package scripts execute
repository code and can perform arbitrary operations with their OS permissions.
The shell parser is conservative and has platform-specific interpretation limits.
Local Git filter and textconv definitions, separately configured environment
allowlists and complete child-process isolation require further hardening.

## Network and MCP integrity (S05)

Webfetch checks URL credentials and sensitive path/query values before resolving DNS.
Each hop resolves once, rejects private or special addresses by default and connects
using the validated address with the original HTTP host and TLS hostname.
Redirects crossing origins require host authorization before resolution. Requests
carry only a fixed user agent and no credentials or cookies. The existing user-level
allowPrivate setting explicitly permits private addresses for trusted local use.
Redirect, body and total time limits apply. Sensitive file values remembered from
allowed read and grep operations are held in session memory, shared with subagents.
The URL scanner also checks known credential formats and encoded environment values.
Tool results render image destinations as text and MCP model results are labelled
untrusted.

MCP read-only annotations do not grant plan-mode execution. First use of each
server catalog requires interactive approval, including automatic mode. The user
data trust store binds a SHA-256 digest of tool names, descriptions and input schemas
to the workspace and server configuration. Catalog changes require approval on
reconnection. Calls recheck the catalog and refuse changed descriptions or schemas
during a connection. The existing 50 KB displayed result cap remains in place.

These controls cannot authenticate the server's actual tool behavior or prevent
changes between catalog inspection and execution. Transport responses are parsed by
Omega before the display cap. The secret scanner is heuristic and session memory
does not cover arbitrary shell output, secrets reconstructed from fragments or
previous sessions. Use independent network isolation for untrusted subprocesses.

## Regression coverage

Run `node --test test/adversarial.test.ts` to exercise the combined security
policies with a scripted provider, temporary repositories, a local MCP fixture
and randomly generated synthetic credentials. The suite checks blocked actions,
model requests, session hash chains, JSON output, receipt files and publication
scan findings. Workflow edits are tested with an explicit user-level deny rule.
Link cases report when the operating system refuses their setup. Child-process
checks require a runtime that permits spawning local executables.
