# v1.6 任务规划

> 本文是执行前的计划，按「现象 → 已定位的证据 → 根因假设 → 改法 → 验收」组织。
> 每完成一项就地打勾，并把实测结论写回 [HANDOFF-4.md] 的对应小节。

## 现状

- 工作区已迁到 `F:\VIBE CODING\deepseek-harness\default-workspace`；`SoDalia/` 与 `work/` 完整，
  `_wf/pipeline.py`、`_wf/r4.py`、`patch_asar.py` 里**没有**硬编码的 `C:\...` 路径，迁移后可直接运行。
- 当前部署：`D:\Soda Music\3.9.0\resources\main.asar`（v1.5.0「双月同辉」，52,464,309 字节）。
- 验收方式：按用户要求，**不自行截图验证**，每轮改动后由用户手动验收。

---

## P1 · 每个样式的调参面板必须真正生效

**现象**：18 个样式各自的设置面板能打开、能点，但参数改了画面不变，像"只是展示页"。

**已定位**：`work/folia-viz/host/ModePicker.tsx`

- `L51-60`：`panelProps` 由 `useMemo(...)` 内部 `useVisualizerSettingsStore.getState()` +
  `collectTunings(store)` 构造 —— 这是**一次性快照**，不是订阅；
- `L148`：`settingsEntry.renderSettingsPanel(panelProps)` 把快照交给面板。
- 对比：`VisualizerHost.tsx:122` 用 `useVisualizerTunings()`（订阅式）取 tuning 传给渲染器。

**根因假设**（按优先级验证）

1. 面板把改动写回快照里的 tuning 副本 → 渲染器读的是 store，两边不是同一个对象；
2. `panelProps` 的 memo 依赖不含 store 版本 → 面板拿到旧值，滑块回弹；
3. 面板需要的上下文（tuning provider / settings context）在独立宿主里没挂，setter 静默失效。

**改法**

1. 加一条 HUD 诊断：打印某样式 tuning 的 3 个关键字段，改前/改后各一次；
2. 把 `panelProps` 改成响应式：`useVisualizerTunings()` + `useShallow` 取当前样式；
   setter 统一指向 store 的真实 action（`handleSet<Mode>Tuning`）；
3. 若面板依赖 context，就在宿主里包一层最小 provider（参考 Folia `App.tsx` 的同名 provider）；
4. 抽样验证 6 类样式：canvas（商籁/凝彩）、dom（群唱）、webgl（lumiere）、歌词排版（心象）、
   相机（镜台）、fx（花火）。

**验收**：任意滑杆/开关操作后画面立刻变化；刷新页面后保持（localStorage 持久化）。

---

## P2 · Folia 自带的「跟随音乐」动效不显现

**现象**：样式能做静态画面，但节拍/能量驱动的部分（脉冲、呼吸、频谱响应）看不到。

**已定位**：`work/folia-viz/host/VisualizerHost.tsx`

- `L78-87`：已经建了 `bass/lowMid/mid/vocal/treble/spectrum` 的 MotionValue 并打包传下去；
- `L170-175`：`frame` 消息里逐帧 set。
- 说明**通道是通的**，问题在"有没有被用"或"值是不是 0"。

**根因假设**

1. 与 P1 同根因：动效强度/开关来自 tuning，tuning 没生效 → 动效系数为 0；
2. `power`/`bass` 实际值为 0（父页 `pushFrame` 的频段计算或音频 tap 没通）；
3. 渲染器需要的 `spectrum` 长度与它预期不符（长度为 0 时直接跳过绘制）。

**改法**

1. HUD 增加一行：`power/bass/mid/treble` + spectrum 长度；
2. 对照 Folia 原生 `components/app/playback/bridges/usePlaybackVisualizerBridge.ts` 的信号路径，
   补齐缺失项（如 `beatPulse`）；
3. 用固定测试音（低频强的曲子）验证，排除"这首歌本身没低频"。

**验收**：低频段落画面出现明显节拍响应；暂停后 1 秒内归零。

---

## P3 · 强制全屏下 Mineradio 歌词大概率消失

**现象**：窗口化正常，强制全屏后歌词不出现（引擎是 Mineradio）。

