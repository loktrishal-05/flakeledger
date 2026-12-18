# Try a custom slash command

From the repository root, copy the commands you want into your project's `.flakeledger/commands/`. Check for existing files with the same names first. The loader treats every Markdown file as a command, so leave this README here.

To copy all five in Bash, run

```bash
mkdir -p .flakeledger/commands
cp -i examples/commands/{review,test-flaky,explain,commit-msg,todo}.md .flakeledger/commands/
```

Start or restart `flakeledger`. Type one of these prompts and press Enter.

| Prompt | What happens |
| --- | --- |
| `/review error handling` | Reviews unstaged changes. Omit the focus to review everything in the diff. |
| `/test-flaky test/example.test.ts` | Runs a 20-seed hunt in build mode after approval. Substitute a real test file and quote names containing spaces. |
| `/explain loadCommands` | Uses the plan agent to explain a symbol or file. |
| `/commit-msg` | Drafts a message from staged changes. |
| `/todo` | Groups TODO and FIXME comments by file. |

`$ARGUMENTS` inserts the full argument text and `$1` takes the first argument. Review and commit-msg ask before running their embedded Git commands. Check the diff for sensitive content before approving because the output goes into the model prompt.
