# 插件上架申请

<!-- 提 PR 前请先跑一次本地校验： python tools/validate-plugins.py -->

## 插件

- **id**：`<!-- 例如 lyric-rain -->`
- **名称**：`<!-- 中文显示名，≤8 字 -->`
- **版本**：`<!-- 1.0.0 -->`
- **作者**：`<!-- 你的名字 / GitHub 用户名 -->`
- **分类**：`<!-- 可视化 / 交互 / 性能 / 工具 -->`
- **一句话说明**：`<!-- ≤30 字，写“它做什么” -->`

## 自检清单

- [ ] 插件文件已放进 `plugins/`，文件名是 `<id>.SODAadd`
- [ ] 已在 `plugins/index.json` 的 `plugins` 数组里加了一条记录
- [ ] `python tools/validate-plugins.py` 本地通过（0 error）
- [ ] 代码里没有 `fetch` / `XMLHttpRequest` / `WebSocket` / `eval` / `localStorage` / 外部 URL
- [ ] `frame` 回调里没有创建 DOM / canvas / 正则；没有 `setInterval` 小于 100ms
- [ ] `close` 时停掉 rAF 并隐藏容器；重新 `open` 不会出现两份 UI
- [ ] `song` 为 null、时长为 0、频段全 0 三种情况都不抛错、不显示 NaN
- [ ] 交互元素是 `<button>` 且有 `aria-label`，键盘可操作
- [ ] 颜色 / 圆角 / 字号遵循 [docs/PLUGINS-PROMPT.md](../docs/PLUGINS-PROMPT.md) 第六节
- [ ] 我在汽水音乐里实际装过这个插件，能正常显示与关闭

## 说明

<!-- 这个插件解决什么问题、有什么已知限制。截图可以直接拖进来。 -->

---

- [ ] 我确认这段代码是我自己写的，或我有权以 AGPL-3.0 兼容的方式分发它
- [ ] 我理解插件在用户机器上等价于执行 JS，愿意让维护者逐行审查 `code`
