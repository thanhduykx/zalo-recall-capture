# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Lightweight desktop window; the web dashboard and this window share one agent.
param([ValidateRange(1,65535)][int]$ViewerPort = 9333, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$candidates = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
)
$edge = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $edge) { throw 'Can Microsoft Edge de mo cua so app. Van co the dung dashboard localhost trong trinh duyet.' }
if ($CheckOnly) { Write-Output "App runtime ready: $edge"; return }
$profile = Join-Path $here 'data\desktop-profile'
Start-Process -FilePath $edge -ArgumentList "--app=http://127.0.0.1:$ViewerPort --user-data-dir=`"$profile`" --no-first-run"
