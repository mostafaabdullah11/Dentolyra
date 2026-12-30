<#
.SYNOPSIS
  Stops Dental Clinic on this computer: only the program that start-clinic.ps1 started. The data stays as it is.
#>
$ErrorActionPreference = 'Stop'
$state = if ($env:CLINIC_STATE) { $env:CLINIC_STATE } else { Join-Path $PSScriptRoot '.clinic' }
$pidFile = Join-Path $state 'pid.json'
. (Join-Path $PSScriptRoot 'deploy\clinic-process.ps1')
$running = Get-ClinicProcess $pidFile (Join-Path $state 'app')
if ($running) { Stop-Clinic $running $pidFile; Write-Host 'Dental Clinic was stopped.' }
else { Write-Host 'Dental Clinic is not running.' }
