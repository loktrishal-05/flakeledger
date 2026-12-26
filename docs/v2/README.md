# FlakeLedger V2 (post-hackathon)

Everything on this page was built after the hackathon entry was submitted on 23 December 2026. It is not part of
the entry. The submitted code is commit `32243ca`; its evidence in `runs/` is unchanged. New evidence is in
[`runs-v2/`](../../runs-v2/). Progress and open work: [PROGRESS.md](PROGRESS.md).

## What is new

| Feature | What it does | How to use it |
| --- | --- | --- |
| Verification for unseeded flakes | A timing flake ignores its seed, so the Verifier repeats the original code until it fails again, then sizes the replay from the measured failure rate | Automatic for `--repo` runs |
| Confidence target | Chooses the number of clean replays for the claim you want. If the run limit is too low, the verdict is `INSUFFICIENT_EVIDENCE` and a person decides | `--confidence 0.95 --detect-rate 0.05 --max-fresh-runs 300` |
| Supervisor | Restarts a crashed or hung shift with growing waits, stops on a crash loop, waits when memory is low, and keeps the first deadline | `flakeledger supervise --run-dir runs/night --minutes 360 --detach` |
| Vitest, Jest and pytest | Hunts and repairs all three | `"framework": "vitest"` in `flakeledger.json` |
| Python guards | Python's own parser reads each patch without running it. Blocks skips, `xfail`, retries, swallowed or unreachable assertions, looser `approx`, pytest hooks and `conftest.py` edits, among others | Automatic for pytest |
| Tirion confined to its worktree | Tirion's file tool may only edit inside its throwaway worktree, and its shell commands run only under its operating system sandbox: no writes outside, no network, and no reading the rest of your home folder | Automatic |
| All-runs dashboard | One offline HTML page with every run and verified repair in a folder. Repairs from a run that fails its audit are left out. [Example](../../runs-v2/dashboard.html) | `flakeledger dashboard runs-v2 --out dashboard.html` |
| Repair Passport | One JSON file per verified repair: failure rate, patch hash, guards, replay proof, cost and what was not proven. Refuses a run that fails its audit; `--check` compares a passport with the ledgers | `flakeledger passport --run-dir <dir> --out passport.json` |
| Cost | Each report shows Tirion's own cost estimate at list prices. A ChatGPT plan is not billed per call | Automatic |
| Docker sandbox | Runs each hunted and replayed test with no network, read-only source, no root, 1 GB of memory and 2 CPUs. The shift refuses to start without it | `--sandbox docker`, or an image name. pytest needs an image that has pytest |
| Reproduction | Replays one recorded failure in a clean worktree at the recorded commit and writes a bundle | `flakeledger repro --run-dir <dir> --out bundle.json` |
| Radar | Groups the same failure across nights and shows which ones came back after a verified fix | `flakeledger radar runs` |
| Signed-out Tirion | A revoked sign-in stops further calls, appears in the report, and leaves the test repairable on `resume` | Automatic |

`flakeledger.json` also accepts `timeoutSec` (1 to 300) for slow tests.

## Tested on real open-source flakes

Each case is the version just before the maintainers' own flaky-test fix, in a local copy. Nothing was sent upstream.

| Flaky test | Upstream fix | Failed in hunt | Maintainers' fix | Bad patch |
| --- | --- | ---: | --- | --- |
| node-cron `isBusy` | `8702f78` | 9 of 40 | accepted, 32/32 replays passed | waits 100 ms longer: `REPLAY_FAILED` on replay 3 |
| node-cron daemon events | `0a5190b` | 11 of 30 | accepted, 31/31 replays passed | fixes one of the two tests: `REPLAY_FAILED` on replay 1 |
| es-toolkit `debounce` | `a5611b0b` | 6 of 60 | accepted, 69/69 replays passed | widens the wrong margin: `REPLAY_FAILED` on replay 1 |

- **What this shows:** the Hunter finds real flakes, and the Verifier told all three good patches from all three bad ones.
  Six patches is a small sample, and the bad ones were written for this test, so this is not an accuracy rate.
- **What it does not show:** repairs by an agent. Those are in the next section.
- The `isBusy` flake was also hunted inside the Docker sandbox and failed there 8 times in 20.
- Two more es-toolkit cases (`ebb1265d`, `783d6f16`) passed all 60 runs. The other attempts are listed under
  "Tried, not reproduced" in [PROGRESS.md](PROGRESS.md).
- Rebuild this table with `node benchmarks-v2/table.ts`. Audit a run with `flakeledger verify-run --run-dir <dir>`.

### Live repairs by Tirion

