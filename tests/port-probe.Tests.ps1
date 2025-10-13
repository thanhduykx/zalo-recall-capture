# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Exercise the actual launcher probes against real loopback sockets.
$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
foreach ($launcher in @('start.ps1', 'autostart.ps1')) {
  $syntaxTree = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $repository $launcher), [ref]$null, [ref]$null)
  $probeDefinition = $syntaxTree.Find({ param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Test-PortBusy'
  }, $true)
  Invoke-Expression $probeDefinition.Extent.Text
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  try {
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    if (-not (Test-PortBusy $port)) { throw "$launcher missed a real listener" }
  } finally { $listener.Stop() }
  $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
  if (Test-PortBusy $port) { throw "$launcher reported a closed port as busy" }
  $stopwatch.Stop()
  if ($stopwatch.ElapsedMilliseconds -gt 1200) { throw "$launcher blocked on a closed port" }
  Write-Host "PASS: $launcher real open/closed ports; closed probe $($stopwatch.ElapsedMilliseconds) ms"
}
