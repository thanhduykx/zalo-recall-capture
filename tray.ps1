# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Windows notification-area controller. Closing it does not stop the capture agent.
param([ValidateRange(1,65535)][int]$ViewerPort=9333, [switch]$CheckOnly)
$ErrorActionPreference='Stop'
$here=Split-Path -Parent $MyInvocation.MyCommand.Path
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$iconPath=Join-Path $here 'assets\recall-tray.ico'
if (-not (Test-Path -LiteralPath $iconPath)) { throw 'Missing assets/recall-tray.ico' }
$icon=New-Object System.Drawing.Icon($iconPath)
if ($CheckOnly) { Write-Output "Tray icon valid: $($icon.Width)x$($icon.Height)"; $icon.Dispose(); return }
$hash=[Security.Cryptography.SHA256]::Create()
try {$identity=([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($here.ToLowerInvariant())))).Replace('-','')}finally{$hash.Dispose()}
$mutex=New-Object Threading.Mutex($false,('Local\ZaloRecallTray_'+$identity))
$owned=$false
try { $owned=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned=$true }
if (-not $owned) { $icon.Dispose(); $mutex.Dispose(); return }
[Windows.Forms.Application]::EnableVisualStyles()
$context=New-Object Windows.Forms.ApplicationContext
$tray=New-Object Windows.Forms.NotifyIcon
$menu=New-Object Windows.Forms.ContextMenuStrip
$timer=New-Object Windows.Forms.Timer
$marker=Join-Path $here 'data\tray-process.json'
function Open-RecallWindow {
  try { & (Join-Path $here 'open-app.ps1') -ViewerPort $ViewerPort }
  catch { $tray.ShowBalloonTip(4000,'Zalo Recall','Khong mo duoc app. Thu mo dashboard web.',[Windows.Forms.ToolTipIcon]::Warning) }
}
try {
  $tray.Icon=$icon
  $tray.Text='Zalo Recall - dang kiem tra ket noi'
  $open=$menu.Items.Add('Mở Zalo Recall')
  $open.add_Click({ Open-RecallWindow })
  $web=$menu.Items.Add('Mở dashboard web')
  $web.add_Click({ Start-Process "http://127.0.0.1:$ViewerPort" })
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  $status=$menu.Items.Add('Đang kiểm tra agent…'); $status.Enabled=$false
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  $exit=$menu.Items.Add('Thoát biểu tượng (vẫn lưu tin nền)')
  $exit.add_Click({ $context.ExitThread() })
  $tray.ContextMenuStrip=$menu
  $tray.add_MouseClick({param($sender,$eventArgs) if($eventArgs.Button -eq [Windows.Forms.MouseButtons]::Left){Open-RecallWindow}})
  $timer.Interval=10000
  $timer.add_Tick({
    try {
      $stats=Invoke-RestMethod "http://127.0.0.1:$ViewerPort/api/stats" -TimeoutSec 1
      $hereNorm=[System.IO.Path]::GetFullPath($here).TrimEnd('\')
      $repoNorm=if($stats.repository){[System.IO.Path]::GetFullPath([string]$stats.repository).TrimEnd('\')}else{''}
      if($stats.application -ne 'zalo-recall-capture' -or $repoNorm -ine $hereNorm){throw 'Foreign agent'}
      $connected=$stats.connection.state -eq 'connected'
      $status.Text=if($connected){"Đã kết nối · Phiên này: $($stats.connection.capturedThisRun) bản ghi"}else{'Agent chưa kết nối Zalo'}
      $tray.Text=if($connected){'Zalo Recall - dang ket noi Zalo PC'}else{'Zalo Recall - chua ket noi Zalo PC'}
    } catch {$status.Text='Không kết nối được agent';$tray.Text='Zalo Recall - agent chua san sang'}
  })
  $tray.Visible=$true
  @{pid=$PID;script=(Join-Path $here 'tray.ps1');viewerPort=$ViewerPort} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding utf8
  $timer.Start()
  [Windows.Forms.Application]::Run($context)
} finally {
  $timer.Stop();$timer.Dispose();$tray.Visible=$false;$tray.Dispose();$menu.Dispose();$context.Dispose();$icon.Dispose()
  if($owned){$mutex.ReleaseMutex()};$mutex.Dispose()
  if(Test-Path -LiteralPath $marker){try{if((Get-Content -LiteralPath $marker -Raw|ConvertFrom-Json).pid -eq $PID){Remove-Item -LiteralPath $marker}}catch{}}
}
