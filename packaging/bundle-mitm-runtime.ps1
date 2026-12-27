# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Bundle a self-contained CPython + mitmproxy runtime for the -Advanced build.
# The Python decoding code (mitm_addon.py / mitm_wire.py) is shipped unchanged;
# this only provides the interpreter and pinned packages it needs so the user
# never has to install Python themselves.
param(
    [Parameter(Mandatory = $true)][string]$Payload,
    [string]$PythonEmbedVersion = '3.13.7',
    # Optional: SHA256 of the embeddable zip. When supplied it is enforced;
    # when omitted the build falls back to the checksum published by python.org.
    [string]$PythonEmbedSha256,
    # Optional: a directory of pre-downloaded wheels for a fully offline install.
    [string]$WheelDirectory,
    [Parameter(Mandatory = $true)][string]$RequirementsFile,
    [string]$EmbedArchive
)
$ErrorActionPreference = 'Stop'
if ($PythonEmbedVersion -notmatch '^3\.1[23]\.\d+$') { throw 'Expected an embeddable CPython 3.12/3.13 version.' }
$runtime = Join-Path $Payload 'runtime-mitm'
if (Test-Path -LiteralPath $runtime) { Remove-Item -LiteralPath $runtime -Recurse -Force }
New-Item -ItemType Directory -Path $runtime -Force | Out-Null

$work = Join-Path ([IO.Path]::GetTempPath()) ('zcap-mitm-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
    $zipName = "python-$PythonEmbedVersion-embed-amd64.zip"
    $zipPath = if ($EmbedArchive) { (Resolve-Path -LiteralPath $EmbedArchive).Path } else { Join-Path $work $zipName }
    if (-not $EmbedArchive) {
        Invoke-WebRequest "https://www.python.org/ftp/python/$PythonEmbedVersion/$zipName" -UseBasicParsing -OutFile $zipPath -TimeoutSec 180
    }
    # Verify the interpreter archive before extracting untrusted bytes.
    $expected = $PythonEmbedSha256
    if (-not $expected) {
        $manifest = (Invoke-WebRequest "https://www.python.org/ftp/python/$PythonEmbedVersion/SHA256SUMS" -UseBasicParsing -TimeoutSec 60 -ErrorAction SilentlyContinue).Content
        if ($manifest) {
            $line = ($manifest -split "`n" | Where-Object { $_.Trim().EndsWith($zipName) } | Select-Object -First 1)
            if ($line) { $expected = ($line.Trim() -split '\s+')[0] }
        }
    }
    if (-not $expected) { throw 'No SHA256 for the embeddable CPython archive. Pass -PythonEmbedSha256.' }
    if ((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash -ine $expected) { throw 'Embeddable CPython checksum mismatch.' }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $runtime)

    $python = Join-Path $runtime 'python.exe'
    if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Embeddable CPython missing python.exe.' }

    # Enable site-packages so pip-installed modules are importable.
    $pthFile = Get-ChildItem -LiteralPath $runtime -Filter 'python3*._pth' | Select-Object -First 1
    if (-not $pthFile) { throw 'Embeddable CPython missing its ._pth file.' }
    $pthLines = Get-Content -LiteralPath $pthFile.FullName
    $pthLines = $pthLines | ForEach-Object { if ($_ -match '^\s*#\s*import\s+site\s*$') { 'import site' } else { $_ } }
    if ($pthLines -notcontains 'import site') { $pthLines += 'import site' }
    if ($pthLines -notcontains 'Lib\site-packages') { $pthLines += 'Lib\site-packages' }
    Set-Content -LiteralPath $pthFile.FullName -Value $pthLines -Encoding ASCII
    New-Item -ItemType Directory -Path (Join-Path $runtime 'Lib\site-packages') -Force | Out-Null

    # Bootstrap pip into the embeddable interpreter (it ships without ensurepip).
    $getPip = Join-Path $work 'get-pip.py'
    Invoke-WebRequest 'https://bootstrap.pypa.io/get-pip.py' -UseBasicParsing -OutFile $getPip -TimeoutSec 120
    & $python $getPip --no-warn-script-location --no-cache-dir
    if ($LASTEXITCODE -ne 0) { throw 'Could not bootstrap pip into the embedded runtime.' }

    # Install the pinned, verified decoder dependencies.
    $pipArguments = @('-m', 'pip', 'install', '--no-cache-dir', '--no-warn-script-location', '-r', $RequirementsFile)
    if ($WheelDirectory) {
        $wheels = (Resolve-Path -LiteralPath $WheelDirectory).Path
        $pipArguments += @('--no-index', '--find-links', $wheels)
    }
    & $python @pipArguments
    if ($LASTEXITCODE -ne 0) { throw 'mitmproxy install into the embedded runtime failed.' }

    # Confirm the exact pins the decoder was verified against are present.
    $check = & $python -c "import json,importlib.metadata as m; import mitmproxy; print(json.dumps({'mitmproxy':m.version('mitmproxy'),'pyasn1':m.version('pyasn1')}))"
    if ($LASTEXITCODE -ne 0) { throw 'Embedded runtime cannot import mitmproxy.' }
    $versions = $check | ConvertFrom-Json
    foreach ($line in Get-Content -LiteralPath $RequirementsFile) {
        if ($line -match '^\s*([A-Za-z0-9_.-]+)\s*==\s*([0-9][0-9A-Za-z.\-]*)\s*$') {
            $name = $Matches[1].ToLowerInvariant().Replace('-', '_'); $want = $Matches[2]
            $have = $versions.$name
            if (-not $have) { $have = $versions.($Matches[1]) }
            if ($have -ne $want) { throw "Embedded runtime has $($Matches[1]) $have, expected $want." }
        }
    }

    # Drop pip/bootstrap caches we no longer need in the shipped payload.
    foreach ($leftover in @('Scripts', 'Lib\site-packages\pip', 'Lib\site-packages\pip-*', 'Lib\site-packages\setuptools', 'Lib\site-packages\pkg_resources', 'Lib\site-packages\_distutils_hack', 'Lib\site-packages\wheel', 'Lib\site-packages\*.dist-info\RECORD')) {
        Get-ChildItem -LiteralPath $runtime -Filter (Split-Path $leftover -Leaf) -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -like (Join-Path $runtime $leftover) } |
            Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    Get-ChildItem -LiteralPath $runtime -Directory -Filter '__pycache__' -Recurse -ErrorAction SilentlyContinue |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

    Write-Output "Embedded CPython $PythonEmbedVersion + mitmproxy $($versions.mitmproxy) bundled."
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
