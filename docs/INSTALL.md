# 安装与构建

## 0. 准备

| 需要 | 说明 |
| --- | --- |
| 汽水音乐 3.9.0 | 默认 `D:\Soda Music\3.9.0`，其它路径改 `tools/pipeline.py` 的常量 |
| Node.js 20+ | 构建用 |
| Python 3.10+ | asar 注入与测试脚本 |
| Folia 源码 | `git clone https://github.com/chthollyphile/folia-major` |

**先备份官方原版**（`pipeline.py` 会检查，缺失时拒绝部署）：

```powershell
$r = 'D:\Soda Music\3.9.0\resources'
if (-not (Test-Path "$r\main.asar.backup-original")) {
  Copy-Item "$r\main.asar" "$r\main.asar.backup-original"
}
```

## 1. 搭构建工程

```
folia-viz/
├─ folia/                 ← folia-major 仓库内容（保证 folia/src 存在）
├─ host/                  ← 本仓库 src/host
├─ public/                ← 可选
├─ package.json           ← 本仓库 config/package.json
├─ package-lock.json      ← 本仓库 config/package-lock.json
├─ postcss.config.js      ← 本仓库 config/postcss.config.js（必须有，否则 Tailwind 不参与构建）
└─ vite.config.ts         ← 本仓库 config/vite.config.ts
```

```powershell
mkdir folia-viz
cd folia-viz
git clone https://github.com/chthollyphile/folia-major folia
# 复制本仓库的 host/ 与 config/
Copy-Item <SoDalia>\src\host .\host -Recurse
Copy-Item <SoDalia>\config\package.json,<SoDalia>\config\package-lock.json,<SoDalia>\config\postcss.config.js,<SoDalia>\config\vite.config.ts .
```

> `postcss.config.js` 不能省：没有它，`src/index.css` 里的 `@import "tailwindcss"` 会原样穿过
> lightningcss，产物 CSS 只有几十 KB、没有任何工具类，可视化布局会整个塌掉（背景画布高度 0）。

## 2. 装依赖并构建

```powershell
npm install --legacy-peer-deps
npm run build
```

- 依赖冲突一律 `--legacy-peer-deps`；`file-type` 锁 `21.3.4`。
- 构建成功的判据：`dist/host/index.html` 存在，且 `dist/assets/*.css` 合计 > 150KB 并包含
  `.inset-0` / `.absolute` / `tailwindcss v` 字样（`tools/pipeline.py` 会自动校验）。

## 3. 注入 asar

```powershell
python <SoDalia>\tools\patch_asar.py
# 产物：<当前目录>\soda-patched\main.asar
```

脚本会：

1. 读官方 asar 的文件表；
2. 先删掉上一轮注入的 `soda-folia-visualizer/*`（Vite 每次构建都改哈希名，不清会无限膨胀）；
3. 写入新的 `assets/soda-overlay.js` 与 `soda-folia-visualizer/*`；
4. 在 `main.html` 里把 `<script src="./assets/soda-overlay.js">` 插到主 bundle **之前**；
5. round-trip 校验（文件数、内容、关键文件是否都在）。

## 4. 部署 + 重启

```powershell
python <SoDalia>\tools\pipeline.py --stages deploy,restart
```

`pipeline.py` 的完整能力：

```powershell
# 构建 → 注入 → 部署 → 重启（一条龙）
python tools\pipeline.py --stages build,patch,deploy,restart
# 只改了 overlay 脚本（不动前端）时
python tools\pipeline.py --stages patch,deploy,restart
```

它会在 patch 前跑 `node --check soda-overlay.js`（overlay 是经典脚本，语法错会让整份不执行，表现为 hover / ripple / 可视化全没），并比对部署前后的 SHA256。

## 5. 验证

```powershell
# 端到端：起播 → 悬停 → 双击 → Esc
python tools\regress.py --out .\_wf\out
```

进可视化后按 `F9` 看 HUD：

- `FPS` 应等于显示器刷新率；
- `帧节奏` 的 `>40ms 卡帧` 应为 0；
- `字幕每帧步进` 平均 ≈ 6.9ms（144Hz），`>40ms 跳变` 为 0；
- `时钟源` 应为 `media`（从 `<audio>.currentTime` 取），`与媒体差` 在 ±30ms 内。

## 常见安装问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 安装器提示成功，但汽水界面没变化 | 汽水 4.0.0 起真正加载的是 `Packages\<版本>\main.asar`（不是 `resources\`）。用多版本适配版 `release/lib/install.ps1`，详见 [TROUBLESHOOTING](TROUBLESHOOTING.md)「安装器提示成功，但汽水里什么都没变」 |
| 打开可视化是黑的 | Tailwind 没参与构建（缺 `postcss.config.js`），或 `dist` 没重新构建就 patch 了 |
| hover / ripple / 可视化全都没反应 | `soda-overlay.js` 有语法错误整份没执行；`node --check` 一下 |
| `patch_asar.py` 报找不到 main bundle 标签 | 汽水版本不是 3.9.0，`main.html` 里的 bundle 名变了，改脚本里的 marker |
| 部署后汽水起不来 | 用 `main.asar.backup-original` 覆盖回去再排查 |
