# SoDalia 一键安装器（Windows PowerShell 5.1+，无需 Python / Node）
#
# v1.5.0 · 多版本适配修复
#
# 背景：汽水在 3.9.0 之后引入「小版本包」热更新机制：
#   · 壳程序（SodaMusic.exe + *.dll）仍在 <安装目录>\<壳版本>\     例：D:\Soda Music\3.9.0
#   · 真正被渲染进程加载的 main.asar 位于 <安装目录>\Packages\<最新版本>\main.asar
#     （注意：main.asar 直接在版本目录根下，不再有 resources\ 子目录）
#   · 生效版本由 <安装目录>\Packages\config.json 的 latestVersion 指定
# 旧安装器写死 3.9.0 + resources\main.asar，于是补丁打进了「壳」里那份已经不再被读取的
# asar，表现就是「安装器提示成功，但汽水里什么都没变」。
#
# 本版做法：
#   1. 自动定位安装根目录（兼容参数 / 运行进程 / 常见路径 / 盘符搜索）
#   2. 枚举所有候选 main.asar（Packages 热更新包优先，壳目录 resources 次之）
#   3. 对每一个候选执行：关闭汽水 → 备份官方原版 → 读写 asar → 注入 → 校验 → 替换
#   4. 重新启动汽水。因为所有候选都打过补丁，无论启动器最终选哪个版本都能生效。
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
Write-Host "  SoDalia · 汽水音乐 × Folia 可视化  一键安装（多版本适配）" -ForegroundColor Magenta
Write-Host "  非官方集成 · 可视化由 Folia（AGPL-3.0）提供" -ForegroundColor DarkGray

# ---------------------------------------------------------------------------------------------
# 1. 定位汽水「安装根目录」
#    返回的是包含 Packages\ 与 SodaMusicLauncher.exe 的那一层，例如 D:\Soda Music
# ---------------------------------------------------------------------------------------------
Write-Step '定位汽水音乐'

function Resolve-SodaBase($path) {
    if (-not $path) { return $null }
    try { $cur = (Resolve-Path -LiteralPath $path -ErrorAction SilentlyContinue).Path } catch { return $null }
    if (-not $cur) { return $null }
    $fallback = $null
    $chain = @()
    for ($i = 0; $i -lt 6; $i++) {
        $chain += $cur
        # 真正的安装根目录：同时含 SodaMusicLauncher.exe 与 Packages\，或有 main.asar 的父层
        if ((Test-Path (Join-Path $cur 'SodaMusicLauncher.exe')) -and (Test-Path (Join-Path $cur 'Packages'))) { return $cur }
        if (-not $fallback -and (Test-Path (Join-Path $cur 'launcher_config.json'))) { $fallback = $cur }
        $parent = Split-Path -Parent $cur
        if (-not $parent -or $parent -eq $cur) { break }
        $cur = $parent
    }
    # 没有找到带 Packages 的根（老版本单体安装）：退回第一个含 launcher_config.json 的层
    if ($fallback) { return $fallback }
    # 再退：链上任意一层存在 resources\main.asar 的父目录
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

    # 正在运行的进程最可靠
    foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
        foreach ($proc in (Get-Process -Name $name -ErrorAction SilentlyContinue)) {
            if ($proc.Path) { $raw.Add((Split-Path -Parent $proc.Path)) }
        }
    }

    $raw.Add('D:\Soda Music')
    $raw.Add('C:\Soda Music')
    $raw.Add('E:\Soda Music')
    $raw.Add('F:\Soda Music')
    $raw.Add((Join-Path $env:LOCALAPPDATA 'Programs\Soda Music'))
    $raw.Add('D:\Program Files\Soda Music')
    $raw.Add('C:\Program Files\Soda Music')

    # 浅层搜索：X:\Soda Music  与  X:\*\Soda Music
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

