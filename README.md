<div align="center">

<img src=".github/media/cover.svg" width="100%" alt="SoDalia · Cover / Lyrics / Stage" />

**点一下汽水音乐的封面，让歌词随节拍亮起。按 `F6` 在 Folia 和 Mineradio 两个舞台之间切换。**

[🎬 实拍](#-实拍)　 · 　[🧩 18 种歌词样式](#-18-种歌词样式)　 · 　[🚀 安装](#-安装)

<sub>Soda Music × Folia · 18 种歌词样式 · 3D 封面交互 · 10ms 级歌词对齐</sub>

[English](README.en.md) · 简体中文

**v1.5 · 双月同辉**

<br/>

[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=for-the-badge&logo=windows&logoColor=white)](#-环境要求)
[![Host](https://img.shields.io/badge/host-Soda%20Music%203.9.0-00C2A8?style=for-the-badge)](#-环境要求)
[![Engine](https://img.shields.io/badge/engine-Folia%2018%20modes-f7c918?style=for-the-badge)](#-18-种歌词样式)
[![License](https://img.shields.io/badge/license-AGPL--3.0-3DA639?style=for-the-badge&logo=gnu&logoColor=white)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.5.0%20%C2%B7%20%E5%8F%8C%E6%9C%88%E5%90%8C%E8%BE%89-8A2BE2?style=for-the-badge)](#)

<br/>

<img src="screenshots/mode-lumiere.png" width="880" alt="绘光" />

</div>

---

> **一句话**：点开一首歌，封面会跟着指针立起来；再点一下，整页变成会呼吸的歌词画布——
> 逐词发光、带中文翻译、随鼓点起伏，退出只要一个 `Esc`。

> **v1.5 「双月同辉」· 双引擎**：Folia 的 18 种歌词样式之外，新增第二个可视化引擎 —— **Mineradio 舞台**
> （照源码移植的沉浸舞台：电影镜头、粒子星海、3D 歌词、13 套视觉预设）。可视化里按 `F6`
> 或点右下角「引擎」切换；两套引擎共用同一份播放状态、频谱与时钟。

> **态度**：SoDalia 是**非官方**集成项目。可视化引擎是 [Folia](https://github.com/chthollyphile/folia-major)
> （作者 **chthollyphile**，AGPL-3.0），本项目只做"宿主、桥接、打磨"，并按 AGPL-3.0 开放全部源码。
> 详见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。

<br/>

<details>
<summary><b>📑 目录</b>（点开）</summary>

- [这是什么](#-这是什么)
- [实拍](#-实拍)
- [18 种歌词样式](#-18-种歌词样式)
- [封面三套交互](#-封面三套交互)
- [键盘与退出](#-键盘与退出)
- [两套设置](#-两套设置)
- [它是怎么接进去的](#-它是怎么接进去的)
- [四个硬问题](#-四个硬问题)
- [性能实测](#-性能实测)
- [安装](#-安装)
- [卸载 / 重装](#-卸载--重装)
- [仓库结构](#-仓库结构)
- [已知限制](#-已知限制)
- [致谢 · 许可 · 免责](#-致谢--许可--免责)

</details>

---

## 🌗 这是什么

汽水音乐（Soda Music）的播放页本来只有一张封面和一列歌词。SoDalia 给它接了两层东西：

1. **封面活起来** —— 悬停做 3D 倾斜（`preserve-3d` + 0.2s 过渡）、按下像物理键一样下沉回弹、按住可以拖着做 3D 旋转；
2. **整页变成可视化** —— 再次点击封面进入一张全屏的歌词画布：18 种 Folia 原创样式、逐词高亮与发光、中文翻译、实时频谱、随音乐推进的镜头。

它**没有**做的事也写在这里，免得误会：

| 不做 | 原因 |
| --- | --- |
| 不改汽水源码 | 只在 `main.asar` 里**加法**：加一个注入脚本 + 一个站点目录 |
| 不碰 `main.node` / `entry.node` / `SodaMusic.exe` | 这些是签名与完整性最容易出问题的地方 |
| 不再注册 transport | 汽水的 `transportPort` 只能有一个用户，二次注册会让 App 状态静默失效（详见[硬问题 一](#-四个硬问题)） |
| 不联网、不上传任何数据 | 所有能力都在本机渲染进程里完成；Folia 的字体等资源若缺失会自动回退 |

<br/>

## 🎬 实拍

<div align="center">

| 流光 · classic | 群唱 · cappella |
| :---: | :---: |
| <img src="screenshots/mode-lumiere.png" width="420" /> | <img src="screenshots/mode-cappella.png" width="420" /> |

| 封面拖动旋转 | 帧率巡测报告 |
| :---: | :---: |
| <img src="screenshots/cover-drag.png" width="420" /> | <img src="screenshots/frame-report.png" width="420" /> |

</div>

<br/>

## 🧩 18 种歌词样式

全部来自 Folia 的注册表（`folia/src/types/visualizerModes.ts` 为准），每种都有**自己的原生调参面板**（样式选择器里的齿轮）。

<div align="center">

| | | | |
| :---: | :---: | :---: | :---: |
| **商籁**<br/><sub>`sonnet`</sub> | **凝彩**<br/><sub>`tempera`</sub> | **绘光**<br/><sub>`lumiere`</sub> | **花火**<br/><sub>`hanabi`</sub> |
| **町景**<br/><sub>`machi`</sub> | **雾笺**<br/><sub>`nebbia`</sub> | **隐喻**<br/><sub>`metaphor`</sub> | **流光**<br/><sub>`classic`</sub> |
| **心象**<br/><sub>`cadenza`</sub> | **云阶**<br/><sub>`partita`</sub> | **浮名**<br/><sub>`fume`</sub> | **倾诉**<br/><sub>`tilt`</sub> |
| **回环**<br/><sub>`claddagh`</sub> | **莫奈**<br/><sub>`monet`</sub> | **时计**<br/><sub>`pendolo`</sub> | **群唱**<br/><sub>`cappella`</sub> |
| **镜台**<br/><sub>`diorama`</sub> | **静止**<br/><sub>`still`</sub> | | |

</div>

> 「莫奈 / 时计」支持**点击歌词跳转**（`seeksOnLineClick`），其余样式的歌词是纯展示。

<br/>

## 🎞 第二个引擎：Mineradio 舞台

除 Folia 的 18 种歌词样式外，可视化还内置一个**照源码移植**的 Mineradio 舞台
（[XxHuberrr/Mineradio-paused](https://github.com/XxHuberrr/Mineradio-paused)，GPL-3.0）：
它的 `public/` 整棵树（Three.js r128 + 105 个模块 + 原页面）**原样**放进 iframe，我们只提供
`sodalia-bridge.js` 补它原本依赖的外部边界——播放时钟、FFT、歌词、`/api/*` 桩。

- 可视化里点右下角「引擎 · Mineradio」（或按 `F6`）切换；
- 切过去后就是它自己的**电影镜头 / 粒子星海 / 3D 歌词舞台 / FX 预设面板**，数据来自汽水；
- 加载失败会 4 秒内自动退回 Folia，不会黑屏；
- 源码不随仓库分发（7MB，GPL-3.0），构建前跑 `python tools/fetch-mineradio.py` 拉取。

> GPL-3.0 与 AGPL-3.0 兼容，但分发时需同时提供 Mineradio 的源码与许可声明，见 [NOTICE.md](NOTICE.md)。

## 🖱 封面三套交互

<div align="center"><img src="screenshots/cover-drag.png" width="620" alt="拖动旋转" /></div>

| 效果 | 触发 | 实现要点 |
| --- | --- | --- |
| **倾斜** `.tilt` | 指针在封面上移动 | `transform-style: preserve-3d` + `transition: transform 0.2s`；按指针在封面内的相对位置写 `perspective(700px) rotateX/rotateY(±9°) scale(1.04)` |
| **按下** `.press` | 按下（不移动） | `scale(var(--scale, .92)) translateY(4px)`，底部投影 `0 6px → 0 2px`，松开回弹；`--scale` 可覆盖 |
| **拖动旋转** `.drag-rotate` | 按住移动 > 5px | `cursor: grab / grabbing`、`user-select: none`；0.45°/px、上限 ±34°，松开用 0.2s 回平；**拖动不算点击**（吞掉随后那次 click，不会误进可视化），并拦掉原生图片拖拽 |

另有**首击 ripple + armed** 语义：单击只有水波与白描边提示，`armTimeoutMs`（默认 3 秒，可调）内再点同一封面才进入；
点别处立即解除——避免误触把整页切走。

<br/>

## ⌨️ 键盘与退出

| 操作 | 作用 |
| --- | --- |
| `F7` / `F8` | 上一个 / 下一个歌词样式（按注册表顺序） |
| `F9` | 调试 HUD（帧率 / 帧间隔 / 字幕时钟 / 音频 / 主页面开销） |
| `F10` | 18 样式帧率巡测（每个 6s，结束后 HUD 直接出表） |
| `Esc` | 退出可视化（焦点在 iframe 里也会转发出来） |
| 顶栏「返回」/ 右上「退出可视化」/ **右键** | 退出可视化（四条路都通） |

<br/>

## ⚙️ 两套设置

<table>
<tr>
<td width="50%"><img src="screenshots/settings-page.png" alt="插件设置页" /></td>
<td width="50%"><img src="screenshots/about.png" alt="关于" /></td>
</tr>
<tr>
<td align="center"><b>汽水设置 → SoDalia</b>（插件自己的设置）</td>
<td align="center"><b>关于</b>：版本、项目地址、上游归属、许可</td>
</tr>
</table>

**① 插件设置页**（汽水设置左栏最后一项 `SoDalia`）

- 封面交互：倾斜 / 按下 / 拖动旋转 三个开关
- 第二击等待：1–8 秒
- 退出与调试：右键退出开关、快捷键一览
- **卸载 / 重装**：卸载后立即停止接管、下次启动不再注入，并给出恢复官方原版的一行命令；重装清标记并刷新

**② 可视化内设置**（可视化顶栏「设置」，这些是 **Folia 自己的设置项**）

- 帧率上限（不限制 / 120 / 90 / 60）
- 歌词画质（0.5× – 2×，画布歌词的分辨率倍数）
- **辉光量化**（本集成默认开启，见[硬问题 四](#-四个硬问题)）
- 静态模式、日间配色、关闭暗角、画面不透明度

<br/>

## 🏗 它是怎么接进去的

```mermaid
flowchart LR
  subgraph S["汽水音乐渲染进程"]
    direction TB
    A["页面 main.html"] --> B["soda-overlay.js<br/>（主 bundle 之前执行）"]
    B -- "读取 player / queue" --> T["transportPort<br/>（搭便车，不再注册）"]
    B -- "旁路挂 AnalyserNode" --> G["AudioContext<br/>createMediaElementSource 补丁"]
    B -- "创建 / 控制" --> F["iframe<br/>soda-folia-visualizer"]
  end

  F -- "ready / perf / seek / exit" --> B
  B -- "state / frame / key / hud" --> F

  subgraph I["iframe 内"]
    direction TB
    H["host/VisualizerHost.tsx"] --> R["Folia VisualizerRenderer<br/>18 种样式 + 调参面板"]
    H --> C["时钟：currentTime MotionValue<br/>每个显示帧推进"]
  end

  A2["main.asar"] -. "patch_asar.py 注入" .-> A
```

**分层职责**

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 注入 | `src/soda-overlay.js` | 封面交互、状态/音频采集、overlay 生命周期、快捷键、设置页注入 |
| 宿主 | `src/host/*` | 挂 Folia 渲染器、收消息、维护时钟、性能探针、模式选择器、设置面板 |
| 配置 | `config/*` | `vite.config.ts`（含 i18n/拼音虚拟模块）、`package.json`、`postcss.config.js` |
| 工具 | `tools/*` | asar 注入、构建部署一条龙、端到端回归、长跑、帧率巡测、逐帧差分 |

<br/>

## 🔬 四个硬问题

这部分是项目里真正花时间的地方，也是"为什么能稳"的原因。

<details open>
<summary><b>① transport 只能有一个用户</b></summary>

汽水的 preload 给页面一个 `window.transportPort`，背后是**一个** MessageChannel，`port1` 归 App 的总线。
如果我们也调 `registerTransport()`，主进程给这个 worker 的 port 会被顶掉，App 的状态更新**静默失效**。

所以 overlay 只做包装：

```js
// 只观察，不注册
const originalReceive = window.receiveTransport;
window.receiveTransport = (message) => { observe(message); return originalReceive(message); };
```

自己的请求则走 `sendTransport`，按协议发 `getSharedState('player')`，250ms 一次（对齐时钟）+ 1s 一次（兜底）。
</details>

<details open>
<summary><b>② 汽水会亲手断开你的音频分析器</b></summary>

`AudioContextManager.rebuildConnection()` 里有一句 `currentSourceNode.disconnect()`——它断开的是源节点的
**全部**输出，包括我们挂在旁边的 `AnalyserNode`。音量变化、换曲、音效切换都会触发。

于是：每个 tap 记住自己的 source 节点，**每秒重连一次**（`connect()` 幂等）。另外还有第三条路
（`captureStream()` 旁路）覆盖"不走 `createMediaElementSource` 的原生 `<audio>`"的情况。

HUD 里能看到 `analyser=已挂 N 个源 · power=…`；长跑时源数量会随换歌从 1 涨到十几个。
</details>

<details open>
<summary><b>③ 字幕抽搐，而帧率明明 144</b></summary>

旧实现里歌词时钟是这样算的：

```js
this.interpolated = base + (now - this.lastTickAt) / 1000;
this.lastTickAt = now;               // ← 每帧都刷新
```

`lastTickAt` 每帧刷新 ⇒ `now - lastTickAt` 恒等于"一帧" ⇒ 两次状态轮询（1s）之间时钟**停在
`base + 一帧` 不动**，轮询一到整段跳一秒。场景动画走自己的 rAF，所以"动画不卡、只有字幕抽"。

现在三层时钟：

1. **父页**：`stateBase + (now - stateAt)` 作为目标，本地按真实时间前进，**只向前追赶**
   （≥250ms 直接对齐，否则 35%），永不回退；换曲 / seek 硬同步；
   **优先用 `<audio>.currentTime`**（从 `createMediaElementSource` 的参数里拿到的元素）——唯一不会落后于声音的时钟；
2. **推送**：确定性每两帧一次（144Hz 屏 ≈72Hz），不用时间阈值（阈值会造成 14/21ms 交替）；
3. **iframe**：每条消息记下 `time` 与到达时刻，**每个显示帧**把 `currentTime` 写成 `anchor.time + (now - anchor.at)`。

HUD 的两个指标就是这条链的体检表：`字幕时钟`（消息间隔）与 **`字幕每帧步进`**（真正写进渲染器的增量）。
</details>

<details open>
<summary><b>④ 字形缓存：文字抖 / 闪 / 一顿一顿</b></summary>

Chromium 会为**每个新的字形尺寸或阴影模糊半径**铸一次字形缓存。画布歌词的辉光逐字用 `shadowBlur`、
相机还在缩放 ⇒ 每帧都在申请新的 ⇒ 文字抖、闪、跳，而矢量背景完全平滑。

Folia 有一个开关 `glowBlurQuantize`（辉光改 `drop-shadow()` 滤镜、模糊半径取整、缩放文字按有限档位栅格化），
但**只在 Linux 默认开启**（那边这是 fd 泄漏，会冻结合成器）。SoDalia 在 `host/main.tsx` 里默认打开，
并把它放进可视化「设置」，随时可以关掉对比观感。
</details>

<br/>

## 📈 性能实测

一台 **GTX 750 Ti + 144Hz** 的机器，窗口 1920×1080，用 `F10` 巡测（每样式 6s、跳过前 2.5s 预热）：

| 指标 | 结果 |
| --- | --- |
| 18 样式稳态帧率 | **全部 144/144** |
| 帧间隔（iframe rAF） | 平均 **6.9ms**、最长 8–10ms、**>40ms 卡帧 0 次/s** |
| 字幕每帧步进 | 平均 **6.9ms**、最大 8–13ms、**跳变 0 · 倒退 0** |
| 音频选源切换 | **0 次/s** |
| 歌词时钟误差 | 与 `<audio>` 位置差 **≈11ms** |
| 长跑 25 分钟 / 6 首歌 | 0 次采集失败、无崩溃、退出后页面干净 |

<div align="center"><img src="screenshots/frame-report.png" width="720" alt="巡测报告" /></div>

> 修这些之前，先修的是**主页面开销**：`MutationObserver` 每次 DOM 变化就全文档 `querySelectorAll`（9 个选择器）、
> 每张封面常驻 `will-change`、每帧 postMessage。改完才是上面这张表。

<br/>

## 🚀 安装

### 一键安装（不想碰 Node / Python 就选这个）

<div align="center">

[![Download](https://img.shields.io/badge/download-SoDalia--1.5.0--oneclick.zip-8A2BE2?style=for-the-badge&logo=github)](https://github.com/ShirakawaFM/SoDalia/releases/latest)

</div>

1. 从 [Releases](https://github.com/ShirakawaFM/SoDalia/releases/latest) 下载 `SoDalia-1.5.0-oneclick.zip`；
2. **解压到任意目录**（别只把 `.cmd` 拖出来，`lib/` 与 `payload/` 要跟着）；
3. 完全退出汽水（托盘图标右键 → 退出）；
4. 双击 **`Install-SoDalia.cmd`**，看到「安装完成」即结束，安装器会自动拉起汽水；
5. 卸载：双击 `Uninstall-SoDalia.cmd`（恢复所有已安装版本的官方原版 `main.asar`）。

> 安装器是**纯 PowerShell**（Windows 自带），会自己找汽水目录、备份 `main.asar`、写入并校验；
> **自动适配多版本**：读取 `Packages\config.json` 的 `latestVersion`，给所有已安装版本（`3.9.0` 的 `resources\main.asar` 与 `4.0.0+` 的 `Packages\<版本>\main.asar`）都打上补丁，汽水升级后重跑一次即可；
> 改动只有 `assets/soda-overlay.js`、`soda-folia-visualizer/**`、`main.html` 里的一行 `<script>`。
> 安装在 `C:\Program Files` 下时需要**右键 → 以管理员身份运行**。

### 插件（.SODAadd）

设置页「插件」里可以装自己写的插件：一个 `.SODAadd` 就是一个 JSON，里面带一段代码，运行时拿到
`state` / `frame` / `open` / `close` 事件与私有存储。设置页内置一段**可直接复制给 AI Agent 的提示词**，
照着产出的插件能直接导入。

- 规范与 API：[docs/PLUGINS.md](docs/PLUGINS.md)
- 插件等价于在页面里执行 JS，只装你信得过的代码。

### 从源码构建（想改东西 / 换 Folia 版本）

> 详细步骤、目录结构、以及每个坑的前因后果：[docs/INSTALL.md](docs/INSTALL.md)

```powershell
# 0) 先备份官方原版（缺失时 pipeline 会拒绝部署）
$r = 'D:\Soda Music\3.9.0\resources'
if (-not (Test-Path "$r\main.asar.backup-original")) { Copy-Item "$r\main.asar" "$r\main.asar.backup-original" }

# 1) 构建工程：folia/ 放 Folia 源码，host/ 放本仓库 src/host，config/ 放本仓库 config/
cd folia-viz
npm install --legacy-peer-deps
npm run build

# 2) 注入 + 部署 + 重启
python tools\pipeline.py --stages build,patch,deploy,restart `
  --deploy 'D:\Soda Music\3.9.0\resources' `
  --launcher 'D:\Soda Music\SodaMusicLauncher.exe'
```

验收：进可视化按 `F9`，`帧节奏` 的 `>40ms 卡帧` 应为 0、`时钟源` 应为 `media`。

<br/>

## 🧯 卸载 / 重装

- **页面内**：汽水设置 → `SoDalia` → 「卸载」（二次确认）→ 立即停止接管、下次启动不再注入，并给出恢复命令。
- **彻底恢复官方原版**：

```powershell
Copy-Item "D:\Soda Music\3.9.0\resources\main.asar.backup-original" `
          "D:\Soda Music\3.9.0\resources\main.asar" -Force
```

想重新启用：设置页点「重装」，或清掉 `localStorage.sodalia_disabled` 后刷新页面。

<br/>

## 🧭 仓库结构

```text
SoDalia/
├─ src/
│  ├─ soda-overlay.js           注入脚本（封面交互 / 状态 / 音频 / overlay / 设置页）
│  └─ host/                     可视化宿主（13 个文件）
│     ├─ main.tsx               入口：i18n、辉光量化、ErrorBoundary
│     ├─ VisualizerHost.tsx     挂 Folia 渲染器、时钟、性能探针
│     ├─ ModePicker.tsx         样式选择器 + 画质挡位
│     ├─ SettingsPanel.tsx      可视化内设置（Folia 设置项）
│     ├─ bootGuard.ts           生产无 DevTools 时的兜底报错面板
│     └─ bridge/                transport / 频谱 / 主题 / 歌词解析
├─ config/                      构建配置（vite / package / postcss）
├─ tools/                       注入、部署、回归、长跑、巡测、逐帧差分
├─ docs/                        架构 / 安装 / 排障
└─ screenshots/                 实拍
```

<br/>

## ⚠️ 已知限制

- 只针对 **汽水音乐 3.9.0** 的 asar 结构验证（`tools/patch_asar.py` 里写死了 `main.html` 的 bundle 标签）。
- 可视化页是**独立构建**，不含 Folia 的完整 App（音乐库、主题对话框等），因此只提供"可视化 + 该有的设置"。
- `cappella/emo`、`cappella/avatar` 资源目录上游只放了 README，因此表情消息会退化为色块、头像退化为渐变圆。
- 群唱样式的气泡排版做过最小修补（不裁字、无空气泡、逐字淡入），但排版规则仍是上游的。
- Windows 上默认打开「辉光量化」，与上游默认观感有极小差异，可在设置里关掉。

<br/>

## 🙏 致谢 · 许可 · 免责

<div align="center">

| 上游 | 说明 |
| --- | --- |
| **[Folia](https://github.com/chthollyphile/folia-major)** | 全部可视化引擎与 18 种样式，作者 **chthollyphile**，**AGPL-3.0** |
| **汽水音乐** | 宿主应用；本仓库**不分发**其任何二进制或资源 |

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-3DA639?style=flat-square&logo=gnu&logoColor=white)](LICENSE)
[![Made with Folia](https://img.shields.io/badge/made%20with-Folia-f7c918?style=flat-square)](https://github.com/chthollyphile/folia-major)

</div>

- 本项目**仅用于个人学习与自用**，请遵守汽水音乐的用户协议与当地法律；不要分发修改后的客户端，不要用于商业用途。
- 与 Folia 作者、汽水音乐官方**没有任何隶属或背书关系**。
- 若 Folia 作者或汽水音乐官方认为本项目不妥，请联系删除。

<div align="center"><sub>SoDalia — <i>把一首歌，画成一场雨。</i></sub></div>

<img src=".github/media/signature.svg" width="100%" alt="ShirakawaFM" />
