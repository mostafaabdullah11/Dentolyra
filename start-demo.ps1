<#
.SYNOPSIS
  Starts the complete Dental Clinic university demo: PostgreSQL database, ASP.NET Core API (port 5080)
  and the web app (port 5273). Synthetic data only.

.PARAMETER Fresh
  Recreate the demo database (dental_clinic_dev) with fresh synthetic data dated today.
  Without it, everything you created in earlier sessions is kept.

.EXAMPLE
  .\start-demo.ps1            # start (keeps existing data)
  .\start-demo.ps1 -Fresh     # start with a clean, re-seeded demo database
  .\stop-demo.ps1             # stop only what this script started
#>
param([switch]$Fresh, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$state = Join-Path $root '.demo'
$pidFile = Join-Path $state 'pids.json'
$apiPort = 5080
$webPort = 5273
New-Item -ItemType Directory -Force $state | Out-Null

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nERROR: $text" -ForegroundColor Red; exit 1 }

# ---- Prerequisites ---------------------------------------------------------------------------
Step 'Checking prerequisites'
foreach ($tool in 'dotnet', 'node', 'npm', 'psql') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail "$tool was not found on PATH." }
}

# ---- Ports: never stop another project's processes --------------------------------------------
if (Test-Path $pidFile) {
    Write-Host 'A previous demo is recorded; stopping only its own processes first.'
    & (Join-Path $root 'stop-demo.ps1') | Out-Null
}
foreach ($port in $apiPort, $webPort) {
    $owner = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($owner) {
        $name = (Get-Process -Id $owner.OwningProcess -ErrorAction SilentlyContinue).ProcessName
        Fail "Port $port is already used by another program ($name, PID $($owner.OwningProcess)). Close it and run this script again. (This script never stops other programs.)"
    }
}

# ---- Database ----------------------------------------------------------------------------------
Step 'Preparing the PostgreSQL database'
$env:PGPASSWORD = 'dental_clinic_dev_only'
$canConnect = $false
try { psql -w -h localhost -U dental_clinic -d postgres -Atc 'select 1' 2>$null | Out-Null; $canConnect = ($LASTEXITCODE -eq 0) } catch { }
if (-not $canConnect) {
    Write-Host 'Creating the dental_clinic role and databases (needs a local PostgreSQL superuser; uses your saved psql credentials)...'
    Remove-Item Env:PGPASSWORD
    psql -w -h localhost -U postgres -d postgres -f (Join-Path $root 'deploy\init-local-db.sql') | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "Could not create the database. Run: psql -U postgres -f deploy\init-local-db.sql" }
    $env:PGPASSWORD = 'dental_clinic_dev_only'
}
if ($Fresh) {
    Write-Host 'Recreating dental_clinic_dev with fresh synthetic data...'
    psql -w -h localhost -U dental_clinic -d postgres -q -c 'DROP DATABASE IF EXISTS dental_clinic_dev WITH (FORCE);' -c 'CREATE DATABASE dental_clinic_dev;' | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail 'Could not recreate the demo database.' }
}
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue

# ---- Build ---------------------------------------------------------------------------------------
Step 'Building the API'
dotnet build (Join-Path $root 'src\Clinic.Api') -c Release -v q --nologo | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'API build failed. Run: dotnet build src\Clinic.Api' }

Step 'Building the web app'
$web = Join-Path $root 'apps\web'
if (-not (Test-Path (Join-Path $web 'node_modules'))) {
    Push-Location $web; npm ci --no-audit --no-fund | Out-Null; $code = $LASTEXITCODE; Pop-Location
    if ($code -ne 0) { Fail 'npm ci failed.' }
}
Push-Location $web; npx vite build --logLevel error | Out-Null; $code = $LASTEXITCODE; Pop-Location
if ($code -ne 0) { Fail 'Web build failed. Run: cd apps\web; npm run build' }

# ---- Start ---------------------------------------------------------------------------------------
Step 'Starting the API on http://localhost:5080 (applies migrations, seeds demo data if empty)'
$apiLog = Join-Path $state 'api.log'
$api = Start-Process dotnet -ArgumentList 'run', '--project', "`"$(Join-Path $root 'src\Clinic.Api')`"", '-c', 'Release', '--no-build', '--launch-profile', 'http' `
    -PassThru -WindowStyle Hidden -RedirectStandardOutput $apiLog -RedirectStandardError (Join-Path $state 'api.err.log')

Step 'Starting the web app on http://localhost:5273'
$webProc = Start-Process cmd -ArgumentList '/c', 'npx', 'vite', 'preview' -WorkingDirectory $web -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $state 'web.log') -RedirectStandardError (Join-Path $state 'web.err.log')

@{ api = $api.Id; web = $webProc.Id; startedAt = (Get-Date).ToString('s') } | ConvertTo-Json | Set-Content $pidFile -Encoding utf8

function Wait-Url($url, $what) {
    foreach ($i in 1..120) {
        try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2 | Out-Null; return } catch { Start-Sleep -Milliseconds 500 }
    }
    & (Join-Path $root 'stop-demo.ps1') | Out-Null
    Fail "$what did not start. See logs in $state"
}
Wait-Url "http://localhost:$apiPort/api/health/db" 'The API'
Wait-Url "http://localhost:$webPort" 'The web app'

# ---- Ready -------------------------------------------------------------------------------------
Write-Host "`nDental Clinic is running." -ForegroundColor Green
if (Test-Path (Join-Path $root 'models\qwen2.5-1.5b-instruct-q4_k_m.gguf')) {
    Write-Host '  AI clinical assistant: local model installed (runs on this computer, no internet needed).'
} else {
    Write-Host '  AI clinical assistant: model not installed - optional, run .\setup-ai-model.ps1 once (~1.1 GB download).' -ForegroundColor Yellow
}
Write-Host @"

  App:                 http://localhost:5273
  Online booking:      name and mobile number; email is optional.

  Staff sign-in (synthetic accounts, password for all: Demo#Clinic2026)
    Doctor (primary, can add staff)  layla.ahmed@dentalclinic.test
    Doctor                           omar.ali@dentalclinic.test
    Doctor                           nada.karim@dentalclinic.test
    Reception                        sara.ahmed@dentalclinic.test

  Patient sign-in sends a one-time code by email, so it needs an SMTP server (Email__Provider=Smtp, see DEPLOYMENT.md).
    Without one, the sign-in page says so. maya@example.test is linked to Maya Hassan only, not to her daughter Hana.

  Stop:  .\stop-demo.ps1        Fresh data for a new demo day:  .\start-demo.ps1 -Fresh
"@
if (-not $NoBrowser) { Start-Process "http://localhost:$webPort" }
