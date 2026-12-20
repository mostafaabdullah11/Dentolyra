# Evaluates the local AI documentation assistant on synthetic cases (no database, no network).
# Writes a JSON report and fails if any case fails, an answer is unusable, the model errors, or (with -Repeat 2+)
# answers differ. Measures behaviour; it is not a clinical validation.
#   .\run-ai-eval.ps1                       GPU when available (Vulkan), else CPU -> docs/ai-eval/latest.json
#   .\run-ai-eval.ps1 -Gpu Off -Repeat 2    CPU only, reproducibility checked
#   .\run-ai-eval.ps1 -Out docs/ai-eval/gpu.json
#   .\run-ai-eval.ps1 -Suite Records         questions about the patient record (Phase 5e) -> docs/ai-eval/5e-records-latest.json
#   .\run-ai-eval.ps1 -Suite Explanations    wording for patients (Phase 5f) -> docs/ai-eval/5f-explanations-latest.json
param([ValidateSet('Scribe', 'Records', 'Explanations')][string]$Suite = 'Scribe', [int]$Repeat = 1, [ValidateSet('Auto', 'Off')][string]$Gpu = 'Auto', [string]$Out = '')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path 'models/qwen2.5-1.5b-instruct-q4_k_m.gguf')) { throw 'Model not installed: run .\setup-ai-model.ps1 first.' }
$env:CLINIC_AI_EVAL = '1'
$env:CLINIC_AI_EVAL_REPEAT = "$Repeat"
$env:CLINIC_AI_EVAL_GPU = $Gpu
$env:CLINIC_AI_EVAL_OUT = if ($Out) { Join-Path $PSScriptRoot $Out } else { '' }
try {
  $tests = @{ Scribe = 'AssistantRealModelEvaluation'; Records = 'RecordQaRealModelEvaluation'; Explanations = 'ExplanationRealModelEvaluation' }[$Suite]
  dotnet test tests/Clinic.Api.Tests --filter "FullyQualifiedName~$tests" --logger "console;verbosity=detailed"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item Env:CLINIC_AI_EVAL, Env:CLINIC_AI_EVAL_REPEAT, Env:CLINIC_AI_EVAL_GPU, Env:CLINIC_AI_EVAL_OUT -ErrorAction SilentlyContinue
}
