# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Verifies mitm-control.ps1 removes ONLY the tool's own CA by exact thumbprint,
# never every certificate that happens to share the "mitmproxy" common name.
# This touches the per-user Root store, so it is opt-in: set ZCAP_CERT_TEST=1.
$ErrorActionPreference = 'Stop'
if ($env:ZCAP_CERT_TEST -ne '1') {
    Write-Host 'SKIP: set ZCAP_CERT_TEST=1 to run the CurrentUser\Root teardown test.'
    exit 0
}
$repository = Split-Path -Parent $PSScriptRoot
$script = Join-Path $repository 'mitm-control.ps1'
$powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$root = [Security.Cryptography.X509Certificates.X509Store]::new('Root', 'CurrentUser')
$root.Open('ReadWrite')
$target = $null
$decoy = $null
try {
    # Two certificates, same subject name, different thumbprints.
    $target = New-SelfSignedCertificate -Subject 'CN=mitmproxy' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddMinutes(10)
    $decoy = New-SelfSignedCertificate -Subject 'CN=mitmproxy' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddMinutes(10)
    $root.Add($target); $root.Add($decoy)
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($target.Thumbprint)" -Force
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($decoy.Thumbprint)" -Force
    if (-not (Test-Path "Cert:\CurrentUser\Root\$($target.Thumbprint)")) { throw 'Fixture target not trusted.' }
    if (-not (Test-Path "Cert:\CurrentUser\Root\$($decoy.Thumbprint)")) { throw 'Fixture decoy not trusted.' }

    # A non-existent Zalo path means no process is stopped or relaunched.
    $fakeZalo = Join-Path ([IO.Path]::GetTempPath()) ('no-such-' + [guid]::NewGuid().ToString('N') + '\Zalo.exe')
    $output = & $powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $script `
        -Action Disable -ZaloExe $fakeZalo -Thumbprint $target.Thumbprint
    $result = $output | ConvertFrom-Json
    if (-not $result.ok) { throw "Disable reported failure: $($result.error)" }
    if (-not $result.removed) { throw 'Disable did not report removing the CA.' }

    if (Test-Path "Cert:\CurrentUser\Root\$($target.Thumbprint)") { throw 'Target CA was not removed.' }
    Write-Host 'PASS: removes the exact project CA by thumbprint'
    if (-not (Test-Path "Cert:\CurrentUser\Root\$($decoy.Thumbprint)")) { throw 'A same-named CA with a different thumbprint was wrongly removed.' }
    Write-Host 'PASS: leaves an unrelated certificate that shares the "mitmproxy" name'

    # Cleanup action tolerates an already-absent CA.
    $cleanup = (& $powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $script `
        -Action Cleanup -ZaloExe $fakeZalo -Thumbprint $target.Thumbprint | ConvertFrom-Json)
    if (-not $cleanup.ok) { throw 'Cleanup on a missing CA should still succeed.' }
    Write-Host 'PASS: cleanup is idempotent when the CA is already gone'
} finally {
    foreach ($certificate in @($target, $decoy)) {
        if ($certificate) {
            $path = "Cert:\CurrentUser\Root\$($certificate.Thumbprint)"
            if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
        }
    }
    $root.Close()
}
