_flakeledger() {
    local cur=${COMP_WORDS[COMP_CWORD]} prev=${COMP_WORDS[COMP_CWORD-1]}
    local choices='--help --version --model --agent --theme --motion --plain --no-color --cwd' i word cmd='' skip=0
    for ((i=1; i<COMP_CWORD; i++)); do
        word=${COMP_WORDS[i]}
        if ((skip)); then skip=0; continue; fi
        case $word in
            --model|--agent|--theme|--motion|--cwd|--approve|--file|--session|--run-dir|--repo|--minutes|--max-seed) skip=1 ;;
            -*) ;;
            *) if [[ -z $cmd ]]; then cmd=$word
               elif [[ $cmd == sessions || $cmd == mcp || $cmd == completion ]]; then cmd=done
               fi ;;
        esac
    done
    case $cmd in
        '') choices+=' exec watch sessions models config mcp stats run resume doctor verify-run report redteam completion' ;;
        sessions) choices+=' list show export import delete verify' ;;
        mcp) choices+=' list test' ;;
        completion) choices+=' bash zsh fish powershell' ;;
        exec) choices+=' --json --approve --file --session --continue' ;;
        run|resume) choices+=' --run-dir --repo --minutes --publish --max-seed' ;;
    esac
    case $prev in
        --motion) choices='auto full reduced off' ;;
        --approve) choices='never edits all' ;;
        --file|--run-dir|--repo|--cwd)
            compopt -o filenames
            mapfile -t COMPREPLY < <(compgen -f -- "$cur")
            return ;;
        *) if ((skip)); then choices=''; fi ;;
    esac
    mapfile -t COMPREPLY < <(compgen -W "$choices" -- "$cur")
}
complete -F _flakeledger flakeledger
