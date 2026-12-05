# DESIGN

> 设计系统与规则。沿用 [pbakaus/impeccable](https://github.com/pbakaus/impeccable)（Apache-2.0）的
> Operate 模式与 craft floor：这份文件里的数字是**可检查的下限**，不是建议。

## 原则

1. **Operate 要的是"顺手的熟悉感"，不是表达。** 按钮形状、控件词汇、交互位置保持一致；工具应当消失在任务里。
2. **单一 elevation。** 卡片只有 1px 边，不加阴影；需要浮起时才用阴影，不为装饰加倍。
3. **一个强调色只做三件事**：主操作、当前选中、状态指示。
4. **状态齐全。** 每个交互控件都有 default / hover / focus-visible / active / disabled；空态要教人怎么开始。
5. **浏览器自带面也是设计的一部分**：选区、滚动条、焦点环、光标、等宽数字，都用同一套色。

## 颜色（深色，取自使用场景：夜间桌面）

| token | 值 | 用途 |
| --- | --- | --- |
| `--sd-bg` | `#0b0d10` | 页面/输入框底 |
| `--sd-surface` | `#12151a` | 卡片 |
| `--sd-surface-2` | `#171b21` | 控件底（按钮/分段/输入） |
| `--sd-line` | `rgba(255,255,255,.09)` | 分隔线、卡片边 |
| `--sd-line-strong` | `rgba(255,255,255,.16)` | 控件边 |
| `--sd-fg` | `rgba(255,255,255,.94)` | 正文 |
| `--sd-fg-2` | `rgba(255,255,255,.72)` | 次要文字（≈8:1） |
| `--sd-fg-3` | `rgba(255,255,255,.56)` | 提示（≈5.6:1，仍过 4.5:1） |
| `--sd-accent` | `#f7c918` | 强调 / 选中 / 焦点环 |
| `--sd-accent-ink` | `#1a1400` | 强调色上的文字 |

**禁止**：渐变文字、玻璃模糊当装饰、单边色条、零偏移彩色光晕、硬偏移投影（非 neobrutalist 世界观）。

## 字体

- 一套无衬线走天下（`system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei"`）；
  只有代码/提示词区用等宽（`ui-monospace, Consolas`）。
- **固定字号阶**（不做流体 clamp）：`11 / 12 / 13 / 15 / 17 px`，相邻比 ≈1.15。
- 字距：正文 `-0.01em`，展示字 `-0.02em`，**下限 `-0.04em`**。
- 行高：正文 1.55；提示 1.5。

## 间距与尺寸

- 间距阶：`4 / 8 / 12 / 16 / 24`。
- 行高：`44px` 最小可点行。
- 圆角：卡片 `12px`，控件 `8px`，**胶囊只给小控件**（顶栏那几颗）。
- 标题上方留白 > 下方（`16px` vs `4px`）。
- 触达区：28px 的开关带 `::after` 扩到 44×28。

## 动效

- 过渡 150–250ms；只表达状态，不做编排。
- 统一入场：`fade-in-down`，`var(--duration, .8s)`、`var(--distance, 20px)`。
- `prefers-reduced-motion` 下全部关闭。

## 组件词汇

| 组件 | 规则 |
| --- | --- |
| 分段控件（三档） | 28px 高、8px 圆角、选中共 `accent` 描边 + 14% 底 |
| 开关 | 34×20 胶囊，开=accent 底 + accent 滑块 |
| 数字输入 | 72×28，右对齐，等宽数字 |
| 按钮 | 主/危险两型，同形状；危险色 `#ff9b9b` |
| 下拉面板 | `position: fixed`，逃出 `overflow: hidden` 的祖先 |
| 空态 | 教人怎么开始（"点右上角的 + 添加"），不是"暂无数据" |

## 布局

- 设置页：卡片分组，单列，最大宽度随容器；**不做嵌套卡片**（插件安装区是卡片内的分区，靠分隔线）。
- 可视化顶栏：胶囊贴边 12px，高度 30px，左右各一簇，中间留空给画面。

## 附：从汽水渲染层反查到的真实数值（SoDalia 设置页逐值对齐）

| 来源文件 | 数值 |
| --- | --- |
| `renderer/components/Card.vue` | `border-radius: 12px`；`background: rgba(255,255,255,.05)` |
| `renderer/components/SettingMenuItem.vue` | `padding: 15px 16px`；`gap: 12px`；标题 `14px/500 rgba(255,255,255,.85)`；说明 `13px/400 rgba(255,255,255,.5)`；右侧副标 `13px/400 rgba(255,255,255,.35)` |
| `renderer/pages/Setting.vue` | `.menu { gap: 24px }`；`.menu-item { gap: 12px }`；`.menu-item > .title { 13px/500 rgba(255,255,255,.5) }`；`.nav-item { 14px/500 rgba(255,255,255,.5)，hover 白 10% + 8px 圆角，active 白字 + "·" }` |
| `renderer/components/Switch.vue` | `50×30 / r15`；关 `rgb(72,72,74)`、开 `rgb(0,203,100)`；knob `26×26`，`translate(2px)→translate(22px)`，`transition .3s cubic-bezier(.3,1.05,.4,1.05)`，`box-shadow: 2px 2px 4px rgba(0,0,0,.2)` |

SoDalia 设置页的结构也按它来：**分组标题在卡片外**（`.sodalia-group-title` + `.sodalia-card`），组与组间隔 24px，行内不画分隔线。