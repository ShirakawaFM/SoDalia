# plugins —— SoDalia 插件市场

这里的 `index.json` 就是应用里「插件 → 插件市场」的数据源：

```
https://raw.githubusercontent.com/ShirakawaFM/SoDalia/main/plugins/index.json
```

## 加一个插件（提 PR）

1. 把插件文件放进本目录，文件名建议 `<id>.SODAadd`；
2. 在 `index.json` 的 `plugins` 数组里加一条：

```json
{
  "id": "your-plugin",
  "name": "显示名",
  "version": "1.0.0",
  "author": "你的名字",
  "description": "一句话说明",
  "category": "可视化 | 交互 | 性能 | 工具",
  "file": "your-plugin.SODAadd"
}
```

3. 插件格式与 API 见 [docs/PLUGINS.md](../docs/PLUGINS.md) 与 [docs/PLUGINS-PROMPT.md](../docs/PLUGINS-PROMPT.md)。

## 说明

- 应用侧把索引缓存 6 小时，用户可点「重新检查」强制刷新；
- 主源是 `raw.githubusercontent.com`，失败自动改用 `cdn.jsdelivr.net`；
- 插件在 SoDalia 页面内运行，等于执行 JS —— 审核 PR 时请逐行看 `code`。
