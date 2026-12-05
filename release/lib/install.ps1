# SoDalia 一键安装器（Windows PowerShell 5.1+，无需 Python / Node）
#
# 做的事：
#   1. 找到汽水音乐（注册表式常见路径 + 正在运行的进程 + 盘符浅层搜索）
#   2. 关闭汽水，备份官方 main.asar（已存在则不动）
#   3. 用纯 PowerShell 读写 asar：删掉上一版可视化文件 → 写入新版 → 给 main.html 插入 overlay 脚本
#   4. 校验写入结果，再启动汽水
#
# 失败时不会留下半个文件：写入的是同目录下的临时文件，成功后才替换。

[CmdletBinding()]
param(
    [string]$SodaRoot = '',
    [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$PackageRoot = Split-Path -Parent $PSScriptRoot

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
Write-Host "  SoDalia · 汽水音乐 × Folia 可视化  一键安装" -ForegroundColor Magenta
Write-Host "  非官方集成 · 可视化由 Folia（AGPL-3.0）提供" -ForegroundColor DarkGray

# ---------------------------------------------------------------------------------------------
# 1. 定位汽水
# ---------------------------------------------------------------------------------------------
Write-Step '定位汽水音乐'

function Find-SodaRoot {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($SodaRoot) { $candidates.Add($SodaRoot) }

    # 正在运行的进程最可靠
    foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
        $proc = Get-Process -Name $name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($proc -and $proc.Path) { $candidates.Add((Split-Path -Parent $proc.Path)) }
    }

    $candidates.Add('D:\Soda Music\3.9.0')
    $candidates.Add('C:\Soda Music\3.9.0')
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\Soda Music\3.9.0'))
    $candidates.Add('D:\Program Files\Soda Music\3.9.0')
    $candidates.Add('C:\Program Files\Soda Music\3.9.0')

    foreach ($c in $candidates) {
        if ($c -and (Test-Path (Join-Path $c 'resources\main.asar'))) { return $c }
    }

    # 浅层搜索：X:\Soda Music\*  与  X:\*\Soda Music\*
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        $roots = @(
            (Join-Path $drive.Root 'Soda Music'),
            (Join-Path $drive.Root 'Program Files\Soda Music'),
            (Join-Path $drive.Root 'Program Files (x86)\Soda Music')
        )
        foreach ($r in $roots) {
            if (-not (Test-Path $r)) { continue }
            $direct = Join-Path $r 'resources\main.asar'
            if (Test-Path $direct) { return $r }
            foreach ($sub in (Get-ChildItem $r -Directory -ErrorAction SilentlyContinue)) {
                if (Test-Path (Join-Path $sub.FullName 'resources\main.asar')) { return $sub.FullName }
            }
        }
    }
    return $null
}

$SodaRoot = Find-SodaRoot
if (-not $SodaRoot) {
    Fail @'
没找到汽水音乐的安装目录。
请确认汽水音乐已安装，或手动指定：
   Install-SoDalia.cmd 无法带参数，可改用：
   powershell -ExecutionPolicy Bypass -File lib\install.ps1 -SodaRoot "D:\Soda Music\3.9.0"
'@
}

$Resources = Join-Path $SodaRoot 'resources'
$Asar = Join-Path $Resources 'main.asar'
$Backup = Join-Path $Resources 'main.asar.backup-original'

Write-Ok "安装目录：$SodaRoot"
$asarInfo = Get-Item $Asar
Write-Ok ("main.asar：{0:N0} 字节" -f $asarInfo.Length)

# ---------------------------------------------------------------------------------------------
# 2. 关闭汽水
# ---------------------------------------------------------------------------------------------
Write-Step '关闭汽水音乐'
$killed = $false
foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
    $procs = Get-Process -Name $name -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
        try { Stop-Process -Id $p.Id -Force; $killed = $true } catch { }
    }
}
if ($killed) {
    Write-Ok '已关闭正在运行的汽水'
    Start-Sleep -Milliseconds 1200
} else {
    Write-Ok '汽水没在运行'
}

# ---------------------------------------------------------------------------------------------
# 3. 备份
# ---------------------------------------------------------------------------------------------
Write-Step '备份官方原版'
if (Test-Path $Backup) {
    Write-Ok "备份已存在，保留不动：$Backup"
} else {
    Copy-Item $Asar $Backup -Force
    Write-Ok ("已备份：{0:N0} 字节" -f (Get-Item $Backup).Length)
}

# ---------------------------------------------------------------------------------------------
# 4. 读 asar
# ---------------------------------------------------------------------------------------------
Write-Step '读取 main.asar'

$blob = [System.IO.File]::ReadAllBytes($Asar)
$headerPickleSize = [BitConverter]::ToUInt32($blob, 4)
$jsonLength = [BitConverter]::ToUInt32($blob, 12)
$headerJson = [System.Text.Encoding]::UTF8.GetString($blob, 16, [int]$jsonLength)
$dataBase = 8 + [int]$headerPickleSize
$tree = $headerJson | ConvertFrom-Json