**背景**：`gooda/bridge`（`work/sodalia-skins/mineradio-port/site/sodalia-bridge.js`）用
`body > * { visibility: hidden }` 只保留 `#canvas-container`；Mineradio 自己有
`toggleFullscreen()`（`04-desktop-overlay-fullscreen.js`）与沉浸态两套布局，全屏会换根节点/类名。

**改法**

1. 桥里加 DOM 诊断：全屏前后打印 `innerWidth/Height`、`documentElement.className`、
   歌词容器的 `display/rect`；
2. 把"隐藏外壳"从 `body > *` 改成**精确白名单**（只隐藏已知的外壳 id），避免误伤歌词层；
3. 监听 `fullscreenchange` / `resize`：重设 canvas 尺寸、重算歌词相机基准（`requestStageLyricCameraSnap`）；
4. 若歌词是 WebGL 层，检查全屏后相机 `aspect` 与 `stageLyricViewBasis` 是否需要重算。

**验收**：全屏↔窗口化切换 10 次，歌词 10/10 出现；改窗口尺寸不丢字、不重叠。

---

## P4 · 沉浸式可视化（双引擎通用 + Folia 原生进度条）

**目标**：一键进入沉浸模式 —— 可视化占满屏幕，底部是 **Folia 原生样式的进度条**，
可拖动 seek、播放/暂停、显示时间；两套引擎共用同一套控件。

**Folia 侧可复用组件**（`work/folia-viz/folia/src/`）

| 组件 | 用途 |
| --- | --- |
| `components/ProgressBar.tsx` | 进度条本体 |
| `components/floating-player/PlayerBottomBarPositioner.tsx` | 底部栏定位/布局 |
| `components/app/playback/bridges/usePlaybackTransportController.ts` | 播放控制桥（seek/play/pause） |

**步骤**

1. 依赖扫描：这三个组件依赖哪些 store/context，列出需要注入的桩；
2. 新增 `host/PlayerBar.tsx`：只保留进度条 + 时间 + 播放/暂停，样式套 Folia 原生；
3. 协议扩展：父页 → iframe 增加 `playback` 消息（position/duration/isPlaying），
   iframe → 父页增加 `seek` / `toggle` 消息（`seek` 已有，补 `toggle`）；
4. 父页 `soda-overlay.js`：新增 `immersive` 状态与 `F11` 切换；进入时请求全屏、隐藏 chrome；
   把 seek/play/pause 路由到汽水的 `transport.invoke('player', ...)`；
5. Mineradio 页同款：在 bridge 里把 `PlayerBar` 挂到它的 stage 上（或复用同一个 preact/vanilla 实现）；
6. 键盘：空格播放/暂停、←/→ ±5s、Esc 退出沉浸。

**验收**：两引擎进度条表现一致；拖动 3 次 seek，与汽水实际位置误差 < 300ms；
空格/方向键可用；退出后汽水播放页恢复、无缝。

---

## 顺序、依赖与预估

| 顺序 | 项 | 依赖 | 预估 |
| --- | --- | --- | --- |
| 1 | P1 调参面板 | 无 | 2–3 轮 |
| 2 | P2 跟随音乐动效 | 可能依赖 P1 的修复 | 1–2 轮 |
| 3 | P3 全屏歌词 | 无 | 2 轮 |
| 4 | P4 沉浸式 + 进度条 | 需先做依赖扫描 | 4–6 轮 |

「一轮」= 改代码 → `pipeline.py --stages build,patch,deploy,restart` → 用户手动验收。

## 风险

1. **P1/P2 可能同根因**：先做诊断（HUD 打印 tuning 与频段），再动刀，避免改两遍；
2. **P4 依赖 Folia player store**：进度条组件可能绑定 `usePlayerStore`/队列，需要剥离或注入假 store，
   工作量最大；若依赖过重，退路是"复用 Folia 的视觉 CSS + 自写 100 行控件"；
3. **全屏与汽水冲突**：汽水自己也有全屏/置顶逻辑，沉浸模式必须由 overlay 统一接管，
   并在退出时恢复原窗口状态（含置顶权限）。
