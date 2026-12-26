# Real-world test: 26 December 2026

**Question:** how often can Tirion, run through FlakeLedger, repair a flaky test in a public project it was not prepared for?
[Rules](RULES.md) · [candidates](candidates.json) · [every hunt](results/hunts.json) · [run ledgers](results/runs)

**Result: 3 of 30 flakes appeared here. One of those three was repaired, and that repair needed one more resume than the rules allow.**

| | Repaired | 95% interval |
| --- | ---: | ---: |
| Main number, under the rules as first written | 0 of 3 | 0% to 56% |
| Second number, with the extra resume | 1 of 3 | 6% to 79% |
| Reproduced out of tried | 3 of 30 | 3% to 26% |

Tirion made a real attempt at one flake only. The other two were not tried, because the plan's usage limit was reached. So this says little about how good Tirion is at repairing real flakes.

## What happened to all 30

| Result | Projects |
| --- | --- |
| Reproduced (3) | vuejs/router, requests-cache, NVIDIA/kumo-engine (Linux only) |
| Ran, never flaked (6) | supabase/cli (Linux; always fails on Windows), dask, pyroomacoustics, inspect_ai, PraisonAI, patroni |
| Ran, always failed (1) | huggingface/transformers (Linux) |
| Not set up: FlakeLedger does not take the test (3) | tinacms and medplum (`.tsx`), webawesome (another test runner) |
| Not set up: a package could not be installed (7) | ray, airflow, dimos, vllm, awkward, azure-sdk-for-js, open-swe |
| Not set up: the file did not run (10) | mlx-audio, pydantic-ai, genesis-world, prefect, home-assistant, omnigent, infrahub, paperclip, cookout, claude-agent-acp |

A flake that did not show here is still a real one: many only appear on slow or busy machines.

## Repairs

| Project | Hunt on the laptop | Result |
| --- | --- | --- |
| requests-cache | 35 pass, 5 fail | Patched at the first attempt in 112 s. Guards accepted it, then 54 of 54 new runs and all 5 failing seeds passed. The laptop slept once and ran out of memory once, so the replay needed two resumes; the rules allow one. [Patch](results/runs/repair-08/patch.diff), [ledger](results/runs/repair-08/events.jsonl) |
| vuejs/router | 30 pass, 10 fail | Not repaired. First FlakeLedger failed before Tirion started ([ledger](results/runs/repair-02-before-fix/events.jsonl)). In the repeat, Tirion reached the usage limit before it read anything ([ledger](results/runs/repair-02-usage-limit/events.jsonl)). The one more try that the rules allow was not made |
| NVIDIA/kumo-engine | Not run | Not repaired. Repair was not attempted, because of the same usage limit. It was reproduced on GitHub's Linux machine (39 pass, 1 fail) |

**Compared with the project's own fix.** requests-cache's maintainers put the first response in the past with their `time_travel` helper, in one test. Tirion used the same helper in that test and in four others with the same weakness.
It changed one test file; all 126 tests and 368 assertions are still there. In that repair Tirion could not run commands, because of the Windows fault listed below, so it worked from reading the code.

## What this test found in FlakeLedger

Real projects broke FlakeLedger in ways its own samples never did. All of these are fixed, each with a test:

- pytest projects with strict markers could not load when their tests used the `flaky` marker.
- A test that prints more than 1 MB was stopped.
- When pytest could not load a file, the reason was not shown.
- Python environments outside the project were hidden from Tirion by the read limits.
- On Windows, Tirion could run no command after it had worked in about 150 folders, because its sandbox request became too long.
- On Windows, a project with paths over 260 characters could not be repaired at all, and the ledger did not say why.

## Limits

- 3 reproduced flakes are far too few for a reliable rate; the interval shows how wide the doubt is.
- 20 of 30 candidates never ran, so this mostly measures how hard other projects are to set up without help.
- The fixes are public, and the model may have seen them.
- Nothing was posted to these projects.
