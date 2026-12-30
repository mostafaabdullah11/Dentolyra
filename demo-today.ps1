<#
.SYNOPSIS
  Shows Dental Clinic at work: fills an empty clinic with two invented months, or brings a filled one up to this minute.

  Everybody and everything in it is invented. The first time it only works in a clinic without a single patient, afterwards
  only in a clinic that it filled itself. A clinic in real use is never touched. The clinic is closed for a few minutes
  meanwhile and opens again at the end.

.PARAMETER Fill
  The first time. Needs the environment variable DEMO_PASSWORD: the password of all invented staff accounts. With
  DEMO_MAILBOX (for example clinic@gmail.com) six patients get variants of that address (clinic+maya@gmail.com ...), so that
  their sign-in codes arrive in a mailbox that you can open.

.PARAMETER Until
  Up to when, for example "2027-01-10 14:00". Without it: until now.

.EXAMPLE
  .\demo-today.ps1            before showing the clinic: every day since the last time is played
#>
[CmdletBinding()]
param([switch]$Fill, [string]$Until, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
# The same variables as in start-clinic.ps1, for rehearsals next to a running clinic.
$database = if ($env:CLINIC_DATABASE) { $env:CLINIC_DATABASE } else { 'dental_clinic_dev' }
$state = if ($env:CLINIC_STATE) { $env:CLINIC_STATE } else { Join-Path $root '.clinic' }
$store = if ($env:CLINIC_STORE) { $env:CLINIC_STORE } else { Join-Path $env:LOCALAPPDATA 'Dental Clinic' }
$folder = Join-Path $store 'demo'
$films = Join-Path $folder 'films'
New-Item -ItemType Directory -Force $folder | Out-Null
$end = if ($Until) { [datetime]::Parse($Until, [Globalization.CultureInfo]::InvariantCulture) } else { Get-Date }
$when = $end.ToString('yyyy-MM-dd HH:mm', [Globalization.CultureInfo]::InvariantCulture)

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nERROR: $text" -ForegroundColor Red; exit 1 }
# What happened stays readable afterwards, also when no window was open.
try { Start-Transcript -Path (Join-Path $folder 'last-run.log') -Force | Out-Null } catch { }
# Runs a program and shows what it says. Its messages on the error stream must not end this script.
function Invoke-Program([scriptblock]$command, $problem) {
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $command 2>&1 | ForEach-Object { Write-Host "    $_" } } finally { $ErrorActionPreference = $before }
    if ($LASTEXITCODE -ne 0) { Fail $problem }
}

if ($Fill -and -not $env:DEMO_PASSWORD) { Fail 'Set $env:DEMO_PASSWORD first: the password of the invented staff accounts.' }
if (-not $Fill -and -not (Test-Path (Join-Path $folder 'played.json'))) { Fail 'This clinic was not filled with invented data. The first time: .\demo-today.ps1 -Fill (only into an empty clinic).' }

# ---- The clinic's own keys, so that it can open what is stored here ------------------------------
$keyFile = Join-Path $store 'keys.dat'
if (-not (Test-Path $keyFile)) { Fail 'Start the clinic once before filling it: .\start-clinic.ps1' }
Add-Type -AssemblyName System.Security
$keys = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser')) | ConvertFrom-Json
$values = @{
    DEMO_CONNECTION = "Host=localhost;Port=5432;Database=$database;Username=dental_clinic;Password=dental_clinic_dev_only"
    DEMO_FOLDER = $folder; DEMO_ROOT = $root; Otp__HashKey = $keys.otp; Storage__CurrentKey = $keys.current
}
foreach ($k in $keys.storage.PSObject.Properties) { $values["Storage__Keys__$($k.Name)"] = $k.Value }
# Only the tool itself is given the keys, not the programs around it.
function Invoke-Tool([string[]]$words) {
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    foreach ($k in $values.Keys) { Set-Item "Env:$k" $values[$k] }
    try { & dotnet $tool @words 2>&1 | ForEach-Object { Write-Host "    $_" } }
    finally {
        foreach ($k in $values.Keys) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
        $ErrorActionPreference = $before
    }
    return $LASTEXITCODE
}

$tool = Join-Path $state 'build\bin\demo-month\release\demo-month.dll'
. (Join-Path $root 'deploy\clinic-process.ps1')
$wasRunning = [bool](Get-ClinicProcess (Join-Path $state 'pid.json') (Join-Path $state 'app'))
$code = 1
Write-Host 'The clinic closes for a few minutes. Leave this window open until it says that the clinic is running again.' -ForegroundColor Yellow
try {
    Step 'Preparing'
    Invoke-Program { dotnet build (Join-Path $root 'tools\demo-month') -c Release --artifacts-path (Join-Path $state 'build') -v q --nologo } 'The program could not be built. The clinic was not changed.'
    # The list and the run read the same bookings, so nobody may book in between.
    & (Join-Path $root 'stop-clinic.ps1')
    $list = Join-Path $folder 'films.json'
    if ((Invoke-Tool 'films', $list, '--until', $when) -ne 0) { Fail 'The clinic could not be read. It was not changed.' }

    Step 'Drawing the X-rays of the invented patients'
    Push-Location (Join-Path $root 'apps\web')
    try {
        if (-not (Test-Path 'node_modules')) { Invoke-Program { npm ci --no-audit --no-fund } 'The packages of the web app could not be installed (npm ci).' }
        Invoke-Program { npx vite build --logLevel error --ssr scripts/demo-radiographs.ts --outDir node_modules/.demo-radiographs --emptyOutDir } 'The drawing program could not be built.'
        $parts = [Math]::Max(1, [Math]::Min(6, [Environment]::ProcessorCount - 2))
        $drawing = foreach ($n in 0..($parts - 1)) {
            $p = Start-Process node -ArgumentList 'node_modules/.demo-radiographs/demo-radiographs.js', "`"$list`"", "`"$films`"", "$n/$parts" -NoNewWindow -PassThru
            $null = $p.Handle # keeps its exit code readable after it has ended
            $p
        }
        foreach ($p in $drawing) { $p.WaitForExit() }
        if ($drawing | Where-Object { $_.ExitCode -ne 0 }) { Fail 'The X-rays could not be drawn. The clinic was not changed.' }
    }
    finally { Pop-Location }

    Step $(if ($Fill) { 'Two months of work, day by day (about five minutes)' } else { "Everything since the last time, until $when" })
    $code = Invoke-Tool $(if ($Fill) { 'fill' } else { 'continue' }), '--until', $when
    if ($code -eq 0 -and (Test-Path $films)) { Remove-Item $films -Recurse -Force -Confirm:$false } # they are in the clinic now
}
finally {
    # 4: letters about the played days are still open. The clinic would send them, so it stays closed until the next run has closed them.
    if ($code -ne 4 -and ($wasRunning -or $code -eq 0)) { & (Join-Path $root 'start-clinic.ps1') -NoBrowser:$NoBrowser }
}
if ($code -eq 2) { Fail 'This clinic must not be filled with invented data (see above). Nothing in it was changed.' }
if ($code -eq 4) { Fail 'The clinic stays closed, because it would send letters about the played days (see above). Run this again.' }
if ($code -ne 0) { Fail 'It stopped before the end (see above). What was already played stays; run it again after the reason is gone.' }
Write-Host "`nThe clinic shows its work until $when." -ForegroundColor Green
