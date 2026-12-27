# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
param([switch]$NoWindow)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$port = 9333
$dataPath = Join-Path $here 'data'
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
    @{zaloExe=$zaloExe;viewerPort=$port;transport='official'} | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $dataPath 'desktop-settings.json') -Encoding utf8

    $env:ZCAP_ZALO_EXE = $zaloExe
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
        $node = Join-Path $here 'runtime\node.exe'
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
        for ($attempt = 0; $attempt -lt 40 -and -not $stats -and -not $process.HasExited; $attempt++) {
            Start-Sleep -Milliseconds 250
            $stats = Read-RecallStatus
        }
        if (-not $stats) { throw 'Zalo Recall service did not start. See data\agent.err.log.' }
    }
    if ($stats.application -ne 'zalo-recall-capture' -or $stats.repository -ine $here -or $stats.connection.transport -ne 'official') {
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
