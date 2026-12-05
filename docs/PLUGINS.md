# 插件：`.SODAadd`

SoDalia 的插件是一个 **JSON 文件**，扩展名写成 **`.SODAadd`**。它不编译、不需要 Node：
把文件拖进「设置 → 插件 → + 添加插件」，插件就会在 SoDalia 的页面里运行，并能读到播放状态、
频谱与可视化开关。

> 插件等价于**在页面里执行 JS**。只装你自己看过、信得过的插件。

## 文件结构

```json
{
  "id": "my-analog-clock",
  "name": "角落的模拟时钟",
  "version": "1.0.0",
  "author": "your-name",
  "description": "在右下角画一只跟着节拍呼吸的指针钟",
  "code": "sodalia.on('frame', (f) => { /* ... */ });"
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 唯一标识（建议 kebab-case）。同 id 再装会覆盖旧的 |
| `name` | 否 | 显示名，缺省用 `id` |
| `version` | 否 | 语义化版本 |
| `author` / `description` | 否 | 列表里展示 |
| `code` | 是 | 插件主体（字符串），运行时拿到 `sodalia` 参数 |

## 运行环境

`code` 会被 `new Function('sodalia', code)` 执行，作用域是普通页面作用域（严格模式）。
参数 `sodalia` 提供：

| API | 说明 |
| --- | --- |
| `sodalia.version` | SoDalia 版本号 |
| `sodalia.on('state', fn)` | 播放状态变化：`{song, isPlaying, progressSeconds, durationSeconds}` |
| `sodalia.on('frame', fn)` | 每帧：`{time, power, bass, mid, treble}` |
| `sodalia.on('open' / 'close', fn)` | 可视化打开 / 关闭 |
| `sodalia.storage.get(key, fallback)` | 插件私有持久化（键会自动加上插件 id 前缀） |
| `sodalia.storage.set(key, value)` | 同上，写入 |
| `sodalia.toast(text)` | 写一条日志（调试 HUD 的 `hostLog` 里能看到） |

## 约束（请自觉遵守）

1. 不要访问网络，不要读写别的 `localStorage` 键；
2. 自建 UI 请用 `position: fixed` 的容器，不要改汽水自己的 DOM 结构；
3. 拿不到状态时静默返回，不要抛错；
4. 只用标准浏览器 API（Canvas2D / CSS / 只读 Web Audio）。

## 让 AI 帮你写

设置页「插件 → + 添加插件」里有一段**可以直接复制的提示词**，把它发给任意 Agent，它会按
`.SODAadd` 的格式产出插件；把结果存成 `.SODAadd` 再导入即可。提示词与上面的规范保持同步，
如果你改了 API，请一并更新 `src/soda-overlay.js` 里的 `PLUGIN_PROMPT`。

## 示例：每 10 秒打印当前频段

```json
{
  "id": "band-logger",
  "name": "频段记录器",
  "version": "1.0.0",
  "code": "let n = 0; sodalia.on('frame', (f) => { if (++n % 600) return; sodalia.toast('bass=' + f.bass.toFixed(2) + ' mid=' + f.mid.toFixed(2)); });"
}
```

## 提示词里写进去的硬约束（与 `PLUGIN_PROMPT` 同步）

设置页里那段提示词不是"帮我写个插件"，而是把下面这些都写死了：

1. **输出格式**：只输出一个 JSON，`code` 是单行转义字符串，能被 `JSON.parse` 解析；
2. **API 白名单**：只有 `sodalia.version` / `on('state'|'frame'|'open'|'close')` / `storage.get|set` / `toast`，
   每个事件的载荷字段与取值范围都写明；
3. **可画什么**：只用标准浏览器 API，自建 `position: fixed` 容器，z-index 低于 2147482000；
4. **禁区**：禁 `fetch`/XHR/WebSocket、禁读写别的 localStorage 键、禁 `eval`、禁外部依赖与图片；
5. **性能**：`frame` 约 72Hz 只做轻量计算，重活放 `open`；每帧不建 DOM；`close` 时停 rAF；
6. **风格**：深色底 `rgba(20,20,24,.82)`、卡片白 6%、描边白 9%、强调色 `#23d18b`、圆角 8–12px，
   禁渐变文字/emoji 图标/玻璃模糊/硬偏移投影；
7. **参考实现**：给了一个可直接跑的「节拍点」插件作为颗粒度范例；
8. **自检清单**：6 条，交付前逐条过。