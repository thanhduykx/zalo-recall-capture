# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Official-only launcher: finds the installed, signed Zalo PC, prepares a patched
# runtime copy (official Zalo 26.12+ refuses --remote-debugging-pipe because of
# debug-guard.js / the native integrity fuse, see runtime-copy.mjs), then runs
# capture over the CDP pipe with the full hook stack.
param([switch]$NoWindow)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$port = 9333
$dataPath = Join-Path $here 'data'
$node = Join-Path $here 'runtime\node.exe'
$mutex = New-Object Threading.Mutex($false, 'Local\ZaloRecallOfficialLaunch')
$ownsMutex = $false
try {
    try { $ownsMutex = $mutex.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { throw 'Zalo Recall is already starting.' }
    New-Item -ItemType Directory -Force -Path $dataPath | Out-Null
    . (Join-Path $here 'desktop-setup.ps1')
    $zaloExe = Find-ZaloExecutable
    if ($zaloExe) {
        $signature = Get-AuthenticodeSignature -LiteralPath $zaloExe
        $isOfficial = $signature.Status -eq 'Valid' -and
            $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -eq 'VNG GROUP JSC' -and
            -not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $zaloExe) 'zcap-runtime-copy.json'))
        if (-not $isOfficial) { $zaloExe = $null }
    }
    if (-not $zaloExe) { throw 'Không tìm thấy bản Zalo PC chính thức đã cài đặt (Zalo.exe có chữ ký VNG GROUP JSC).' }

    # --- patched runtime copy (one folder per source build) -------------------
    $sourceDir = Split-Path -Parent $zaloExe
    $asarPath = Join-Path $sourceDir 'resources\app.asar'
    if (-not (Test-Path -LiteralPath $asarPath -PathType Leaf)) { throw 'Bản cài Zalo thiếu resources\app.asar.' }
    $sourceExeItem = Get-Item -LiteralPath $zaloExe
    $sourceAsarItem = Get-Item -LiteralPath $asarPath
    $stamp = $sourceDir + '|' + $sourceExeItem.LastWriteTimeUtc.Ticks + '|' + $sourceExeItem.Length + '|' + $sourceAsarItem.LastWriteTimeUtc.Ticks + '|' + $sourceAsarItem.Length
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { $hashBytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($stamp)) } finally { $sha.Dispose() }
    $key = ([BitConverter]::ToString($hashBytes)).Replace('-', '').Substring(0, 12).ToLowerInvariant()
    $runtimeRoot = Join-Path $here 'zalo-runtime'
    New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
    $copyDir = Join-Path $runtimeRoot ('copy-' + $key)
    $manifestPath = Join-Path $copyDir 'zcap-runtime-copy.json'
    $copyExe = Join-Path $copyDir 'Zalo.exe'
    $needCopy = $true
    if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
        try {
            $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
            if ($manifest.complete -eq $true -and $manifest.format -eq 1 -and $manifest.sourceDirectory -ieq $sourceDir -and (Test-Path -LiteralPath $copyExe -PathType Leaf)) { $needCopy = $false }
        } catch { $needCopy = $true }
    }
    if ($needCopy) {
        Get-Process -Name Zalo,ZaloHelper,ZaloCap,ZaloCall -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 800
        if (Test-Path -LiteralPath $copyDir) { Remove-Item -LiteralPath $copyDir -Recurse -Force }
        $preparation = & $node (Join-Path $here 'prepare-runtime-copy.mjs') --source $sourceDir --destination $copyDir --create 2>&1
        if ($LASTEXITCODE -ne 0) { throw ('Không tạo được bản sao Zalo đã vá debug-guard. ' + ($preparation -join "`n")) }
    }

    # --- stop the previous agent / Zalo so the pipe copy can start ------------
    $agentPath = Join-Path $here 'capture-agent.mjs'
    $argumentPattern = '(?i)(?:^|\s)"?' + [regex]::Escape($agentPath) + '"?(?:\s|$)'
    $agentPids = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match $argumentPattern } | ForEach-Object { [int]$_.ProcessId })
    foreach ($procId in $agentPids) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
    if ($agentPids.Count -gt 0) { Wait-Process -Id $agentPids -Timeout 5 -ErrorAction SilentlyContinue }
    Get-Process -Name Zalo,ZaloHelper,ZaloCap,ZaloCall -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800

    @{zaloExe=$copyExe;viewerPort=$port;transport='pipe'} | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $dataPath 'desktop-settings.json') -Encoding utf8

    $env:ZCAP_TRANSPORT = 'pipe'
    $env:ZCAP_ZALO_EXE = $copyExe
    $env:ZCAP_VIEWER_PORT = [string]$port
    $statsUri = "http://127.0.0.1:$port/api/stats"
    function Read-RecallStatus {
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            if (-not $client.ConnectAsync('127.0.0.1', $port).Wait(500)) { return $null }
        } catch {
            if ($_.Exception.GetBaseException() -isnot [System.Net.Sockets.SocketException]) { throw }
            return $null
        } finally {
            $client.Dispose()
        }
        return Invoke-RestMethod -Uri $statsUri -TimeoutSec 3
    }
    $stats = Read-RecallStatus
    if (-not $stats) {
        $agent = Join-Path $here 'capture-agent.mjs'
        $launchOptions = @{
            FilePath = $node
            ArgumentList = '"' + $agent + '"'
            WorkingDirectory = $here
            WindowStyle = 'Hidden'
            PassThru = $true
            RedirectStandardOutput = Join-Path $dataPath 'agent.log'
            RedirectStandardError = Join-Path $dataPath 'agent.err.log'
        }
        $process = Start-Process @launchOptions
        for ($attempt = 0; $attempt -lt 60 -and -not $stats -and -not $process.HasExited; $attempt++) {
            Start-Sleep -Milliseconds 250
            $stats = Read-RecallStatus
        }
        if (-not $stats) { throw 'Zalo Recall service did not start. See data\agent.err.log.' }
    }
    if ($stats.application -ne 'zalo-recall-capture' -or $stats.repository -ine $here -or $stats.connection.transport -ne 'pipe') {
        throw "Port $port is already in use by another application."
    }

    $shell = New-Object -ComObject WScript.Shell
    $shortcutPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Zalo Recall.lnk'
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $here 'ZaloRecall.exe'
    $shortcut.WorkingDirectory = $here
    $shortcut.IconLocation = (Join-Path $here 'assets\recall-tray.ico') + ',0'
    $shortcut.Save()

    $powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $trayScript = Join-Path $here 'tray.ps1'
    Start-Process -FilePath $powershell -ArgumentList ('-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + $trayScript + '" -ViewerPort ' + $port) -WindowStyle Hidden
    if (-not $NoWindow) { & (Join-Path $here 'open-app.ps1') -ViewerPort $port }
} catch {
    $_.Exception.Message | Set-Content -LiteralPath (Join-Path $dataPath 'desktop-launch.err.log') -Encoding utf8
    if (-not $NoWindow) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Zalo Recall')
    }
    exit 1
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
