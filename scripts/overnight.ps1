param(
    [ValidatePattern('^[A-Za-z0-9_-]+$')][string]$RunId = "night-$([guid]::NewGuid())",
    [ValidateRange(1, 10080)][int]$Minutes = 360,
    [switch]$Publish,
    [ValidateRange(1L, 9007199254740991L)][long]$MaxSeed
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
    $options = @()
    if ($Publish) { $options += '--publish' }
    if ($PSBoundParameters.ContainsKey('MaxSeed')) { $options += @('--max-seed', "$MaxSeed") }
    $extra = @()
    function Test-Stopped {
        (Test-Path STOP) -or (Test-Path .flakeledger/STOP) -or (Test-Path "$dir/STOP")
    }
    while (!(Test-Stopped)) {
        $left = ($deadline - [DateTime]::UtcNow).TotalMinutes
        if ($left -le 0) { break }
        node bin/flakeledger.ts $command --run-dir $dir --minutes $left.ToString([cultureinfo]::InvariantCulture) @options @extra
        $status = $LASTEXITCODE
        if (Test-Stopped) { break }
        # Every capped seed is done, so resuming would only add empty shifts.
        if ($status -eq 0 -and (Get-Content -LiteralPath "$dir/events.jsonl" -Tail 1) -match '"capReached":true') { break }
        if ($status -eq 0) {
            $extra = @('--no-fix')
        } else {
            if ([DateTime]::UtcNow.AddSeconds(10) -ge $deadline) { break }
            Start-Sleep -Seconds 10
        }
        $command = 'resume'
    }
    exit $status
} finally {
    Pop-Location
}
