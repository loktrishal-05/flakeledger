# Try a custom agent

Copy the four agent definitions into your project's `.flakeledger/agents/` directory. From the repository root, run these Bash commands to copy them into this project.

```bash
mkdir -p .flakeledger/agents
cp -i examples/agents/{reviewer,explainer,test-writer,minimal-fixer}.md .flakeledger/agents/
```

Copy only the definitions. Every Markdown file in the destination is loaded as an agent, including a README if copied there.

Start or restart `flakeledger` in the target project. Review the workspace trust prompt and approve the workspace if you trust it. Run `flakeledger agents` to list available definitions in a trusted project.

Choose a primary agent with `--agent <name>`, for example `flakeledger --agent test-writer`. Or start a normal TUI session and enter one of these prompts.

| Prompt | Purpose |
| --- | --- |
| `@@test-writer loadAgents` | Write and run a test for the named function. |
| `@@minimal-fixer Fix the failing loadAgents test` | Repair production code while preserving tests. |
| `Delegate a review of src/ext/agents.ts to reviewer` | Inspect a file or supplied diff for problems. |
| `Ask explainer to explain loadAgents` | Trace how the named function works. |

The reviewer and explainer are read-only subagents, called through the primary agent's `task` tool. The `--agent` flag and `@@name` picker select primary agents. Supply the diff text or its file path when asking for a diff review.

The primary examples use build permission, so review edit and command approvals as they appear. All examples inherit the session's model unless a `model:` is configured.
