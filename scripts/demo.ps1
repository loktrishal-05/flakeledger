$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot/.."
try {
    $dir = "runs/demo-local-$([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))"
    New-Item -ItemType Directory -Path $dir | Out-Null
    node bin/flakeledger.ts run --run-dir $dir --minutes 1 --max-seed 10 --no-fix
    if ($LASTEXITCODE -ne 0) { throw 'Hunter shift failed' }
    node bin/flakeledger.ts report --run-dir $dir
    if ($LASTEXITCODE -ne 0) { throw 'Report failed' }
    node bin/flakeledger.ts verify-run --run-dir $dir
    if ($LASTEXITCODE -ne 0) { throw 'Verification failed' }
    if (!(Test-Path "$dir/morning-report.html" -PathType Leaf)) { throw 'Missing dashboard' }
    Write-Host "Morning dashboard: $dir/morning-report.html"
} finally {
    Pop-Location
}
