# SoDalia

**把 [Folia](https://github.com/chthollyphile/folia-major) 的歌词可视化接进汽水音乐。**

汽水音乐里点开一首歌，封面可以悬停倾斜、按下回弹、拖着转；再点一下，整页变成 Folia 的可视化：
18 种歌词样式、逐词发光、中文翻译、实时频谱，Esc / 返回 / 右键随时退回。

> SoDalia 是**非官方**集成项目，与汽水音乐、Folia 作者均无隶属关系。
> 可视化部分来自 Folia（作者 [chthollyphile](https://github.com/chthollyphile)），按 **AGPL-3.0** 使用；SoDalia 自身同样以 **AGPL-3.0** 发布。

![设置页](screenshots/settings-page.png)

---

## 特性

- **18 种可视化样式**：商籁、凝彩、绘光、花火、町景、雾笺、隐喻、流光、心象、云阶、浮名、倾诉、回环、莫奈、时计、群唱、镜台、静止（注册表为准），每种都是 Folia 原生渲染器与原生调参面板。
- **封面三套交互**：`.tilt`（3D 跟随倾斜）、`.press`（按下回弹 + 底部投影缩短）、`.drag-rotate`（按住拖动做 3D 旋转，拖动不会误触进入可视化）。
- **逐词歌词 + 翻译 + 频谱**，歌词时钟直接对齐汽水的 `<audio>` 元素（误差约 10ms）。
- **插件设置页**：汽水设置里多一项 `SoDalia`，可开关封面交互、调节第二击等待、一键卸载 / 重装。
- **可视化内设置**：顶栏「设置」里是 Folia 自己的设置项（帧率上限、歌词画质、辉光量化、静态模式、日间配色…）。
- **调试工具**：`F9` 实时 HUD（帧率、帧间隔、字幕时钟步进、音频选源、主页面开销），`F10` 一键 18 样式帧率巡测。

| 可视化 | 封面交互 |
| --- | --- |
| ![流光](screenshots/mode-lumiere.png) | ![拖动](screenshots/cover-drag.png) |

---

## 工作原理（一句话版）

不改汽水源码、不动 `main.node` / `entry.node`：

1. 往 `main.asar` 里塞一个 `assets/soda-overlay.js`（在主 bundle 之前加载）和一个静态可视化页 `soda-folia-visualizer/`；
2. overlay 在页面里**搭便车**使用汽水自己的 `transportPort`（绝不 `registerTransport`），读 `player`/`queue` 状态；
3. 给汽水的 `AudioContext.createMediaElementSource` 打补丁，旁路挂一个 `AnalyserNode` 取频谱（每 1s 重连一次，因为汽水会 `disconnect()` 源节点）；
4. 可视化页跑在 iframe 里，用 postMessage 收状态、时钟、频段；歌词时钟在 iframe 内按显示帧推进，锚点来自 `<audio>.currentTime`。

细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 环境要求

| 依赖 | 版本 |
| --- | --- |
| Windows | 10 / 11 |
| 汽水音乐 | 3.9.0（`D:\Soda Music\3.9.0`，其他版本需自行改路径） |
| Node.js | 20+（开发用 22） |
| Python | 3.10+（工具脚本） |
| Folia 源码 | `github.com/chthollyphile/folia-major`（构建时必须） |

---

## 安装 / 构建

> 完整步骤（含目录结构、常见坑）见 [docs/INSTALL.md](docs/INSTALL.md)。

大致流程：

```text
folia-viz/                 ← 构建工程
├─ folia/                  ← Folia 源码（clone 下来放在这里）
├─ host/                   ← 本仓库 src/host
├─ vite.config.ts          ← 本仓库 config/vite.config.ts
├─ package.json            ← 本仓库 config/package.json
└─ postcss.config.js       ← 本仓库 config/postcss.config.js
```

```powershell
# 1. 构建宿主页
cd folia-viz
npm install --legacy-peer-deps
npm run build          # 产物在 dist/

# 2. 注入 + 部署 + 重启（本仓库 tools/pipeline.py）
python tools\pipeline.py --stages build,patch,deploy,restart `
  --deploy 'D:\Soda Music\3.9.0\resources' `
  --launcher 'D:\Soda Music\SodaMusicLauncher.exe'
```

首次部署前请确认官方备份存在：
`D:\Soda Music\3.9.0\resources\main.asar.backup-original`
（`pipeline.py` 在备份缺失时会拒绝覆盖。）

---

## 使用

| 操作 | 效果 |
| --- | --- |
| 悬停封面 | 3D 倾斜 |
| 按住封面拖动 | 3D 旋转（不算点击） |
| 单击封面 | ripple + 等 3 秒（可调）内的第二击 |
| 双击封面 | 进入可视化 |
| `Esc` / 顶栏「返回」/ 右键 | 退出可视化 |
| `F7` / `F8` | 上一个 / 下一个样式 |
| `F9` | 调试 HUD |
| `F10` | 18 样式帧率巡测 |

**插件设置**：汽水设置 → 左栏最后一项 `SoDalia`（封面交互开关、第二击等待、卸载 / 重装、项目地址、许可声明）。
**可视化设置**：可视化顶栏「设置」（Folia 原生设置项）。

---

## 卸载

两种方式：

1. **页面内**：汽水设置 → `SoDalia` → 「卸载」（二次确认）。会立刻停止接管，并在下次启动时不再注入；页面同时给出一条恢复命令。
2. **彻底恢复官方原版**：

```powershell
Copy-Item "D:\Soda Music\3.9.0\resources\main.asar.backup-original" `
          "D:\Soda Music\3.9.0\resources\main.asar" -Force
# 然后重启汽水
```

想重新启用：设置页点「重装」，或清掉 `localStorage.sodalia_disabled` 后刷新。

---

## 已知限制

- 只对 **汽水 3.9.0** 的 asar 结构做过验证（`patch_asar.py` 里写死了 `main.html` 的 bundle 标签）。
- 可视化页是**独立构建**，不含 Folia 的完整 App（音乐库、主题对话框等），因此只提供「可视化 + 该有的设置」。
- 群唱样式的气泡排版、某些样式的字形渲染是 Folia 上游行为；本项目只修了会明显破坏观感的部分（见 `docs/ARCHITECTURE.md` 的 patch 列表）。
- Windows 上 Folia 默认关闭的「辉光量化」在本项目里默认开启（治字形缓存抖动），可在设置里关掉对比。

---

## 致谢与许可

- **Folia** — 可视化引擎与全部 18 种样式：[github.com/chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)，作者 **chthollyphile**，**AGPL-3.0**。
- **汽水音乐** — 本项目的宿主应用，本项目不分发其任何二进制或资源。
- SoDalia 自身代码：**AGPL-3.0**（见 [LICENSE](LICENSE)）。

本项目仅用于个人学习与自用；请遵守汽水音乐的用户协议，不要分发修改后的客户端，也不要用于商业用途。如果 Folia 作者或汽水音乐官方认为本项目不妥，请联系删除。