# ---------------------------------------------------------------------------------------------
# 2. 枚举所有候选 main.asar
#    · 新版热更新包：  <base>\Packages\<ver>\main.asar        （根目录，无 resources）
#    · 壳目录旧版：    <base>\<ver>\resources\main.asar
#    · 极简旧版：      <base>\resources\main.asar
#    config.json 指定的版本排在最前（它就是当前生效的 asar）。
# ---------------------------------------------------------------------------------------------
function Find-SodaAsars($base) {
    $found = New-Object System.Collections.Generic.List[string]
    $pkgDir = Join-Path $base 'Packages'
    $active = $null

    if (Test-Path $pkgDir) {
        $cfgPath = Join-Path $pkgDir 'config.json'
        if (Test-Path $cfgPath) {
            try {
                $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($cfg -and $cfg.latestVersion) {
                    $p = Join-Path (Join-Path $pkgDir ([string]$cfg.latestVersion)) 'main.asar'
                    if (Test-Path -LiteralPath $p) { $active = $p }
                }
            } catch { }
        }
        foreach ($sub in (Get-ChildItem $pkgDir -Directory -ErrorAction SilentlyContinue)) {
            foreach ($candidate in @(
                (Join-Path $sub.FullName 'main.asar'),
                (Join-Path $sub.FullName 'resources\main.asar')
            )) {
                if (Test-Path -LiteralPath $candidate) {
                    $full = (Resolve-Path -LiteralPath $candidate).Path
                    if (-not $found.Contains($full)) { $found.Add($full) }
                }
            }
        }
    }

    # 壳版本目录（3.9.0 之类）以及安装根目录自身
    foreach ($sub in (Get-ChildItem $base -Directory -ErrorAction SilentlyContinue)) {
        foreach ($candidate in @(
            (Join-Path $sub.FullName 'main.asar'),
            (Join-Path $sub.FullName 'resources\main.asar')
        )) {
            if (Test-Path -LiteralPath $candidate) {
                $full = (Resolve-Path -LiteralPath $candidate).Path
                if (-not $found.Contains($full)) { $found.Add($full) }
            }
        }
    }
    $rootAsar = Join-Path $base 'resources\main.asar'
    if (Test-Path -LiteralPath $rootAsar) {
        $full = (Resolve-Path -LiteralPath $rootAsar).Path
        if (-not $found.Contains($full)) { $found.Add($full) }
    }

    $ordered = New-Object System.Collections.Generic.List[string]
    if ($active) {
        $fullActive = (Resolve-Path -LiteralPath $active).Path
        if ($found.Contains($fullActive)) { $ordered.Add($fullActive) }
    }
    foreach ($p in $found) { if (-not $ordered.Contains($p)) { $ordered.Add($p) } }
    return @($ordered)
}

$bases = @(Find-SodaBases)
if ($bases.Count -eq 0) {
    Fail @'
没找到汽水音乐的安装目录。
请确认汽水音乐已安装，或手动指定安装根目录（含 Packages 的那一层）：
   powershell -ExecutionPolicy Bypass -File lib\install.ps1 -SodaRoot "D:\Soda Music"
'@
}

$targets = New-Object System.Collections.Generic.List[string]
foreach ($b in $bases) {
    Write-Ok "安装根目录：$b"
    foreach ($t in @(Find-SodaAsars $b)) {
        if (-not $targets.Contains($t)) { $targets.Add($t) }
    }
}
if ($targets.Count -eq 0) {
    Fail "在汽水目录下没有找到任何 main.asar，安装无法继续。"
}
Write-Ok ("发现 {0} 个可部署的 main.asar（首个为当前生效版本）：" -f $targets.Count)
foreach ($t in $targets) { Write-Host "      $t" -ForegroundColor DarkGray }

