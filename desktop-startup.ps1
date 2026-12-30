# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
param([Parameter(Mandatory=$true)][ValidateSet('Status','Enable','Disable','Launch')][string]$Action)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot

function Assert-SupportedStartupConfiguration {
    $settingsFile = Join-Path $here 'data\desktop-settings.json'
    if (-not (Test-Path -LiteralPath $settingsFile -PathType Leaf)) { throw 'DESKTOP_SETUP_REQUIRED' }
    $settings = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
    if (-not $settings.zaloExe -or -not (Test-Path -LiteralPath $settings.zaloExe -PathType Leaf)) {
        throw 'OFFICIAL_ZALO_REQUIRED'
    }
    if (Test-Path -LiteralPath (Join-Path $here 'official-only') -PathType Leaf) {
        # Official build connects through its own patched runtime copy.
        $copyManifestPath = Join-Path (Split-Path -Parent $settings.zaloExe) 'zcap-runtime-copy.json'
        if (-not (Test-Path -LiteralPath $copyManifestPath -PathType Leaf)) { throw 'OFFICIAL_ZALO_REQUIRED' }
        return
    }
    $zalo = Get-Item -LiteralPath $settings.zaloExe
    $installRoot = Join-Path $env:LOCALAPPDATA 'Programs\Zalo'
    if ($zalo.Name -ine 'Zalo.exe' -or $zalo.Directory.Parent.FullName -ine $installRoot -or
        $zalo.Directory.Name -notmatch '^Zalo-\d+\.\d+\.\d+$' -or
        (Test-Path -LiteralPath (Join-Path $zalo.Directory.FullName 'zcap-runtime-copy.json'))) {
        throw 'OFFICIAL_ZALO_REQUIRED'
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $zalo.FullName
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'VNG GROUP JSC') {
        throw 'OFFICIAL_ZALO_REQUIRED'
    }
}

if ($Action -eq 'Launch') {
    try {
        if (Test-Path -LiteralPath (Join-Path $here 'official-only') -PathType Leaf) {
            & (Join-Path $here 'desktop-launcher.ps1') -NoWindow
            return
        }
        Assert-SupportedStartupConfiguration
        if (Test-Path -LiteralPath (Join-Path $here 'runtime\node.exe')) {
            $env:PATH = (Join-Path $here 'runtime') + ';' + $env:PATH
        }
        & (Join-Path $here 'start-desktop.ps1') -NoWindow
    } catch {
        $_.Exception.Message | Set-Content -LiteralPath (Join-Path $here 'data\desktop-launch.err.log') -Encoding utf8
        exit 1
    }
    return
}

try {
    $startup = [Environment]::GetFolderPath('Startup')
    $linkName = 'Zalo Recall.lnk'
    $linkPath = Join-Path $startup $linkName
    $scriptPath = Join-Path $here 'desktop-startup.ps1'
    $powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $scriptArguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $scriptPath + '" -Action Launch'
    $target = $powershell
    $arguments = $scriptArguments
    $official = Test-Path -LiteralPath (Join-Path $here 'official-only') -PathType Leaf
    if ($official) {
        $target = Join-Path $here 'ZaloRecall.exe'
        $arguments = '--install-background'
    }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($linkPath)
    $exists = Test-Path -LiteralPath $linkPath -PathType Leaf
    $current = $exists -and $shortcut.TargetPath -ieq $target -and $shortcut.Arguments -ceq $arguments
    $legacyScript = '-File "' + (Join-Path $here 'start-desktop.ps1') + '"'
    $legacyLaunchers = @(
        (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'DuyPulseAgent\BackgroundLauncher.exe')
        (Join-Path $env:USERPROFILE 'Documents\DuyPulseAgent\BackgroundLauncher.exe')
    )
    $legacy = $exists -and (
        ($shortcut.TargetPath -ieq $powershell -and $shortcut.Arguments.Contains($legacyScript)) -or
        ($official -and $shortcut.TargetPath -ieq $powershell -and $shortcut.Arguments -ceq $scriptArguments) -or
        ($shortcut.TargetPath -iin $legacyLaunchers -and $shortcut.Arguments -ieq 'recall')
    )
    if ($Action -eq 'Enable') {
        Assert-SupportedStartupConfiguration
        if ($exists -and -not ($current -or $legacy)) { throw 'SHORTCUT_CONFLICT' }
        if (Get-ScheduledTask -TaskName 'ZaloRecallCapture' -ErrorAction SilentlyContinue) {
            throw 'LEGACY_TASK_CONFLICT'
        }
        $shortcut.TargetPath = $target
        $shortcut.Arguments = $arguments
        $shortcut.WorkingDirectory = $here
        $shortcut.Description = 'Zalo Recall'
        $shortcut.IconLocation = (Join-Path $here 'assets\recall-tray.ico') + ',0'
        $shortcut.WindowStyle = 7
        $shortcut.Save()
        $current = $true
        $legacy = $false
    } elseif ($Action -eq 'Disable' -and ($current -or $legacy)) {
        Remove-Item -LiteralPath $linkPath
        $current = $false
        $legacy = $false
    }
    $approval = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder' -Name $linkName -ErrorAction SilentlyContinue
    @{ enabled = $current; legacy = $legacy; blockedByWindows = ($current -and $approval -and ($approval[0] -band 1) -eq 1); configured = (Test-Path -LiteralPath (Join-Path $here 'data\desktop-settings.json') -PathType Leaf) } | ConvertTo-Json -Compress
} catch {
    $code = $_.Exception.Message
    if ($code -notin @('DESKTOP_SETUP_REQUIRED','OFFICIAL_ZALO_REQUIRED','SHORTCUT_CONFLICT','LEGACY_TASK_CONFLICT')) { $code = 'STARTUP_ERROR' }
    @{ error = $code } | ConvertTo-Json -Compress
}
