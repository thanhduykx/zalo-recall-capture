# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
param([string]$OutputDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'))
$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
$report = Get-Content -LiteralPath (Join-Path $OutputDirectory 'build-report.json') -Raw | ConvertFrom-Json
$verificationRoot = Join-Path ([IO.Path]::GetTempPath()) ('Zalo Recall kiểm thử ' + [guid]::NewGuid().ToString('N'))
$verificationProcess = Start-Process -FilePath $report.exe -ArgumentList @('--self-test',('"' + $verificationRoot + '"')) -PassThru -Wait -WindowStyle Hidden
if ($verificationProcess.ExitCode -ne 0) { throw "EXE self-test failed: $verificationRoot.error.txt" }
$files = @(Get-ChildItem -LiteralPath $report.payload -File -Recurse)
foreach ($file in $files) {
    $relative = $file.FullName.Substring($report.payload.Length + 1)
    $extracted = Join-Path $verificationRoot $relative
    if (-not (Test-Path -LiteralPath $extracted) -or (Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $extracted).Hash) { throw "Payload mismatch: $relative" }
    if ($relative -match '^(data|\.git|\.venv|__pycache__)\\' -or $relative -match '\.(pem|key|p12|pfx|cer|crt|log)$') { throw "Unexpected private/runtime path: $relative" }
}
if (Test-Path -LiteralPath (Join-Path $verificationRoot 'data')) { throw 'EXE contains runtime data.' }
$tokens = $null; $parseErrors = $null
[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $verificationRoot 'desktop-launcher.ps1'),[ref]$tokens,[ref]$parseErrors) | Out-Null
if ($parseErrors.Count) { throw ($parseErrors | Out-String) }
$tests = Join-Path $verificationRoot 'tests'
New-Item -ItemType Directory -Path $tests | Out-Null
$testFiles = @('archive-api.test.mjs','archive-upgrade.test.mjs','jxl-worker.test.mjs','local-http.test.mjs','history-cache.test.mjs','history-session.test.mjs','runtime-copy.test.mjs')
foreach ($name in ($testFiles + @('upgrade-fixture.mjs'))) {
    Copy-Item -LiteralPath (Join-Path $repository "tests\$name") -Destination $tests
}
Push-Location $verificationRoot
try {
    & '.\runtime\node.exe' --test @($testFiles | ForEach-Object { 'tests/' + $_ })
    if ($LASTEXITCODE -ne 0) { throw 'Packaged integration tests failed.' }
} finally { Pop-Location }
# Repeated extraction must preserve existing local files.
$dataDirectory = Join-Path $verificationRoot 'data'
New-Item -ItemType Directory -Path $dataDirectory | Out-Null
$sentinel = Join-Path $dataDirectory 'verification-sentinel.txt'
[IO.File]::WriteAllText($sentinel,'synthetic data preserved')
$repeated = Start-Process -FilePath $report.exe -ArgumentList @('--self-test',('"' + $verificationRoot + '"')) -PassThru -Wait -WindowStyle Hidden
if ($repeated.ExitCode -ne 0 -or [IO.File]::ReadAllText($sentinel) -ne 'synthetic data preserved') { throw 'Repeated launch did not preserve local data.' }
$verificationText = @{ passed=$true; extractedFiles=$files.Count; testFiles=$testFiles; verificationRoot=$verificationRoot; sha256=(Get-FileHash -LiteralPath $report.exe -Algorithm SHA256).Hash.ToLowerInvariant() } | ConvertTo-Json
$verificationText | Set-Content -LiteralPath (Join-Path $OutputDirectory 'verification-report.json') -Encoding UTF8
Write-Output $verificationText
