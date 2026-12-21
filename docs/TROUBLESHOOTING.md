# 排障手册

按现象查。每条都写清了机制，不是"重启试试"。

## 窗口拖不动

**机制**：汽水的标题栏是 `-webkit-app-region: drag`。overlay 元素是 `position: fixed; inset: 0`，
即使 `opacity:0` 且 `pointer-events:none`，**app-region 也不受 pointer-events 影响**——它仍然占着整窗的拖拽区。

**修法**：`no-drag` 只在 `.soda-folia-overlay.is-open` 上声明（CSS + `open()` 内联），`close()` 时 `removeProperty`。

## 可视化里顶部按钮点不动

同一个机制的反面：overlay **打开时**如果没声明 `no-drag`，顶栏那条（返回 / 样式选择器 / 设置 / 退出）
会被当成拖窗口，点击全被吞。检查 `.soda-folia-overlay.is-open { -webkit-app-region: no-drag; }` 是否在。

## 字幕抽搐（帧率并不低）

历史上是**时钟阶梯**：`interpolated = base + (now - lastPush)` 而 `lastPush` 每帧刷新，于是两次状态轮询之间
时钟停在 `base + 一帧`，轮询一到整段跳一秒；场景自己的 rAF 不受影响，所以"只有字幕抽"。

现在三层时钟（见 ARCHITECTURE §5）。排查顺序：

1. `F9` 看 `时钟源`：应为 `media`；若是 `state` 且 `与媒体差` 是几十~几百 ms，说明没拿到 `<audio>` 元素。
2. 看 `字幕每帧步进`：平均应 ≈ 一帧（144Hz → 6.9ms），`>40ms 跳变` 应 0。
3. 若两者都正常但文字还在抖/闪 → 不是时钟问题，看下一条。

## 文字抖 / 忽明忽暗 / 一顿一顿（时钟正常）

**机制**：Chromium 为每个新的字形尺寸或阴影模糊半径铸一次字形缓存。画布歌词的辉光逐字用 `shadowBlur`，
相机还在缩放 → 每帧都申请新的 → 文字抖、闪，而矢量背景平滑。

**修法**：打开 Folia 的 `glowBlurQuantize`（`host/main.tsx` 已默认开；可视化「设置」里可关掉对比）。
HUD 里 `辉光量化=` 应显示 **开**。

## 文字比声音慢半拍，然后突然追上

时钟没对齐到媒体。检查 `<audio>` 元素是否被登记（`createMediaElementSource` 打补丁时把 `args[0]` 记下来），
以及 `pushState` 是否在刷新 `stateAt`。HUD 的 `与媒体差` 应稳定在 ±30ms。

## 群唱（cappella）气泡怪

| 现象 | 原因 | 修法（已在本仓库的 folia 补丁里） |
| --- | --- | --- |
| 文字被气泡裁掉 | 气泡把测量尺寸当固定 width/height，内层 `overflow:hidden` | `minWidth/minHeight + fit-content`，内容 `overflow: visible` |
| 文字贴在气泡右下角 | 正在说的气泡预撑到整行（还乘了 activeFontMultiplier） | 正在说的气泡不再预撑，贴字长 |
| 出现空气泡 | `fullText` 为空的行 / 0 字符的活动行 | 空行不生成消息；`visibleCharacterCount===0` 时不渲染 |
| 字一个一个"蹦"出来 | `MIN_CHAR_FADE_MS=40`，144Hz 下等于瞬现 | 提到 130ms |
| 字高矮和气泡不匹配 | 行高写死 1.45，字形外框更大的字体会顶出测量高度 | `CAPPELLA_LINE_HEIGHT=1.6`，气泡最小高度也按字号算 |

## 气泡上压着一行大字

那是 Folia 的**共享底部字幕浮层**（`VisualizerSubtitleOverlay`）在画"当前行原文+译文"。
每个样式自己已经画了原文，所以只要译文行：`subtitleOverlayLayout={'translation'}`（已在 `host/VisualizerHost.tsx` 里固定）。

## 左上角两个"返回"

Folia 的渲染器只要拿到 `onBack` 就会自己画一个返回键。SoDalia 不传 `onBack`，只用顶栏那个。

## 切换样式后掉帧

- 每种样式第一次挂载要懒加载 chunk + 编译着色器，前 1~2 秒掉帧是正常的（`F10` 巡测会跳过前 2.5s 的采样）。
- 若长期低于刷新率：`F9` 看 `帧节奏` 与 `主页面开销`（`推流` 应 ≈72 次/s、`封面扫描` 打开可视化时应为 0）。
- 仍低就把「歌词画质」降到 0.75×（填充率瓶颈有效；CPU 瓶颈的样式无效，如浮名）。

## 安装器提示成功，但汽水里什么都没变（汽水 4.0.0+）

**机制**：汽水在 3.9.0 之后启用「小版本包」热更新。壳程序（`SodaMusic.exe` + `*.dll`）仍在
`D:\Soda Music\3.9.0\`，但渲染进程实际加载的 `main.asar` 是
`<安装目录>\Packages\<版本>\main.asar`（**直接在版本目录根下，没有 `resources\` 子目录**），
生效版本由 `Packages\config.json` 的 `latestVersion` 指定。
旧安装器只写 `<版本>\resources\main.asar`，补丁打进了不再被读取的壳 asar，所以「提示成功但没效果」。

**修法**：多版本适配版安装器（`release/lib/install.ps1`）会读 `Packages\config.json` 找出当前生效版本，
并把**所有**已安装版本的 `main.asar` 都备份 → 注入 → 校验 → 替换（`Packages\<ver>\main.asar` 与
`<ver>\resources\main.asar` 两种布局都处理）；`Uninstall-SoDalia.cmd` 会同步恢复所有打过补丁的位置。

**自查**：看 `Packages\config.json` 里 `latestVersion` 指向哪个版本，以及那份 `main.asar` 的修改时间 ——
重启汽水后真正被读取的只有它。

## 汽水起不来

```powershell
Copy-Item "D:\Soda Music\3.9.0\resources\main.asar.backup-original" `
          "D:\Soda Music\3.9.0\resources\main.asar" -Force
```

再用 `explorer.exe "D:\Soda Music\SodaMusicLauncher.exe"` 启动。

## 测试脚本打不进按键 / 截图是别的窗口

- 按键前必须校验 `GetForegroundWindow() == 汽水窗口`（`tools/sweep_keys.py` 已做，失败重试 5 次后报错）。
- 截图前必须 `SetWindowPos(TOPMOST)` 且用 `WindowFromPoint` 校验落点确实是汽水。
- **测完要取消置顶**（`tools/r4.py` 用 `atexit` 自动做）。
