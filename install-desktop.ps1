# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
param([Parameter(Mandatory=$true)][string]$ZaloExe, [ValidateRange(1,65535)][int]$ViewerPort=9333, [switch]$RunAtLogon, [switch]$OpenAtLogon)
$ErrorActionPreference='Stop'
$here=Split-Path -Parent $MyInvocation.MyCommand.Path
$exe=(Resolve-Path -LiteralPath $ZaloExe).Path
if ((Split-Path $exe -Leaf) -ine 'Zalo.exe' -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Can duong dan Zalo.exe hop le.' }
& (Join-Path $here 'open-app.ps1') -CheckOnly | Out-Null
& (Join-Path $here 'lock-data.ps1') | Out-Null
$settingsDir = Join-Path $here 'data'
New-Item -ItemType Directory -Path $settingsDir -Force | Out-Null
$settingsJson = @{zaloExe=$exe;viewerPort=$ViewerPort;transport='pipe'} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $settingsDir 'desktop-settings.json'), $settingsJson, (New-Object System.Text.UTF8Encoding($false)))
$shell=New-Object -ComObject WScript.Shell
function Write-DesktopShortcut([string]$destination,[bool]$background) {
  $shortcut=$shell.CreateShortcut($destination)
  $shortcut.TargetPath=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $shortcut.Arguments="-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $here 'start-desktop.ps1')`"" + $(if($background){' -NoWindow'}else{''})
  $shortcut.WorkingDirectory=$here
  $shortcut.Description='Zalo Recall - local archive and background capture'
  $shortcut.IconLocation=(Join-Path $here 'assets\recall-tray.ico') + ',0'
  $shortcut.WindowStyle=7
  $shortcut.Save()
}
Write-DesktopShortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Zalo Recall.lnk') $false
if ($RunAtLogon) {
  Write-DesktopShortcut (Join-Path ([Environment]::GetFolderPath('Startup')) 'Zalo Recall.lnk') (-not $OpenAtLogon)
  # Replace the older task so two launchers do not restart Zalo at sign-in.
  if (Get-ScheduledTask -TaskName ZaloRecallCapture -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName ZaloRecallCapture -Confirm:$false }
}
Write-Host '[+] Da tao shortcut Desktop. Chay cung Windows:' $RunAtLogon '; Mo cua so khi dang nhap:' ([bool]$OpenAtLogon)
