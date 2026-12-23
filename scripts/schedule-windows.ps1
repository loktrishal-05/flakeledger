param([ValidatePattern('^[A-Za-z0-9_-]+$')][string]$RunId = 'nightly')
# The launcher starts a fresh run or resumes an existing one, at most once a night.
# Print a cmd.exe command only. Task Scheduler otherwise starts in System32.
$root = (Resolve-Path "$PSScriptRoot/..").Path
if ($root -match '[%&|<>^!]') { throw 'Choose a checkout without cmd metacharacters' }
Write-Output ('schtasks /Create /SC MINUTE /MO 15 /TN FlakeLedger /TR "cmd.exe /d /c cd /d {0} && node scripts/omega-nightly.ts --at 23:00 --run-dir runs/{1} --minutes 360"' -f $root, $RunId)
