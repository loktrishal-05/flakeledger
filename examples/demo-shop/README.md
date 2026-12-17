# Demo shop

This is a deliberately flaky, dependency-free FlakeLedger target. Copy this directory (including dotfiles) into a separate Git repository and commit it before running FlakeLedger with `--repo` pointing at that checkout. Use Node 22.18 or newer.

`npm test` is **supposed to fail**. Compare `FLAKE_SEED=1 npm test` with `FLAKE_SEED=2 npm test` in a POSIX shell: warehouse arrival order, shared carts and shopper offsets change the results. The member discount always fails; the subtotal is the passing control. CI intentionally runs the same broken suite. No Sonar project is configured.
