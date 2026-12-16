$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Push-Location "$PSScriptRoot/.."
try {
    $dir = "runs/recovery-$([guid]::NewGuid())"
    Write-Host "Recovery test: $dir (expect a kill after five attempts)"
    node bin/flakeledger.ts run --run-dir $dir --minutes 2 --max-seed 4 --chaos-kill-after 5
    if ($LASTEXITCODE -ne 137) { throw "Expected exit 137, got $LASTEXITCODE" }
    Write-Host 'Killed. Resuming with the same seeds...'
    node bin/flakeledger.ts resume --run-dir $dir --max-seed 4
    if ($LASTEXITCODE -ne 0) { throw 'Resume failed' }
    node scripts/check-recovery.ts $dir
    if ($LASTEXITCODE -ne 0) { throw 'Recovery checks failed' }
} finally {
    Pop-Location
}
