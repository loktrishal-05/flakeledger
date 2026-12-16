#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
dir="runs/recovery-$(node -p 'crypto.randomUUID()')"
echo "Recovery test: $dir (expect a kill after five attempts)"
status=0
node --import ./scripts/exit-sentinel.ts bin/flakeledger.ts run --run-dir "$dir" --minutes 2 --max-seed 4 --chaos-kill-after 5 || status=$?
if [ "$status" -eq 0 ] || [ -e "$dir/.exit-marker" ]; then
  echo 'Expected forced termination without exit handlers' >&2
  exit 1
fi
echo 'Killed. Resuming with the same seeds...'
node bin/flakeledger.ts resume --run-dir "$dir" --max-seed 4
node scripts/check-recovery.ts "$dir"
