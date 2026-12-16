# Contributing

Use Node.js 22.18 or newer. Create a topic branch from `main` and open a pull request back to `main` for human review. Describe the change and include tests for new behavior.

```sh
npm ci
npm run typecheck
npm test
npm run coverage
```

Target at least 80% line coverage of `src/`. Never weaken tests or the quality gate. Check the diff for secrets and local paths before sharing it.
