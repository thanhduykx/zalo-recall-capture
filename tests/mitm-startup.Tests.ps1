# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
. (Join-Path $repository 'mitm-startup.ps1')
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('zcap portable ' + [guid]::NewGuid().ToString('N'))
try {
  New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'Zalo-99.1.1') -Force | Out-Null
  $validDirectory = Join-Path $fixtureRoot 'Zalo-26.11.20'
  New-Item -ItemType Directory -Path $validDirectory -Force | Out-Null
  $expectedExe = Join-Path $validDirectory 'Zalo.exe'
  Set-Content -LiteralPath $expectedExe -Value 'fixture only, never executed'
  if ((Resolve-ZcapMitmZalo -InstallRoot $fixtureRoot) -ne $expectedExe) { throw 'Selected an incomplete installation.' }
  Write-Host 'PASS: skips newer incomplete installation; handles spaces in paths'
  if ((Resolve-ZcapMitmZalo -ZaloExe $expectedExe) -ne $expectedExe) { throw 'Explicit EXE was not preserved.' }
  Write-Host 'PASS: accepts an explicit installation path'
  $rejected = $false
  try { Resolve-ZcapMitmZalo -ZaloExe (Join-Path $fixtureRoot 'Other.exe') | Out-Null } catch { $rejected = $true }
  if (-not $rejected) { throw 'Invalid executable accepted.' }
  Write-Host 'PASS: rejects a missing or incorrectly named executable'
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $busyPort = $listener.LocalEndpoint.Port
  $rejected = $false
  try { Assert-ZcapMitmPortAvailable -Port $busyPort } catch { $rejected = $true }
  if (-not $rejected) { throw 'Busy loopback port accepted.' }
  $listener.Stop()
  Assert-ZcapMitmPortAvailable -Port $busyPort
  Write-Host 'PASS: detects occupied ports and accepts released ports'
} finally {
  if ($listener) { $listener.Stop() }
  # Remove only the exact temporary fixture directory created above.
  if (Test-Path -LiteralPath $fixtureRoot) {
    $resolvedFixture = (Resolve-Path -LiteralPath $fixtureRoot).Path
    if ([IO.Path]::GetDirectoryName($resolvedFixture) -ne [IO.Path]::GetTempPath().TrimEnd('\') -or [IO.Path]::GetFileName($resolvedFixture) -notmatch '^zcap portable [a-f0-9]{32}$') { throw 'Unexpected fixture cleanup path.' }
    Remove-Item -LiteralPath $resolvedFixture -Recurse -Force
  }
}
