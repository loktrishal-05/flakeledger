param(
    [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$RunId = "night-$([guid]::NewGuid())",
    [ValidateRange(1, 10080)][int]$Minutes = 360
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Push-Location "$PSScriptRoot/.."
try {
    $dir = "runs/$RunId"
    if (Test-Path -LiteralPath $dir) { throw 'Use a fresh run ID' }
    Write-Host "Overnight shift: $dir"
    $deadline = [DateTime]::UtcNow.AddMinutes($Minutes)
    $command = 'run'
    $status = 0
    while (!(Test-Path STOP) -and !(Test-Path "$dir/STOP")) {
        $left = ($deadline - [DateTime]::UtcNow).TotalMinutes
        if ($left -le 0) { break }
        node bin/flakeledger.ts $command --run-dir $dir --minutes $left.ToString([cultureinfo]::InvariantCulture)
        $status = $LASTEXITCODE
        if ($status -eq 0 -or (Test-Path STOP) -or (Test-Path "$dir/STOP")) { break }
        if ([DateTime]::UtcNow.AddSeconds(10) -ge $deadline) { break }
        Start-Sleep -Seconds 10
        $command = 'resume'
    }
    exit $status
} finally {
    Pop-Location
}
