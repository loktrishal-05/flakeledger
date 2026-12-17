param([ValidatePattern('^[A-Za-z0-9_-]+$')][string]$RunId = 'nightly')
# Print a cmd.exe command only. Task Scheduler otherwise starts in System32.
$root = (Resolve-Path "$PSScriptRoot/..").Path
if ($root -match '[%&|<>^!]') { throw 'Choose a checkout without cmd metacharacters' }
Write-Output ('schtasks /Create /SC DAILY /ST 23:00 /TN FlakeLedger /TR "cmd.exe /d /c cd /d {0} && node bin/flakeledger.ts resume --run-dir runs/{1} --minutes 360"' -f $root, $RunId)
