# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:PATH = (Join-Path $here 'runtime') + ';' + $env:PATH
Set-Location -LiteralPath $here
. (Join-Path $here 'desktop-setup.ps1')
try {
    $settingsPath = Join-Path $here 'data\desktop-settings.json'
    if (-not (Test-Path -LiteralPath $settingsPath)) {
        $consent = [System.Windows.Forms.MessageBox]::Show("Zalo Recall sẽ lưu tin nhắn trên máy này và cần đóng, mở lại Zalo để kết nối. Hãy lưu công việc đang làm trong Zalo trước khi tiếp tục.`n`nChỉ xem lại được nội dung đã ghi nhận; không bảo đảm tương thích mọi phiên bản Zalo.`n`nTiếp tục thiết lập?", 'Thiết lập Zalo Recall', 'OKCancel', 'Information')
        if ($consent -ne 'OK') { exit 0 }
        $zaloExe = Find-ZaloExecutable
        if (-not $zaloExe) {
        $picker = New-Object System.Windows.Forms.OpenFileDialog
        $picker.Title = 'Chọn Zalo.exe trên máy của bạn'
        $picker.Filter = 'Zalo PC (Zalo.exe)|Zalo.exe'
        $zaloRoot = Join-Path $env:LOCALAPPDATA 'Programs\Zalo'
        if (Test-Path -LiteralPath $zaloRoot) { $picker.InitialDirectory = $zaloRoot }
        try {
            if ($picker.ShowDialog() -ne 'OK') { exit 0 }
            $zaloExe = $picker.FileName
        } finally { $picker.Dispose() }
        }
        $mode = [System.Windows.Forms.MessageBox]::Show("Đã tìm thấy Zalo:`n$zaloExe`n`nCó (Yes): tạo bản sao Zalo riêng để kết nối. Khuyên dùng với Zalo 26.11.20. Bản sao dùng thêm dung lượng và chữ ký của bản sao sẽ không còn hợp lệ; bản cài gốc không bị sửa.`n`nKhông (No): kết nối trực tiếp, dành cho bản Zalo đã hỗ trợ hoặc bản sao đã chuẩn bị.`n`nỨng dụng không tự cài chứng chỉ hay proxy.", 'Kết nối Zalo PC', 'YesNoCancel', 'Information')
        if ($mode -eq 'Cancel') { exit 0 }
        if ($mode -eq 'Yes') {
            $copyRoot = Join-Path $here 'zalo-runtime'
            New-Item -ItemType Directory -Path $copyRoot -Force | Out-Null
            $destination = Join-Path $copyRoot ('copy-' + [guid]::NewGuid().ToString('N'))
            $preparation = & (Join-Path $here 'runtime\node.exe') (Join-Path $here 'prepare-runtime-copy.mjs') --source (Split-Path -Parent $zaloExe) --destination $destination --create 2>&1
            if ($LASTEXITCODE -ne 0) { throw ('Không tạo được bản sao Zalo. ' + ($preparation -join "`n")) }
            $zaloExe = Join-Path $destination 'Zalo.exe'
        }
        & (Join-Path $here 'install-desktop.ps1') -ZaloExe $zaloExe
    }
    # The EXE establishes the bundled Node path on every launch, including shortcuts.
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Zalo Recall.lnk'))
    $shortcut.TargetPath = Join-Path $here 'ZaloRecall.exe'
    $shortcut.Arguments = ''
    $shortcut.WorkingDirectory = $here
    $shortcut.IconLocation = (Join-Path $here 'assets\recall-tray.ico') + ',0'
    $shortcut.Description = 'Zalo Recall'
    $shortcut.Save()
    & (Join-Path $here 'start-desktop.ps1')
} catch {
    New-Item -ItemType Directory -Path (Join-Path $here 'data') -Force | Out-Null
    $_.Exception.ToString() | Set-Content -LiteralPath (Join-Path $here 'data\exe-launch-error.log') -Encoding UTF8
    [System.Windows.Forms.MessageBox]::Show(($_.Exception.Message + "`n`nHướng dẫn: " + (Join-Path $here 'HUONG-DAN.txt')), 'Zalo Recall — Chưa kết nối được', 'OK', 'Error') | Out-Null
    exit 1
}
