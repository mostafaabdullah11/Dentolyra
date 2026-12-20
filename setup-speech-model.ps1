<#
.SYNOPSIS
  Downloads the free speech-to-text model used for voice notes and voice charting (one time, ~574 MB) and verifies it.

  Model: OpenAI Whisper large-v3-turbo, GGML Q5_0 quantisation (MIT licence) from the whisper.cpp authors'
  Hugging Face repository. It runs inside the API on this computer (whisper.cpp via Whisper.net; Vulkan GPU or CPU).
  No API key, no paid service, and no audio ever leaves the machine.
  Without the model the clinic works normally and voice input reports "not available".
#>
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'models'
$file = Join-Path $dir 'ggml-large-v3-turbo-q5_0.bin'
$url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'
$sha256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'

New-Item -ItemType Directory -Force $dir | Out-Null
if (-not (Test-Path $file)) {
    Write-Host 'Downloading the speech model (~574 MB, one time)...'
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
Write-Host "Speech model ready: $file" -ForegroundColor Green
