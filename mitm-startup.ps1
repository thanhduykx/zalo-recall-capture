# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Read-only prerequisites shared by the launcher and its portability tests.
function Resolve-ZcapMitmZalo {
  param([string]$ZaloExe, [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs/Zalo'))
  if ($ZaloExe) {
    $selectedExe = (Resolve-Path -LiteralPath $ZaloExe -ErrorAction Stop).Path
  } else {
    if (-not (Test-Path -LiteralPath $InstallRoot -PathType Container)) { throw 'Khong tim thay Zalo PC. Chi dinh -ZaloExe voi duong dan day du.' }
    $versionDirectory = Get-ChildItem -LiteralPath $InstallRoot -Directory |
      Where-Object { $_.Name -match '^Zalo-\d+\.\d+\.\d+$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'Zalo.exe') -PathType Leaf) } |
      Sort-Object { [version]($_.Name -replace '^Zalo-','') } -Descending | Select-Object -First 1
    if (-not $versionDirectory) { throw 'Khong co ban Zalo PC day du. Chi dinh -ZaloExe voi duong dan day du.' }
    $selectedExe = Join-Path $versionDirectory.FullName 'Zalo.exe'
  }
  if ((Split-Path $selectedExe -Leaf) -ine 'Zalo.exe' -or -not (Test-Path -LiteralPath $selectedExe -PathType Leaf)) { throw 'ZaloExe phai tro den file Zalo.exe goc.' }
  return $selectedExe
}

function Assert-ZcapMitmPortAvailable {
  param([ValidateRange(1,65535)][int]$Port)
  $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
  try { $probe.Server.ExclusiveAddressUse = $true; $probe.Start() }
  catch { throw "Cong 127.0.0.1:$Port dang ban hoac bi Windows chan. Dung phien cu hoac doi -ProxyPort/-ViewerPort." }
  finally { $probe.Stop() }
}

function Get-ZcapMitmEnvironment {
  param([string]$PythonExe = 'python')
  $pythonCommand = Get-Command $PythonExe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $pythonCommand) { throw 'Khong tim thay Python. Cai Python 3.12+ va chi dinh -PythonExe .\.venv-mitm\Scripts\python.exe.' }
  $nodeCommand = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $nodeCommand) { throw 'Khong tim thay Node.js. Cai Node.js 22+ va mo lai PowerShell.' }
  $nodeVersion = & $nodeCommand.Source --version
  if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) { throw 'Can Node.js 22 tro len.' }
  $pythonCode = "import sys,json,importlib.metadata as m; import mitmproxy,cryptography; print(json.dumps({'major':sys.version_info.major,'minor':sys.version_info.minor,'python':sys.version.split()[0],'mitmproxy':m.version('mitmproxy')}))"
  try { $environmentJson = & $pythonCommand.Source -c $pythonCode 2>$null }
  catch { throw 'Khong chay duoc Python/mitmproxy. Cai requirements-mitm.txt va kiem tra -PythonExe.' }
  if ($LASTEXITCODE -ne 0) { throw 'Python thieu mitmproxy/cryptography. Cai requirements-mitm.txt vao .venv-mitm, roi chon -PythonExe cua moi truong do.' }
  try { $versions = $environmentJson | ConvertFrom-Json -ErrorAction Stop } catch { throw 'Khong doc duoc phien ban Python/mitmproxy.' }
  if ($versions.major -ne 3 -or $versions.minor -lt 12) { throw 'Can Python 3.12 tro len; tao lai .venv-mitm bang Python dung phien ban.' }
  return [pscustomobject]@{ Python = $pythonCommand.Source; Node = $nodeCommand.Source; PythonVersion = $versions.python; NodeVersion = $nodeVersion; MitmproxyVersion = $versions.mitmproxy }
}
