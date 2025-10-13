# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
# sanitize.ps1 - Wipe all personal chat logs, media, and cache from data/
# Keeps the folder structure clean and anonymous.
$ErrorActionPreference = "SilentlyContinue"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dataDir = Join-Path $here "data"

Write-Host "[*] Dang don dep va xoa toan bo du lieu ca nhan trong data/..." -ForegroundColor Yellow

if (Test-Path $dataDir) {
    # Remove logs & runtime state
    Remove-Item (Join-Path $dataDir "*.log") -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $dataDir "cdp-port.txt") -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $dataDir "web-cdp-port.txt") -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $dataDir "app-update.json") -Force -ErrorAction SilentlyContinue

    # Remove personal chat databases
    foreach ($db in @("messages.jsonl", "recalls.jsonl", "conversations.jsonl", "reactions.jsonl", "controls.jsonl", "flows.jsonl", "seen-recalls.jsonl")) {
        Remove-Item (Join-Path $dataDir $db) -Force -ErrorAction SilentlyContinue
    }

    # Clean media cache
    $mediaDir = Join-Path $dataDir "media"
    if (Test-Path $mediaDir) {
        Get-ChildItem -Path $mediaDir -File | Where-Object { $_.Name -ne ".gitkeep" } | Remove-Item -Force -ErrorAction SilentlyContinue
    }

    # Clean png cache
    $pngCache = Join-Path $dataDir "_pngcache"
    if (Test-Path $pngCache) {
        Get-ChildItem -Path $pngCache -File | Where-Object { $_.Name -ne ".gitkeep" } | Remove-Item -Force -ErrorAction SilentlyContinue
    }
}

# Ensure folders and .gitkeep exist
$dirs = @($dataDir, (Join-Path $dataDir "media"), (Join-Path $dataDir "_pngcache"))
foreach ($d in $dirs) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    $keep = Join-Path $d ".gitkeep"
    if (-not (Test-Path $keep)) {
        New-Item -ItemType File -Force -Path $keep | Out-Null
    }
}

Write-Host "[+] Da don log tin nhan, media va cache. Cau hinh, profile app va CA (neu co) khong thuoc lenh don nay; khong chia se data/." -ForegroundColor Green