$files = [ordered]@{}
function Add-AsarNode($node, $prefix) {
    foreach ($prop in $node.PSObject.Properties) {
        $name = $prop.Name
        $entry = $prop.Value
        $path = $prefix + $name
        $isDir = $false
        foreach ($p in $entry.PSObject.Properties) { if ($p.Name -eq 'files') { $isDir = $true } }
        if ($isDir) {
            Add-AsarNode $entry.files ($path + '/')
        } else {
            $files[$path] = @{
                kind   = 'original'
                offset = [int64]$entry.offset
                size   = [int]$entry.size
            }
        }
    }
}
Add-AsarNode $tree.files ''
Write-Ok ("解析出 {0} 个文件，数据区起点 {1}" -f $files.Count, $dataBase)

# 上一版可视化文件（Vite 每次构建都改哈希名，不清会越堆越多）
$stale = @($files.Keys | Where-Object { $_ -like 'soda-folia-visualizer/*' })
foreach ($name in $stale) { $files.Remove($name) }
if ($stale.Count -gt 0) { Write-Ok ("清理上一版可视化文件 {0} 个" -f $stale.Count) }

# ---------------------------------------------------------------------------------------------
# 5. 写入新版
# ---------------------------------------------------------------------------------------------
Write-Step '写入 SoDalia'

$overlayPath = Join-Path $PackageRoot 'payload\soda-overlay.js'
$vizRoot = Join-Path $PackageRoot 'payload\viz'
if (-not (Test-Path $overlayPath)) { Fail "安装包不完整：缺少 payload\soda-overlay.js" }
if (-not (Test-Path (Join-Path $vizRoot 'host\index.html'))) { Fail "安装包不完整：缺少 payload\viz\host\index.html" }

$files['assets/soda-overlay.js'] = @{ kind = 'new'; bytes = [System.IO.File]::ReadAllBytes($overlayPath) }

$vizCount = 0
Get-ChildItem $vizRoot -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($vizRoot.Length + 1).Replace('\', '/')
    $files['soda-folia-visualizer/' + $rel] = @{ kind = 'new'; bytes = [System.IO.File]::ReadAllBytes($_.FullName) }
    $vizCount++
}
Write-Ok ("可视化文件 {0} 个 + overlay" -f $vizCount)

# 第二个引擎（Mineradio 舞台）的静态页面
$skinsRoot = Join-Path $PackageRoot 'payload\skins'
$skinCount = 0
if (Test-Path $skinsRoot) {
    Get-ChildItem $skinsRoot -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($skinsRoot.Length + 1).Replace('\', '/')
        $files['soda-skins/' + $rel] = @{ kind = 'new'; bytes = [System.IO.File]::ReadAllBytes($_.FullName) }
        $skinCount++
    }
    Write-Ok ("舞台引擎文件 {0} 个" -f $skinCount)
}

# main.html 插入脚本（必须在主 bundle 之前）
$htmlEntry = $files['main.html']
if (-not $htmlEntry) { Fail 'asar 里没有 main.html，汽水版本可能不匹配' }
# 注意：entry.offset 是相对数据区的，要加上 $dataBase
$htmlBytes = New-Object byte[] $htmlEntry.size
[Array]::Copy($blob, ($dataBase + [int]$htmlEntry.offset), $htmlBytes, 0, $htmlEntry.size)
$html = [System.Text.Encoding]::UTF8.GetString($htmlBytes)

if ($html -match 'soda-overlay\.js') {
    Write-Ok 'main.html 已经打过补丁，跳过'
} else {
    $marker = $html.IndexOf('<script type="module"')
    if ($marker -lt 0) { Fail 'main.html 里找不到主 bundle 的 <script type="module">，汽水版本可能不匹配' }
    $tag = '    <script src="./assets/soda-overlay.js"></script>' + "`r`n"
    $html = $html.Insert($marker, $tag)
    $files['main.html'] = @{ kind = 'new'; bytes = [System.Text.Encoding]::UTF8.GetBytes($html) }
    Write-Ok 'main.html 已插入 overlay 脚本'
}

# ---------------------------------------------------------------------------------------------
# 6. 生成 asar
# ---------------------------------------------------------------------------------------------
Write-Step '重新打包 main.asar'

$sorted = @($files.Keys | Sort-Object)
$outTree = [ordered]@{ files = [ordered]@{} }
$offset = [int64]0
foreach ($path in $sorted) {
    $entry = $files[$path]
    if ($entry.kind -eq 'new') {
        $entry.size = $entry.bytes.Length
        $files[$path] = $entry
    }
    $parts = $path.Split('/')
    $node = $outTree.files
    for ($i = 0; $i -lt $parts.Length - 1; $i++) {
        $part = $parts[$i]
        if (-not $node.Contains($part)) {
            $node[$part] = [ordered]@{ files = [ordered]@{} }
        }
        $node = $node[$part].files
    }
    $node[$parts[$parts.Length - 1]] = [ordered]@{ size = $entry.size; offset = "$offset" }
    $offset += $entry.size
}

