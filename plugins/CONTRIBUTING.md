# 上架一个插件

应用里「插件 → 插件市场」读的是本目录的 `index.json`，所以"上架"就是往仓库提一个 PR。

## 三步

1. **写插件**：照 [docs/PLUGINS-PROMPT.md](../docs/PLUGINS-PROMPT.md) 的规范产出一个 `.SODAadd`；
2. **放文件**：把 `<id>.SODAadd` 放进本目录；
3. **登记**：在 `index.json` 的 `plugins` 里加一条，然后跑校验：

```powershell
python tools/validate-plugins.py
```

0 error 就可以提 PR（用 `plugin.md` 模板，`.github/PULL_REQUEST_TEMPLATE/plugin.md`）。
CI 会在 PR 上自动跑同一个脚本，红了照着改就行。

## 文件名与字段

```json
{
  "id": "your-plugin",
  "name": "显示名",
  "version": "1.0.0",
  "author": "你的名字",
  "description": "一句话说明，≤30 字",
  "category": "可视化 | 交互 | 性能 | 工具",
  "file": "your-plugin.SODAadd"
}
```

- `id`：kebab-case，2–32 字符，与文件名、插件内部的 `id` 三处一致；
- `name` ≤8 字；`author` ≤16 字；`description` ≤30 字；
- 整份插件 ≤32KB，其中 `code` ≤12KB。

## 会被拒的情况

| 检查 | 说明 |
| --- | --- |
| 网络 | `fetch` / `XMLHttpRequest` / `WebSocket` / `sendBeacon` / 外部 URL / 外部 CDN |
| 存储 | `localStorage` / `sessionStorage` / `indexedDB` / `document.cookie`（请用 `sodalia.storage`） |
| 动态执行 | `eval` / `new Function` / `setTimeout("code")` |
| 体积 | 超过上限 |
| 一致性 | index 与插件文件里的 `id` 不一致、`id` 重复、文件缺失 |
| 分类 | 不在四个合法值里 |

> 插件在用户机器上等价于执行 JS。维护者会逐行看 `code`；如果一段代码你看不懂它做什么，就不要提。

## 更新已上架的插件

1. 改 `<id>.SODAadd`；
2. 把 `index.json` 里那条的 `version` 加一；
3. 再跑校验、提 PR。

应用侧会按版本号显示「更新」按钮；索引有 6 小时缓存，用户点「重新检查」可以立即看到新版本。