# ---------------------------------------------------------------------------------------------
# 3. 关闭汽水
# ---------------------------------------------------------------------------------------------
Write-Step '关闭汽水音乐'
$killed = $false
foreach ($name in @('SodaMusic', 'SodaMusicLauncher')) {
    foreach ($p in (Get-Process -Name $name -ErrorAction SilentlyContinue)) {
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
# 4. 读取预构建 payload（只需读一次）
# ---------------------------------------------------------------------------------------------
Write-Step '读取 SoDalia 预构建文件'

$overlayPath = Join-Path $PackageRoot 'payload\soda-overlay.js'
$vizRoot = Join-Path $PackageRoot 'payload\viz'
$skinsRoot = Join-Path $PackageRoot 'payload\skins'
if (-not (Test-Path $overlayPath)) { Fail "安装包不完整：缺少 payload\soda-overlay.js" }
if (-not (Test-Path (Join-Path $vizRoot 'host\index.html'))) { Fail "安装包不完整：缺少 payload\viz\host\index.html" }

$newFiles = [ordered]@{}
$newFiles['assets/soda-overlay.js'] = [System.IO.File]::ReadAllBytes($overlayPath)
$vizCount = 0
Get-ChildItem $vizRoot -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($vizRoot.Length + 1).Replace('\', '/')
    $newFiles['soda-folia-visualizer/' + $rel] = [System.IO.File]::ReadAllBytes($_.FullName)
    $vizCount++
}
$skinCount = 0
if (Test-Path $skinsRoot) {
    Get-ChildItem $skinsRoot -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($skinsRoot.Length + 1).Replace('\', '/')
        $newFiles['soda-skins/' + $rel] = [System.IO.File]::ReadAllBytes($_.FullName)
        $skinCount++
    }
}
Write-Ok ("可视化文件 {0} 个 + 舞台引擎 {1} 个 + overlay" -f $vizCount, $skinCount)

# ---------------------------------------------------------------------------------------------
# 5. 打补丁（对每个候选 asar 独立执行）
# ---------------------------------------------------------------------------------------------
function Install-IntoAsar($Asar) {
    $resources = Split-Path -Parent $Asar
    $backup = Join-Path $resources 'main.asar.backup-original'

    Write-Step ("打补丁：$Asar")

    # 5.1 备份
    if (Test-Path -LiteralPath $backup) {
        Write-Ok "备份已存在，保留不动：$backup"
    } else {
        Copy-Item -LiteralPath $Asar -Destination $backup -Force
        Write-Ok ("已备份：{0:N0} 字节" -f (Get-Item -LiteralPath $backup).Length)
    }

    # 5.2 读 asar
    $blob = [System.IO.File]::ReadAllBytes($Asar)
    if ($blob.Length -lt 16) { throw "main.asar 太短，无法解析" }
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

    # 5.3 清掉上一版可视化文件（Vite 每次构建都改哈希名，不清会越堆越多）
    $stale = @($files.Keys | Where-Object { $_ -like 'soda-folia-visualizer/*' -or $_ -like 'soda-skins/*' -or $_ -eq 'assets/soda-overlay.js' })
    foreach ($name in $stale) { $files.Remove($name) }
    if ($stale.Count -gt 0) { Write-Ok ("清理上一版可视化文件 {0} 个" -f $stale.Count) }

    # 5.4 写入新版
    foreach ($key in $newFiles.Keys) {
        $files[$key] = @{ kind = 'new'; bytes = $newFiles[$key] }
    }

    # 5.5 main.html 插入脚本（必须在主 bundle 之前）
    $htmlEntry = $files['main.html']
    if (-not $htmlEntry) { throw "asar 里没有 main.html，汽水版本可能不匹配" }
    $htmlBytes = New-Object byte[] $htmlEntry.size
    [Array]::Copy($blob, ($dataBase + [int]$htmlEntry.offset), $htmlBytes, 0, $htmlEntry.size)
    $html = [System.Text.Encoding]::UTF8.GetString($htmlBytes)

    if ($html -match 'soda-overlay\.js') {
        Write-Ok 'main.html 已经打过补丁，跳过'
    } else {
        $marker = $html.IndexOf('<script type="module"')
        if ($marker -lt 0) { throw "main.html 里找不到主 bundle 的 <script type=""module"">，汽水版本可能不匹配" }
        $tag = '    <script src="./assets/soda-overlay.js"></script>' + "`r`n"
        $html = $html.Insert($marker, $tag)
        $files['main.html'] = @{ kind = 'new'; bytes = [System.Text.Encoding]::UTF8.GetBytes($html) }
        Write-Ok 'main.html 已插入 overlay 脚本'
    }

    # 5.6 生成 asar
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
            if (-not $node.Contains($part)) { $node[$part] = [ordered]@{ files = [ordered]@{} } }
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

    $tempOut = Join-Path $resources 'main.asar.sodalia-new'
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
        $writer.Flush(); $writer.Dispose(); $stream.Dispose()
    }

    $newInfo = Get-Item $tempOut
    Write-Ok ("写入 {0:N0} 字节（预计 {1:N0}）" -f $newInfo.Length, $totalSize)
    if ($newInfo.Length -ne $totalSize) { throw "写入长度与预期不符，已中止（未替换 main.asar）" }

    # 5.7 校验
    $checkBlob = [System.IO.File]::ReadAllBytes($tempOut)
    $checkJsonLen = [BitConverter]::ToUInt32($checkBlob, 12)
    $checkJson = [System.Text.Encoding]::UTF8.GetString($checkBlob, 16, [int]$checkJsonLen)
    try { $checkTree = $checkJson | ConvertFrom-Json } catch { throw "新 asar 的头部 JSON 无法解析" }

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
    if ($missing.Count -gt 0) { throw ("新 asar 缺少文件：" + ($missing -join ', ')) }
    foreach ($required in @('main.html', 'assets/soda-overlay.js', 'soda-folia-visualizer/host/index.html')) {
        if (-not $checkPaths.ContainsKey($required)) { throw "新 asar 缺少 $required" }
    }
    Write-Ok ("回读 {0} 个文件，关键文件齐全" -f $checkPaths.Count)

    # 5.8 替换
    # 注意：Packages\<版本>\ 目录里 Move-Item -Force 会报「文件已存在」，改用 Copy + Remove。
    Copy-Item -LiteralPath $tempOut -Destination $Asar -Force
    if (Test-Path $tempOut) { Remove-Item $tempOut -Force -ErrorAction SilentlyContinue }
    Write-Ok ("main.asar 已更新：{0:N0} 字节" -f (Get-Item -LiteralPath $Asar).Length)
}

$patched = 0
$failed = @()
foreach ($t in $targets) {
    try {
        Install-IntoAsar $t
        $patched++
    } catch {
        $failed += ("{0} : {1}" -f $t, $_.Exception.Message)
        Write-Warn2 ("跳过 {0}：{1}" -f $t, $_.Exception.Message)
    }
}
if ($patched -eq 0) {
    Fail @"
所有候选 main.asar 都打补丁失败：
$($failed -join "`n")
"@
}

# ---------------------------------------------------------------------------------------------
# 6. 启动汽水
# ---------------------------------------------------------------------------------------------
if (-not $NoRestart) {
    $exe = $null
    $launcher = Join-Path $bases[0] 'SodaMusicLauncher.exe'
    if (Test-Path $launcher) {
        $exe = Get-Item -LiteralPath $launcher
    } else {
        $exe = Get-ChildItem $bases[0] -Filter 'SodaMusic.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $exe) {
            $exe = Get-ChildItem $bases[0] -Filter '*Launcher*.exe' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
        }
    }
    if ($exe) {
        # 必须经 explorer.exe 启动：直接 CreateProcess 会让汽水立刻退出（实测退出码 9）
        Start-Process -FilePath 'explorer.exe' -ArgumentList $exe.FullName | Out-Null
        Write-Ok "已启动：$($exe.Name)"
    } else {
        Write-Warn2 "没找到可执行文件，请手动启动汽水：$($bases[0])"
    }
}

Write-Host ""
Write-Host ("  安装完成：已向 {0} 个 main.asar 注入 SoDalia。" -f $patched) -ForegroundColor Green
Write-Host "  用法：悬停封面看倾斜，双击封面进可视化。Esc / 右键 / 顶栏返回 退出。" -ForegroundColor Gray
Write-Host "  插件设置：汽水设置 → 左栏最后一项 SoDalia。" -ForegroundColor Gray
Write-Host "  卸载：双击 Uninstall-SoDalia.cmd（恢复官方原版）。" -ForegroundColor DarkGray
Write-Host ""
Read-Host "按回车退出"
