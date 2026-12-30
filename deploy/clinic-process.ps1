# Used by start-clinic.ps1 and stop-clinic.ps1: finds and stops the program they started, and nothing else.

# The recorded process, if it still is that one. Windows gives a number to another program after a restart, so the number alone
# is not enough: the program file and the start time have to match too.
function Get-ClinicProcess($pidFile, $app) {
    if (-not (Test-Path $pidFile)) { return $null }
    $saved = Get-Content $pidFile -Raw | ConvertFrom-Json
    $p = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if ($p -and $p.Path -eq (Join-Path $app 'Clinic.Api.exe') -and [math]::Abs(($p.StartTime - [datetime]$saved.started).TotalSeconds) -lt 2) { return $p }
    return $null
}

function Stop-Clinic($process, $pidFile) {
    Stop-Process -Id $process.Id -Force -Confirm:$false
    $process.WaitForExit(15000) | Out-Null
    Remove-Item $pidFile -ErrorAction SilentlyContinue
}
