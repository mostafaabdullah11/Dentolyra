<#
.SYNOPSIS
  Puts the settings for the Railway service on the clipboard, for "Variables > Raw Editor". The keys in them open the clinic's
  images, so they are never shown on the screen and never written to a file.

.PARAMETER Database
  Name of the PostgreSQL service in the Railway project.

.PARAMETER PassThru
  Returns the text instead (used to rehearse).
#>
[CmdletBinding()]
param([string]$Database = 'Postgres', [switch]$PassThru)

$ErrorActionPreference = 'Stop'
$keyFile = Join-Path $env:LOCALAPPDATA 'Dental Clinic\keys.dat'
if (-not (Test-Path $keyFile)) { Write-Host 'This computer has no clinic yet. Start it once with start-clinic.ps1.' -ForegroundColor Red; exit 1 }
Add-Type -AssemblyName System.Security
$keys = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser')) | ConvertFrom-Json

# Two servers must not send the same reminders, so the copy sends none.
$lines = @(
    'PORT=8080'
    ('ConnectionStrings__Clinic=Host=${{DB.PGHOST}};Port=${{DB.PGPORT}};Database=${{DB.PGDATABASE}};Username=${{DB.PGUSER}};Password=${{DB.PGPASSWORD}}' -replace 'DB\.', "$Database.")
    'Database__MigrateOnStartup=true'
    'Proxy__TrustForwardedHeaders=true'
    'Notices__Enabled=false'
    "Otp__HashKey=$($keys.otp)"
    "Storage__CurrentKey=$($keys.current)"
)
foreach ($k in $keys.storage.PSObject.Properties) { $lines += "Storage__Keys__$($k.Name)=$($k.Value)" }
$text = $lines -join "`n"
if ($PassThru) { return $text }
Set-Clipboard -Value $text
Write-Host 'The settings are on the clipboard. In Railway: your service > Variables > Raw Editor > paste (Ctrl+V) > Update Variables.' -ForegroundColor Green
Write-Host 'They hold the keys of the clinic: do not paste them anywhere else. Copy any other text afterwards to clear the clipboard.'
