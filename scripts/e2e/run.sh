#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
image=flakeledger-e2e:local
docker build -f scripts/e2e/Dockerfile -t "$image" .
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$image"
