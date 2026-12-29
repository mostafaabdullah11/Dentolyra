<#
.SYNOPSIS
  Starts Dental Clinic on this computer and opens http://localhost:5273.
  This script never empties, resets or deletes a clinic's data.

.PARAMETER Update
  Builds the program again from the source code in this folder and switches to it. The clinic keeps running while it is
  built. If the new version does not start, the previous one comes back.

.PARAMETER BackupFolder
  Where the encrypted daily backups go, for example a folder on another disk. It is remembered.

.PARAMETER UseRecoveryKeys
  The text file saved in the app (System > Save the recovery keys): on a new computer, or when Windows can no longer open the
  keys on this one.

.PARAMETER Restore
  The backup (*.dcbak) a new computer starts with. Refused when this computer already holds a clinic.

.PARAMETER NoBrowser
  Does not open the browser.

.EXAMPLE
  .\start-clinic.ps1
  .\start-clinic.ps1 -Update
  .\start-clinic.ps1 -BackupFolder "E:\Clinic backups"
  .\start-clinic.ps1 -UseRecoveryKeys "F:\Dental Clinic recovery keys 2026-12-29.txt" -Restore "F:\dental-clinic-20261229-080000.dcbak"
  .\stop-clinic.ps1
#>
[CmdletBinding()]
param([switch]$Update, [string]$BackupFolder, [string]$UseRecoveryKeys, [string]$Restore, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
# The variables exist only so that this script can be rehearsed next to a running clinic.
$database = if ($env:CLINIC_DATABASE) { $env:CLINIC_DATABASE } else { 'dental_clinic_dev' }
$port = if ($env:CLINIC_PORT) { [int]$env:CLINIC_PORT } else { 5273 }
$state = if ($env:CLINIC_STATE) { $env:CLINIC_STATE } else { Join-Path $root '.clinic' }
$store = if ($env:CLINIC_STORE) { $env:CLINIC_STORE } else { Join-Path $env:LOCALAPPDATA 'Dental Clinic' }

$app = Join-Path $state 'app'
$next = Join-Path $state 'next'
$previous = Join-Path $state 'previous'
$logs = Join-Path $state 'logs'
$pidFile = Join-Path $state 'pid.json'
$keyFile = Join-Path $store 'keys.dat'
$settingsFile = Join-Path $store 'settings.json'
$url = "http://localhost:$port"
$login = @('-w', '-h', 'localhost', '-U', 'dental_clinic')
foreach ($folder in $state, $logs, $store) { New-Item -ItemType Directory -Force $folder | Out-Null }

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nERROR: $text" -ForegroundColor Red; exit 1 }

# Runs a program whose messages on the error stream must not end this script. $LASTEXITCODE says how it went.
function Invoke-Program([scriptblock]$command) {
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $command 2>$null } finally { $ErrorActionPreference = $before }
}
function Test-Tool($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

# ---- Already running? --------------------------------------------------------------------------
. (Join-Path $root 'deploy\clinic-process.ps1')
$running = Get-ClinicProcess $pidFile $app
if ($running -and -not ($Update -or $BackupFolder -or $UseRecoveryKeys -or $Restore)) {
    Write-Host "Dental Clinic is already running: $url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $url }
    exit 0
}

# ---- What it needs -----------------------------------------------------------------------------
if (-not (Test-Tool psql)) {
    $bin = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\psql.exe" -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Directory.Parent.Name -replace '\D') } | Select-Object -Last 1
    if (-not $bin) { Fail 'PostgreSQL was not found. Install PostgreSQL 18 (see README.md).' }
    $env:PATH += ";$($bin.DirectoryName)"
}
if (-not (Test-Tool dotnet)) { Fail '.NET 10 was not found. Install the .NET 10 SDK (see README.md).' }

# ---- Keys of this clinic: made once, sealed for this Windows account, never in the project folder -
Add-Type -AssemblyName System.Security
function New-Secret { $b = New-Object byte[] 32; $r = [Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b); $r.Dispose(); [Convert]::ToBase64String($b) }
function Save-Keys($keys) {
    $sealed = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes(($keys | ConvertTo-Json -Compress)), $null, 'CurrentUser')
    # Whatever was there stays, under another name: a key that is overwritten is gone for good.
    if (Test-Path $keyFile) { Move-Item $keyFile (Join-Path $store "keys-until-$(Get-Date -Format yyyyMMdd-HHmmss).dat") }
    [IO.File]::WriteAllBytes($keyFile, $sealed)
}
function Read-Keys {
    if (-not (Test-Path $keyFile)) { return $null }
    try { [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser')) | ConvertFrom-Json }
    catch { 'unreadable' }
}
$keys = Read-Keys
if ($UseRecoveryKeys) {
    if (-not (Test-Path -LiteralPath $UseRecoveryKeys)) { Fail "The file $UseRecoveryKeys was not found." }
    $given = @{ storage = @{} }
    foreach ($line in Get-Content -LiteralPath $UseRecoveryKeys -Encoding UTF8) {
        if ($line -match '^backup-passphrase = (\S.*?)\s*$') { $given.backup = $Matches[1] }
        elseif ($line -match '^storage-current-key = (\S+)\s*$') { $given.current = $Matches[1] }
        elseif ($line -match '^storage-key (\S+) = (\S+)\s*$') { $given.storage[$Matches[1]] = $Matches[2] }
    }
    if (-not ($given.backup -and $given.current -and $given.storage[$given.current])) { Fail 'This file does not hold the recovery keys of Dental Clinic.' }
    if ($keys -and $keys -ne 'unreadable') {
        if ($keys.backup -ne $given.backup -or $keys.storage.($given.current) -ne $given.storage[$given.current]) { Fail 'This computer already has other keys that work. Nothing was changed.' }
    }
    else {
        Save-Keys @{ otp = New-Secret; backup = $given.backup; current = $given.current; storage = $given.storage }
        $keys = Read-Keys
        Write-Host 'The recovery keys are now in use on this computer.'
    }
}
if ($keys -eq 'unreadable') {
    Fail "The keys of this clinic ($keyFile) cannot be opened by this Windows account. Start the clinic with the account that set it up, or use the recovery keys: .\start-clinic.ps1 -UseRecoveryKeys <file>"
}

# ---- Database ------------------------------------------------------------------------------------
Step 'Preparing the database'
$server = New-Object Net.Sockets.TcpClient
try { $server.Connect('localhost', 5432) } catch { Fail 'PostgreSQL is not running. Start its Windows service (services.msc, "postgresql-x64-18") and run this again.' } finally { $server.Dispose() }
$env:PGPASSWORD = 'dental_clinic_dev_only'
# The statement goes in as text, not as an argument: Windows PowerShell drops the quotes around names.
function Read-Database($name, $sql) { Invoke-Program { $sql | psql @login -d $name -At -f - } }
if ((Read-Database 'postgres' 'select 1') -ne '1') {
    Write-Host 'Creating the database user (needs the PostgreSQL superuser; uses your saved psql password)...'
    Remove-Item Env:PGPASSWORD
    Invoke-Program { psql -w -h localhost -U postgres -d postgres -f (Join-Path $root 'deploy\init-local-db.sql') } | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail 'Could not create it. Run once: psql -U postgres -f deploy\init-local-db.sql' }
    $env:PGPASSWORD = 'dental_clinic_dev_only'
}
$exists = (Read-Database 'postgres' "select 1 from pg_database where datname = '$database'") -eq '1'
$filled = $exists -and (Read-Database $database "select to_regclass('clinic.""StaffUsers""') is not null") -eq 't'
$inUse = $filled -and (Read-Database $database 'select "Stage" from clinic."BusinessSettings"') -eq 'Live'
if ($inUse -and -not $keys) {
    Fail "The keys of this clinic are missing from $store. Without them its images and its email password cannot be opened, so nothing was started. Use the recovery keys: .\start-clinic.ps1 -UseRecoveryKeys <file>"
}
if ($Restore) {
    if (-not (Test-Path -LiteralPath $Restore)) { Fail "The backup $Restore was not found." }
    if (-not $keys) { Fail 'A backup opens only with its recovery keys. Add: -UseRecoveryKeys <file>' }
    if ($filled) { Fail 'This computer already holds a clinic. A backup is only restored on a computer without one. Nothing was changed.' }
}
if (-not $keys) {
    Save-Keys @{ otp = New-Secret; backup = New-Secret; current = 'k1'; storage = @{ k1 = New-Secret } }
    $keys = Read-Keys
}

# ---- Backups -------------------------------------------------------------------------------------
$settings = if (Test-Path $settingsFile) { Get-Content $settingsFile -Raw | ConvertFrom-Json } else { [pscustomobject]@{ backupFolder = Join-Path $store 'Backups' } }
if ($BackupFolder) { $settings.backupFolder = [IO.Path]::GetFullPath($BackupFolder) }
try { New-Item -ItemType Directory -Force $settings.backupFolder | Out-Null } catch { Fail "The backup folder $($settings.backupFolder) cannot be used. Choose another one: .\start-clinic.ps1 -BackupFolder <folder>" }
$settings | ConvertTo-Json | Set-Content $settingsFile -Encoding utf8

# ---- Program -------------------------------------------------------------------------------------
$build = $Update -or -not (Test-Path (Join-Path $app 'Clinic.Api.exe'))
if ($build) {
    foreach ($tool in 'node', 'npm') { if (-not (Test-Tool $tool)) { Fail "$tool was not found. Install Node.js 24 (see README.md)." } }
    if (Test-Path $next) { Remove-Item $next -Recurse -Force }
    Step 'Building the server (a few minutes the first time)'
    # Own build folder: never in the way of a developer's build of the same source, and the other way round.
    Invoke-Program { dotnet publish (Join-Path $root 'src\Clinic.Api') -c Release --artifacts-path (Join-Path $state 'build') -o $next -v q --nologo } | Tee-Object -Variable output | Out-Null
    if ($LASTEXITCODE -ne 0) { $output | Select-Object -Last 15 | Write-Host; Fail 'The server could not be built. The clinic was not changed.' }
    Remove-Item (Join-Path $next 'appsettings.Development.json') -ErrorAction SilentlyContinue # its keys are published

    Step 'Building the web app'
    Push-Location (Join-Path $root 'apps\web')
    try {
        if (-not (Test-Path 'node_modules')) {
            Invoke-Program { npm ci --no-audit --no-fund } | Out-Null
            if ($LASTEXITCODE -ne 0) { Fail 'The packages of the web app could not be installed (npm ci).' }
        }
        Invoke-Program { npx vite build --logLevel error --emptyOutDir --bypass-lock --outDir (Join-Path $next 'wwwroot') } | Tee-Object -Variable output | Out-Null
        if ($LASTEXITCODE -ne 0) { $output | Select-Object -Last 15 | Write-Host; Fail 'The web app could not be built. The clinic was not changed.' }
    }
    finally { Pop-Location }
    Set-Content (Join-Path $next 'published.txt') (Get-Date).ToString('s') -Encoding ascii
}

if ($Restore) {
    Step 'Restoring the backup'
    $from = if ($build) { $next } else { $app }
    # clinic-ops lies next to the server and shares its libraries, so it runs with the server's settings for them.
    $ops = @('exec', '--runtimeconfig', "$from\Clinic.Api.runtimeconfig.json", '--depsfile', "$from\Clinic.Api.deps.json", "$from\clinic-ops.dll")
    if ($exists) { Read-Database 'postgres' "drop database ""$database""" | Out-Null } # made by init-local-db.sql and still without a single table
    $env:ConnectionStrings__Clinic = "Host=localhost;Port=5432;Database=postgres;Username=dental_clinic;Password=$env:PGPASSWORD"
    $env:DENTAL_BACKUP_PASSPHRASE = $keys.backup
    $output = & { $ErrorActionPreference = 'Continue'; dotnet @ops restore --in $Restore --target-db $database 2>&1 }
    $code = $LASTEXITCODE
    Remove-Item Env:ConnectionStrings__Clinic, Env:DENTAL_BACKUP_PASSPHRASE
    $output | ForEach-Object { Write-Host "    $_" }
    if ($code -ne 0) { Fail 'The backup could not be restored. The clinic was not started.' }
}
elseif (-not $exists) { Read-Database 'postgres' "create database ""$database""" | Out-Null }

# ---- Start ---------------------------------------------------------------------------------------
function Move-Folder($from, $to) {
    # Windows lets go of a stopped program's files a moment later.
    foreach ($try in 1..20) { try { Move-Item $from $to; return } catch { if ($try -eq 20) { throw }; Start-Sleep -Milliseconds 500 } }
}
function Start-Clinic {
    foreach ($log in 'clinic', 'clinic.err') { if (Test-Path "$logs\$log.log") { Move-Item "$logs\$log.log" "$logs\$log.previous.log" -Force } }
    $values = @{
        ASPNETCORE_ENVIRONMENT = 'Production'; ASPNETCORE_URLS = $url; AllowedHosts = 'localhost;127.0.0.1'
        ConnectionStrings__Clinic = "Host=localhost;Port=5432;Database=$database;Username=dental_clinic;Password=dental_clinic_dev_only"
        Otp__HashKey = $keys.otp; Storage__CurrentKey = $keys.current
        Database__MigrateOnStartup = 'true'; Clinic__SetupInBrowser = 'true'
        Backup__Folder = $settings.backupFolder; Backup__Passphrase = $keys.backup
    }
    foreach ($k in $keys.storage.PSObject.Properties) { $values["Storage__Keys__$($k.Name)"] = $k.Value }
    foreach ($k in $values.Keys) { Set-Item "Env:$k" $values[$k] }
    try { $p = Start-Process (Join-Path $app 'Clinic.Api.exe') -WorkingDirectory $app -PassThru -WindowStyle Hidden -RedirectStandardOutput "$logs\clinic.log" -RedirectStandardError "$logs\clinic.err.log" }
    finally { foreach ($k in $values.Keys) { Remove-Item "Env:$k" } }
    @{ id = $p.Id; started = $p.StartTime.ToString('o') } | ConvertTo-Json | Set-Content $pidFile -Encoding utf8
    # Up to 15 minutes: an update of a large database starts with a backup of it.
    foreach ($i in 1..1800) {
        if ($p.HasExited) { return $false }
        try { Invoke-WebRequest "$url/api/health/db" -UseBasicParsing -TimeoutSec 5 | Out-Null; return $true } catch { Start-Sleep -Milliseconds 500 }
        if ($i -eq 40) { Write-Host 'Still starting. An update of the database begins with a backup, which can take a few minutes.' }
    }
    return $false
}
function Show-Log { foreach ($log in 'clinic.err', 'clinic') { if (Test-Path "$logs\$log.log") { Get-Content "$logs\$log.log" -Tail 12 | ForEach-Object { Write-Host "    $_" } } } }

if ($running) { Stop-Clinic $running $pidFile }
$owner = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
if ($owner) {
    $name = (Get-Process -Id $owner.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    Fail "Port $port is used by another program ($name, process $($owner.OwningProcess)). Close it and run this again. This script never stops other programs."
}
if ($build) {
    if (Test-Path $previous) { Remove-Item $previous -Recurse -Force }
    if (Test-Path $app) { Move-Folder $app $previous }
    Move-Folder $next $app
}
Step "Starting Dental Clinic on $url"
if (-not (Start-Clinic)) {
    Show-Log
    $failed = Get-ClinicProcess $pidFile $app
    if ($failed) { Stop-Clinic $failed $pidFile }
    if ($build -and (Test-Path $previous)) {
        Write-Host "`nThe new version did not start. Going back to the previous one." -ForegroundColor Yellow
        Copy-Item "$logs\clinic.log" "$logs\failed-update.log" -Force
        Move-Folder $app $next
        Move-Folder $previous $app
        if (Start-Clinic) { Fail "The update did not work, and the clinic runs with the previous version. Details: $logs\failed-update.log" }
        Show-Log
    }
    Fail "Dental Clinic did not start. Details: $logs"
}
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue

# ---- Ready ---------------------------------------------------------------------------------------
Write-Host "`nDental Clinic is running: $url" -ForegroundColor Green
Write-Host "  Backups:  $($settings.backupFolder)"
Write-Host '  Stop:     .\stop-clinic.ps1'
if (-not $build) {
    $published = [datetime](Get-Content (Join-Path $app 'published.txt') -ErrorAction SilentlyContinue)
    $newer = Get-ChildItem (Join-Path $root 'src'), (Join-Path $root 'apps\web\src') -Recurse -File -Include *.cs, *.ts, *.tsx, *.css | Where-Object { $_.LastWriteTime -gt $published -and $_.FullName -notmatch '\\(obj|bin|test)\\' } | Select-Object -First 1
    if ($newer) { Write-Host "  The source code changed after this version was built ($published). To use it: .\start-clinic.ps1 -Update" -ForegroundColor Yellow }
}
if (-not $NoBrowser) { Start-Process $url }
