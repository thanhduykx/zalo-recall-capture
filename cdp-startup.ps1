# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Shared startup checks for interactive and scheduled launchers (PowerShell 5.1).
function Start-ZaloCdp {
  param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [Parameter(Mandatory=$true)][int]$Port,
    [Parameter(Mandatory=$true)][string]$LogDirectory,
    [Parameter(Mandatory=$true)][scriptblock]$Probe,
    [int]$PollCount = 40
  )
  New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null
  $stdout = Join-Path $LogDirectory 'zalo-start.stdout.log'
  $stderr = Join-Path $LogDirectory 'zalo-start.stderr.log'
  # Keep the application's own refusal message instead of misdiagnosing a firewall.
  Start-Process -FilePath $Executable `
    -ArgumentList @("--remote-debugging-port=$Port", '--remote-allow-origins=*') `
    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -ErrorAction Stop
  for ($i = 0; $i -lt $PollCount; $i++) {
    Start-Sleep -Milliseconds 800
    $output = @(
      Get-Content -LiteralPath $stdout -Raw -ErrorAction SilentlyContinue
      Get-Content -LiteralPath $stderr -Raw -ErrorAction SilentlyContinue
    ) -join "`n"
    if ($output -match 'refusing to start, disallowed switch:') {
      throw "CDP_BLOCKED: Zalo tu choi co debug TCP (disallowed switch). Thu -Transport Pipe; khong phai loi dang nhap/firewall. Log: $stdout ; $stderr"
    }
    $state = & $Probe $Port
    if ($state -eq 'zalo') { return }
    if ($state -eq 'other') {
      throw "CDP_FOREIGN: Port $Port dang thuoc ung dung khac; dung de tranh ket noi sai ung dung."
    }
  }
  throw "CDP_UNAVAILABLE: Zalo khong mo CDP tren port $Port. Agent chua duoc khoi dong. Xem log: $stdout ; $stderr"
}

function Start-ZaloPipeAgent {
  param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [Parameter(Mandatory=$true)][string]$Repository,
    [int]$ViewerPort = 9333,
    [switch]$Background
  )
  Write-Host '[*] Ket noi Zalo PC qua CDP pipe (khong dung debug port/origins).' -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path (Join-Path $Repository 'data') | Out-Null
  Get-Process -Name Zalo -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 800
  $env:ZCAP_TRANSPORT = 'pipe'
  $env:ZCAP_ZALO_EXE = $Executable
  $env:ZCAP_VIEWER_PORT = "$ViewerPort"
  $agentPath = Join-Path $Repository 'capture-agent.mjs'
  if ($Background) {
    $node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Stop-ZcapAgent -Repository $Repository
    Start-Process -FilePath $node -ArgumentList "`"$agentPath`"" -WorkingDirectory $Repository -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $Repository 'data/agent.log') -RedirectStandardError (Join-Path $Repository 'data/agent.err.log')
  } else {
    Start-Process "http://localhost:$ViewerPort"
    node $agentPath
    if ($LASTEXITCODE -ne 0) { throw 'CDP pipe khong khoi dong duoc. Xem loi Zalo o tren; khong co ket noi capture.' }
  }
}

function Stop-ZcapAgent {
  param([Parameter(Mandatory=$true)][string]$Repository)
  $agentPath = Join-Path $Repository 'capture-agent.mjs'
  $argumentPattern = '(?i)(?:^|\s)"?' + [regex]::Escape($agentPath) + '"?(?:\s|$)'
  $pids = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match $argumentPattern } |
    ForEach-Object { [int]$_.ProcessId })
  foreach ($procId in $pids) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
  if ($pids.Count -gt 0) {
    Wait-Process -Id $pids -Timeout 5 -ErrorAction SilentlyContinue
  }
}