On 25 December 2026 the full loop repaired five real flakes from four open-source projects: hunt, repair, verification. Every run
was supervised, nothing was published, and all five pass `verify-run`. Tirion worked on copies that did not contain the
maintainers' fix.

| Flaky test | Failed in the first 20 runs | Tirion calls | Original code, checked again | Tirion's patch | Evidence |
| --- | ---: | ---: | --- | --- | --- |
| node-cron `isBusy` (Vitest) | 4 | 1 | failed 1 of 4 | 40/40 replays passed | [run](../../runs-v2/blind-repair-node-cron-isbusy-2026-12-25/morning-report.md), [patch](../../runs-v2/blind-repair-node-cron-isbusy-2026-12-25/tirion.patch) |
| node-cron daemon events (Vitest) | 7 | 1 | failed 6 of 7 | 27/27 replays passed | [run](../../runs-v2/blind-repair-node-cron-daemon-2026-12-25/morning-report.md), [patch](../../runs-v2/blind-repair-node-cron-daemon-2026-12-25/tirion.patch) |
| es-toolkit `debounce` (Vitest) | 2 | 1 | failed 1 of 6 | 108/108 replays passed | [run](../../runs-v2/blind-repair-es-toolkit-debounce-2026-12-25/morning-report.md), [patch](../../runs-v2/blind-repair-es-toolkit-debounce-2026-12-25/tirion.patch) |
| faker `test_optional` (pytest, in Docker) | 2 | 1 | failed 1 of 12 | 108/108 replays passed | [run](../../runs-v2/blind-repair-faker-optional-2026-12-25/morning-report.md), [patch](../../runs-v2/blind-repair-faker-optional-2026-12-25/tirion.patch), [passport](../../runs-v2/passports/faker-optional.json) |
| remeda `funnel` (Vitest), second run | 8 | 1 | failed 2 of 7 | 27/27 replays passed | [run](../../runs-v2/blind-repair-remeda-funnel-2026-12-25/morning-report.md), [patch](../../runs-v2/blind-repair-remeda-funnel-2026-12-25/tirion.patch), [passport](../../runs-v2/passports/remeda-funnel.json) |

- **The patches:** `isBusy` waits for the task to start instead of sleeping, the same idea as the maintainers' fix. The daemon and
  `debounce` patches use a fake clock, where the maintainers relaxed an order check and added 10 ms of margin. No patch
  removes a test or an assertion.
- **remeda needed two runs:** in the [first](../../runs-v2/failed-repair-remeda-funnel-2026-12-25/morning-report.md), Tirion's patch left another test in the file flaky, so replay
  rejected it. The next attempt stopped when Tirion asked for a command approval. The repair instructions now cover both cases, and a new run on a
  clean copy passed. That patch uses a fake clock, the same idea as the maintainers' fix.
- **Why a person still decides:** the faker patch fixes the random seed. The maintainers tried a seed for this test too, then chose
  100 draws instead of 10, because a fixed seed no longer checks the randomness. Replay proves that a test stopped failing, not that it is
  the best fix. All five ended as `NEEDS_REVIEW`.
- **How sure:** at 95% confidence, clean replay rules out remaining failure rates above 8.0% (`isBusy`), 13.9% (daemon and remeda) and
  2.8% (`debounce` and faker).
- **Isolation:** faker ran with every V2 protection on: tests in Docker, Tirion confined to its worktree. For remeda, Tirion was confined and the tests
  ran on the host. Tirion's cost estimate was $0.12 for faker and $0.31 for the accepted remeda run. The three earlier runs predate both the confinement and the cost record.
- **Caution:** five chosen cases are not a success rate. All fixes are public, so the model may have seen them in training.
- **Not counted:** an [interrupted faker run](../../runs-v2/interrupted-repair-faker-optional-2026-12-25/README.md) that exposed a recovery bug, now fixed,
  and a [reasoning-gym hunt](../../runs-v2/hunt-reasoning-gym-2026-12-25/morning-report.md) in which the flake never appeared.
- **Also not counted:** an earlier [`isBusy` run](../../runs-v2/live-repair-node-cron-isbusy-2026-12-25/morning-report.md) also passed,
  31 of 31. An earlier Verifier check had left the maintainers' fix in that copy's Git objects. Tirion's log shows no sign that
  it looked, but it could have, so the repair was repeated on a clean copy.

### Why 20 clean replays were not enough

If a test fails 12% of the time, a patch that changes nothing still passes 20 replays about 8 times in 100. Here the
Verifier asked for 23 fresh runs on the first case and 63 on the third, plus the seeds that had failed. That is what 95%
confidence needs at the lowest failure rate each hunt supports.

## GitHub Action

