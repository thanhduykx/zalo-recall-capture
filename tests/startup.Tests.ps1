# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# Regression tests run on PowerShell 5.1 without Pester or a live Zalo session.
$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
. (Join-Path $repository 'cdp-startup.ps1')

& {
    function Start-Process { }
    function Start-Sleep { }
    function New-Item { }
    function Get-Content { $global:zcapTestOutput }
    foreach ($scenario in @('blocked', 'timeout', 'foreign', 'ready')) {
        $global:zcapTestOutput = ''
        if ($scenario -eq 'blocked') {
            $global:zcapTestOutput = '[zpc] refusing to start, disallowed switch: remote-debugging-port, remote-allow-origins'
        }
        $probeState = 'closed'
        if ($scenario -eq 'foreign') { $probeState = 'other' }
        if ($scenario -eq 'ready') { $probeState = 'zalo' }
        $failure = $null
        try {
            Start-ZaloCdp -Executable 'C:\fake\Zalo.exe' -Port 9222 -LogDirectory 'C:\fake' -PollCount 2 -Probe { param($p) $probeState }
        } catch { $failure = $_.Exception.Message }
        $expected = @{blocked='CDP_BLOCKED:'; timeout='CDP_UNAVAILABLE:'; foreign='CDP_FOREIGN:'}
        if ($scenario -eq 'ready') {
            if ($failure) { throw $failure }
        } elseif (-not $failure -or -not $failure.StartsWith($expected[$scenario])) {
            throw "Wrong outcome for ${scenario}: $failure"
        }
        Write-Host "PASS: CDP $scenario"
    }
}

