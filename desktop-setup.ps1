# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Return the latest installed version, without starting or modifying Zalo.
function Find-ZaloExecutable {
    param([string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\Zalo'))
    if (-not (Test-Path -LiteralPath $InstallRoot -PathType Container)) { return $null }
    $versions = Get-ChildItem -LiteralPath $InstallRoot -Directory |
        Where-Object { $_.Name -match '^Zalo-\d+\.\d+\.\d+$' } |
        Sort-Object { [version]($_.Name -replace '^Zalo-', '') } -Descending
    foreach ($version in $versions) {
        $candidate = Join-Path $version.FullName 'Zalo.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    return $null
}
