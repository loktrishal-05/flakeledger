$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Push-Location "$PSScriptRoot/.."
try {
    $dir = "runs/recovery-$([guid]::NewGuid())"
    Write-Host "Recovery test: $dir (expect a kill after five attempts)"
    node --import ./scripts/exit-sentinel.ts bin/flakeledger.ts run --run-dir $dir --minutes 2 --max-seed 4 --chaos-kill-after 5
    if ($LASTEXITCODE -eq 0 -or (Test-Path "$dir/.exit-marker")) { throw 'Expected forced termination without exit handlers' }
    Write-Host 'Killed. Resuming with the same seeds...'
    node bin/flakeledger.ts resume --run-dir $dir --max-seed 4
    if ($LASTEXITCODE -ne 0) { throw 'Resume failed' }
    node scripts/check-recovery.ts $dir
    if ($LASTEXITCODE -ne 0) { throw 'Recovery checks failed' }
} finally {
    Pop-Location
}