foreach ($launcher in @('start.ps1', 'autostart.ps1')) {
    & {
        $global:zcapTestAgentStarted = $false
        $global:zcapTestBrowserStarted = $false
        function Get-ChildItem { [pscustomobject]@{Name='Zalo-26.11.20'; FullName='C:\fake\Zalo-26.11.20'} }
        function Test-Path { $true }
        function Get-Process { @() }
        function Get-CimInstance { @() }
        function Stop-Process { }
        function Start-Sleep { }
        function New-Item { }
        function Out-File { }
        function Get-Content { '[zpc] refusing to start, disallowed switch: remote-debugging-port, remote-allow-origins' }
        function New-Object {
            $socket = [pscustomobject]@{}
            $socket | Add-Member ScriptMethod ConnectAsync { throw 'Connection refused' }
            $socket | Add-Member ScriptMethod Dispose { }
            return $socket
        }
        function Start-Process {
            param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError)
            if ($FilePath -match 'node') { $global:zcapTestAgentStarted = $true }
            if ($FilePath -match '^http') { $global:zcapTestBrowserStarted = $true }
        }
        function node { $global:zcapTestAgentStarted = $true }
        function powershell { }
        try { & (Join-Path $repository $launcher) -Transport Tcp } catch {
            if ($_.Exception.Message -notmatch '^CDP_BLOCKED:') { throw }
        }
        if ($global:zcapTestAgentStarted -or $global:zcapTestBrowserStarted) {
            throw "$launcher started agent/browser despite unavailable CDP"
        }
        Write-Host "PASS: $launcher stops when Zalo rejects debug switches"
    }
}
foreach ($launcher in @('start.ps1', 'autostart.ps1')) {
    foreach ($version in @('26.11.20', '26.10.20')) {
        & {
            $global:zcapTestAgentStarted = $false
            $global:zcapTestVersion = $version
            function Get-ChildItem { [pscustomobject]@{Name="Zalo-$global:zcapTestVersion"; FullName="C:\fake\Zalo-$global:zcapTestVersion"} }
            function Test-Path { $true }
            function Get-Process { @() }
            function Get-CimInstance { @() }
            function Get-Command { [pscustomobject]@{Source='C:\fake\node.exe'} }
            function Stop-Process { }
            function Start-Sleep { }
            function New-Item { }
            function Out-File { }
            function Get-Content { '[zpc] refusing to start, disallowed switch: remote-debugging-port, remote-allow-origins' }
            function New-Object {
                $socket = [pscustomobject]@{}
                $socket | Add-Member ScriptMethod ConnectAsync { throw 'Connection refused' }
                $socket | Add-Member ScriptMethod Dispose { }
                return $socket
            }
            function Start-Process {
                param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError)
                if ($FilePath -match 'node') { $global:zcapTestAgentStarted = $true }
            }
            function node { $global:zcapTestAgentStarted = $true; $global:LASTEXITCODE = 0 }
            function powershell { }
            & (Join-Path $repository $launcher) -Transport Auto
            if (-not $global:zcapTestAgentStarted -or $env:ZCAP_TRANSPORT -ne 'pipe') {
                throw "$launcher did not select pipe for $version"
            }
            Write-Host "PASS: $launcher Auto selects pipe for version $version / rejected TCP flags"
        }
    }
}
Remove-Variable zcapTestOutput, zcapTestAgentStarted, zcapTestBrowserStarted, zcapTestVersion -Scope Global
& {
    $global:zcapStoppedIds = [System.Collections.Generic.List[int]]::new()
    function Get-CimInstance {
        @(
            [pscustomobject]@{ProcessId=11;CommandLine='"C:\node.exe" "C:\Test Project\capture-agent.mjs"'},
            [pscustomobject]@{ProcessId=12;CommandLine='"C:\node.exe" "C:\Other Project\capture-agent.mjs"'},
            [pscustomobject]@{ProcessId=13;CommandLine='node capture-agent.mjs'}
        )
    }
    function Stop-Process { param($Id) $global:zcapStoppedIds.Add([int]$Id) }
    Stop-ZcapAgent -Repository 'C:\Test Project'
    if ($global:zcapStoppedIds.Count -ne 1 -or $global:zcapStoppedIds[0] -ne 11) { throw 'Stopped an agent outside this project' }
    Write-Host 'PASS: stopping an agent preserves other projects and unknown relative invocations'
    Remove-Variable zcapStoppedIds -Scope Global
}
& {
    $global:zcapCustomStarted = $false
    function Resolve-Path { [pscustomobject]@{Path='C:\Isolated PC\Zalo.exe'} }
    function Test-Path { param($LiteralPath) $LiteralPath -notlike '*zcap-runtime-copy.json' }
    function Get-ChildItem { throw 'Custom executable must not use installed-version discovery' }
    function Get-CimInstance { @() }
    function Get-Process { @() }
    function Stop-Process { }
    function Start-Sleep { }
    function New-Item { }
    function Start-Process { }
    function node { $global:zcapCustomStarted = $true; $global:LASTEXITCODE = 0 }
    & (Join-Path $repository 'start.ps1') -ZaloExe 'C:\Isolated PC\Zalo.exe'
    if (-not $global:zcapCustomStarted -or $env:ZCAP_ZALO_EXE -ne 'C:\Isolated PC\Zalo.exe' -or $env:ZCAP_TRANSPORT -ne 'pipe') {
        throw 'Custom program copy was not selected'
    }
    Write-Host 'PASS: explicit program-copy path selects that executable and pipe'
    Remove-Variable zcapCustomStarted -Scope Global
}
foreach ($scenario in @('incomplete','changed','complete')) {
    & {
        $global:zcapManifestScenario = $scenario
        $global:zcapManifestStarted = $false
        function Resolve-Path { [pscustomobject]@{Path='C:\Verified PC\Zalo.exe'} }
        function Test-Path { $true }
        function Get-Content {
            @{format=1;complete=($global:zcapManifestScenario -ne 'incomplete');copiedExeSha256=('A'*64);copiedAsarSha256=('A'*64)} | ConvertTo-Json
        }
        function Get-FileHash { [pscustomobject]@{Hash=$(if($global:zcapManifestScenario -eq 'changed'){'B'*64}else{'A'*64})} }
        function Get-CimInstance { @() }
        function Get-Process { @() }
        function Stop-Process { }
        function Start-Sleep { }
        function New-Item { }
        function Start-Process { }
        function node { $global:zcapManifestStarted = $true; $global:LASTEXITCODE = 0 }
        $startupError = $null
        try { & (Join-Path $repository 'start.ps1') -ZaloExe 'C:\Verified PC\Zalo.exe' } catch { $startupError = $_.Exception.Message }
        if ($scenario -eq 'complete') {
            if (-not $global:zcapManifestStarted -or $startupError) { throw 'Verified complete copy did not launch' }
        } elseif ($global:zcapManifestStarted -or -not $startupError) { throw "Unsafe copy launched: $scenario" }
        Write-Host "PASS: program-copy manifest $scenario"
        Remove-Variable zcapManifestScenario, zcapManifestStarted -Scope Global
    }
}