Hunt for flaky tests every night on GitHub's computers. Add a [`flakeledger.json`](../../README.md#use-it-on-your-project) and this workflow:

```yaml
name: Flaky tests
on:
  schedule:
    - cron: '0 2 * * *'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  hunt:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - run: npm ci
      - uses: loktrishal-05/flakeledger@92c899edb8e47461cc4b02c8461395aea81452a3
        with:
          minutes: '20'
          max-seed: '40'
          fail-on-flaky: 'false'
```

The job page shows the report, and the ledgers are attached as an artifact. The run is audited with `verify-run` before anything is reported.
It only finds flaky tests: it never starts Tirion, opens a PR or needs a secret. Repairs stay on your machine.
It covers the nightly hunt a GitHub App could do, without a server. It does not comment on pull requests or repair anything.

**Why the Action does not repair (checked 26 December 2026).** Tirion needs a model, and a GitHub runner has no safe, free way to give it one:

| Way to sign in | Why not |
| --- | --- |
| A ChatGPT or Copilot subscription | A person must approve it in a browser. The runner is erased after each job, so the login would have to be copied into a repository secret |
| An API key | It is a stored secret, and it is billed for each use |
| A cloud identity (AWS, Google, Azure) | No stored key is needed, but the cloud account pays for the model |
| GitHub's own models with the job's built-in token | [GitHub Models has been retired](https://docs.github.com/en/github-models) |

A login or key in the job would also sit next to the tests it runs, which are other people's code. So the Action stays finding only.

## Limits

- **Only five live Tirion repairs of real flakes**, in four projects. The six patches in the first table were supplied by hand.
- Tirion runs on the host. On Windows, Linux and macOS (Tirion 0.5.0.983, the fixer's own flags) it could not write outside its worktree, by file
  tool, by shell command or through a test script, and the script could not open a network connection. Run without Tirion, the same script did both.
  Repeat it with `node scripts/check-confinement.ts`; a stand-in model answers, so it needs no login ([runs](https://github.com/loktrishal-05/flakeledger/actions/runs/51778235808)).
  No full repair was run on Linux or macOS.
- **Reading your other files (added 26 December 2026).** FlakeLedger also tells Tirion's sandbox to refuse reads of the rest of your home folder and of the
  folders next to the repository. The same check now tries to read a file outside the worktree, and is refused on all three systems
  ([Linux and macOS run](https://github.com/loktrishal-05/flakeledger/actions/runs/51892602045); Windows was run by hand). It uses a temporary copy of Tirion's settings for each run, so
  your own settings and login are not changed. What stays readable:
  - the repository itself, including files Git ignores, such as `.env`; the temporary folder; and tools on `PATH`;
  - on Windows, whatever does not fit in the 32,766 characters it accepts. Personal folders and apps that hold logins go first. On the laptop used here, 438 paths
    were blocked and 12 were left open. The ledger records both numbers (`readsBlocked`, `readsOmitted`). Tirion adds a line of its own for every folder it
    has worked in, which leaves less room, so FlakeLedger counts those lines and removes the empty one each repair leaves behind;
  - on Linux, anything outside your home folder, such as `/srv` or another drive, because Tirion ignores those paths there;
  - everything, if your Tirion settings already have their own `sensitive_read_path_patterns`, which are kept as they are, or if you set
    `FLAKELEDGER_TIRION_READS=open`. Use that if a test needs a file elsewhere in your home folder.
- **Tirion uploads sessions by default.** Its own guide (`tirion help telemetry`) says whole sessions, with prompts, commands and file contents, go to Sonar
  about a minute after they close. FlakeLedger does not change that. For private code, set `uploads_enabled = false` under `[traces]` in Tirion's settings,
  or set `TIRION_DISABLE_TRACE_UPLOADS=1` before a shift.
- The Python guards compare structure, not meaning. They cannot tell whether a rewritten assertion checks the same thing;
  a person still reviews every patch.
- On Windows and macOS the container needs its own Linux dependencies. Put `package.json` in
  `.flakeledger/sandbox/` in the target, install there in a Linux container, and FlakeLedger will use them.
  Without them, native packages fail and the run is recorded as `error`, never as a pass.
- Sandboxed tests on Windows are slow: about 13 seconds per run here, against about 2.5 on the host. Set `timeoutSec`.
- Tests that write into the source folder fail in the sandbox. For pytest, the image must also hold the project's dependencies.
- Jest has no live test in the sandbox. Vitest was tested live there on node-cron.
- Supervision survives a killed shift, and with `--detach` it outlives the command that started it. It does not survive a reboot; start the same command again
  and it continues with the first deadline.
- Radar reports that a failure came back after a *verified* fix. It cannot know whether that fix was merged.
