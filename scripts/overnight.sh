#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
id=
minutes=
position=1
publish=false
max_seed=
while [ "$#" -gt 0 ]; do
    case "$1" in
        --publish) publish=true ;;
        --max-seed)
            shift
            case "${1:-}" in ''|*[!0-9]*|0*) exit 2;; esac
            [ "$1" -le 9007199254740991 ] || exit 2
            max_seed=$1 ;;
        --*) exit 2 ;;
        *)
            case "$position" in
                1) id=$1 ;;
                2) minutes=$1 ;;
                *) exit 2 ;;
            esac
            position=$((position + 1)) ;;
    esac
    shift
done
id=${id:-night-$(node -p 'crypto.randomUUID()')}
minutes=${minutes:-360}
set --
if [ "$publish" = true ]; then set -- --publish; fi
if [ -n "$max_seed" ]; then set -- "$@" --max-seed "$max_seed"; fi
case "$id" in *[!a-zA-Z0-9_-]*) exit 2;; esac
case "$minutes" in *[!0-9]*|0*) exit 2;; esac
[ "$minutes" -le 10080 ] || exit 2
dir="runs/$id"
if [ -e "$dir" ]; then echo 'Use a fresh run ID' >&2; exit 2; fi
echo "Overnight shift: $dir"
deadline=$(($(date +%s) + minutes * 60))
command=run
hunter_only=
status=0
stopped() { [ -e STOP ] || [ -e .flakeledger/STOP ] || [ -e "$dir/STOP" ]; }
while ! stopped; do
    left=$((deadline - $(date +%s)))
    [ "$left" -gt 0 ] || break
    duration=$(node -p 'Number(process.argv[1]) / 60' "$left")
    status=0
    node bin/flakeledger.ts "$command" --run-dir "$dir" --minutes "$duration" "$@" ${hunter_only:-} || status=$?
    stopped && break
    # Every capped seed is done, so resuming would only add empty shifts.
    if [ "$status" -eq 0 ] && tail -n 1 "$dir/events.jsonl" | grep -q '"capReached":true'; then break; fi
    if [ "$status" -eq 0 ]; then
        hunter_only=--no-fix
    else
        [ $((deadline - $(date +%s))) -gt 10 ] || break
        sleep 10
    fi
    command=resume
done
exit "$status"
