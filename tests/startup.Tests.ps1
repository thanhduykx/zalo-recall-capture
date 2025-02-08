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
