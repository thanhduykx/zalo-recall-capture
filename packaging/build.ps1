# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
param(
    [string]$OutputDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'),
    [string]$RuntimeArchive,
    [string]$NodeVersion,
    [switch]$OfficialOnly,
    [switch]$Advanced,
    # Offline mitmproxy install: a directory of pre-downloaded wheels for the
    # embedded CPython. When omitted the build fetches them from PyPI (online).
    [string]$MitmproxyWheelDirectory,
    [string]$PythonEmbedVersion = '3.13.7',
    [string]$PythonEmbedSha256
)
$ErrorActionPreference = 'Stop'
if ($OfficialOnly -and $Advanced) { throw 'Pass only one of -OfficialOnly or -Advanced.' }
# Both packaged variants ship as a GitHub-release EXE that probes the signed
# official Zalo PC; -Advanced additionally bundles the Python/mitmproxy runtime.
$packagedVariant = $OfficialOnly -or $Advanced
$repository = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $repository 'package.json') -Raw | ConvertFrom-Json
if ($package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid application version.' }
$applicationVersion = $package.version
$buildRoot = Join-Path ([IO.Path]::GetTempPath()) ('zcap-release-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $buildRoot 'payload'
New-Item -ItemType Directory -Path $payload -Force | Out-Null
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
Push-Location $repository
try {
    & node publication-audit.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Publication audit failed.' }
    # Copy an explicit source allowlist; never copy data, profiles, environment or Git.
    $tracked = if ($packagedVariant) {
        $variantFiles = @(
            'app-update.mjs','archive-backup.mjs','archive-query.mjs','archive-storage.mjs',
            'capture-agent.mjs','cdp-messages.mjs','cdp-pipe.mjs','cdp-startup.ps1',
            'desktop-setup.ps1','desktop-startup.ps1','files-cache.mjs','ghost.mjs',
            'history-cache.mjs','history-session.mjs','hook.js',
            'jxl.mjs','jxl-codec.mjs','jxl-worker.mjs','local-http.mjs','media-download.mjs',
            'message-media.mjs','message-time.mjs','name-cache.mjs','open-app.ps1',
            'prepare-runtime-copy.mjs','recall-originals.mjs','runtime-copy.mjs',
            'tray.ps1','viewer.html','assets/recall-tray.ico','assets/recall-icon.png'
        )
        if ($Advanced) {
            # The verified Python decoder plus the Node proxy bridge and its
            # CA/Zalo control script. Kept intact (never rewritten) to stay low-risk.
            $variantFiles += @(
                'mitm_addon.py','mitm_wire.py','mitm_ca.py','mitm-transport.mjs',
                'mitm-startup.ps1','cdp-startup.ps1','mitm-control.ps1','requirements-mitm.txt'
            )
        }
        $variantFiles
    } else { & git ls-files }
    foreach ($name in $tracked) {
        if ($name -match '^[^/]+\.(mjs|ps1|py)$' -or $name -in @('hook.js','viewer.html','README.md','CHANGELOG.md','requirements-mitm.txt','assets/recall-tray.ico','assets/recall-icon.png','assets/dashboard-compact.png') -or $name -match '^docs/.*\.md$') {
            $target = Join-Path $payload $name
            New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
            Copy-Item -LiteralPath (Join-Path $repository $name) -Destination $target
        }
    }
    Copy-Item -LiteralPath (Join-Path $repository 'package.json') -Destination $payload
    Copy-Item -LiteralPath (Join-Path $repository 'package-lock.json') -Destination $payload
    $launcherSource = if ($packagedVariant) { 'official-launcher.ps1' } else { 'desktop-launcher.ps1' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $launcherSource) -Destination (Join-Path $payload 'desktop-launcher.ps1')
    if ($OfficialOnly) {
        Set-Content -LiteralPath (Join-Path $payload 'official-only') -Value '1' -Encoding ASCII
    } elseif ($Advanced) {
        Set-Content -LiteralPath (Join-Path $payload 'advanced') -Value '1' -Encoding ASCII
    } else {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'HUONG-DAN.txt') -Destination $payload
    }
    if ($Advanced) {
        & (Join-Path $PSScriptRoot 'bundle-mitm-runtime.ps1') -Payload $payload -PythonEmbedVersion $PythonEmbedVersion `
            -PythonEmbedSha256 $PythonEmbedSha256 -WheelDirectory $MitmproxyWheelDirectory `
            -RequirementsFile (Join-Path $repository 'requirements-mitm.txt')
        if ($LASTEXITCODE -ne 0) { throw 'Embedded mitmproxy runtime bundling failed.' }
    }
    Push-Location $payload
    try {
        & npm.cmd ci --omit=dev --ignore-scripts --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Production dependency install failed.' }
        & npm.cmd audit --omit=dev --audit-level=low
        if ($LASTEXITCODE -ne 0) { throw 'Dependency audit failed.' }
    } finally { Pop-Location }
    if ($NodeVersion) {
        if ($NodeVersion -notmatch '^v24\.\d+\.\d+$') { throw 'Expected a Node.js 24 version.' }
        $version = $NodeVersion
    } else {
        $releases = Invoke-RestMethod 'https://nodejs.org/dist/index.json' -TimeoutSec 60
        $release = $releases | Where-Object { $_.version -match '^v24\.' -and $_.lts -and $_.files -contains 'win-x64-zip' } | Select-Object -First 1
        if (-not $release) { throw 'No Node.js 24 LTS Windows runtime found.' }
        $version = $release.version
    }
    $filename = "node-$version-win-x64.zip"
    $download = Join-Path $buildRoot $filename
    if ($RuntimeArchive) { $download = (Resolve-Path -LiteralPath $RuntimeArchive).Path }
    else { Invoke-WebRequest "https://nodejs.org/dist/$version/$filename" -UseBasicParsing -OutFile $download -TimeoutSec 180 }
    $checksums = (Invoke-WebRequest "https://nodejs.org/dist/$version/SHASUMS256.txt" -UseBasicParsing -TimeoutSec 60).Content
    $line = ($checksums -split "`n" | Where-Object { $_.Trim().EndsWith('  ' + $filename) } | Select-Object -First 1)
    if (-not $line) { throw 'Runtime missing from official checksum manifest.' }
    $expected = ($line.Trim() -split '\s+')[0]
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ine $expected) { throw 'Node.js checksum mismatch.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $runtime = Join-Path $payload 'runtime'
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $nodeZip = [IO.Compression.ZipFile]::OpenRead($download)
    try {
        foreach ($name in @('node.exe','LICENSE','README.md','CHANGELOG.md')) {
            $entry = $nodeZip.GetEntry("node-$version-win-x64/$name")
            if (-not $entry) { throw "Runtime archive missing $name" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $runtime $name),$false)
        }
    } finally { $nodeZip.Dispose() }
    $distribution = if ($Advanced) { 'advanced' } elseif ($OfficialOnly) { 'official' } else { 'desktop' }
    @{ application='Zalo Recall'; version=$applicationVersion; desktopBuild=1; distribution=$distribution; architecture='x64'; nodeVersion=$version; nodeArchiveSha256=$expected; sourceCommit=(& git rev-parse HEAD); builtAtUtc=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $payload 'release.json') -Encoding UTF8
    # Windows PowerShell 5.1 needs a BOM for Vietnamese strings.
    $launcherScript = Join-Path $payload 'desktop-launcher.ps1'
    $launcherText = [IO.File]::ReadAllText($launcherScript)
    [IO.File]::WriteAllText($launcherScript, $launcherText, (New-Object Text.UTF8Encoding($true)))
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archivePath = Join-Path $buildRoot 'payload.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $archivePath, [IO.Compression.CompressionLevel]::Optimal, $false)
    $suffix = if ($Advanced) { '-Advanced' } elseif ($OfficialOnly) { '-Official' } else { '' }
    $exe = Join-Path $OutputDirectory "ZaloRecall-$applicationVersion-Windows-x64$suffix.exe"
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $compilerArguments = @(
        '/nologo','/target:winexe','/platform:x64','/codepage:65001','/optimize+',
        "/out:$exe","/win32icon:$(Join-Path $payload 'assets\recall-tray.ico')",
        '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
        '/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',
        "/resource:$archivePath,payload.zip",(Join-Path $PSScriptRoot 'Launcher.cs')
    )
    if ($OfficialOnly) { $compilerArguments += '/define:OFFICIAL_ONLY' }
    if ($Advanced) { $compilerArguments += '/define:ADVANCED' }
    & $compiler @compilerArguments
    if ($LASTEXITCODE -ne 0) { throw 'EXE compilation failed.' }
    if (-not $packagedVariant) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'HUONG-DAN.txt') -Destination $OutputDirectory }
    $digest = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    "$digest  $([IO.Path]::GetFileName($exe))" | Set-Content -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt') -Encoding ASCII
    $reportText = @{exe=$exe; bytes=(Get-Item -LiteralPath $exe).Length; sha256=$digest; buildRoot=$buildRoot; payload=$payload; nodeVersion=$version} | ConvertTo-Json
    $reportText | Set-Content -LiteralPath (Join-Path $OutputDirectory 'build-report.json') -Encoding UTF8
    Write-Output $reportText
} finally { Pop-Location }
