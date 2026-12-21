# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'desktop-setup.ps1')
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('zcap-setup-' + [guid]::NewGuid().ToString('N'))
try {
    if (Find-ZaloExecutable -InstallRoot $fixtureRoot) { throw 'Missing install should not return an executable.' }
    foreach ($version in @('26.9.10','26.10.20','26.11.20')) {
        $versionRoot = Join-Path $fixtureRoot ('Zalo-' + $version)
        New-Item -ItemType Directory -Path $versionRoot -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $versionRoot 'Zalo.exe'), 'synthetic fixture')
    }
    New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'Zalo-27.1.1') -Force | Out-Null
    $selected = Find-ZaloExecutable -InstallRoot $fixtureRoot
    if ($selected -ne (Join-Path $fixtureRoot 'Zalo-26.11.20\Zalo.exe')) { throw 'Must choose latest complete version using numeric sort.' }
    Write-Output 'PASS: missing install, numeric version sort and incomplete install fallback'
} finally {
    $resolvedFixture = [IO.Path]::GetFullPath($fixtureRoot)
    $expectedPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\zcap-setup-'
    if (-not $resolvedFixture.StartsWith($expectedPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected fixture path.' }
    if (Test-Path -LiteralPath $resolvedFixture) { Remove-Item -LiteralPath $resolvedFixture -Recurse -Force }
}
