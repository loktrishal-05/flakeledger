## Shell completion

From the repository root, load the script for your current shell.

| Shell | Command |
| --- | --- |
| Bash 4+ | `source scripts/completions/flakeledger.bash` |
| Zsh | `autoload -Uz compinit && compinit && autoload -Uz "$PWD/scripts/completions/_flakeledger" && compdef _flakeledger flakeledger` |
| Fish | `source scripts/completions/flakeledger.fish` |
| PowerShell | `. ./scripts/completions/flakeledger.ps1` |

Try pressing Tab after `flakeledger sessions `, `flakeledger exec --approve `, or `flakeledger run --run-dir `. For persistent completion, use the script's full path in your shell profile. In Zsh, add the completions directory to `fpath` before running `compinit`.
