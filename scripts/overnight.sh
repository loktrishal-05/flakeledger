#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
id=${1:-night-$(node -p 'crypto.randomUUID()')}
minutes=${2:-360}
case "$id" in *[!a-zA-Z0-9_-]*) exit 2;; esac
case "$minutes" in *[!0-9]*|0*) exit 2;; esac
[ "$minutes" -le 10080 ] || exit 2
dir="runs/$id"
if [ -e "$dir" ]; then echo 'Use a fresh run ID' >&2; exit 2; fi
echo "Overnight shift: $dir"
deadline=$(($(date +%s) + minutes * 60))
command=run
status=0
while [ ! -e STOP ] && [ ! -e "$dir/STOP" ]; do
    left=$((deadline - $(date +%s)))
    [ "$left" -gt 0 ] || break
    duration=$(node -p 'Number(process.argv[1]) / 60' "$left")
    if node bin/flakeledger.ts "$command" --run-dir "$dir" --minutes "$duration"; then exit 0; else status=$?; fi
    [ ! -e STOP ] && [ ! -e "$dir/STOP" ] || break
    [ $((deadline - $(date +%s))) -gt 10 ] || break
    sleep 10
    command=resume
done
exit "$status"
