<#
.SYNOPSIS
  Downloads the free, open-weights model used by the AI clinical assistant (one time, ~1.1 GB) and verifies it.

  Model: Qwen2.5-1.5B-Instruct, GGUF Q4_K_M quantisation (Apache-2.0 licence) from the publisher's
  Hugging Face repository. It runs on this computer's CPU inside the API (llama.cpp via LLamaSharp).
  No API key, no paid service, and no clinical data ever leaves the machine.
  Without the model the clinic works normally and the assistant reports "not available".
#>
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'models'
$file = Join-Path $dir 'qwen2.5-1.5b-instruct-q4_k_m.gguf'
$url = 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf'
$sha256 = '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e'

New-Item -ItemType Directory -Force $dir | Out-Null
if (-not (Test-Path $file)) {
    Write-Host 'Downloading the local AI model (~1.1 GB, one time)...'
    curl.exe -L --retry 3 -o "$file.part" $url
    if ($LASTEXITCODE -ne 0) { Write-Host 'Download failed.' -ForegroundColor Red; exit 1 }
    Move-Item "$file.part" $file -Force
}
Write-Host 'Verifying checksum...'
$actual = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $sha256) {
    Remove-Item $file
    Write-Host "Checksum mismatch ($actual). The file was removed; run this script again." -ForegroundColor Red
    exit 1
}
Write-Host "AI model ready: $file" -ForegroundColor Green
