#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dir="runs/demo-local-$stamp"
mkdir "$dir"
node bin/flakeledger.ts run --run-dir "$dir" --minutes 1 --max-seed 10 --no-fix
node bin/flakeledger.ts report --run-dir "$dir"
node bin/flakeledger.ts verify-run --run-dir "$dir"
test -f "$dir/morning-report.html"
echo "Morning dashboard: $dir/morning-report.html"
