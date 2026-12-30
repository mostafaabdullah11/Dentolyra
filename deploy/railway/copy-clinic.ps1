<#
.SYNOPSIS
  Copies this computer's clinic into an EMPTY PostgreSQL database on Railway. The clinic here is only read and keeps running.
  The connected email address is not taken along. Run it before the web service starts for the first time.

.PARAMETER Url
  DATABASE_PUBLIC_URL of the Railway database. Without it the script asks for it and does not show what is pasted.
#>
[CmdletBinding()]
param([string]$Url)

$ErrorActionPreference = 'Stop'
function Fail($text) { Write-Host "`nERROR: $text" -ForegroundColor Red; exit 1 }
function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
$bin = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Directory.Parent.Name -replace '\D') } | Select-Object -Last 1
if (-not $bin) { Fail 'PostgreSQL was not found on this computer.' }
$bin = $bin.DirectoryName

if (-not $Url) {
    $secret = Read-Host 'Paste DATABASE_PUBLIC_URL from Railway (Postgres > Variables) and press Enter' -AsSecureString
    $Url = (New-Object Net.NetworkCredential('', $secret)).Password
}
$uri = $null
if (-not [Uri]::TryCreate($Url.Trim(), 'Absolute', [ref]$uri) -or $uri.Scheme -notlike 'postgres*' -or $uri.UserInfo -notlike '*:*') { Fail 'This is not a database address. It starts with postgresql://' }
if ($uri.Host -like '*.railway.internal') { Fail 'This address works only inside Railway. Take DATABASE_PUBLIC_URL, not DATABASE_URL.' }
$user, $password = $uri.UserInfo.Split(':', 2) | ForEach-Object { [Uri]::UnescapeDataString($_) }
# Over the internet only encrypted.
if ($uri.Host -notin 'localhost', '127.0.0.1') { $tls = 'require' } else { $tls = 'prefer' }
$target = @('-w', '-h', $uri.Host, '-p', $(if ($uri.Port -gt 0) { $uri.Port } else { 5432 }), '-U', $user, '-d', $uri.AbsolutePath.Trim('/'))
$source = @('-w', '-h', 'localhost', '-U', 'dental_clinic', '-d', 'dental_clinic_dev')

# Runs one program with the password of its own database, and never lets a message on the error stream end the script.
function Invoke-Pg($secret, [scriptblock]$command) {
    $env:PGPASSWORD = $secret; $env:PGCONNECT_TIMEOUT = '20'; $env:PGSSLMODE = $(if ($secret -eq $password) { $tls } else { 'prefer' })
    $before = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & $command 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $before; Remove-Item Env:PGPASSWORD, Env:PGCONNECT_TIMEOUT, Env:PGSSLMODE }
}
function There($sql) { Invoke-Pg $password { $sql | & "$bin\psql" @target -X -At -v ON_ERROR_STOP=1 -f - } }
function Here($sql) { Invoke-Pg 'dental_clinic_dev_only' { "set default_transaction_read_only = on;`n$sql" | & "$bin\psql" @source -X -q -At -v ON_ERROR_STOP=1 -f - } }

Step 'Looking at the database on Railway'
$version = There 'show server_version_num'
if ($LASTEXITCODE -ne 0) { Fail "The database could not be reached. Is it running, and is the address complete?`n$($version | Select-Object -Last 2)" }
if ([int]"$version" -lt 180000) { Fail "It is PostgreSQL $([math]::Floor([int]"$version" / 10000)). The clinic needs version 18: create the database again with that version." }
if ((There "select count(*) from pg_namespace where nspname = 'clinic'") -ne '0') { Fail 'This database already holds a clinic. Nothing was changed. Use a new, empty PostgreSQL service.' }

$file = Join-Path ([IO.Path]::GetTempPath()) "clinic-$([guid]::NewGuid().ToString('N')).dump"
try {
    Step 'Reading the clinic on this computer'
    $out = Invoke-Pg 'dental_clinic_dev_only' { & "$bin\pg_dump" @source -Fc --no-owner --no-acl -f $file }
    if ($LASTEXITCODE -ne 0) { Fail "It could not be read.`n$out" }
    Step "Copying it to Railway ($([math]::Round((Get-Item $file).Length / 1MB)) MB, some minutes)"
    # All or nothing: a broken connection leaves the database empty, and the script can simply run again.
    $out = Invoke-Pg $password { & "$bin\pg_restore" @target --no-owner --no-acl --exit-on-error --single-transaction $file }
    if ($LASTEXITCODE -ne 0) { Fail "It could not be copied. The database on Railway is still empty.`n$($out | Select-Object -Last 4)" }
}
finally { Remove-Item $file -ErrorAction SilentlyContinue }

Step 'Comparing both'
There 'delete from clinic."MailAccounts"' | Out-Null
$count = 'select (select count(*) from clinic."Patients"), (select count(*) from clinic."Visits"), (select count(*) from clinic."Invoices"), (select count(*) from clinic."LedgerEntries"), (select count(*) from clinic."Images"), (select count(*) from clinic."StoredFileChunks"), (select count(*) from clinic."StaffUsers")'
$a = Here $count; $b = There $count
if ("$a" -ne "$b") { Fail "The numbers differ (here $a, there $b). Somebody may have worked meanwhile: delete the PostgreSQL service on Railway and start again." }
$n = "$b".Split('|')
Write-Host "`nDone: $($n[0]) patients, $($n[1]) visits, $($n[2]) invoices, $($n[4]) images and $($n[6]) accounts are on Railway." -ForegroundColor Green
Write-Host 'Your clinic on this computer was not changed.'