$outJson = $outTree | ConvertTo-Json -Depth 100 -Compress
$jsonBytes = [System.Text.Encoding]::UTF8.GetBytes($outJson)
$jsonLen = $jsonBytes.Length
$padding = (4 - (($jsonLen + 4) % 4)) % 4
$stringPickleSize = 4 + $jsonLen + $padding
$headerPickleSize = 4 + $stringPickleSize
$totalSize = 8 + $headerPickleSize + $offset

$tempOut = Join-Path $Resources 'main.asar.sodalia-new'
if (Test-Path $tempOut) { Remove-Item $tempOut -Force }

$stream = [System.IO.File]::Create($tempOut)
$writer = New-Object System.IO.BinaryWriter($stream)
try {
    $writer.Write([uint32]4)
    $writer.Write([uint32]$headerPickleSize)
    $writer.Write([uint32]$stringPickleSize)
    $writer.Write([uint32]$jsonLen)
    $writer.Write($jsonBytes)
    if ($padding -gt 0) { $writer.Write((New-Object byte[] $padding)) }
    foreach ($path in $sorted) {
        $entry = $files[$path]
        if ($entry.kind -eq 'original') {
            $writer.Write($blob, $dataBase + [int]$entry.offset, $entry.size)
        } else {
            $writer.Write($entry.bytes)
        }
    }
} finally {
    $writer.Flush()
    $writer.Dispose()
    $stream.Dispose()
}

$newInfo = Get-Item $tempOut
Write-Ok ("写入 {0:N0} 字节（预计 {1:N0}）" -f $newInfo.Length, $totalSize)
if ($newInfo.Length -ne $totalSize) { Fail '写入长度与预期不符，已中止（未替换 main.asar）' }

# ---------------------------------------------------------------------------------------------
# 7. 校验
# ---------------------------------------------------------------------------------------------
Write-Step '校验新 asar'

$checkBlob = [System.IO.File]::ReadAllBytes($tempOut)
$checkJsonLen = [BitConverter]::ToUInt32($checkBlob, 12)
$checkJson = [System.Text.Encoding]::UTF8.GetString($checkBlob, 16, [int]$checkJsonLen)
try { $checkTree = $checkJson | ConvertFrom-Json } catch { Fail '新 asar 的头部 JSON 无法解析' }

$checkPaths = @{}
function Collect-Check($node, $prefix) {
    foreach ($prop in $node.PSObject.Properties) {
        $entry = $prop.Value
        $isDir = $false
        foreach ($p in $entry.PSObject.Properties) { if ($p.Name -eq 'files') { $isDir = $true } }
        if ($isDir) { Collect-Check $entry.files ($prefix + $prop.Name + '/') }
        else { $checkPaths[$prefix + $prop.Name] = [int]$entry.size }
    }
}
Collect-Check $checkTree.files ''

$missing = @($sorted | Where-Object { -not $checkPaths.ContainsKey($_) })
if ($missing.Count -gt 0) { Fail ("新 asar 缺少文件：" + ($missing -join ', ')) }
foreach ($required in @('main.html', 'assets/soda-overlay.js', 'soda-folia-visualizer/host/index.html')) {
    if (-not $checkPaths.ContainsKey($required)) { Fail "新 asar 缺少 $required" }
}
Write-Ok ("回读 {0} 个文件，关键文件齐全" -f $checkPaths.Count)

# ---------------------------------------------------------------------------------------------
# 8. 替换 + 启动
# ---------------------------------------------------------------------------------------------
Write-Step '安装到汽水'

try {
    Move-Item $tempOut $Asar -Force
} catch {
    Fail "无法写入 $Asar（可能权限不足）。请右键 Install-SoDalia.cmd → 以管理员身份运行。"
}
$finalInfo = Get-Item $Asar
Write-Ok ("main.asar 已更新：{0:N0} 字节" -f $finalInfo.Length)
if (Test-Path $tempOut) { Remove-Item $tempOut -Force -ErrorAction SilentlyContinue }

if (-not $NoRestart) {
    $exe = Get-ChildItem $SodaRoot -Filter '*.exe' -File | Where-Object { $_.Name -match 'Launcher' } | Select-Object -First 1
    if (-not $exe) { $exe = Get-ChildItem $SodaRoot -Filter 'SodaMusic.exe' -File | Select-Object -First 1 }
    if ($exe) {
        # 必须经 explorer.exe 启动：直接 CreateProcess 会让汽水立刻退出（实测退出码 9）
        Start-Process -FilePath 'explorer.exe' -ArgumentList $exe.FullName | Out-Null
        Write-Ok "已启动：$($exe.Name)"
    } else {
        Write-Warn2 "没找到可执行文件，请手动启动汽水：$SodaRoot"
    }
}

Write-Host ""
Write-Host "  安装完成。" -ForegroundColor Green
Write-Host "  用法：悬停封面看倾斜，双击封面进可视化。Esc / 右键 / 顶栏返回 退出。" -ForegroundColor Gray
Write-Host "  插件设置：汽水设置 → 左栏最后一项 SoDalia。" -ForegroundColor Gray
Write-Host "  卸载：双击 Uninstall-SoDalia.cmd（恢复官方原版）。" -ForegroundColor DarkGray
Write-Host ""
Read-Host "按回车退出"
