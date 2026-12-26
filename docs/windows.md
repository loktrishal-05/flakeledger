# Running a shift on Windows

Tested on Windows 11. The test suite also passes on Ubuntu and macOS (CI).

## Memory and leftover processes

Run one heavy job at a time. Don't overlap a shift, Arena, coverage or a full test run. Keep at least **2 GB of RAM free** during a shift. That's the project's pause threshold, not a measured peak. Leave extra headroom for the agent and child processes. Check Task Manager → Performance → Memory, or use PowerShell:

```powershell
(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB # KiB to GiB
```

If available memory drops below the threshold, create `STOP` in the run directory, let the shift drain, and resume after freeing memory. Remove `STOP` before resuming.

A timed-out Tirion session can leave `npm test` workers and `npx` MCP servers behind. Inspect process IDs, parents, start times and command lines locally; command lines can contain secrets.

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -in 'node.exe','cmd.exe','tirion.exe' -and
    $_.CommandLine -match 'tirion|npm-cli|npm test|--test|npx|mcp' } |
  Format-List ProcessId,ParentProcessId,CreationDate,CommandLine
```

Match each process to the expired session, not just its executable name. Check that no active shift or editor needs it. To stop a confirmed orphan and its descendants, substitute its numeric PID below, then rerun the listing. Don't kill all Node processes.

```powershell
$orphan = Read-Host 'Confirmed orphan PID'
taskkill /PID $orphan /T
```

## Locked worktrees and temporary directories

Windows can keep handles open after a worker exits. Cleanup retries `EPERM`, `EBUSY` and `ENOTEMPTY` up to ten attempts, backing off from 200 ms to 1 second. If removal still fails, FlakeLedger prints a scrubbed one-line warning and continues. A later `git worktree prune` clears stale registrations for directories that no longer exist. It does not delete a locked directory. If one remains, stop its owner first, check `git worktree list`, and remove only the abandoned scratch worktree.

## Short paths

Windows can return an 8.3 alias for a temporary directory. An agent sandbox may interpret the short path and the long checkout path as different workspaces and deny edits. FlakeLedger resolves the existing Fixer and Verifier worktrees with `realpathSync.native` before using them as child working directories. The Fixer's `--cd` and working directory use the same canonical path. No system-wide change to 8.3 naming is needed.
