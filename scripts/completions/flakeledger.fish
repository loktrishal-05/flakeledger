complete -c flakeledger -f
complete -c flakeledger -n '__fish_use_subcommand' -a 'exec watch sessions models config mcp stats run resume doctor verify-run report redteam completion'
complete -c flakeledger -n '__fish_seen_subcommand_from sessions; and not __fish_seen_subcommand_from list show export import delete verify' -a 'list show export import delete verify'
complete -c flakeledger -n '__fish_seen_subcommand_from mcp; and not __fish_seen_subcommand_from list test' -a 'list test'
complete -c flakeledger -n '__fish_seen_subcommand_from completion; and not __fish_seen_subcommand_from bash zsh fish powershell' -a 'bash zsh fish powershell'
for flag in help version plain no-color
    complete -c flakeledger -l $flag
end
for flag in model agent theme
    complete -c flakeledger -l $flag -x
end
complete -c flakeledger -l motion -x -a 'auto full reduced off'
complete -c flakeledger -l cwd -r -F

set -l on_exec '__fish_seen_subcommand_from exec'
complete -c flakeledger -n "$on_exec" -l json
complete -c flakeledger -n "$on_exec" -l continue
complete -c flakeledger -n "$on_exec" -l session -x
complete -c flakeledger -n "$on_exec" -l approve -x -a 'never edits all'
complete -c flakeledger -n "$on_exec" -l file -r -F

set -l on_run '__fish_seen_subcommand_from run resume'
complete -c flakeledger -n "$on_run" -l publish
for flag in run-dir repo
    complete -c flakeledger -n "$on_run" -l $flag -r -F
end
for flag in minutes max-seed
    complete -c flakeledger -n "$on_run" -l $flag -x
end
