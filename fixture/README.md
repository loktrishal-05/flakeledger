# Intentionally flaky demo code

These are benchmark inputs, not the project's regression suite. Failures are intentional.
Set `FLAKE_SEED` to an integer (default `1`) and run e.g. `node --test fixture/flaky/order.test.ts` from the repository root. Replay with the same seed in a fresh process.

- `order`: checkout relies on another test populating a shared cart. The add test itself always passes.
- `timing`: virtual timers model different upload latencies, not host scheduling.
- `random`: the assertion depends on the order of equally relevant search results.
- `clock`: a UTC receipt date ignores the customer's simulated offset.
- `stable`: free shipping has a boundary bug; the below-threshold control passes.

`MANIFEST.json` freezes the expected verdict per repository-relative test ID before execution. Only observed results count as evidence.
