# 架构说明

> 这份文档解释 SoDalia 是怎么接进汽水音乐的，以及为什么这么做。想改代码先读它。

## 1. 为什么不改汽水源码

汽水 3.9.0 是 Electron + Vue 3 + Vite。渲染层打包在 `resources\main.asar` 里（`main.html` + `assets/*.js`）。
SoDalia 只在 asar 里做**加法**：

```text
main.asar
├─ main.html                     ← 只加一行 <script src="./assets/soda-overlay.js">
├─ assets/
│   ├─ main-p8aRJuL_.js          （原样）
│   └─ soda-overlay.js           ← 新增：注入脚本
└─ soda-folia-visualizer/        ← 新增：可视化站点（Vite 构建产物）
    ├─ host/index.html
    └─ assets/*
```

`main.node` / `entry.node` / `SodaMusic.exe` 一律不动。`patch_asar.py` 负责读写 asar 头与文件表，并在写完做一次 round-trip 校验。

**顺序要求**：`soda-overlay.js` 必须在主 bundle 之前执行（它要包住 `window.receiveTransport` / `sendTransport` / `AudioContext.createMediaElementSource`，晚于主 bundle 就抓不到）。

## 2. 状态：搭便车 `transportPort`

汽水的 preload 给页面一个 `window.transportPort`，背后是**一个** MessageChannel，port1 归 App 的总线用。
**绝对不能**再调 `registerTransport()`：第二次注册会顶掉主进程给这个 worker 的 port，App 的状态更新会静默失效。

所以 overlay 只做两件事：

- 包住 `receiveTransport`，旁听每一条进来的消息（`sharedState` 的 player/queue 快照）；
- 包住 `sendTransport`，用自己的请求去取 `getSharedState('player')`（1s 一次兜底，250ms 一次对齐时钟）。

## 3. 音频：三个来源都要挂、每秒重连

频谱必须和正在响的那一路同源，而汽水有三条可能的路：

1. `AudioContext.prototype.createMediaElementSource` 的返回值（最常见）——打补丁后挂 `AnalyserNode`；
2. 原生 `<audio>` / `<video>`（不走 MediaElementSource 时）——用 `captureStream()` 旁路；
3. 上述都没命中时，UI 仍能工作，只是频谱为 0。

**关键坑**：汽水自己的 `AudioContextManager.rebuildConnection()` 会 `sourceNode.disconnect()` —— 它断开的是源节点的**全部**输出，包括我们的 analyser；音量变化、换曲、音效切换都会触发。所以 overlay 记住每个 tap 的源节点，**每秒重连一次**（`connect()` 幂等）。

## 4. 可视化页：iframe + postMessage

`host/` 是一个独立 Vite 入口，挂 Folia 的 `VisualizerRenderer`（18 种样式的注册表、原生调参面板都在），但不含 Folia 的 App 外壳。

父页与 iframe 的消息：

| 方向 | 类型 | 内容 |
| --- | --- | --- |
| 父 → 子 | `state` | 歌曲、歌词原文/译文、播放状态 |
| 父 → 子 | `frame` | 时钟、`power/bass/lowMid/mid/vocal/treble`、隔帧的 `spectrum` |
| 父 → 子 | `key` / `hud` / `benchmark` / `cycle` | 快捷键转发、HUD、巡测 |
| 子 → 父 | `ready` | 宿主已挂载 |
| 子 → 父 | `perf` | 每秒一次：fps、帧间隔、时钟步进、GPU、尺寸 |
| 子 → 父 | `exit` / `seek` / `diag` / `modes` | 退出、点歌词 seek、调试行、注册表列表 |

## 5. 歌词时钟：三层

历史上「字幕抽搐」就是这个链条错了。现在的做法：

1. **父页**：`stateBase + (now - stateAt)` 得到目标值，本地按真实时间每帧前进，只做**向前**追赶（≥250ms 直接对齐，否则 35%），永不回退；换曲 / seek（误差 >1.5s 或 mediaId 变）硬同步。
   **优先使用 `<audio>.currentTime`**（从 `createMediaElementSource` 的参数里拿到的元素），这是唯一不会落后于声音的时钟。
2. **推送**：每两帧一次（144Hz 屏幕上 ≈72Hz），确定性节奏，不用时间阈值（阈值会造成 14/21ms 交替）。
3. **iframe**：`clockRef` 记下每条消息的 `time` 与到达时刻，**每个显示帧**把 `currentTime` 写成 `anchor.time + (now - anchor.at)`。所以即使消息只有 72Hz，歌词动效仍是 144Hz 的。

HUD 里的两个指标就是这条链的体检：`字幕时钟`（消息间隔）与 **`字幕每帧步进`**（真正写进渲染器的增量，144Hz 下应 ≈6.9ms、>40ms 跳变 0）。

## 6. 性能：主页面开销才是大头

一开始「所有样式都卡、静止也卡」，真因不在模式，而在 overlay 自己对汽水主页面的拖累：

