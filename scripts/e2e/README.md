# Offline CLI checks

From the repository root run `sh scripts/e2e/run.sh` with Docker running.
The build downloads Node 24 slim, Git, Bash and production dependencies.
The disposable container runs as the node user with networking disabled.
Only runtime sources and required fixtures are copied into the image.

For local checks use Node 22.18+, Git and Bash on PATH (Git Bash on Windows).
Run `npm ci` once, then either command below.

```sh
node scripts/e2e/scenarios.ts
node --test test/e2e-scenarios.test.ts
```

The harness creates and removes a temporary Git project and uses the built-in
scripted provider. Doctor uses Node as a version probe stand-in for Tirion
and disables public fetch. Its resource checks still apply. Undo exercises
a separate edit through plain chat because exec does not capture snapshots.
Webfetch checks call the tool directly. Any failed row produces a nonzero exit.
