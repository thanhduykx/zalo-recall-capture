# uninstall-autostart.ps1 - remove the logon task and stop the running agent.
$ErrorActionPreference = "SilentlyContinue"
Unregister-ScheduledTask -TaskName "ZaloRecallCapture" -Confirm:$false
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'Zalo Recall.lnk') -ErrorAction SilentlyContinue
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'cdp-startup.ps1')
Stop-ZcapAgent -Repository $here
Write-Host "[+] Da go task 'ZaloRecallCapture' va dung agent. Zalo van chay binh thuong o lan khoi dong sau." -ForegroundColor Green