| 问题 | 修法 |
| --- | --- |
| `MutationObserver` 每次 DOM 变化就全文档 `querySelectorAll`（9 个选择器） | 500ms 合并一次，且 **overlay 打开期间完全跳过** |
| 每张封面常驻 `will-change: transform`（网格页几十个合成层） | 只在真正倾斜时挂 |
| 每帧 postMessage（含 1KiB 频谱） | 每两帧一次，频谱隔帧 |

修完：18 个样式在 1920×1080@144Hz 全部 144/144 fps（`F10` 巡测可复现）。

## 7. 字形缓存：文字抖 / 闪 / 跳

Chromium 会为**每个新的字形尺寸 / 阴影模糊半径**铸一次字形缓存。画布歌词的辉光逐字用 `shadowBlur`、相机还在缩放，于是每帧都在要新的 → 文字抖、闪、跳，而矢量背景不受影响。

Folia 有开关 `glowBlurQuantize`（辉光改 `drop-shadow()` 滤镜、模糊半径取整、缩放文字按有限档位栅格化），但**只在 Linux 默认开启**（那边这是 fd 泄漏，会冻结合成器）。SoDalia 在 `host/main.tsx` 里**默认打开**它，并把它暴露在可视化「设置」里。

## 8. 对 Folia 源码的最小改动

`folia/` 基本原样。为了修观感问题只动了这几处（都在 `docs/TROUBLESHOOTING.md` 里有前因后果）：

- `cappella/CappellaBubbleParts.tsx`：气泡尺寸从「固定 width/height」改为 `minWidth/minHeight + width: fit-content`，内容 `overflow: visible`，永不裁字。
- `cappella/CappellaMessageRow.tsx`：正在说的气泡不再预先撑到整行尺寸；`visibleCharacterCount === 0` 时不渲染（不再出现空气泡）。
- `cappella/cappellaConstants.ts`：`MIN_CHAR_FADE_MS` 40→130（144Hz 下 40ms 等于瞬现），新增 `CAPPELLA_LINE_HEIGHT = 1.6`（行高按字号算，气泡最小高度也按它算，字形外框不会顶出测量高度）。
- `cappella/cappellaMessages.ts`：`fullText` 为空的行不再生成消息（否则渲染成空气泡）。

## 9. 交互实现细节

- **倾斜**：`pointermove` 写 `perspective(700px) rotateX/rotateY(±9°) scale(1.04)`，`transition: transform 0.2s`。
- **按下**：`pointerdown` → `scale(var(--scale, .92)) translateY(4px)`，底部投影 `0 6px → 0 2px`；`pointerup` 回弹。
- **拖拽**：位移 >5px 才算拖动，0.45°/px、上限 ±34°；拖动后的那次 `click` 被吞掉（避免误 arm / 误进入）；原生 `dragstart` 一律 `preventDefault`。
- **双击语义**：首击 ripple + `armed`（白描边 + 提示），`armTimeoutMs`（默认 3000，可在设置页改）内再点同一封面才进入可视化；点别处立即解除。
- **拖拽区**：汽水的 `.topbar` / `.logo-container` 是 `-webkit-app-region: drag`，而 app-region 在 DOM 命中判定**之前**生效，所以 overlay **打开时**必须声明 `no-drag`（否则顶栏按钮点不动）；**关闭时必须撤掉**（否则整个窗口拖不动）。

## 10. 第二个引擎：Mineradio 舞台

`CONFIG.engines` 有两个入口，共用一套 postMessage 协议（`state` / `frame` / `key` / `ready` / `perf`）：

| 引擎 | 页面 | 说明 |
| --- | --- | --- |
| `folia` | `soda-folia-visualizer/host/index.html` | Folia 渲染器 + 18 种歌词样式 + 原生调参面板 |
| `mineradio` | `soda-skins/mineradio-port/site/index.html` | Mineradio 的 `public/` 原样运行（Three.js r128 + 105 模块），我们只加 `sodalia-bridge.js` |

`F6` 或右下角胶囊切换，选择记在 `localStorage.sodalia_engine`；目标页 15 秒内没有 `ready`
且没有任何消息，就自动退回 Folia（避免半成品页面把用户留在黑屏）。

`mineradio` 引擎的边界全在桥里：

- **时钟**：它读全局 `audio.currentTime` → 代理对象返回汽水时间；
- **频谱**：保留它自己的 `analyser.getByteFrequencyData` 调用，用父页 FFT 填充，`beatBandRms` 与节拍引擎照跑；
- **歌词**：交给它自己的 `parseYrcText` / `parseLyricText` / `finalizeLyricLineDurations` / `attachLyricTranslations`；
- **封面**：`applyCoverCanvas(canvas, url, …)`（纹理上传，允许跨域 canvas）；
- **壳**：`body > *` 隐藏，只留 `#canvas-container`，再调它自己的 `setImmersiveMode(true)`；
- **设置**：左上角胶囊面板直接调 `setPreset(i)` / `fx.intensity` + `syncFxUniforms()`（13 套预设）。