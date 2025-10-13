# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Run capture in the background; optionally show an app window without browser tabs.
param([switch]$NoWindow, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
trap {
  New-Item -ItemType Directory -Path (Join-Path $here 'data') -Force | Out-Null
  $_.Exception.Message | Out-File -LiteralPath (Join-Path $here 'data\desktop-launch.err.log') -Encoding utf8
  Write-Error $_.Exception.Message -ErrorAction Continue
  exit 1
}
$configurationPath = Join-Path $here 'data\desktop-settings.json'
if (-not (Test-Path -LiteralPath $configurationPath)) { throw 'Chua cau hinh desktop. Chay install-desktop.ps1 -ZaloExe <duong dan Zalo.exe> truoc.' }
$configuration = Get-Content -LiteralPath $configurationPath -Raw | ConvertFrom-Json
$port = [int]$configuration.viewerPort
if ($port -lt 1 -or $port -gt 65535) { throw 'ViewerPort khong hop le.' }
$exe = (Resolve-Path -LiteralPath $configuration.zaloExe).Path
if ((Split-Path $exe -Leaf) -ine 'Zalo.exe') { throw 'Duong dan Zalo.exe khong hop le.' }
if ($CheckOnly) { Write-Output "Desktop configuration ready; port $port; Zalo: $exe"; & (Join-Path $here 'open-app.ps1') -CheckOnly; return }
& (Join-Path $here 'lock-data.ps1') | Out-Null
$hereNormalized = [System.IO.Path]::GetFullPath($here).TrimEnd('\')
$ready = $false
try {
  $stats = Invoke-RestMethod "http://127.0.0.1:$port/api/stats" -TimeoutSec 2
  $statsRepo = if ($stats.repository) { [System.IO.Path]::GetFullPath([string]$stats.repository).TrimEnd('\') } else { '' }
  if ($stats.application -ne 'zalo-recall-capture' -or $statsRepo -ine $hereNormalized) { throw 'Cong dashboard thuoc ung dung/thu muc khac.' }
  $ready = $stats.connection.state -eq 'connected'
} catch [System.Net.WebException] {} catch { if ($_.Exception.Message -like 'Cong dashboard*') { throw } }
if (-not $ready) {
  & (Join-Path $here 'start.ps1') -Transport Pipe -ZaloExe $exe -ViewerPort $port -Background
  for ($attempt=0; $attempt -lt 45; $attempt++) {
    Start-Sleep -Milliseconds 500
    try {
      $stats = Invoke-RestMethod "http://127.0.0.1:$port/api/stats" -TimeoutSec 1
      $statsRepo = if ($stats.repository) { [System.IO.Path]::GetFullPath([string]$stats.repository).TrimEnd('\') } else { '' }
      if ($stats.application -eq 'zalo-recall-capture' -and $statsRepo -ieq $hereNormalized -and $stats.connection.state -eq 'connected') { $ready=$true; break }
    } catch {}
  }
}
if (-not $ready) { throw 'Khong ket noi duoc Zalo PC. Xem data\agent.err.log va data\zalo-pipe.log; ban goc co the chan pipe.' }
$trayScript=Join-Path $here 'tray.ps1'
$trayPattern=[regex]::Escape($trayScript)
$existingTray=Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match $trayPattern }
if(-not $existingTray){
  $powershell=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  Start-Process -FilePath $powershell -ArgumentList "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$trayScript`" -ViewerPort $port" -WindowStyle Hidden
}
if (-not $NoWindow) { & (Join-Path $here 'open-app.ps1') -ViewerPort $port }
