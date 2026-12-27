# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Windows side of the in-app "advanced connection" (MITM) toggle: trust the
# tool's own ephemeral CA in CurrentUser\Root and point the signed official
# Zalo PC at the local proxy — and undo both, by exact CA thumbprint, on stop.
# The Node agent invokes this with array arguments (no shell); every parameter
# is validated here so it is safe to pass an operator-chosen Zalo path and port.
param(
    [Parameter(Mandatory = $true)][ValidateSet('Enable', 'Disable', 'Cleanup')][string]$Action,
    [Parameter(Mandatory = $true)][string]$ZaloExe,
    [ValidatePattern('^[A-F0-9]{40}$')][string]$Thumbprint,
    [string]$CertPath,
    [ValidateRange(1, 65535)][int]$ProxyPort
)
$ErrorActionPreference = 'Stop'

function Write-Result([hashtable]$value) { $value | ConvertTo-Json -Compress }

function Assert-OfficialZalo([string]$exe) {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'ZALO_NOT_FOUND' }
    if ((Split-Path $exe -Leaf) -ine 'Zalo.exe') { throw 'ZALO_NOT_FOUND' }
    $signature = Get-AuthenticodeSignature -LiteralPath $exe
    if ($signature.Status -ne 'Valid' -or
        $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'VNG GROUP JSC' -or
        (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $exe) 'zcap-runtime-copy.json'))) {
        throw 'ZALO_NOT_OFFICIAL'
    }
}

function Stop-SelectedZalo([string]$exe) {
    $running = @(Get-CimInstance Win32_Process -Filter "Name='Zalo.exe'" |
        Where-Object { $_.ExecutablePath -ieq $exe })
    foreach ($proc in $running) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
    return $running.Count -gt 0
}

function Remove-ProjectCa([string]$thumb) {
    if (-not $thumb) { return $false }
    # Remove ONLY the exact certificate we trusted, by thumbprint — never by the
    # "mitmproxy" common name, which other tools on the machine may also use.
    $path = "Cert:\CurrentUser\Root\$thumb"
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force; return $true }
    return $false
}

try {
    if ($Action -eq 'Enable') {
        if (-not $Thumbprint -or -not $CertPath -or -not $ProxyPort) { throw 'MISSING_PARAMETERS' }
        Assert-OfficialZalo $ZaloExe
        if (-not (Test-Path -LiteralPath $CertPath -PathType Leaf)) { throw 'CA_FILE_MISSING' }
        $certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([string]$CertPath)
        if ($certificate.Thumbprint -ne $Thumbprint) { throw 'CA_THUMBPRINT_MISMATCH' }

        $trustedPath = "Cert:\CurrentUser\Root\$Thumbprint"
        $addedCert = $false
        if (-not (Test-Path -LiteralPath $trustedPath)) {
            Import-Certificate -FilePath $CertPath -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
            $addedCert = $true
        }
        # Only point Zalo at the proxy after the CA is trusted and the proxy port
        # is already listening (the agent starts mitmdump before calling Enable).
        [void](Stop-SelectedZalo $ZaloExe)
        Start-Sleep -Milliseconds 800
        Start-Process -FilePath $ZaloExe -ArgumentList "--proxy-server=http://127.0.0.1:$ProxyPort"
        Write-Result @{ ok = $true; addedCert = $addedCert; thumbprint = $Thumbprint }
    }
    elseif ($Action -eq 'Disable') {
        [void](Stop-SelectedZalo $ZaloExe)
        $removed = Remove-ProjectCa $Thumbprint
        Start-Sleep -Milliseconds 400
        if (Test-Path -LiteralPath $ZaloExe -PathType Leaf) { Start-Process -FilePath $ZaloExe }
        Write-Result @{ ok = $true; removed = $removed }
    }
    else {
        # Cleanup: best-effort teardown left over from a previous run whose proxy
        # is already dead. Relaunch Zalo clean only if it was still running.
        $wasRunning = Stop-SelectedZalo $ZaloExe
        $removed = Remove-ProjectCa $Thumbprint
        if ($wasRunning) {
            Start-Sleep -Milliseconds 400
            if (Test-Path -LiteralPath $ZaloExe -PathType Leaf) { Start-Process -FilePath $ZaloExe }
        }
        Write-Result @{ ok = $true; removed = $removed; relaunched = $wasRunning }
    }
}
catch {
    $code = $_.Exception.Message
    if ($code -notin @('ZALO_NOT_FOUND', 'ZALO_NOT_OFFICIAL', 'MISSING_PARAMETERS', 'CA_FILE_MISSING', 'CA_THUMBPRINT_MISMATCH')) {
        $code = 'CONTROL_ERROR'
    }
    Write-Result @{ ok = $false; error = $code }
}
