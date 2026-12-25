# Interrupted run, not counted

This run was stopped twice from outside: once by low memory, once by a time limit. The second stop left the replay in progress
recorded as an `error` after 22 clean replays, and the Verifier then ended with `ERROR` instead of running that replay again.
Commit `9ca7ee7` fixes that. The run was then abandoned, so it has no end time and `verify-run` rejects it, as it should.
The repair was repeated from a new copy: [blind-repair-faker-optional-2026-12-25](../blind-repair-faker-optional-2026-12-25/morning-report.md).

Its two leftover lock files were removed later; they held only a process id, the computer name and a random run token.
