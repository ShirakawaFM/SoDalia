# SoDalia 一键卸载：把官方原版 main.asar 拷回去
[CmdletBinding()]
param([string]$SodaRoot = '')

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Write-Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "   [OK] $text" -ForegroundColor Green }
function Fail($text) {
    Write-Host ""
    Write-Host "   [X] $text" -ForegroundColor Red
    Write-Host ""
    Read-Host "按回车退出"
    exit 1
}

Write-Host ""
Write-Host "  SoDalia · 卸载" -ForegroundColor Magenta

function Find-SodaRoot {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($SodaRoot) { $candidates.Add($SodaRoot) }
    foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
        $proc = Get-Process -Name $name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($proc -and $proc.Path) { $candidates.Add((Split-Path -Parent $proc.Path)) }
    }
    $candidates.Add('D:\Soda Music\3.9.0')
    $candidates.Add('C:\Soda Music\3.9.0')
    foreach ($c in $candidates) {
        if ($c -and (Test-Path (Join-Path $c 'resources\main.asar.backup-original'))) { return $c }
    }
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        $roots = @(
            (Join-Path $drive.Root 'Soda Music'),
            (Join-Path $drive.Root 'Program Files\Soda Music'),
            (Join-Path $drive.Root 'Program Files (x86)\Soda Music')
        )
        foreach ($r in $roots) {
            if (-not (Test-Path $r)) { continue }
            if (Test-Path (Join-Path $r 'resources\main.asar.backup-original')) { return $r }
            foreach ($sub in (Get-ChildItem $r -Directory -ErrorAction SilentlyContinue)) {
                if (Test-Path (Join-Path $sub.FullName 'resources\main.asar.backup-original')) { return $sub.FullName }
            }
        }
    }
    return $null
}

$root = Find-SodaRoot
if (-not $root) { Fail '没找到汽水音乐目录，或没有官方备份 main.asar.backup-original。' }

$resources = Join-Path $root 'resources'
$asar = Join-Path $resources 'main.asar'
$backup = Join-Path $resources 'main.asar.backup-original'

Write-Step '关闭汽水音乐'
foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
    Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object {
        try { Stop-Process -Id $_.Id -Force } catch { }
    }
}
Start-Sleep -Milliseconds 1200
Write-Ok '已关闭'

Write-Step '恢复官方原版'
Copy-Item $backup $asar -Force
Write-Ok ("main.asar 已恢复：{0:N0} 字节" -f (Get-Item $asar).Length)

$exe = Get-ChildItem $root -Filter '*.exe' -File | Where-Object { $_.Name -match 'Launcher' } | Select-Object -First 1
if (-not $exe) { $exe = Get-ChildItem $root -Filter 'SodaMusic.exe' -File | Select-Object -First 1 }
if ($exe) {
    # 必须经 explorer.exe 启动（直接 CreateProcess 会让汽水立刻退出）
    Start-Process -FilePath 'explorer.exe' -ArgumentList $exe.FullName | Out-Null
    Write-Ok "已启动：$($exe.Name)"
}

Write-Host ""
Write-Host "  卸载完成（官方原版已恢复）。" -ForegroundColor Green
Write-Host ""
Read-Host "按回车退出"
