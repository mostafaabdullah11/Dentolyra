<#
.SYNOPSIS
  Stops the Dental Clinic demo started by start-demo.ps1. Only the processes it recorded are stopped;
  other programs (including other clinic projects) are never touched.
#>
$pidFile = Join-Path $PSScriptRoot '.demo\pids.json'
if (-not (Test-Path $pidFile)) { Write-Host 'No running demo is recorded.'; return }
$pids = Get-Content $pidFile -Raw | ConvertFrom-Json
foreach ($name in 'web', 'api') {
    $id = $pids.$name
    if ($id -and (Get-Process -Id $id -ErrorAction SilentlyContinue)) {
        taskkill /PID $id /T /F | Out-Null
        Write-Host "Stopped $name (PID $id)."
    }
}
Remove-Item $pidFile
