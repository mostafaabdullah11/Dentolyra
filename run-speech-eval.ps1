# Transcribes the speech fixtures with the real local speech model (no database, no network) and writes a JSON report.
# Fails if a key fact is lost or a wrong chart entry is proposed. Not a measure of accuracy in a real clinic.
#   .\run-speech-eval.ps1                                          GPU when available, else CPU
#   .\run-speech-eval.ps1 -Gpu Off -Out docs/ai-eval/5d-speech-cpu.json
param([ValidateSet('Auto', 'Off')][string]$Gpu = 'Auto', [string]$Out = '')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path 'models/ggml-large-v3-turbo-q5_0.bin')) { throw 'Model not installed: run .\setup-speech-model.ps1 first.' }
$env:CLINIC_SPEECH_EVAL = '1'
$env:CLINIC_AI_EVAL_GPU = $Gpu
$env:CLINIC_AI_EVAL_OUT = if ($Out) { Join-Path $PSScriptRoot $Out } else { '' }
try {
  dotnet test tests/Clinic.Api.Tests --filter "FullyQualifiedName~SpeechRealModelEvaluation" --logger "console;verbosity=detailed"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item Env:CLINIC_SPEECH_EVAL, Env:CLINIC_AI_EVAL_GPU, Env:CLINIC_AI_EVAL_OUT -ErrorAction SilentlyContinue
}
