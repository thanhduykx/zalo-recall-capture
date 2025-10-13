# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Temporary, opt-in CA trust and process-only proxy for the signed Zalo PC app.
param(
  [ValidateRange(1,65535)][int]$ProxyPort = 8848,
  [ValidateRange(1,65535)][int]$ViewerPort = 9333,
  [switch]$TrustCA,
  [string]$ZaloExe,
  [string]$PythonExe = 'python',
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'cdp-startup.ps1')
. (Join-Path $here 'mitm-startup.ps1')
if ($ProxyPort -eq $ViewerPort) { throw 'ProxyPort va ViewerPort phai khac nhau.' }
$environment = Get-ZcapMitmEnvironment -PythonExe $PythonExe
$python = $environment.Python
$node = $environment.Node
$exe = Resolve-ZcapMitmZalo -ZaloExe $ZaloExe
if ((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'Valid') { throw 'Che do MITM nay can EXE Zalo goc co chu ky hop le.' }
if ($CheckOnly) {
  Assert-ZcapMitmPortAvailable -Port $ProxyPort
  Assert-ZcapMitmPortAvailable -Port $ViewerPort
  Write-Host "[+] Node $($environment.NodeVersion); Python $($environment.PythonVersion); mitmproxy $($environment.MitmproxyVersion)"
  Write-Host "[+] Zalo: $exe"
  Write-Host '[+] Kiem tra dieu kien khoi chay dat. Chua tao/tin cay CA, chua dung/mo Zalo. Day chua phai test nhan tin.'
  return
}
$mitmDirectory = Join-Path $here 'data/mitm'
& (Join-Path $here 'lock-data.ps1')
$caOutput = & $python (Join-Path $here 'mitm_ca.py') --directory (Join-Path $mitmDirectory 'ca')
if ($LASTEXITCODE -ne 0) { throw 'Can Python 3.12+ va mitmproxy 12.3.1. Xem requirements-mitm.txt.' }
$ca = $caOutput | ConvertFrom-Json
if ($ca.thumbprint -notmatch '^[A-F0-9]{40}$') { throw 'CA metadata khong hop le.' }
$certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([string]$ca.certificate)
if ($certificate.Thumbprint -ne $ca.thumbprint) { throw 'CA fingerprint khong khop.' }
Write-Host "[*] CA rieng cua cong cu: $($certificate.Thumbprint)"
Write-Host '[*] Chi CurrentUser/Root; khong doi proxy he thong hay LocalMachine.'

function Stop-OwnProxy {
  $marker = Join-Path $mitmDirectory 'proxy-process.json'
  if (-not (Test-Path -LiteralPath $marker)) { return }
  try {
    $metadata = Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json
    $proxyPid = [int]$metadata.pid
    $expectedAddon = Join-Path $here 'mitm_addon.py'
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$proxyPid"
    if ($process.Name -match '^python[0-9.]*\.exe$' -and $process.CommandLine -match [regex]::Escape($expectedAddon)) {
      Stop-Process -Id $proxyPid -Force -ErrorAction SilentlyContinue
    }
  } catch { Write-Warning 'Khong doc duoc marker proxy; khong dung tien trinh khong xac dinh.' }
}

function Stop-SelectedZalo {
  Get-CimInstance Win32_Process -Filter "Name='Zalo.exe'" | Where-Object { $_.ExecutablePath -eq $exe } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

$trustedPath = "Cert:/CurrentUser/Root/$($certificate.Thumbprint)"
$addedCertificate = $false
$agent = $null
$restoreZalo = $false
try {
  if (-not (Test-Path -LiteralPath $trustedPath)) {
    if (-not $TrustCA) { throw 'CA chua duoc tin cay. Chi them khi ban chu dong chay lai voi -TrustCA.' }
    Import-Certificate -FilePath ([string]$ca.certificate) -CertStoreLocation Cert:/CurrentUser/Root | Out-Null
    $addedCertificate = $true
  }
  Stop-ZcapAgent -Repository $here
  Stop-OwnProxy
  $env:ZCAP_TRANSPORT = 'mitm'
  $env:ZCAP_MITM_PORT = "$ProxyPort"
  $env:ZCAP_VIEWER_PORT = "$ViewerPort"
  $env:ZCAP_PYTHON = $python
  $env:ZCAP_MITM_ZALO_VERSION = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
  $agentPath = Join-Path $here 'capture-agent.mjs'
  $agent = Start-Process -FilePath $node -ArgumentList "`"$agentPath`"" -WorkingDirectory $here -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $mitmDirectory 'agent.log') -RedirectStandardError (Join-Path $mitmDirectory 'agent.err.log')
  $ready = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ($agent.HasExited) { throw 'Agent MITM da dung. Xem data/mitm/agent.err.log.' }
    try {
      $stats = Invoke-RestMethod "http://127.0.0.1:$ViewerPort/api/stats" -TimeoutSec 1
      if ($stats.connection.transport -eq 'mitm' -and $stats.connection.caThumbprint -eq $certificate.Thumbprint -and $stats.connection.proxyPort -eq $ProxyPort) { $ready = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) { throw 'Proxy/agent chua san sang; khong mo Zalo qua proxy.' }
  Stop-SelectedZalo
  Start-Sleep -Milliseconds 800
  Start-Process -FilePath $exe -ArgumentList "--proxy-server=http://127.0.0.1:$ProxyPort"
  $restoreZalo = $true
  Start-Process "http://localhost:$ViewerPort"
  Write-Host '[+] Dang thu MITM tren Zalo PC goc. HTTPS khong dong nghia da doc duoc tin nhan.' -ForegroundColor Green
  Write-Host '[*] Giu cua so nay. Ctrl+C de dung proxy, go CA vua them va mo lai Zalo binh thuong.'
  Wait-Process -Id $agent.Id
} finally {
  if ($restoreZalo) { Stop-SelectedZalo }
  if ($agent -and -not $agent.HasExited) { Stop-Process -Id $agent.Id -Force -ErrorAction SilentlyContinue }
  Stop-OwnProxy
  if ($addedCertificate) {
    Remove-Item -LiteralPath $trustedPath -ErrorAction Stop
    Write-Host "[+] Da go dung CA vua them: $($certificate.Thumbprint)"
  }
  if ($restoreZalo) { Start-Process -FilePath $exe }
}
