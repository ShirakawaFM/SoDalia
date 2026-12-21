# SoDalia 一键卸载（多版本适配）
# 把官方原版 main.asar 拷回「所有」打过补丁的位置：
#   · <安装目录>\Packages\<版本>\main.asar      （新版热更新包，根目录）
#   · <安装目录>\<版本>\resources\main.asar     （旧版壳目录）
[CmdletBinding()]
param([string]$SodaRoot = '')

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Write-Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "   [OK] $text" -ForegroundColor Green }
function Write-Warn2($text) { Write-Host "   [!] $text" -ForegroundColor Yellow }
function Fail($text) {
    Write-Host ""
    Write-Host "   [X] $text" -ForegroundColor Red
    Write-Host ""
    Read-Host "按回车退出"
    exit 1
}

Write-Host ""
Write-Host "  SoDalia · 卸载（多版本适配）" -ForegroundColor Magenta

function Resolve-SodaBase($path) {
    if (-not $path) { return $null }
    try { $cur = (Resolve-Path -LiteralPath $path -ErrorAction SilentlyContinue).Path } catch { return $null }
    if (-not $cur) { return $null }
    $fallback = $null
    $chain = @()
    for ($i = 0; $i -lt 6; $i++) {
        $chain += $cur
        if ((Test-Path (Join-Path $cur 'SodaMusicLauncher.exe')) -and (Test-Path (Join-Path $cur 'Packages'))) { return $cur }
        if (-not $fallback -and (Test-Path (Join-Path $cur 'launcher_config.json'))) { $fallback = $cur }
        $parent = Split-Path -Parent $cur
        if (-not $parent -or $parent -eq $cur) { break }
        $cur = $parent
    }
    if ($fallback) { return $fallback }
    foreach ($c in $chain) {
        if (Test-Path (Join-Path $c 'resources\main.asar')) { return $c }
        if ((Get-ChildItem $c -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'resources\main.asar') })) { return $c }
    }
    return $null
}

function Find-SodaBases {
    $bases = New-Object System.Collections.Generic.List[string]
    $raw = New-Object System.Collections.Generic.List[string]
    if ($SodaRoot) { $raw.Add($SodaRoot) }
    foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
        foreach ($proc in (Get-Process -Name $name -ErrorAction SilentlyContinue)) {
            if ($proc.Path) { $raw.Add((Split-Path -Parent $proc.Path)) }
        }
    }
    $raw.Add('D:\Soda Music'); $raw.Add('C:\Soda Music')
    $raw.Add('E:\Soda Music'); $raw.Add('F:\Soda Music')
    $raw.Add((Join-Path $env:LOCALAPPDATA 'Programs\Soda Music'))
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        $raw.Add((Join-Path $drive.Root 'Soda Music'))
        $raw.Add((Join-Path $drive.Root 'Program Files\Soda Music'))
        $raw.Add((Join-Path $drive.Root 'Program Files (x86)\Soda Music'))
    }
    foreach ($r in $raw) {
        if (-not $r) { continue }
        $b = Resolve-SodaBase $r
        if ($b -and -not $bases.Contains($b)) { $bases.Add($b) }
    }
    return @($bases)
}

# 找出所有存在 main.asar.backup-original 的备份（即我们打过补丁的位置）
$bases = @(Find-SodaBases)
$backups = New-Object System.Collections.Generic.List[string]
foreach ($b in $bases) {
    foreach ($dir in @((Join-Path $b 'Packages'), $b)) {
        if (-not (Test-Path $dir)) { continue }
        foreach ($sub in (Get-ChildItem $dir -Directory -ErrorAction SilentlyContinue)) {
            foreach ($candidate in @(
                (Join-Path $sub.FullName 'main.asar.backup-original'),
                (Join-Path $sub.FullName 'resources\main.asar.backup-original')
            )) {
                if (Test-Path -LiteralPath $candidate) {
                    $full = (Resolve-Path -LiteralPath $candidate).Path
                    if (-not $backups.Contains($full)) { $backups.Add($full) }
                }
            }
        }
    }
    $bk0 = Join-Path $b 'main.asar.backup-original'
    if (Test-Path -LiteralPath $bk0) {
        $full = (Resolve-Path -LiteralPath $bk0).Path
        if (-not $backups.Contains($full)) { $backups.Add($full) }
    }
}

if ($backups.Count -eq 0) {
    Fail '没找到 main.asar.backup-original，说明尚未安装过 SoDalia，或安装目录不在预期位置。'
}

Write-Ok ("找到 {0} 处已打补丁的 main.asar：" -f $backups.Count)
foreach ($bk in $backups) { Write-Host "      $bk" -ForegroundColor DarkGray }

Write-Step '关闭汽水音乐'
foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
    foreach ($p in (Get-Process -Name $name -ErrorAction SilentlyContinue)) {
        try { Stop-Process -Id $p.Id -Force } catch { }
    }
}
Start-Sleep -Milliseconds 1200
Write-Ok '已关闭'

Write-Step '恢复官方原版'
foreach ($bk in $backups) {
    $asar = Join-Path (Split-Path -Parent $bk) 'main.asar'
    Copy-Item -LiteralPath $bk -Destination $asar -Force
    Write-Ok ("已恢复：{0}（{1:N0} 字节）" -f $asar, (Get-Item -LiteralPath $asar).Length)
}

if (-not $NoRestart) {
    $exe = $null
    $launcher = Join-Path $bases[0] 'SodaMusicLauncher.exe'
    if (Test-Path $launcher) {
        $exe = Get-Item -LiteralPath $launcher
    } else {
        $exe = Get-ChildItem $bases[0] -Filter 'SodaMusic.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    }
    if ($exe) {
        Start-Process -FilePath 'explorer.exe' -ArgumentList $exe.FullName | Out-Null
        Write-Ok "已启动：$($exe.Name)"
    }
}

Write-Host ""
Write-Host "  卸载完成（官方原版已恢复）。" -ForegroundColor Green
Write-Host ""
Read-Host "按回车退出"
