# Makes the English speech fixtures with the voices built into Windows (David = dentist, Zira = patient).
# Invented dialogue, 16 kHz mono 16-bit WAV. Run again only when fixtures.json changes.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$cases = Get-Content (Join-Path $PSScriptRoot 'fixtures.json') -Raw -Encoding utf8 | ConvertFrom-Json
foreach ($case in $cases | Where-Object { $_.speech }) {
    $file = Join-Path $PSScriptRoot "$($case.id).wav"
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {
        $synth.Rate = if ($case.purpose -eq 'chart') { -2 } else { -1 }
        $synth.SetOutputToWaveFile($file, $format)
        $prompt = New-Object System.Speech.Synthesis.PromptBuilder
        foreach ($line in $case.speech) {
            $prompt.StartVoice($(if ($line[0] -eq 'dentist') { 'Microsoft David Desktop' } else { 'Microsoft Zira Desktop' }))
            $prompt.AppendText($line[1])
            $prompt.EndVoice()
            $prompt.AppendBreak([TimeSpan]::FromMilliseconds(700))
        }
        $synth.Speak($prompt)
    }
    finally { $synth.Dispose() }
    Write-Host "$($case.id): $([math]::Round((Get-Item $file).Length / 32000, 1)) s"
}
