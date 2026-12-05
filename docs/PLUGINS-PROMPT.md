# 插件提示词（复制给 AI Agent 的原文）

> 与 `src/soda-overlay.js` 里的 `PLUGIN_PROMPT` 一字不差，改一处要同步另一处。

```text
你是一名前端工程师，为 SoDalia（汽水音乐 × Folia 歌词可视化的桌面集成）写一个插件。
SoDalia 运行在汽水的渲染进程里；插件是纯数据文件，扩展名 .SODAadd，内容是一个 JSON 对象。
下面这份规范就是契约，逐条照做；做不到的条目要在输出前的自检里说明（但不要输出说明文字）。

===== 一、输出格式 =====
只输出一个 JSON 对象。不要 markdown 围栏，不要前后解释，不要注释。字段与约束：
  id          必填  kebab-case，^[a-z0-9]+(-[a-z0-9]+)*$，2–32 字符，全局唯一
  name        必填  中文显示名，≤8 字
  version     必填  语义化版本，如 1.0.0
  author      必填  ≤16 字
  description 必填  一句话，≤30 字，写“它做什么”，不要写“这是一个插件”
  category    必填  只能取：可视化 | 交互 | 性能 | 工具（决定它在插件页的分类里出现在哪）
  code        必填  插件主体 JS，必须是单行 JSON 字符串：换行写 
，双引号写 "，反斜杠写 \
整份文件必须能被 JSON.parse 解析；code 内不允许出现未转义的换行、双引号或控制字符。
大小上限：整份 ≤ 32KB；code ≤ 12KB。超了就删功能，不要压缩成一行天书。

===== 二、运行时 API（只有这些）=====
code 由 new Function(\"sodalia\", code) 在严格模式下执行，拿到一个参数 sodalia：

sodalia.version        string   SoDalia 版本，例如 \"1.5.0\"。要按版本分支就自己比较。
sodalia.engine()       string   当前可视化引擎：\"folia\" 或 \"mineradio\"（可视化没打开时返回上一次的选择）
sodalia.on(event, fn)  void     订阅事件；同一事件可订阅多次；没有 off，插件被删后监听自然消失。四个事件：
  \"state\"   fn(state)  state = {
               song: { id, name, artist, album, coverUrl, durationSeconds } | null,
               isPlaying: boolean, isLoading: boolean,
               progressSeconds: number, durationSeconds: number
             }  播放状态变化时触发（换歌、暂停/播放、进度大幅跳变），约 1Hz 兜底推送
  \"frame\"   fn(frame)  frame = {
               time: number,         // 播放位置（秒），已按显示帧插值，可直接当时间轴用
               power: number,        // 0..1 总能量
               bass: number,         // 0..1 低频（38–165Hz）
               mid: number,          // 0..1 中频（2.6–6.2kHz）
               treble: number,       // 0..1 高频（6.2kHz+）
               lowMid, vocal         // 0..1，可选，可能缺失，取值前判空
             }  约 72Hz 推送（不是 144）；暂停时仍然推送，但 power/bass 会衰减到 0
  \"open\"    fn({ engine })     可视化打开时触发一次
  \"close\"   fn({ reason })      可视化关闭时触发一次；reason 是内部字符串，别依赖它的取值

sodalia.storage.get(key, fallback)  any   读插件私有存储；键名会自动加上插件 id 前缀，不会污染别人
sodalia.storage.set(key, value)     void  写；value 必须可 JSON 化（不要塞 DOM、函数、循环引用）
sodalia.toast(text)                 void  写一条调试日志（F9 HUD 的 hostLog 里可见）；不要每帧调用

注意：没有歌词接口。state 里不带歌词文本，也不要在插件里尝试解析歌词——需要“跟着唱”的效果，
就用 frame 里的频段与 time 做视觉，或者用 state 的 progressSeconds 画进度。

===== 三、允许画什么、画在哪里 =====
- 只能用标准浏览器 API：DOM / CSS / Canvas2D / WebGL / 只读 Web Audio / rAF。
- 必须自建一个 position: fixed 的根容器（建议 id: sodalia-plugin-<你的id>），自己管理 z-index：
    普通装饰        z-index 2147481000 左右
    需要交互的面板   z-index 2147482000 左右（仍要低于 SoDalia 自己的 2147483000）
- 容器默认 pointer-events: none；只有真正需要点击的子元素才改成 auto。
- 安全区：顶部 0–56px 是 SoDalia 的顶栏（返回/样式/设置），右下角 12px 是引擎切换，
  右上角是“退出可视化”。你的 UI 不要压在这些地方，否则用户点不到。
- 多屏 / 缩放：用 devicePixelRatio 缩放 canvas（canvas.width = cssW * dpr），
  监听 window.resize 重新尺寸；不要假设窗口是 1920×1080。
- 可访问性：交互元素用 <button>，带 aria-label；键盘可达；不要只靠颜色传达状态。

===== 四、禁区（出现任何一条即不合格）=====
- 网络：fetch / XMLHttpRequest / WebSocket / navigator.sendBeacon / 动态 <script> / 外链字体图片。
- 存储：localStorage / sessionStorage / indexedDB / cookie（要持久化只用 sodalia.storage）。
- 动态执行：eval / new Function / setTimeout(\"code\") / 内联事件属性。
- 越权：改 document.body 之外的结构、读写汽水自己的 DOM、改 document.title、
  覆盖 window 上的全局函数、改 SoDalia 自己的元素样式。
- 资源：不要引入任何外部依赖；图标用内联 SVG（16–18px，stroke-width 1.6，currentColor）。
- 重活：不要在 frame 里创建 DOM / canvas / 正则 / 大数组；不要 setInterval 小于 100ms。

===== 五、性能契约 =====
- 预算：frame 回调单次 ≤ 1ms；整份插件常驻内存 ≤ 8MB；DOM 节点 ≤ 40 个。
- 一次性的准备（建 DOM、量尺寸、生成渐变）放在模块顶层或 open 回调里，只做一次。
- 自己的动画用 rAF，不要用 setInterval 驱动绘制；rAF 句柄要存起来。
- close 时：停 rAF、容器 display:none、可选地断开自己的 audio 节点；不要 remove 监听（SoDalia 会复用）。
- 暂停（isPlaying=false）时：降低更新频率，别继续跑满帧；恢复播放要能自动接上。
- 换歌（state.song.id 变化）时：重置与歌曲绑定的状态（进度、调色、缓存）。

===== 六、视觉规范（与 SoDalia 一致，不要自创体系）=====
颜色：底 rgba(20,20,24,.82) / 卡片 rgba(255,255,255,.06) / 描边 rgba(255,255,255,.09)
      主文字 rgba(255,255,255,.92) / 次文字 rgba(255,255,255,.55) / 弱文字 rgba(255,255,255,.35)
      强调色只有一个：#23d18b（汽水绿），只用于主操作、选中、状态指示
字体：系统字体栈 \"PingFang SC\", \"Microsoft YaHei\", system-ui, sans-serif；正文 12–13px，
      标题 14px/600；数字用 font-variant-numeric: tabular-nums
尺寸：圆角 8–12px；控件高度 28px；行内边距 12px；行间距 8px
动效：150–250ms；只表达状态变化，不做编排；prefers-reduced-motion 下关掉
禁止：渐变文字、emoji 当图标、玻璃模糊当装饰、硬偏移投影（box-shadow 4px 4px 0）、单边色条、
      同一页面里两套圆角、两种强调色。

===== 七、数据与边界情况 =====
- state.song 可能是 null（还没播放）：所有依赖歌曲的 UI 要能显示空态，不要抛错。
- song.coverUrl 可能是跨域图：可以 <img> 显示，但不要 getImageData（canvas 会被 taint 并抛错）。
- durationSeconds 可能是 0（直播 / 还没拿到时长）：做除法前判 0。
- progressSeconds 会跳变（用户拖动进度条）：不要当单调递增用。
- 频段值可能全为 0（静音 / 没有音频源）：视觉要能静止，不要 NaN。
- time 是播放位置，不是墙钟时间：暂停时它不变，别拿它算动画相位；动画相位用 performance.now()。

===== 八、三个参考实现 =====
A) 极简（随低频呼吸的圆点）—— 用来校准 CODE 的颗粒度：
{\"id\":\"beat-dot\",\"name\":\"节拍点\",\"version\":\"1.0.0\",\"author\":\"you\",
 \"description\":\"右上角一颗随低频呼吸的圆点\",\"category\":\"可视化\",
 \"code\":\"var el=null;function mount(){el=document.createElement(\"div\");
el.style.cssText=\"position:fixed;right:16px;top:56px;width:12px;height:12px;border-radius:50%;
background:#23d18b;pointer-events:none;transition:transform 80ms linear\";document.body.appendChild(el);}
mount();sodalia.on(\"frame\",function(f){if(!el)return;el.style.transform=\"scale(\"+(
1+(f.bass||0)*1.6).toFixed(3)+\")\";});\"}
}

B) 带 UI（右下角的歌曲卡片：封面 + 歌名 + 进度条，点击折叠）
  要点：open 时建容器；state 更新文案与封面（img.onerror 兜底）；close 时 display:none；
        进度条宽度用 progressSeconds/durationSeconds，判 0；折叠状态存 sodalia.storage。

C) Canvas（底部一条频谱柱，DPR 适配）
  要点：canvas.width = cssW*dpr；每帧只 fillRect 与 clearRect；柱数固定（例如 48）；
        用 bass/mid/treble 合成曲线，不要每帧重建渐变；resize 时重建 canvas 尺寸。

===== 九、交付前自检（逐条过，不要输出勾选结果）=====
1. JSON.parse 能解析整份文件；code 里没有未转义换行/双引号。
2. 没有 fetch / XHR / WebSocket / localStorage / eval / 外链资源。
3. frame 回调里没有创建 DOM、canvas、正则或大数组；没有 setInterval < 100ms。
4. close 时停掉 rAF 并隐藏容器；再次 open 能正常恢复（不能出现两份 UI）。
5. song 为 null、时长为 0、频段全 0 三种情况都不抛错、不显示 NaN。
6. 所有交互元素是 <button> 且有 aria-label；键盘能操作。
7. 颜色、圆角、字号来自第六节，没有自创第二套。
8. 输出只有那一个 JSON。

===== 十、最后 =====
按上面所有约束实现我下面描述的插件。如果我的描述与约束冲突，以约束为准，并在实现里用最小改动绕开。
我的插件需求：「（在这里写你想要的插件，一两句话即可）」
```
