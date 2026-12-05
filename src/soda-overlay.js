/*
 * soda-overlay.js
 *
 * Injected into Soda Music's renderer page. It does three things:
 *
 *   1. Adds the hover "lift" and the click "ripple" to every cover, the way Motion.Lab's
 *      `hover-lift` and `ripple-click` effects do.
 *   2. Opens the FOLIA visualizer page in an overlay iframe when a cover is clicked.
 *   3. Pumps Soda's playback state and the tapped audio spectrum into that iframe.
 *
 * IMPORTANT — how we talk to Soda:
 *   The preload script gives the page a single `window.transportPort` backed by ONE
 *   MessageChannel whose port1 is used by the app's own service bus. We must NOT call
 *   `registerTransport` again: a second registration replaces the main process' port for
 *   that worker and would silently break the app's state updates.
 *
 *   Instead we PIGGYBACK on the existing channel. This script runs in <head> before the
 *   app's module bundle, so we wrap `receiveTransport` (to observe every inbound message)
 *   and `sendTransport` (to issue our own requests). We never touch the port itself.
 */

(() => {
  'use strict';

  if (window.__sodaFoliaOverlay) return;
  window.__sodaFoliaOverlay = true;

  const CONFIG = {
    // Two engines, one protocol. 'folia' is the lyric visualizer (18 Folia styles);
    // 'mineradio' is the cinematic stage (camera / particle sea / lyric stage).
    engines: {
      folia: 'soda-folia-visualizer/host/index.html',
      mineradio: 'soda-skins/mineradio-port/site/index.html',
    },
    lift: 10,
    rippleDuration: 0.62,
    rippleSize: 20,
    rippleScale: 9,
    armTimeoutMs: 3000,
    hudIntervalMs: 500,
    armedHintText: '再次点击进入可视化',
    coverSelectors: [      '.album-item .cover',
      '.playlist-item .cover',
      '.discover_mix_item .cover',
      '.album-cell .avatar',
      '.playlist-cell .avatar',
      '.artist-cell .avatar',
      '.cover_container .cover',
      '.entity-grid .image',
      // PlayerBoxAudioFrame.vue renders `.container > .info > .cover` (square, overflow hidden,
      // border-radius 8px, its own scoped box-shadow) with Soda's `<Image class="image">` inside.
      // Mark the wrapper, not the inner image: a transform on the image would be clipped by the
      // wrapper's overflow hidden, and the visible shadow would still be Soda's.
      '.player-box .info .cover',
    ].join(','),
  };

  // ---------------------------------------------------------------------------------------
  // SoDalia: identity + user settings (persisted in the page's localStorage)
  // ---------------------------------------------------------------------------------------

  const SODALIA = {
    name: 'SoDalia',
    version: '1.5.0',
    codename: '双月同辉',
    author: 'SHIRAKAWAFM',
    tagline: '汽水音乐 × Folia 可视化集成',
    repo: 'https://github.com/ShirakawaFM/SoDalia',
    upstream: 'https://github.com/chthollyphile/folia-major',
  };

  const DISABLED_KEY = 'sodalia_disabled';

  function sodaliaDisabled() {
    try {
      return localStorage.getItem(DISABLED_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  const SETTINGS_KEY = 'sodalia_settings';
  const DEFAULT_SETTINGS = {
    tilt: true, // 悬停 3D 倾斜
    press: true, // 按下回弹
    dragRotate: true, // 拖拽旋转
    armMs: 3000, // 首击后等待第二击的时间
    rightClickExit: true, // 右键退出可视化

    // 游戏模式：'auto' 掉帧/内存吃紧时自动接管，'on' 常开，'off' 关闭
    gameMode: 'auto',
    // 剩下的十项
    coverEffects: true, // 封面交互总开关
    ripple: true, // 点击水波
    engine: 'folia', // 默认引擎
    subtitleMode: 'translation', // 底部字幕：仅译文 / 原文+译文
    confirmExit: false, // 退出二次确认
    autoHideChrome: false, // 鼠标闲置自动收起顶栏
    hudDefault: false, // 启动即显示诊断 HUD
    hotkeys: true, // 全局快捷键
    idlePause: false, // 暂停时停掉封面动效
    perfGuard: true, // 掉帧时自动降档（画质 → 0.75x）
  };

  const PLUGIN_KEY = 'sodalia_plugins';
  const PLUGIN_SUFFIX = '.SODAadd';

  function loadSettings() {
    try {
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return Object.assign({}, DEFAULT_SETTINGS, stored && typeof stored === 'object' ? stored : {});
    } catch (error) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function persistSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      /* storage blocked: the session keeps the value */
    }
  }

  let settings = loadSettings();
  const armTimeoutMs = () => Math.min(8000, Math.max(800, Number(settings.armMs) || 3000));

  // ---------------------------------------------------------------------------------------
  // 插件系统（.SODAadd）
  // ---------------------------------------------------------------------------------------
  // 一个插件就是一个 JSON 文件，扩展名 .SODAadd。里面是一段代码，运行时拿到一个很小的 API：
  //   sodalia.version / sodalia.on(event, fn) / sodalia.storage / sodalia.toast(text)
  // 事件：'state'（播放状态变化）、'frame'（每帧频段+时间）、'open'、'close'。
  // 插件**等价于在我们页面里执行代码**，所以设置页里明确写了"只装你自己信得过的插件"。

  const PLUGIN_EVENTS = ['state', 'frame', 'open', 'close'];

  function loadPlugins() {
    try {
      const raw = JSON.parse(localStorage.getItem(PLUGIN_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((entry) => entry && typeof entry.code === 'string') : [];
    } catch (error) {
      return [];
    }
  }

  function savePlugins(plugins) {
    try {
      localStorage.setItem(PLUGIN_KEY, JSON.stringify(plugins));
    } catch (error) {
      /* storage blocked */
    }
  }

  let plugins = loadPlugins();
  const pluginListeners = { state: [], frame: [], open: [], close: [] };

  function runPlugin(plugin) {
    if (!settings.pluginEnabled || settings.pluginEnabled[plugin.id] === false) return;
    try {
      const api = {
        version: SODALIA.version,
        on(event, listener) {
          if (PLUGIN_EVENTS.indexOf(event) >= 0 && typeof listener === 'function') {
            pluginListeners[event].push(listener);
          }
        },
        storage: {
          get(key, fallback) {
            try {
              const raw = localStorage.getItem('sodalia_plugin_' + plugin.id + '_' + key);
              return raw === null ? fallback : JSON.parse(raw);
            } catch (error) {
              return fallback;
            }
          },
          set(key, value) {
            try {
              localStorage.setItem('sodalia_plugin_' + plugin.id + '_' + key, JSON.stringify(value));
            } catch (error) {
              /* 忽略 */
            }
          },
        },
        toast(text) {
          log('plugin', plugin.name, String(text || ''));
        },
      };
      // eslint-disable-next-line no-new-func
      new Function('sodalia', '"use strict";\n' + plugin.code)(api);
      log('plugin loaded', plugin.name);
    } catch (error) {
      log('plugin failed', plugin.name, String(error && error.message));
    }
  }

  function emitPlugin(event, payload) {
    const list = pluginListeners[event];
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](payload);
      } catch (error) {
        /* 单个插件抛错不影响别人 */
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // 游戏模式：把"我们自己的开销"降到接近零
  // ---------------------------------------------------------------------------------------
  const gameMode = { active: false, forced: false, samples: [], lastToggle: 0 };

  function gameModeEnabled() {
    return settings.gameMode === 'on' || (settings.gameMode === 'auto' && gameMode.active);
  }

  function applyGameMode(active) {
    gameMode.active = active;
    document.documentElement.classList.toggle('sodalia-game-mode', active);
    log('game mode', active ? 'on' : 'off');
  }

  /** 每 1.5s 采样一次自己的帧预算：连续掉帧 → 自动进游戏模式；恢复 → 退出。 */
  function watchGameMode() {
    let last = performance.now();
    setInterval(() => {
      if (settings.gameMode !== 'auto') return;
      const now = performance.now();
      const interval = now - last;
      last = now;
      // 页面被节流（后台标签）时不作为依据
      if (interval > 5000) return;
      gameMode.samples.push(interval);
      if (gameMode.samples.length > 8) gameMode.samples.shift();
      const average = gameMode.samples.reduce((sum, value) => sum + value, 0) / gameMode.samples.length;
      if (now - gameMode.lastToggle < 6000) return;
      if (!gameMode.active && gameMode.samples.length >= 6 && average > 60) {
        gameMode.lastToggle = now;
        applyGameMode(true);
      } else if (gameMode.active && average < 45) {
        gameMode.lastToggle = now;
        applyGameMode(false);
      }
    }, 1500);
  }

  // 当前引擎：Folia（歌词可视化）或 Mineradio（电影镜头舞台）。两个页面共用同一套消息协议。
  const ENGINE_KEY = 'sodalia_engine';
  const ENGINE_NAMES = ['folia', 'mineradio'];

  function currentEngine() {
    try {
      // Mineradio 还在移植中：把测试期间记住的引擎清一次，保证默认落在可用的 Folia 上。
      if (localStorage.getItem('sodalia_engine_reset_v1') !== '1') {
        localStorage.setItem('sodalia_engine_reset_v1', '1');
        localStorage.setItem(ENGINE_KEY, 'folia');
      }
      const stored = localStorage.getItem(ENGINE_KEY);
      if (ENGINE_NAMES.indexOf(stored) >= 0) return stored;
      return ENGINE_NAMES.indexOf(settings.engine) >= 0 ? settings.engine : 'folia';
    } catch (error) {
      return 'folia';
    }
  }

  function storeEngine(name) {
    try {
      localStorage.setItem(ENGINE_KEY, name);
    } catch (error) {
      /* storage blocked: the session keeps the value */
    }
  }

  function engineLabel(name) {
    return name === 'mineradio' ? '引擎 · Mineradio' : '引擎 · Folia';
  }

  const log = (...args) => console.log('[soda-folia]', ...args);

  // Observable facts for the debug HUD. Everything here is "last observed", never guessed.
  const diag = {
    createdAt: null, // performance.now() when the iframe element was created
    openedAt: null, // performance.now() of the most recent VisualizerOverlay.open()
    loadFired: false,
    loadCount: 0,
    loadMs: null, // createdAt -> first `load`
    loadError: false,
    readyReceived: false, // {type:'ready'} received from the visualizer
    readyCount: 0,
    readyMs: null, // latest openedAt -> ready
    iframeHref: null, // contentWindow.location.href when same-origin readable
    transport: { status: '-', ms: null }, // last sharedState.get('player')
    onUpdateCount: 0, // sharedState.onUpdate('player') callback invocations
    lyricContentChars: null, // length of the state's lyric payload, for the HUD
    lyricTranslationChars: null,
    lyricSample: null, // first characters of the payload, to identify its format
    hostLog: [], // short notes posted by the visualizer host (mount, lyric parse, active line)
    gpu: null, // WebGL renderer string reported by the frame (SwiftShader here = software raster)
    perf: null, // last {fps, mode, width, height, dpr} report from the frame
    perfByMode: {}, // mode -> {min, max, sum, n}: every 1s frame-rate sample, per style
    modeList: [], // registry order, reported by the frame
    bench: null, // F10 sweep progress: {running, index, count}
    pushed: 0, // frame messages posted to the frame, total
    sweeps: 0, // cover sweeps run, total
    sweepMs: 0, // time spent in cover sweeps, total
    rate: null, // last 1s rates: {push, sweep, sweepMs}
    // Audio / state stability (all per-second in diag.rate2): a clean frame rate can still look
    // like a twitching subtitle if the levels or the play flag jump between frames.
    powerMin: null,
    powerMax: null,
    powerJumps: 0, // |power - previous power| > 0.35 this second
    tapSwitches: 0, // cumulative: the loudest tap changed
    playFlips: 0, // isPlaying toggled this second
    rate2: null,
    clockSource: null, // 'media' | 'state' | 'paused'
    clockErrorMs: undefined, // our clock minus the media element's position
    glowQuantized: false,
  };

  // ---------------------------------------------------------------------------------------
  // Styles (Motion.Lab hover-lift + click-ripple, applied to Soda's covers)
  // ---------------------------------------------------------------------------------------

  const STYLE_ID = 'soda-folia-styles';

  function installStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
/* Every hover-relevant declaration carries !important, and the [data-soda-folia-cover] attribute
   lifts specificity to (0,2,0) base / (0,3,0) for :hover and :active. That beats Soda's scoped
   rules such as PlayerBoxAudioFrame's .info .cover[data-v-xxx] (0,3,0, own box-shadow), which
   used to win the non-important race. position is NOT forced here: markCover() only sets it inline
   when Soda leaves the box static. */
/* Hover is the .tilt-s pattern (user-specified): transform-style: preserve-3d and a plain
   0.15s transform transition. The rotation itself is written from pointermove (tiltCover),
   so :hover carries no static transform of its own — the pointer-following tilt is the only
   motion. markCover() also repeats both declarations inline so no scoped rule can take them. */
.soda-folia-cover[data-soda-folia-cover="1"] {
  overflow: hidden;
  /* .tilt: the 3D contract the cover follows (transform-style + a 0.2s transform transition). */
  transform-style: preserve-3d;
  transition: transform 0.2s;
  /* .drag-rotate: grab / grabbing, no text selection while dragging. */
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  box-shadow: 0 6px 0 rgba(0, 0, 0, 0.28);
}
.soda-folia-cover[data-soda-folia-cover="1"]:active {
  cursor: grabbing;
}
/* .press: the cover goes down like a physical key (the shadow shortens by the same amount the
   cover sinks). The --scale knob is honoured exactly like the pattern's --scale. */
.soda-folia-cover[data-soda-folia-cover="1"].is-press {
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.32);
}
/* will-change only while the cover is actually tilting: a permanent promotion on every marked
   cover (a grid page has dozens) costs a compositor layer each and slows the whole page down,
   overlay open or not. */
.soda-folia-cover[data-soda-folia-cover="1"].is-tilting {
  will-change: transform;
  z-index: 6;
}
.soda-folia-cover[data-soda-folia-cover="1"].is-armed {
  outline: 2px solid rgba(255, 255, 255, 0.85) !important;
  outline-offset: 2px !important;
}
.soda-folia-armed-hint {
  position: absolute !important;
  right: 6px !important;
  bottom: 6px !important;
  z-index: 6 !important;
  padding: 3px 8px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  font: 12px/1.4 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  white-space: nowrap;
  pointer-events: none !important;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.22);
}
.soda-folia-ripple {
  position: absolute;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.42);
  pointer-events: none !important;
  transform: translate(-50%, -50%) scale(0);
  animation: soda-folia-ripple-anim ${CONFIG.rippleDuration}s cubic-bezier(0.22, 1, 0.36, 1) forwards;
  z-index: 3;
}
@keyframes soda-folia-ripple-anim {
  to { transform: translate(-50%, -50%) scale(${CONFIG.rippleScale}); opacity: 0; }
}
/* Soda's own .topbar / .logo-container are -webkit-app-region: drag (its custom title bar).
   A drag region is resolved by the browser before the DOM hit test, so while the overlay is open
   every click in that strip — the visualizer's back button, the mode picker and the close button
   all sit at top:12..50 — was swallowed as a window drag instead of reaching the iframe.
   Declaring no-drag on the full-window overlay (which paints above the topbar) wins it back.
   ONLY while open: the element covers the whole window even when hidden, and app-region ignores
   pointer-events, so a permanent no-drag made Soda's own title bar undraggable everywhere.
   (Careful: no backticks in here, it is inside a template literal.) */
.soda-folia-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  background: #000;
  opacity: 0;
  pointer-events: none;
  transition: opacity 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
.soda-folia-overlay.is-open {
  opacity: 1;
  pointer-events: auto;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}
.soda-folia-overlay iframe {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
  background: #000;
}
.soda-folia-close {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 2;
  padding: 6px 12px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font: 13px/1.3 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 160ms ease;
}
@keyframes sodaFadeInDownOverlay {
  from { opacity: 0; transform: translateY(calc(var(--distance, 20px) * -1)); }
  to   { opacity: 1; transform: translateY(0); }
}
.soda-folia-close,
.soda-folia-engine {
  animation: sodaFadeInDownOverlay var(--duration, .8s) ease-out both;
}
.soda-folia-close:hover {
  opacity: 1;
}
/* 引擎切换：Folia（歌词可视化）↔ Mineradio（电影镜头舞台）。
   它挂在父页而不是 iframe —— 换引擎就是换 iframe 的 src。 */
.soda-folia-engine {
  position: absolute;
  bottom: 12px;
  right: 12px;
  z-index: 2;
  padding: 6px 12px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font: 13px/1.3 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer;
  opacity: 0.62;
  transition: opacity 160ms ease, border-color 160ms ease;
}
.soda-folia-engine:hover {
  opacity: 1;
  border-color: rgba(247, 201, 24, 0.6);
}
.soda-folia-hud {
  position: fixed;
  left: 12px;
  bottom: 12px;
  z-index: 2147483001;
  width: 520px;
  max-height: 88vh;
  overflow: hidden;
  box-sizing: border-box;
  margin: 0;
  padding: 10px 14px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  font: 16px/1.7 Consolas, "Courier New", Menlo, monospace;
  white-space: pre-wrap;
  word-break: break-all;
  pointer-events: none;
  user-select: none;
}
/* --- SoDalia: the plugin's page inside Soda's settings route -------------------------------
   Deep near-black cards, one warm accent, thin rules — the same language Folia's own site uses.
   Nothing here copies Folia's assets; this is our own page about our own integration. */
.sodalia-page {
  margin: 4px 0 18px;
  font-size: 13px;
  line-height: 1.6;
  color: rgba(255, 255, 255, 0.86);
}
.sodalia-hero {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 14px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  background: linear-gradient(140deg, rgba(247, 201, 24, 0.16), rgba(247, 201, 24, 0) 62%), rgba(14, 14, 18, 0.9);
}
/* 磁吸文字：每个字符一个 span，位移走 0.2s 的同一套缓动（.mag-text span 契约）。 */
.mag-text {
  display: inline-block;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.06em;
  color: #fff;
  user-select: none;
  cursor: default;
}
.mag-text span {
  display: inline-block;
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  will-change: transform;
}
.mag-text span.is-space {
  width: 0.42em;
}
.sodalia-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
  flex: 0 0 auto;
}
.sodalia-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.9);
  font-size: 12px;
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}
.sodalia-btn:hover {
  background: rgba(255, 255, 255, 0.13);
}
.sodalia-btn.is-danger {
  border-color: rgba(255, 92, 92, 0.45);
  color: #ff8f8f;
}
.sodalia-btn.is-danger:hover {
  background: rgba(255, 92, 92, 0.16);
}
.sodalia-btn.is-confirm {
  border-color: rgba(255, 92, 92, 0.8);
  background: rgba(255, 92, 92, 0.24);
  color: #fff;
}
.sodalia-status {
  padding: 9px 0 11px;
  font-size: 12px;
  line-height: 1.6;
  color: rgba(247, 201, 24, 0.9);
}
.sodalia-status code {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font-size: 11px;
}
.sodalia-badge {
  width: 42px;
  height: 42px;
  flex: 0 0 42px;
  border-radius: 12px;
  background: linear-gradient(135deg, #f7c918, #c79b00);
  color: #1a1400;
  font-weight: 800;
  font-size: 15px;
  letter-spacing: 0.5px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.sodalia-name {
  font-size: 15px;
  font-weight: 700;
  color: #fff;
}
.sodalia-meta {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.48);
}
.sodalia-card {
  margin-bottom: 12px;
  padding: 2px 14px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.025);
}
.sodalia-card-title {
  padding: 10px 0 2px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: rgba(247, 201, 24, 0.85);
}
.sodalia-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.sodalia-card-title + .sodalia-row {
  border-top: none;
}
.sodalia-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.sodalia-row-label {
  color: rgba(255, 255, 255, 0.9);
}
.sodalia-row-hint {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.42);
}
.sodalia-check {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  accent-color: #f7c918;
  cursor: pointer;
}
.sodalia-input {
  width: 76px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  color: #fff;
  font-size: 12px;
  text-align: right;
}
.sodalia-keys {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sodalia-key {
  padding: 2px 7px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  font-size: 11px;
  font-family: Consolas, "Courier New", monospace;
  color: rgba(255, 255, 255, 0.8);
}
.sodalia-link {
  color: #f7c918;
  text-decoration: none;
  border-bottom: 1px solid rgba(247, 201, 24, 0.35);
}
.sodalia-link:hover {
  border-bottom-color: #f7c918;
}
.sodalia-plugin-list {
  display: flex;
  flex-direction: column;
}

.sodalia-plugin-add {
  padding: 10px 0 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.sodalia-prompt {
  width: 100%;
  height: 190px;
  margin: 6px 0 8px;
  padding: 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.55);
  color: rgba(255, 255, 255, 0.82);
  font: 12px/1.6 Consolas, "Courier New", monospace;
  resize: vertical;
}

.sodalia-file {
  margin: 6px 0;
  color: rgba(255, 255, 255, 0.7);
  font-size: 12px;
}

.sodalia-file::file-selector-button {
  margin-right: 8px;
  padding: 5px 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

/* --- SoDalia design pass v1.5（按 pbakaus/impeccable 的 Operate 模式与 craft floor 重做） ------
   要点：
   · 固定字号阶 11/12/13/15/17（不用 clamp，产品界面不流体排版），字距 -0.01em ~ -0.02em
   · 对比度：正文 / 次要文字在 #12151a 上都 ≥ 4.5:1；提示文字不再用 0.42 的灰色
   · 单一 elevation：卡片只有 1px 边，不加阴影（"border 或 shadow，二选一"）
   · 圆角：卡片 12px，控件 8px，胶囊只给小控件
   · 每个可交互控件都有 hover / focus-visible / active / disabled
   · 浏览器自带面（选区、滚动条、焦点环）也用同一套色
   · 无嵌套卡片：插件安装区是卡片内的分区（分隔线），不再是卡片里的卡片
   · 无玻璃/模糊装饰、无渐变文字、无单边色条
------------------------------------------------------------------------------------------ */

.sodalia-page {
  --sd-bg: #0b0d10;
  --sd-surface: #12151a;
  --sd-surface-2: #171b21;
  --sd-line: rgba(255, 255, 255, 0.09);
  --sd-line-strong: rgba(255, 255, 255, 0.16);
  --sd-fg: rgba(255, 255, 255, 0.94);
  --sd-fg-2: rgba(255, 255, 255, 0.72);
  --sd-fg-3: rgba(255, 255, 255, 0.56);
  --sd-accent: #f7c918;
  --sd-accent-ink: #1a1400;
  --sd-radius-card: 12px;
  --sd-radius-control: 8px;
  --sd-row-h: 44px;
  --sd-1: 4px;
  --sd-2: 8px;
  --sd-3: 12px;
  --sd-4: 16px;
  --sd-5: 24px;

  margin: 0 0 var(--sd-5);
  font: 13px/1.55 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 13px;
  color: var(--sd-fg);
  letter-spacing: -0.01em;
}

/* 顶部标识：一条安静的标题行，不是渐变横幅 */
.sodalia-hero {
  display: flex;
  align-items: center;
  gap: var(--sd-3);
  padding: var(--sd-3) 0 var(--sd-4);
  margin: 0;
  border: 0;
  border-bottom: 1px solid var(--sd-line);
  border-radius: 0;
  background: none;
}

.sodalia-badge {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border-radius: var(--sd-radius-control);
  background: var(--sd-accent);
  color: var(--sd-accent-ink);
  font: 700 12px/1 system-ui, sans-serif;
  letter-spacing: 0.04em;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mag-text {
  font: 700 15px/1.2 system-ui, sans-serif;
  font-size: 15px;
  letter-spacing: 0.04em;
  color: var(--sd-fg);
}

.sodalia-actions {
  margin-left: auto;
  display: flex;
  gap: var(--sd-2);
}

/* 分组：标题在上、内容在下，标题上方留白多于下方 */
.sodalia-card {
  margin: 0;
  padding: 0 var(--sd-4);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius-card);
  background: var(--sd-surface);
}

.sodalia-card + .sodalia-card {
  margin-top: var(--sd-4);
}

.sodalia-card-title {
  padding: var(--sd-4) 0 var(--sd-1);
  font: 600 12px/1.4 system-ui, sans-serif;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: var(--sd-fg-2);
  text-transform: none;
}

.sodalia-card-title + .sodalia-row,
.sodalia-card-title + .sodalia-plugin-list,
.sodalia-card-title + .sodalia-row-hint {
  border-top: 0;
}

.sodalia-row {
  min-height: var(--sd-row-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sd-4);
  padding: var(--sd-2) 0;
  border: 0;
  border-top: 1px solid var(--sd-line);
}

.sodalia-card-title + .sodalia-row {
  border-top: 0;
}

.sodalia-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.sodalia-row-label {
  color: var(--sd-fg);
  font-size: 13px;
}

.sodalia-row-hint {
  color: var(--sd-fg-3);
  font-size: 12px;
  line-height: 1.5;
}

.sodalia-card > .sodalia-row-hint {
  padding: var(--sd-3) 0;
  border-top: 1px solid var(--sd-line);
}

/* 分段控件：选中态用强调色描边 + 弱底，不用渐变 */
.soda-folia-chip-row {
  display: inline-flex;
  gap: var(--sd-1);
  flex-wrap: wrap;
  justify-content: flex-end;
}

.soda-folia-quality-option {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--sd-line-strong);
  border-radius: var(--sd-radius-control);
  background: var(--sd-surface-2);
  color: var(--sd-fg-2);
  font: 500 12px/1 system-ui, sans-serif;
  font-size: 12px;
  cursor: pointer;
  transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
}

.soda-folia-quality-option:hover {
  color: var(--sd-fg);
  border-color: rgba(255, 255, 255, 0.28);
}

.soda-folia-quality-option:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 1px;
}

.soda-folia-quality-option.is-active {
  border-color: var(--sd-accent);
  background: rgba(247, 201, 24, 0.14);
  color: #fff;
}

.soda-folia-quality-option:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 开关：28×16，命中区 44×28 */
.soda-folia-switch {
  position: relative;
  width: 34px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--sd-line-strong);
  border-radius: 999px;
  background: var(--sd-surface-2);
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease;
}

.soda-folia-switch::after {
  content: "";
  position: absolute;
  inset: -12px -6px;
}

.soda-folia-switch.is-on {
  border-color: var(--sd-accent);
  background: rgba(247, 201, 24, 0.28);
}

.soda-folia-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--sd-fg-2);
  transition: transform 160ms ease, background 160ms ease;
}

.soda-folia-switch.is-on .soda-folia-switch-knob {
  transform: translateX(14px);
  background: var(--sd-accent);
}

.soda-folia-switch:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 2px;
}

.sodalia-input {
  width: 72px;
  height: 28px;
  padding: 0 var(--sd-2);
  border: 1px solid var(--sd-line-strong);
  border-radius: var(--sd-radius-control);
  background: var(--sd-surface-2);
  color: var(--sd-fg);
  font: 500 12px/1 system-ui, sans-serif;
  font-size: 12px;
  text-align: right;
}

.sodalia-input:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 1px;
}

.sodalia-check {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  accent-color: var(--sd-accent);
  cursor: pointer;
}

.sodalia-check:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 2px;
}

/* 按钮：主/危险两种，形状一致，状态齐全 */
.sodalia-btn {
  min-height: 28px;
  padding: 0 var(--sd-3);
  border: 1px solid var(--sd-line-strong);
  border-radius: var(--sd-radius-control);
  background: var(--sd-surface-2);
  color: var(--sd-fg);
  font: 500 12px/1 system-ui, sans-serif;
  font-size: 12px;
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease, color 160ms ease;
}

.sodalia-btn:hover {
  background: #1e232b;
  border-color: rgba(255, 255, 255, 0.28);
}

.sodalia-btn:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 1px;
}

.sodalia-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sodalia-btn.is-danger {
  border-color: rgba(255, 116, 116, 0.42);
  color: #ff9b9b;
}

.sodalia-btn.is-danger:hover {
  background: rgba(255, 116, 116, 0.14);
  border-color: rgba(255, 116, 116, 0.6);
}

.sodalia-btn.is-confirm {
  border-color: #ff7474;
  background: rgba(255, 116, 116, 0.22);
  color: #fff;
}

/* 插件区：卡片内的分区，不是卡片里的卡片 */
.sodalia-plugin-list {
  display: flex;
  flex-direction: column;
}

.sodalia-plugin-add {
  padding: var(--sd-3) 0 var(--sd-4);
  border: 0;
  border-top: 1px solid var(--sd-line);
  border-radius: 0;
  background: none;
}

.sodalia-prompt {
  width: 100%;
  height: 168px;
  margin: var(--sd-2) 0 var(--sd-2);
  padding: var(--sd-3);
  border: 1px solid var(--sd-line-strong);
  border-radius: var(--sd-radius-control);
  background: var(--sd-bg);
  color: var(--sd-fg-2);
  font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace;
  font-size: 12px;
  resize: vertical;
}

.sodalia-prompt:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 1px;
}

.sodalia-file {
  margin: var(--sd-1) 0;
  color: var(--sd-fg-2);
  font-size: 12px;
}

.sodalia-file::file-selector-button {
  margin-right: var(--sd-2);
  min-height: 28px;
  padding: 0 var(--sd-3);
  border: 1px solid var(--sd-line-strong);
  border-radius: var(--sd-radius-control);
  background: var(--sd-surface-2);
  color: var(--sd-fg);
  font: 500 12px/1 system-ui, sans-serif;
  font-size: 12px;
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease;
}

.sodalia-file::file-selector-button:hover {
  background: #1e232b;
  border-color: rgba(255, 255, 255, 0.28);
}

.sodalia-status {
  padding: var(--sd-2) 0 var(--sd-3);
  color: var(--sd-fg-2);
  font-size: 12px;
  line-height: 1.6;
}

.sodalia-status code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sd-surface-2);
  color: var(--sd-fg);
  font: 12px ui-monospace, Consolas, monospace;
}

.sodalia-legal {
  padding: var(--sd-3) 0 var(--sd-4);
  color: var(--sd-fg-3);
  font-size: 12px;
  line-height: 1.7;
  border-top: 1px solid var(--sd-line);
}

.sodalia-link {
  color: var(--sd-accent);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
  text-decoration-color: rgba(247, 201, 24, 0.45);
}

.sodalia-link:hover {
  text-decoration-color: var(--sd-accent);
}

.sodalia-link:focus-visible {
  outline: 2px solid var(--sd-accent);
  outline-offset: 2px;
}

/* 浏览器自带面：选区、滚动条、光标都用同一套色 */
.sodalia-page ::selection,
.sodalia-prompt::selection {
  background: rgba(247, 201, 24, 0.28);
  color: #fff;
}

.sodalia-page ::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.sodalia-page ::-webkit-scrollbar-thumb {
  border: 3px solid transparent;
  border-radius: 999px;
  background-clip: content-box;
  background-color: rgba(255, 255, 255, 0.22);
}

.sodalia-page ::-webkit-scrollbar-thumb:hover {
  background-color: rgba(255, 255, 255, 0.34);
}

.sodalia-prompt {
  caret-color: var(--sd-accent);
}

/* 顶栏胶囊：统一 30px 高、同一套字与状态（父页与宿主页共用这套语言） */
.soda-folia-engine,
.soda-folia-close {
  height: 30px;
  padding: 0 var(--sd-3);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(11, 13, 16, 0.82);
  color: rgba(255, 255, 255, 0.92);
  font: 500 12px/1 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 12px;
  letter-spacing: -0.01em;
  cursor: pointer;
  opacity: 1;
  transition: border-color 160ms ease, background 160ms ease, color 160ms ease;
}

.soda-folia-overlay.is-immersive .soda-folia-close {
  opacity: 0;
  pointer-events: none;
  transition: opacity 200ms ease;
}

.soda-folia-immersive {
  position: absolute;
  top: 12px;
  right: 196px;
  z-index: 3;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(20, 20, 24, 0.78);
  color: rgba(255, 255, 255, 0.86);
  font: 500 12px/1 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease, opacity 160ms ease;
}

.soda-folia-immersive:hover {
  background: rgba(32, 32, 38, 0.92);
  color: #fff;
}

.soda-folia-immersive:focus-visible {
  outline: 2px solid #23d18b;
  outline-offset: 2px;
}

.soda-folia-engine:hover,
.soda-folia-close:hover {
  border-color: rgba(247, 201, 24, 0.55);
  background: rgba(11, 13, 16, 0.94);
  color: #fff;
}

.soda-folia-engine:focus-visible,
.soda-folia-close:focus-visible {
  outline: 2px solid #f7c918;
  outline-offset: 2px;
}


/* --- SoDalia · Soda 原生外观 ---------------------------------------------------------------
   对齐汽水自己的设置页：近黑底、#1a1a1e 卡片、10px 圆角、无边框、行内细分隔线、
   iOS 风格绿色开关（#23d18b）、13px 正文 / 12px 灰色副标题、分段控件用 6% 白底。
   这一层覆盖前面的 impeccable 值：用户要的是"看起来像汽水自己的设置"。
-------------------------------------------------------------------------------------------- */

.sodalia-page {
  --sd-bg: #101014;
  --sd-card: #1a1a1e;
  --sd-card-2: #202026;
  --sd-line: rgba(255, 255, 255, 0.06);
  --sd-fg: rgba(255, 255, 255, 0.92);
  --sd-fg-2: rgba(255, 255, 255, 0.64);
  --sd-fg-3: rgba(255, 255, 255, 0.42);
  --sd-green: #23d18b;
  --sd-green-ink: #04140c;
  --sd-radius-card: 10px;
  --sd-radius-control: 7px;

  margin: 0 0 24px;
  font: 13px/1.5 "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  color: var(--sd-fg);
  letter-spacing: 0;
}

/* 顶部：像汽水的"关于汽水"标题区，不放渐变、不放胶囊 */
.sodalia-hero {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0 12px;
  border: 0;
  border-bottom: 1px solid var(--sd-line);
  background: none;
}

.sodalia-badge {
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  border-radius: 8px;
  background: var(--sd-card);
  color: var(--sd-green);
  font: 700 11px/1 "PingFang SC", system-ui, sans-serif;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mag-text {
  font: 600 14px/1.3 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  letter-spacing: 0.02em;
  color: var(--sd-fg);
}

.sodalia-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
}

/* 卡片：汽水那种一整块，无边框，圆角 10 */
.sodalia-card {
  margin: 0;
  padding: 0 16px;
  border: 0;
  border-radius: var(--sd-radius-card);
  background: var(--sd-card);
}

.sodalia-card + .sodalia-card {
  margin-top: 12px;
}

/* 卡片内的分组标题：小、灰、安静 */
.sodalia-card-title {
  padding: 16px 0 4px;
  font: 600 12px/1.4 "PingFang SC", system-ui, sans-serif;
  letter-spacing: 0;
  color: var(--sd-fg-2);
}

/* 行：汽水的 48px 行高、16px 内边距、细分隔线；首行无分隔线 */
.sodalia-row {
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border: 0;
  border-top: 1px solid var(--sd-line);
}

.sodalia-card-title + .sodalia-row,
.sodalia-card-title + .sodalia-plugin-list,
.sodalia-row:first-child {
  border-top: 0;
}

.sodalia-row-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.sodalia-row-label {
  color: var(--sd-fg);
  font-size: 13px;
  line-height: 1.4;
}

.sodalia-row-hint {
  color: var(--sd-fg-3);
  font-size: 12px;
  line-height: 1.45;
}

.sodalia-card > .sodalia-row-hint {
  padding: 12px 0;
  border-top: 1px solid var(--sd-line);
}

/* 开关：汽水的绿色 iOS 开关（开=绿底白钮） */
.soda-folia-switch {
  position: relative;
  width: 44px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: #2c2c31;
  cursor: pointer;
  transition: background 180ms ease;
}

.soda-folia-switch.is-on {
  background: var(--sd-green);
}

.soda-folia-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.soda-folia-switch.is-on .soda-folia-switch-knob {
  transform: translateX(18px);
}

.soda-folia-switch:focus-visible {
  outline: 2px solid var(--sd-green);
  outline-offset: 2px;
}

.soda-folia-switch:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 分段控件：汽水那种灰底小胶囊，选中是白 12% + 白字 */
.soda-folia-chip-row {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  flex-wrap: wrap;
  justify-content: flex-end;
}

.soda-folia-quality-option {
  min-height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--sd-fg-2);
  font: 500 12px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease;
}

.soda-folia-quality-option:hover {
  color: var(--sd-fg);
  background: rgba(255, 255, 255, 0.06);
}

.soda-folia-quality-option.is-active {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}

.soda-folia-quality-option:focus-visible {
  outline: 2px solid var(--sd-green);
  outline-offset: 1px;
}

.soda-folia-quality-option:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 数字输入：汽水那种深色输入格 */
.sodalia-input {
  width: 64px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius-control);
  background: var(--sd-card-2);
  color: var(--sd-fg);
  font: 500 12px/1 "PingFang SC", system-ui, sans-serif;
  text-align: right;
}

.sodalia-input:focus-visible {
  outline: 2px solid var(--sd-green);
  outline-offset: 1px;
}

.sodalia-check {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  accent-color: var(--sd-green);
  cursor: pointer;
}

/* 文字按钮：汽水的链接式按钮（绿色） */
.sodalia-btn {
  min-height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--sd-radius-control);
  background: transparent;
  color: var(--sd-green);
  font: 500 12px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease;
}

.sodalia-btn:hover {
  background: rgba(35, 209, 139, 0.1);
}

.sodalia-btn:focus-visible {
  outline: 2px solid var(--sd-green);
  outline-offset: 1px;
}

.sodalia-btn:disabled {
  color: var(--sd-fg-3);
  cursor: not-allowed;
  background: none;
}

.sodalia-btn.is-danger {
  color: #ff6b6b;
}

.sodalia-btn.is-danger:hover {
  background: rgba(255, 107, 107, 0.1);
}

.sodalia-btn.is-confirm {
  background: rgba(255, 107, 107, 0.16);
  color: #ff8f8f;
}

/* 插件区：仍是卡片内的分区，只是更克制 */
.sodalia-plugin-add {
  padding: 12px 0 16px;
  border: 0;
  border-top: 1px solid var(--sd-line);
  background: none;
}

.sodalia-prompt {
  width: 100%;
  height: 160px;
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius-control);
  background: var(--sd-bg);
  color: var(--sd-fg-2);
  font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace;
  resize: vertical;
}

.sodalia-prompt:focus-visible {
  outline: 2px solid var(--sd-green);
  outline-offset: 1px;
}

.sodalia-file {
  margin: 4px 0;
  color: var(--sd-fg-2);
  font-size: 12px;
}

.sodalia-file::file-selector-button {
  margin-right: 8px;
  min-height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--sd-radius-control);
  background: var(--sd-card-2);
  color: var(--sd-fg);
  font: 500 12px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
}

.sodalia-file::file-selector-button:hover {
  background: #26262c;
}

.sodalia-status {
  padding: 8px 0 12px;
  color: var(--sd-fg-2);
  font-size: 12px;
  line-height: 1.6;
}

.sodalia-status code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sd-card-2);
  color: var(--sd-fg);
  font: 12px ui-monospace, Consolas, monospace;
}

.sodalia-legal {
  padding: 12px 0 16px;
  color: var(--sd-fg-3);
  font-size: 12px;
  line-height: 1.7;
  border-top: 1px solid var(--sd-line);
}

.sodalia-link {
  color: var(--sd-green);
  text-decoration: none;
}

.sodalia-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* 浏览器自带面沿用汽水的深灰 */
.sodalia-page ::selection {
  background: rgba(35, 209, 139, 0.28);
  color: #fff;
}

.sodalia-page ::-webkit-scrollbar {
  width: 8px;
}

.sodalia-page ::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
}

/* 顶栏胶囊：汽水的深色圆角块（8px），不是白描边胶囊 */
.soda-folia-engine,
.soda-folia-close {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(20, 20, 24, 0.78);
  color: rgba(255, 255, 255, 0.86);
  font: 500 12px/1 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease;
}

.soda-folia-overlay.is-immersive .soda-folia-close {
  opacity: 0;
  pointer-events: none;
  transition: opacity 200ms ease;
}

.soda-folia-immersive {
  position: absolute;
  top: 12px;
  right: 196px;
  z-index: 3;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(20, 20, 24, 0.78);
  color: rgba(255, 255, 255, 0.86);
  font: 500 12px/1 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease, opacity 160ms ease;
}

.soda-folia-immersive:hover {
  background: rgba(32, 32, 38, 0.92);
  color: #fff;
}

.soda-folia-immersive:focus-visible {
  outline: 2px solid #23d18b;
  outline-offset: 2px;
}

.soda-folia-engine:hover,
.soda-folia-close:hover {
  background: rgba(32, 32, 38, 0.92);
  color: #fff;
}

.soda-folia-engine:focus-visible,
.soda-folia-close:focus-visible {
  outline: 2px solid #23d18b;
  outline-offset: 2px;
}


/* --- Soda 源码逐值对齐 ---------------------------------------------------------------------
   数值全部取自汽水渲染层源码（work/soda_src）：
     Card.vue            border-radius 12px; background rgba(255,255,255,.05)
     SettingMenuItem.vue padding 15px 16px; gap 12px;
                         .title 14px/500 rgba(255,255,255,.85);
                         .tip 13px/400 rgba(255,255,255,.5)
     Setting.vue         .menu gap 24px; .menu-item gap 12px;
                         .menu-item > .title 13px/500 rgba(255,255,255,.5)
     Switch.vue          50x30 r15; 关 rgb(72,72,74) 开 rgb(0,203,100);
                         knob 26x26 translate(2px)->translate(22px),
                         transition .3s cubic-bezier(.3,1.05,.4,1.05),
                         shadow 2px 2px 4px rgba(0,0,0,.2)
------------------------------------------------------------------------------------------ */

.sodalia-page {
  margin: 0 0 24px;
  font: 13px/1.5 "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  letter-spacing: 0;
}

/* 分组：标题在卡片外，间距 12；组与组之间 24 */
.sodalia-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sodalia-group + .sodalia-group {
  margin-top: 24px;
}

.sodalia-group-title {
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

/* 顶部标识：和分组标题同一条基线 */
.sodalia-hero {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 0 12px;
  margin: 0 0 4px;
  border: 0;
  background: none;
}

.sodalia-badge {
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font: 600 11px/1 "PingFang SC", system-ui, sans-serif;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mag-text {
  font: 600 14px/1.3 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  color: rgba(255, 255, 255, 0.85);
}

.sodalia-actions {
  margin-left: auto;
  display: flex;
  gap: 4px;
}

/* Card.vue */
.sodalia-card {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  overflow: hidden;
}

/* SettingMenuItem.vue */
.sodalia-row {
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 16px;
  border: 0;
}

.sodalia-row + .sodalia-row {
  border-top: 0;
}

.sodalia-row-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sodalia-row-label {
  color: rgba(255, 255, 255, 0.85);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
}

.sodalia-row-hint {
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.45;
}

.sodalia-card > .sodalia-row-hint {
  padding: 0 16px 15px;
}

/* Switch.vue 逐值：50x30 / r15 / 关 rgb(72,72,74) / 开 rgb(0,203,100) / knob 26 */
.soda-folia-switch {
  position: relative;
  width: 50px;
  height: 30px;
  flex: 0 0 50px;
  padding: 0;
  border: 0;
  border-radius: 15px;
  background-color: rgb(72, 72, 74);
  cursor: pointer;
  transition: background-color 0.3s;
}

.soda-folia-switch.is-on {
  background-color: rgb(0, 203, 100);
}

.soda-folia-switch-knob {
  position: absolute;
  top: calc(50% - 13px);
  left: 0;
  width: 26px;
  height: 26px;
  border-radius: 100%;
  background-color: #fff;
  box-shadow: 2px 2px 4px rgba(0, 0, 0, 0.2);
  transform: translate(2px);
  transition: transform 0.3s cubic-bezier(0.3, 1.05, 0.4, 1.05);
}

.soda-folia-switch.is-on .soda-folia-switch-knob {
  transform: translate(22px);
}

.soda-folia-switch:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 2px;
}

/* 分段控件：汽水没有现成的，用它的次要文字色 + 白 8% 底做一个安静的三档 */
.soda-folia-chip-row {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  flex-wrap: wrap;
  justify-content: flex-end;
}

.soda-folia-quality-option {
  min-height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.5);
  font: 500 13px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.soda-folia-quality-option:hover {
  color: rgba(255, 255, 255, 0.85);
}

.soda-folia-quality-option.is-active {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}

.soda-folia-quality-option:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

/* 输入与按钮：沿用汽水的 13px / 8px 圆角 / 白 8% 底 */
.sodalia-input {
  width: 64px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font: 500 13px/1 "PingFang SC", system-ui, sans-serif;
  text-align: right;
}

.sodalia-input:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

.sodalia-check {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  accent-color: rgb(0, 203, 100);
  cursor: pointer;
}

.sodalia-btn {
  min-height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(255, 255, 255, 0.5);
  font: 500 13px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.sodalia-btn:hover {
  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.06);
}

.sodalia-btn:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

.sodalia-btn:disabled {
  color: rgba(255, 255, 255, 0.28);
  cursor: not-allowed;
  background: none;
}

.sodalia-btn.is-danger {
  color: rgba(255, 120, 120, 0.85);
}

.sodalia-btn.is-danger:hover {
  background: rgba(255, 120, 120, 0.1);
}

.sodalia-btn.is-confirm {
  background: rgba(255, 120, 120, 0.16);
  color: #ffb3b3;
}

/* 插件区 / 提示词 / 文件选择：都放在卡片里，靠 15px 内边距对齐 */
.sodalia-plugin-list {
  display: flex;
  flex-direction: column;
}

.sodalia-plugin-add {
  padding: 0 16px 15px;
  border: 0;
  background: none;
}

.sodalia-prompt {
  width: 100%;
  height: 150px;
  margin: 8px 0;
  padding: 10px 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.7);
  font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace;
  resize: vertical;
}

.sodalia-prompt:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

.sodalia-file {
  margin: 4px 0;
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
}

.sodalia-file::file-selector-button {
  margin-right: 8px;
  min-height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font: 500 13px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
}

.sodalia-status {
  padding: 0 0 10px;
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
  line-height: 1.6;
}

.sodalia-status code {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.8);
  font: 12px ui-monospace, Consolas, monospace;
}

.sodalia-legal {
  padding: 0 16px 15px;
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
  line-height: 1.7;
}

.sodalia-link {
  color: rgba(255, 255, 255, 0.7);
  text-decoration: none;
}

.sodalia-link:hover {
  color: #fff;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.sodalia-page ::selection {
  background: rgba(0, 203, 100, 0.28);
  color: #fff;
}

/* 顶栏胶囊：汽水的深色圆角块（8px） */
.soda-folia-engine,
.soda-folia-close {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.85);
  font: 500 13px/1 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.soda-folia-overlay.is-immersive .soda-folia-close {
  opacity: 0;
  pointer-events: none;
  transition: opacity 200ms ease;
}

.soda-folia-immersive {
  position: absolute;
  top: 12px;
  right: 196px;
  z-index: 3;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: rgba(20, 20, 24, 0.78);
  color: rgba(255, 255, 255, 0.86);
  font: 500 12px/1 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease, opacity 160ms ease;
}

.soda-folia-immersive:hover {
  background: rgba(32, 32, 38, 0.92);
  color: #fff;
}

.soda-folia-immersive:focus-visible {
  outline: 2px solid #23d18b;
  outline-offset: 2px;
}

.soda-folia-engine:hover,
.soda-folia-close:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
}

.soda-folia-engine:focus-visible,
.soda-folia-close:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 2px;
}


/* 空态：独立一行，和下面的按钮行分开 */
.sodalia-plugin-empty {
  padding: 0 16px 12px;
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
  line-height: 1.5;
}

.sodalia-plugin-list .sodalia-row + .sodalia-row {
  border-top: 0;
}

/* 添加插件：居中弹窗 + 进出动效 */
.sodalia-modal {
  position: fixed;
  inset: 0;
  z-index: 2147483002;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0);
  transition: background 180ms ease;
}

.sodalia-modal.is-open {
  background: rgba(0, 0, 0, 0.58);
}

.sodalia-modal-card {
  width: min(560px, calc(100vw - 48px));
  max-height: 78vh;
  overflow: auto;
  padding: 18px 22px 20px;
  border-radius: 12px;
  background: rgba(28, 28, 32, 0.98);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
  transform: translateY(10px) scale(0.97);
  opacity: 0;
  transition: transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 160ms ease;
}

.sodalia-modal.is-open .sodalia-modal-card {
  transform: none;
  opacity: 1;
}

.sodalia-modal.is-closing .sodalia-modal-card {
  transform: translateY(6px) scale(0.985);
  opacity: 0;
}

.sodalia-modal-card:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.5);
  outline-offset: 2px;
}

.sodalia-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
}

.sodalia-modal-title {
  color: rgba(255, 255, 255, 0.92);
  font-size: 15px;
  font-weight: 600;
}

.sodalia-modal-close {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(255, 255, 255, 0.5);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease;
}

.sodalia-modal-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}

.sodalia-modal-step {
  margin: 12px 0 6px;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
  font-weight: 500;
}

.sodalia-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin: 4px 0 2px;
}

.sodalia-modal-status {
  min-height: 18px;
  margin-top: 6px;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
  line-height: 1.5;
}


/* --- 插件页：照 DSH 插件市场那页的骨架（标题 / 标签页 / 搜索 / 分类 / 双列卡片） ------------
   配色沿用汽水深色：底 rgba(24,24,28,.98)、卡片白 4%、描边白 9%。
------------------------------------------------------------------------------------------ */

.sodalia-market {
  display: grid;
  place-items: center;
}

.sodalia-market-shell {
  width: min(880px, calc(100vw - 48px));
  height: min(640px, calc(100vh - 64px));
  display: flex;
  flex-direction: column;
  padding: 20px 24px 0;
  border-radius: 14px;
  background: rgba(24, 24, 28, 0.98);
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.6);
  transform: translateY(12px) scale(0.98);
  opacity: 0;
  transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 160ms ease;
}

.sodalia-modal.is-open .sodalia-market-shell {
  transform: none;
  opacity: 1;
}

.sodalia-modal.is-closing .sodalia-market-shell {
  transform: translateY(8px) scale(0.99);
  opacity: 0;
}

.sodalia-market-shell:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.5);
  outline-offset: 2px;
}

/* 头部：标题 20/600 + 说明 12 灰 + 关闭 */
.sd-mp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
}

.sd-mp-title {
  margin: 0;
  color: rgba(255, 255, 255, 0.94);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.sd-mp-sub {
  margin: 4px 0 0;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
}

/* 标签页 */
.sd-mp-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}

.sd-mp-tab {
  position: relative;
  min-height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(255, 255, 255, 0.5);
  font: 500 13px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease;
}

.sd-mp-tab:hover {
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.85);
}

.sd-mp-tab.is-active {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.sd-mp-tab:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

.sd-mp-tabs-note {
  margin-left: auto;
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
}

/* 主体 */
.sd-mp-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 14px 0 18px;
  overflow-y: auto;
}

.sd-mp-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sd-mp-panel[hidden] {
  display: none;
}

/* 搜索行 */
.sd-mp-search-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sd-mp-search {
  flex: 1;
}

.sd-mp-search-input {
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  color: rgba(255, 255, 255, 0.9);
  font: 13px/1 "PingFang SC", system-ui, sans-serif;
}

.sd-mp-search-input::placeholder {
  color: rgba(255, 255, 255, 0.32);
}

.sd-mp-search-input:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.45);
  outline-offset: 1px;
}

.sd-mp-count {
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

/* 分类 */
.sd-mp-cats {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sd-mp-cats-label {
  margin-right: 2px;
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
}

.sd-mp-cat {
  min-height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.5);
  font: 12px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, color 160ms ease;
}

.sd-mp-cat:hover {
  color: rgba(255, 255, 255, 0.85);
}

.sd-mp-cat.is-active {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.sd-mp-cat:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: 1px;
}

/* 卡片网格：两列，卡片 = 描边 + 白 4% 底 */
.sd-mp-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 720px) {
  .sd-mp-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sd-mp-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.04);
  transition: border-color 160ms ease, background 160ms ease;
}

.sd-mp-card:hover {
  border-color: rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
}

.sd-mp-card-body {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sd-mp-icon {
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.72);
}

.sd-mp-card-text {
  min-width: 0;
}

.sd-mp-name {
  color: rgba(255, 255, 255, 0.92);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}

.sd-mp-meta {
  margin-top: 2px;
  color: rgba(255, 255, 255, 0.4);
  font-size: 12px;
}

.sd-mp-desc {
  color: rgba(255, 255, 255, 0.55);
  font-size: 12px;
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.sd-mp-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
}

.sd-mp-source {
  color: rgba(255, 255, 255, 0.4);
}

.sd-mp-foot .sodalia-btn {
  min-height: 24px;
  padding: 0 6px;
  font-size: 12px;
}

.sd-mp-tag {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(255, 255, 255, 0.45);
  font-size: 11px;
}

.sd-mp-empty {
  grid-column: 1 / -1;
  padding: 24px 14px;
  border: 1px dashed rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  color: rgba(255, 255, 255, 0.45);
  font-size: 13px;
  text-align: center;
}

/* 添加面板 */
.sd-mp-step {
  margin: 8px 0 0;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
  font-weight: 500;
}

.sd-mp-prompt {
  width: 100%;
  height: 180px;
  margin: 8px 0 0;
  padding: 12px 14px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  color: rgba(255, 255, 255, 0.65);
  font: 12px/1.6 ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace;
  resize: vertical;
}

.sd-mp-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.sd-mp-card-import {
  gap: 8px;
}

.sd-mp-file {
  color: rgba(255, 255, 255, 0.5);
}

.sd-mp-status {
  min-height: 18px;
  color: rgba(255, 255, 255, 0.5);
  font-size: 12px;
}

@media (max-width: 720px) {
  .sodalia-market-shell {
    height: min(680px, calc(100vh - 32px));
    padding: 16px 16px 0;
  }
}


/* 插件市场：来源说明 + 重新检查 + 安装按钮 */
.sd-mp-market-info {
  flex: 1;
  min-width: 0;
  color: rgba(255, 255, 255, 0.35);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sd-mp-install {
  min-height: 24px;
  padding: 0 10px;
  border: 1px solid rgba(35, 209, 139, 0.45);
  border-radius: 6px;
  background: rgba(35, 209, 139, 0.12);
  color: #23d18b;
  font: 500 12px/1 "PingFang SC", system-ui, sans-serif;
  cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease, color 160ms ease;
}

.sd-mp-install:hover:not(:disabled) {
  background: rgba(35, 209, 139, 0.2);
  border-color: rgba(35, 209, 139, 0.7);
}

.sd-mp-install:focus-visible {
  outline: 2px solid rgba(35, 209, 139, 0.7);
  outline-offset: 1px;
}

.sd-mp-install:disabled {
  border-color: rgba(255, 255, 255, 0.1);
  background: transparent;
  color: rgba(255, 255, 255, 0.35);
  cursor: default;
}

.sd-mp-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

@media (prefers-reduced-motion: reduce) {
  .sodalia-page *,
  .soda-folia-engine,
  .soda-folia-close {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
}


.sodalia-legal {
  padding: 10px 0 12px;
  font-size: 11px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.45);
}
`;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------------------
  // Piggyback transport
  // ---------------------------------------------------------------------------------------

  class PiggybackTransport {
    constructor() {
      this.pending = new Map();
      this.callbacks = new Map();
      this.seq = 0;
      this.installed = false;
    }

    install() {
      const tp = window.transportPort;
      if (!tp || this.installed) return Boolean(tp);
      this.installed = true;
      const self = this;

      // Observe every inbound message the app's service bus receives.
      const origReceive = tp.receiveTransport.bind(tp);
      tp.receiveTransport = function wrappedReceive(cb) {
        return origReceive(function sink(data) {
          self.handle(data);
          return cb(data);
        });
      };

      // Nothing else needed on send: sendTransport already goes through port1.
      return true;
    }

    handle(message) {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'method.return' && message.requestId && this.pending.has(message.requestId)) {
        const pending = this.pending.get(message.requestId);
        this.pending.delete(message.requestId);
        if (message.return && message.return.type === 'error') {
          pending.reject(new Error(message.return.error));
        } else {
          pending.resolve(message.return ? message.return.result : undefined);
        }
        return;
      }
      if (message.type === 'method.callback' && message.callbackId && this.callbacks.has(message.callbackId)) {
        this.callbacks.get(message.callbackId)(message.arguments || []);
      }
    }

    invoke(service, methodName, args = []) {
      const tp = window.transportPort;
      if (!tp) return Promise.reject(new Error('transportPort unavailable'));

      const requestId = `soda-folia-${++this.seq}-${Date.now().toString(36)}`;
      const callbacks = {};
      const wireArgs = args.slice();
      wireArgs.forEach((arg, index) => {
        if (typeof arg === 'function') {
          const callbackId = `soda-folia-cb-${++this.seq}`;
          this.callbacks.set(callbackId, arg);
          callbacks[index] = callbackId;
          wireArgs[index] = null;
        }
      });

      const promise = new Promise((resolve, reject) => {
        this.pending.set(requestId, { resolve, reject });
        setTimeout(() => {
          if (this.pending.has(requestId)) {
            this.pending.delete(requestId);
            reject(new Error(`timeout: ${service}.${methodName}`));
          }
        }, 15000);
      });

      tp.sendTransport({
        type: 'method.invoke',
        fromWorkerId: 'rendererMain',
        toServiceId: service,
        methodName,
        requestId,
        arguments: wireArgs,
        callbacks,
      });

      return promise;
    }

    getSharedState(key) {
      return this.invoke('sharedState', 'get', [key]);
    }

    onSharedState(key, handler) {
      // `invoke` turns any function argument into a real callback id in the protocol's
      // `callbacks` map, so pass the handler itself (not null). The main process then calls
      // it on every state change via a `method.callback` message.
      let callbackId = null;
      const wrapped = (args) => {
        if (args && args[0] !== undefined) handler(args[0]);
      };
      this.invoke('sharedState', 'onUpdate', [key, wrapped, true])
        .then(() => {
          // The callback id is registered in `this.callbacks` by invoke; find it by identity.
          for (const [id, fn] of this.callbacks.entries()) {
            if (fn === wrapped) callbackId = id;
          }
        })
        .catch(() => {});
      return () => {
        if (callbackId) this.callbacks.delete(callbackId);
      };
    }
  }

  // ---------------------------------------------------------------------------------------
  // Audio tap
  // ---------------------------------------------------------------------------------------

  class AudioTap {
    constructor() {
      this.analyser = null;
      this.frequencies = new Uint8Array(0);
      this.timeDomain = new Uint8Array(0);
      this.taps = [];
      this.lastPower = null;
      this.installed = false;
    }

    install() {
      if (this.installed) return;
      this.installed = true;
      const proto = window.AudioContext && window.AudioContext.prototype;
      if (!proto || !proto.createMediaElementSource) return;

      const original = proto.createMediaElementSource;
      const self = this;
      proto.createMediaElementSource = function patched(...args) {
        const node = original.apply(this, args);
        try {
          // args[0] is the HTMLMediaElement. Registering it gives us the *true* playback position
          // (`currentTime`), which is the only clock that cannot lag behind the sound.
          if (args[0] instanceof HTMLMediaElement) rememberMediaElement(args[0]);
        } catch (error) {
          /* not an element: ignore */
        }
        try {
          self.attach(this, node);
        } catch (error) {
          console.warn('[soda-folia] audio tap failed', error);
        }
        return node;
      };
    }

    attach(context, source, passthrough = false) {
      // EVERY MediaElementSource gets its own passive tap. The first source Soda creates is
      // not necessarily the one carrying the music (preloads, previews and cross-fade
      // elements all come through here), so a single tap can sit on a silent node forever.
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.72;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -10;

      // A passive tap: the app's own audio chain keeps running untouched. `passthrough`
      // would route the source on to the destination at unity gain (for taps that take over
      // an element's output); the captureStream taps never need it.
      const sink = context.createGain();
      sink.gain.value = passthrough ? 1 : 0;
      source.connect(analyser);
      analyser.connect(sink);
      sink.connect(context.destination);

      // A suspended context freezes the whole graph, and an AnalyserNode then reads zeroes
      // forever. Best-effort resume: the page has sticky user activation by the time music
      // plays, so this normally succeeds silently.
      try {
        if (context.state === 'suspended') context.resume().catch(() => {});
      } catch (error) {
        /* resume is advisory */
      }

      if (!this.analyser) this.analyser = analyser;
      if (!this.frequencies.length) {
        this.frequencies = new Uint8Array(analyser.frequencyBinCount);
        this.timeDomain = new Uint8Array(analyser.fftSize);
      }
      this.taps.push({
        source,
        analyser,
        frequencies: new Uint8Array(analyser.frequencyBinCount),
        timeDomain: new Uint8Array(analyser.fftSize),
        power: 0,
      });
    }

    reattach() {
      // Soda's AudioContextManager.rebuildConnection() calls currentSourceNode.disconnect(),
      // which severs EVERY outgoing connection of the source — ours included — and reconnects
      // only its own chain. connect() between the same pair is idempotent, so re-connecting on
      // a timer is a safe way to survive every rebuild (volume change, effect swap, next track).
      for (const tap of this.taps) {
        try {
          if (tap.source && tap.analyser) tap.source.connect(tap.analyser);
        } catch (error) {
          /* a dead context or node: the tap will read zeroes, harmless */
        }
      }
    }

    contextInfo() {
      const best = this.taps.reduce((acc, tap) => (tap.power > (acc ? acc.power : -1) ? tap : acc), null);
      if (!best) return null;
      const ctx = best.analyser.context;
      return { state: ctx.state, t: Math.round(ctx.currentTime * 10) / 10 };
    }

    band(from, to) {
      if (!this.analyser) return 0;
      const nyquist = this.analyser.context.sampleRate / 2;
      const count = this.frequencies.length;
      const start = Math.max(0, Math.floor((from / nyquist) * count));
      const end = Math.min(count - 1, Math.ceil((to / nyquist) * count));
      if (end < start) return 0;
      let sum = 0;
      for (let i = start; i <= end; i += 1) sum += this.frequencies[i];
      return Math.min(1, sum / (end - start + 1) / 255);
    }

    sample() {
      if (!this.taps.length) {
        return { power: 0, bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, spectrum: null };
      }

      // Sample every tap and keep the loudest one: only the tap on the element that actually
      // carries the music moves, the rest stay silent, and which one is live can change when
      // Soda swaps in a preloaded element for the next track.
      let best = null;
      for (const tap of this.taps) {
        tap.analyser.getByteFrequencyData(tap.frequencies);
        tap.analyser.getByteTimeDomainData(tap.timeDomain);

        let rms = 0;
        for (let i = 0; i < tap.timeDomain.length; i += 1) {
          const centred = (tap.timeDomain[i] - 128) / 128;
          rms += centred * centred;
        }
        tap.power = Math.sqrt(rms / tap.timeDomain.length);
        if (!best || tap.power > best.power) best = tap;
      }

      this.analyser = best.analyser;
      this.frequencies = best.frequencies;
      this.timeDomain = best.timeDomain;
      // Which tap won this frame. If it flips between frames the levels jump between two analysers
      // and every audio-reactive element (word glow, pulse) twitches even at a perfect frame rate.
      const bestIndex = this.taps.indexOf(best);
      if (this.lastBestTap !== undefined && bestIndex !== this.lastBestTap) this.tapSwitches = (this.tapSwitches || 0) + 1;
      this.lastBestTap = bestIndex;

      const bands = {
        power: Math.min(1, best.power * 3.2),
        bass: this.band(20, 150),
        lowMid: this.band(150, 400),
        mid: this.band(400, 1200),
        vocal: this.band(1000, 3500),
        treble: this.band(3500, 12000),
        spectrum: this.frequencies,
      };
      this.lastPower = bands.power;
      this.ctxInfoCache = this.contextInfo();
      return bands;
    }
  }

  // ---------------------------------------------------------------------------------------
  // The visualizer overlay
  // ---------------------------------------------------------------------------------------

  class VisualizerOverlay {
    constructor(transport) {
      this.transport = transport;
      this.element = null;
      this.frame = null;
      this.state = null;
      this.lastTickAt = performance.now();
      this.interpolated = 0;
      this.unsubscribe = null;
    }

    ensureElement() {
      if (this.element) return this.element;
      const element = document.createElement('div');
      element.className = 'soda-folia-overlay';
      element.tabIndex = -1;
      // The drag-region opt-out is toggled in open()/close(), never left on: this element covers
      // the whole window even while hidden and app-region ignores pointer-events, so a permanent
      // no-drag would make Soda's title bar undraggable.
      const iframe = document.createElement('iframe');
      iframe.setAttribute('title', '汽水音乐 · 音乐可视化');
      // Not reachable by Tab: once the overlay is closed, the hidden frame must not be able to
      // hold on to the keyboard focus (that is what made Esc unreachable in the parent page).
      iframe.tabIndex = -1;
      iframe.src = new URL(CONFIG.engines[currentEngine()], window.location.href).toString();
      diag.createdAt = performance.now();
      diag.loadFired = false;
      diag.loadCount = 0;
      diag.loadMs = null;
      diag.loadError = false;
      diag.iframeHref = null;
      iframe.addEventListener('load', () => {
        diag.loadCount += 1;
        diag.loadFired = true;
        if (diag.loadMs === null) diag.loadMs = Math.round(performance.now() - diag.createdAt);
        try {
          diag.iframeHref = iframe.contentWindow ? iframe.contentWindow.location.href : null;
        } catch (error) {
          diag.iframeHref = '(跨源，父页不可读)';
        }
        log('visualizer iframe load', `${diag.loadMs}ms`, iframe.src);
      });
      iframe.addEventListener('error', () => {
        diag.loadError = true;
      });
      element.appendChild(iframe);

      // Mouse-reachable exit. A right-click on the iframe's area is delivered to the iframe's own
      // document and never reaches the parent, so the overlay also carries a small close button
      // above the frame. Button click, button right-click and overlay right-click all close.
      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'soda-folia-close';
      closeButton.textContent = '退出可视化（Esc / 右键）';
      closeButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.close('close-button');
      });
      closeButton.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (settings.rightClickExit) this.close('close-button-contextmenu');
      });
      element.appendChild(closeButton);

      const engineButton = document.createElement('button');
      engineButton.type = 'button';
      engineButton.className = 'soda-folia-engine';
      engineButton.textContent = engineLabel(currentEngine());
      engineButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.switchEngine(currentEngine() === 'folia' ? 'mineradio' : 'folia', engineButton);
      });
      element.appendChild(engineButton);
      this.engineButton = engineButton;

      // 沉浸态按钮：和「引擎」同一条视觉语言，放在右上角退出键左侧。
      const immersiveButton = document.createElement('button');
      immersiveButton.type = 'button';
      immersiveButton.className = 'soda-folia-immersive';
      immersiveButton.textContent = '沉浸模式';
      immersiveButton.title = '进入沉浸式可视化（F11）';
      immersiveButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.toggleImmersive();
      });
      element.appendChild(immersiveButton);
      this.immersiveButton = immersiveButton;
      element.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (settings.rightClickExit) this.close('overlay-contextmenu');
      });
      document.body.appendChild(element);
      this.element = element;
      this.iframe = iframe;

      window.addEventListener('message', (event) => {
        if (event.source !== this.iframe.contentWindow) return;
        const message = event.data;
        if (!message || typeof message !== 'object') return;
        // Any message from the frame proves it is alive: a slow-loading engine must not be
        // reverted by the fallback timer while it is still booting.
        if (this.engineFallbackTimer) { clearTimeout(this.engineFallbackTimer); this.engineFallbackTimer = null; }
        if (message.type === 'diag') {
          const line = String(message.line || '').slice(0, 160);
          if (line) {
            diag.hostLog.push(line);
            if (diag.hostLog.length > 4) diag.hostLog.shift();
          }
          return;
        }
        if (message.type === 'modes') {
          diag.modeList = Array.isArray(message.modes) ? message.modes.slice(0, 40) : [];
          return;
        }
        if (message.type === 'perf') {
          diag.gpu = String(message.gpu || diag.gpu || '');
          diag.perf = message;
          diag.glowQuantized = Boolean(message.glowQuantized);          // The first ~2.5s of a style include its lazy chunk, shader compile and the switch
          // animation; those samples would make every min look like a stall.
          if (Number(message.uptime || 0) < 2500) return;
          const mode = String(message.mode || '?');
          const bucket = (diag.perfByMode[mode] = diag.perfByMode[mode] || { min: 999, max: 0, sum: 0, n: 0 });
          bucket.min = Math.min(bucket.min, message.fps);
          bucket.max = Math.max(bucket.max, message.fps);
          bucket.sum += message.fps;
          bucket.n += 1;
          bucket.last = message.fps;
          return;
        }
        if (message.type === 'ready') {
          if (this.engineFallbackTimer) { clearTimeout(this.engineFallbackTimer); this.engineFallbackTimer = null; }
          diag.readyCount += 1;
          diag.readyReceived = true;
          diag.readyMs = Math.round(performance.now() - (diag.openedAt || diag.createdAt));
          log('visualizer ready', `${diag.readyMs}ms`);
          // 引擎页面刚就绪：立刻补一份状态，别让字幕等下一次轮询
          if (this.lastStateMessage) this.post(this.lastStateMessage);
        } else if (message.type === 'requestState') {
          if (this.lastStateMessage) this.post(this.lastStateMessage);
        } else if (message.type === 'seek') {
          this.transport.invoke('player', 'seekSeconds', [message.time]).catch(() => {});
        } else if (message.type === 'toggle') {
          // 沉浸态播放条的播放/暂停：汽水用 resume / suspend（见 services/player/mediaSession.ts）
          const playingNow = Boolean(this.lastState && this.lastState.isPlaying);
          const action = playingNow ? 'suspend' : 'resume';
          const args = playingNow ? [] : [{ audio_over_status: 'sodalia_immersive' }];
          this.transport.invoke('player', action, args).catch(() => {});
        } else if (message.type === 'hud') {
          // F9 pressed while the iframe had the focus: the parent's own F9 listener never fires.
          if (hud) hud.setVisible(!hud.visible);
        } else if (message.type === 'benchmark') {
          this.startBenchmark();
        } else if (message.type === 'exit') {
          this.close(`iframe-exit:${message.from || '?'}`);
        }
      });
      return element;
    }

    toggleImmersive(force) {
      const next = typeof force === 'boolean' ? force : !this.immersive;
      this.immersive = next;
      this.ensureElement();
      this.element.classList.toggle('is-immersive', next);
      if (this.immersiveButton) {
        this.immersiveButton.textContent = next ? '退出沉浸' : '沉浸模式';
        this.immersiveButton.title = next ? '退出沉浸式（F11）' : '进入沉浸式可视化（F11）';
      }
      this.post({ type: 'immersive', on: next });
      try {
        if (next && this.element.requestFullscreen) this.element.requestFullscreen().catch(() => {});
        else if (!next && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      } catch (error) {
        /* 全屏被拒也不影响沉浸态本身 */
      }
      log('immersive', next ? 'on' : 'off');
      return next;
    }

    switchEngine(next, button) {
      storeEngine(next);
      // 目标页面不存在（比如发布包里没带 sodalia-skins）时，别把用户留在黑屏：
      // 4 秒内没收到它的 ready 就退回 Folia。
      if (this.engineFallbackTimer) clearTimeout(this.engineFallbackTimer);
      if (next !== 'folia') {
        this.engineFallbackTimer = setTimeout(() => {
          if (currentEngine() === next && !diag.readyReceived) {
            storeEngine('folia');
            if (button) button.textContent = engineLabel('folia');
            if (this.iframe) this.iframe.src = new URL(CONFIG.engines.folia, window.location.href).toString();
            log('engine fallback to folia', next);
          }
        }, 15000);
      }
      if (button) button.textContent = engineLabel(next);
      // 换引擎等于换页面：ready 与样式列表都要重新等。
      diag.readyReceived = false;
      diag.readyCount = 0;
      diag.modeList = [];
      if (this.iframe) {
        this.iframe.src = new URL(CONFIG.engines[next], window.location.href).toString();
        log('engine switched', next);
      }
    }

    open() {
      this.ensureElement();
      diag.openedAt = performance.now();
      this.element.classList.add('is-open');
      // 键盘焦点留在父页：F6/F9/F10/Esc 都由父页处理，焦点在 iframe 里时这些键到不了。
      try { this.element.focus({ preventScroll: true }); } catch (error) { /* 忽略 */ }
      // Only now does the overlay own the window's drag strip (see the stylesheet rule).
      this.element.style.setProperty('-webkit-app-region', 'no-drag');
      this.element.style.setProperty('app-region', 'no-drag');
      this.startPump();
      emitPlugin('open', { engine: currentEngine() });
      log('visualizer opened');
    }

    close(reason = 'unknown') {
      if (!this.element) return;
      // The HUD prints who closed the overlay: a click inside the frame used to close it and the
      // only way to tell which handler fired was to record the call stack here.
      diag.closeCount = (diag.closeCount || 0) + 1;
      diag.closeReason = reason;
      try {
        diag.closeStack = String(new Error().stack || '')
          .split('\n')
          .slice(1, 4)
          .map((line) => line.trim().replace(/^at\s+/, '').slice(0, 90));
      } catch (error) {
        diag.closeStack = [];
      }
      this.element.classList.remove('is-open');
      if (this.immersive) this.toggleImmersive(false);
      emitPlugin('close', { reason: reason });
      // Hand the window's drag strip back to Soda: with the inline no-drag gone, its own topbar
      // (-webkit-app-region: drag) works again and the window can be moved.
      this.element.style.removeProperty('-webkit-app-region');
      this.element.style.removeProperty('app-region');
      this.stopPump();
      // The frame keeps the keyboard focus after it is hidden; hand it back to the host page so
      // the parent document's Esc listener and Soda's own shortcuts work again.
      try {
        if (this.iframe && this.iframe.contentWindow) this.iframe.contentWindow.blur();
        if (this.iframe) this.iframe.blur();
      } catch (error) {
        /* cross-origin frame: nothing to do */
      }
      window.focus();
      log('visualizer closed');
      scheduleSweep();
    }

    get isOpen() {
      return Boolean(this.element && this.element.classList.contains('is-open'));
    }

    /**
     * F10: walk every registered style once, 6s each, then leave the frame-rate table on screen.
     * The whole sweep is driven from this side (a timer + one cycle message per style), so it
     * does not depend on window size, hover positions or which document holds the focus.
     */
    startBenchmark(dwellMs = 6000) {
      if (!this.isOpen) return false;
      const count = diag.modeList.length;
      if (!count) return false;
      diag.perfByMode = {};
      diag.bench = { running: true, index: 0, count, startedAt: performance.now() };
      if (hud) hud.setVisible(true);
      if (this.benchTimer) clearInterval(this.benchTimer);
      let step = 0;
      this.benchTimer = setInterval(() => {
        if (step >= count) {
          clearInterval(this.benchTimer);
          this.benchTimer = null;
          diag.bench.running = false;
          diag.bench.finishedAt = performance.now();
          if (hud) hud.refresh();
          return;
        }
        this.post({ type: 'cycle' });
        step += 1;
        diag.bench.index = step;
      }, dwellMs);
      return true;
    }

    startPump() {
      this.stopPump();
      this.lastTickAt = performance.now();

      // Push state immediately, subscribe to changes, AND poll as a fallback. The poll keeps
      // the visualizer in sync even if the subscription callback is delayed or missed.
      const pushFromStore = () => {
        const startedAt = performance.now();
        this.transport
          .getSharedState('player')
          .then((player) => {
            diag.transport = { status: 'ok', ms: Math.round(performance.now() - startedAt) };
            this.pushState(player);
          })
          .catch((error) => {
            const timedOut = Boolean(error && typeof error.message === 'string' && error.message.startsWith('timeout'));
            diag.transport = { status: timedOut ? 'timeout' : 'error', ms: Math.round(performance.now() - startedAt) };
            console.warn('[soda-folia] state read failed', error);
          });
      };
      pushFromStore();
      this.unsubscribe = this.transport.onSharedState('player', (player) => {
        diag.onUpdateCount += 1;
        this.pushState(player);
      });
      // Poll four times a second: one service-bus round trip is 1-4 ms, and a fresher position is
      // what keeps the lyric clock from sitting ~100 ms behind the music between polls.
      this.poll = setInterval(pushFromStore, 250);

      // While paused the frame payload only keeps the clock and the analyser alive; posting
      // at 60fps then burns CPU in the parent and the iframe for no motion. ~8fps suffices.
      this.elementSweep = setInterval(sweepNativeElements, 2000);
      this.tapTimer = setInterval(() => audioTap.reattach(), 1000);

      let frameIndex = 0;
      // Even cadence, not a time threshold: the host advances the lyric clock itself on every
      // display frame and only uses these messages as anchors, so 72 Hz (every other frame) is
      // plenty and keeps the shared main thread free. A time-threshold gate produced alternating
      // 14/21ms gaps, which is exactly the sort of irregularity that reads as text judder.
      const tick = () => {
        frameIndex += 1;
        const playing = Boolean(this.state && this.state.isPlaying && !this.state.isLoading);
        const every = playing ? 2 : 12;
        if (frameIndex % every === 0) {
          this.pushFrame();
          diag.pushed += 1;
        }
        this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    }

    stopPump() {
      if (this.frame) cancelAnimationFrame(this.frame);
      this.frame = null;
      if (this.poll) clearInterval(this.poll);
      this.poll = null;
      if (this.elementSweep) clearInterval(this.elementSweep);
      this.elementSweep = null;
      if (this.tapTimer) clearInterval(this.tapTimer);
      this.tapTimer = null;
      if (this.unsubscribe) {
        this.unsubscribe();
        this.unsubscribe = null;
      }
    }

    pushState(player) {
      this.state = player;
      // Anchor for the lyric clock: the moment this snapshot arrived and the position it carried.
      this.stateAt = performance.now();
      this.stateBase = Number((player && player.progressSeconds) || 0);
      // A briefly false isPlaying freezes the lyric clock in the frame and then makes it jump —
      // exactly the "text twitches while the animation runs" symptom. Count the flips.
      const playingNow = Boolean(player && player.isPlaying && !player.isLoading);
      if (this.lastPlayingFlag !== undefined && this.lastPlayingFlag !== playingNow) diag.playFlips += 1;
      this.lastPlayingFlag = playingNow;
      const detail = player && player.mediaDetail;
      const playable = detail && detail.playable;
      const lyrics = detail && detail.lyrics;
      const artists = playable && Array.isArray(playable.artists) ? playable.artists : [];
      const coverInfo = playable && (playable.cover_url || (playable.album && playable.album.url_cover));

      diag.lyricContentChars = lyrics && typeof lyrics.content === 'string' ? lyrics.content.length : 0;
      diag.lyricTranslationChars =
        lyrics && lyrics.translations && typeof lyrics.translations.cn === 'string'
          ? lyrics.translations.cn.length
          : 0;
      diag.lyricSample =
        lyrics && typeof lyrics.content === 'string' ? lyrics.content.slice(0, 60) : null;

      this.post({
        type: 'state',
        state: {
          song: playable
            ? {
                id: String(playable.id || player.mediaId || ''),
                name: String(playable.name || (playable.track && playable.track.title) || ''),
                artist: artists.map((a) => String((a && a.name) || '')).filter(Boolean).join(', '),
                album: String((playable.album && playable.album.title) || ''),
                coverUrl: coverInfo ? this.buildCoverUrl(coverInfo) : null,
                durationSeconds: Number(playable.duration || 0) / 1000 || Number(player.durationSeconds || 0),
              }
            : null,
          isPlaying: Boolean(player && player.isPlaying),
          isLoading: Boolean(player && player.isLoading),
          progressSeconds: Number((player && player.progressSeconds) || 0),
          durationSeconds: Number((player && player.durationSeconds) || 0),
          lyricContent:
            lyrics && typeof lyrics.content === 'string' && lyrics.content.trim() ? lyrics.content : null,
          lyricTranslation:
            lyrics && lyrics.translations && typeof lyrics.translations.cn === 'string' && lyrics.translations.cn.trim()
              ? lyrics.translations.cn
              : null,
        },
      });
    }

    buildCoverUrl(info) {
      const base = info.urls && info.urls[0];
      if (!base) return null;
      if (!info.uri) return base;
      const width = 800;
      const template = info.template_prefix
        ? `${info.template_prefix}-crop-center:${width}:${width}.jpg`
        : `c5_${width}x${width}.jpg`;
      return `${base}${info.uri}~${template}`;
    }

    pushFrame() {
      if (!this.isOpen || !this.iframe || !this.iframe.contentWindow) return;
      const state = this.state;
      const now = performance.now();
      const playing = Boolean(state && state.isPlaying && !state.isLoading);
      const base = Number((state && state.progressSeconds) || 0);
      const track = String((state && state.mediaId) || '');

      // The lyric clock. The old version was `base + (now - lastPush)` with lastPush updated every
      // frame: between the 1s polls the value sat at base + one frame and then jumped a full second
      // when the poll refreshed it. The scene kept animating on its own rAF (smooth) while the text
      // visibly twitched — the "字幕抽搐" bug. Now the clock advances with real time every frame and
      // is only gently pulled toward the polled position, so it never steps.
      if (playing) {
        // Prefer the media element's own position: it IS the audio, so the text cannot run late or
        // early relative to the sound. It may be quantized, so we still advance locally each frame
        // and only pull toward it — never step onto it.
        const media = playbackTime();
        const stateTarget = base + (this.stateAt ? (now - this.stateAt) / 1000 : 0);
        const target = media !== null ? media : stateTarget;
        diag.clockSource = media !== null ? 'media' : 'state';
        diag.clockErrorMs = Math.round((target - this.interpolated) * 1000);

        const elapsed = this.lastPushAt ? (now - this.lastPushAt) / 1000 : 0;
        this.interpolated += Math.min(elapsed, 0.25);
        const err = target - this.interpolated;
        const resync = this.clockTrack !== track || Math.abs(err) > 1.5;
        if (resync) {
          this.interpolated = target;
        } else if (err > 0) {
          // Catch up only (never step back). The gain is high enough to erase a 100 ms deficit in
          // ~3 frames, because a persistent deficit is exactly "text half a beat behind the song".
          this.interpolated += err > 0.25 ? err : err * 0.35;
        }
        this.clockTrack = track;
      } else {
        this.interpolated = base;
        this.clockTrack = track;
        diag.clockSource = 'paused';
      }
      this.lastPushAt = now;

      const bands = audioTap.sample();
      // Look for level jitter: a jump between consecutive frames at 144 Hz is not "music".
      const powerNow = bands.power;
      if (this.lastPowerFrame !== undefined && Math.abs(powerNow - this.lastPowerFrame) > 0.35) {
        diag.powerJumps += 1;
      }
      this.lastPowerFrame = powerNow;
      diag.powerMin = Math.min(diag.powerMin === null ? 1 : diag.powerMin, powerNow);
      diag.powerMax = Math.max(diag.powerMax === null ? 0 : diag.powerMax, powerNow);
      diag.tapSwitches = audioTap.tapSwitches || 0;
      // The spectrum array is the only fat part of the payload (1 KiB per frame, cloned by
      // postMessage). Nothing in the styles needs it above ~72 Hz, so it rides every other frame
      // while the clock and the band levels still go out every frame.
      this.frameSeq = (this.frameSeq || 0) + 1;
      const sendSpectrum = this.frameSeq % 2 === 1;
      const payload = {
        type: 'frame',
        time: this.interpolated,
        power: bands.power,
        bass: bands.bass,
        lowMid: bands.lowMid,
        mid: bands.mid,
        vocal: bands.vocal,
        treble: bands.treble,
      };
      if (sendSpectrum && bands.spectrum && bands.spectrum.length) payload.spectrum = bands.spectrum.slice();
      this.post(payload);
    }

    post(message) {
      // 记下最近的播放状态：沉浸态播放条上的"播放/暂停"要按它决定 resume 还是 suspend。
      if (message && message.type === 'state') { this.lastState = message.state; this.lastStateMessage = message; }
      try {
        this.iframe.contentWindow.postMessage(message, '*');
      } catch (error) {
        /* the frame may not be ready */
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // Native element tap (captureStream) + cover effects + boot
  // ---------------------------------------------------------------------------------------

  // Soda's audible <audio> element may play natively, without any MediaElementSource, so the
  // createMediaElementSource patch never sees it. captureStream() copies the element's audio
  // into a MediaStream we can analyse WITHOUT touching the element's own output path.
  const tappedElements = new WeakSet();
  let elementContext = null;
  // Media elements we have seen playing. Their `currentTime` is the true audio position — the best
  // clock for the lyrics, because it needs no polling and cannot lag behind the sound.
  const mediaElements = [];

  function rememberMediaElement(element) {
    if (!(element instanceof HTMLMediaElement)) return;
    if (!mediaElements.includes(element)) {
      mediaElements.push(element);
      if (mediaElements.length > 6) mediaElements.shift();
    }
  }

  /** The playing element's position in seconds, or null when nothing is playing. */
  function playbackTime() {
    for (let i = mediaElements.length - 1; i >= 0; i -= 1) {
      const element = mediaElements[i];
      try {
        if (!element.paused && !element.ended && element.readyState >= 2 && element.currentTime > 0) {
          return element.currentTime;
        }
      } catch (error) {
        /* a detached element */
      }
    }
    return null;
  }

  function tapNativeElement(element) {
    if (!(element instanceof HTMLMediaElement)) return;
    rememberMediaElement(element);
    if (tappedElements.has(element)) return;
    if (typeof element.captureStream !== 'function') return;
    tappedElements.add(element);
    try {
      const stream = element.captureStream();
      const hasAudio = stream && Array.isArray(stream.getAudioTracks()) && stream.getAudioTracks().length > 0;
      if (!hasAudio) return;
      if (!elementContext) elementContext = new AudioContext();
      if (elementContext.state !== 'running') elementContext.resume().catch(() => {});
      audioTap.attach(elementContext, elementContext.createMediaStreamSource(stream));
    } catch (error) {
      console.warn('[soda-folia] native element tap failed', error);
    }
  }

  function sweepNativeElements() {
    if (!overlay || !overlay.isOpen) return;
    document.querySelectorAll('audio, video').forEach((element) => {
      rememberMediaElement(element);
      if (!element.paused && !element.ended && element.currentTime > 0) tapNativeElement(element);
    });

  }

  let overlay = null;
  let hud = null;
  let armedCover = null;
  let armTimer = null;

  // Set up the transport and audio tap at script-execution time, BEFORE the app's module
  // bundle runs. The app registers its `receiveTransport` callback during module evaluation,
  // so the wrapper has to be installed now — waiting for DOMContentLoaded would be too late
  // and we would never observe the service bus's replies.
  const transport = new PiggybackTransport();
  const audioTap = new AudioTap();
  transport.install();
  audioTap.install();

  function markCover(element) {
    if (element.getAttribute('data-soda-folia-cover') === '1') return;
    element.setAttribute('data-soda-folia-cover', '1');
    element.classList.add('soda-folia-cover');
    // The ripple and the armed hint are positioned against the cover, and the hover z-index
    // needs a positioned box. Only touch inline styles when Soda leaves the box static / unclipped.
    const computed = window.getComputedStyle(element);
    if (computed.position === 'static') element.style.position = 'relative';
    if (computed.overflow === 'visible') element.style.overflow = 'hidden';
    // The .tilt-s interaction contract, inline so no scoped rule can take it away.
    element.style.transformStyle = 'preserve-3d';
    element.style.transition = 'transform 0.15s';
  }

  function sweepCovers() {
    if (overlay && overlay.isOpen) return; // the covers sit behind an opaque frame
    const startedAt = performance.now();
    document.querySelectorAll(CONFIG.coverSelectors).forEach(markCover);
    if (armedCover && !document.contains(armedCover)) disarmCover();
    diag.sweeps += 1;
    diag.sweepMs += performance.now() - startedAt;
  }

  /**
   * Soda mutates its own DOM constantly (the lyric highlight, the progress bar, hover states).
   * Sweeping on every mutation meant a full-document querySelectorAll with 9 selectors several
   * dozen times per second on the same main thread the visualizer renders on — a permanent tax
   * that showed up as "everything feels laggy even when the picture is still".
   * One coalesced sweep per 500ms is plenty: a cover only has to be marked before the first
   * pointerover on it, and pointerover itself marks it synchronously.
   */
  let sweepTimer = null;
  const SWEEP_MIN_INTERVAL_MS = 500;

  function scheduleSweep() {
    if (gameModeEnabled()) return;
    if (sweepTimer !== null) return;
    sweepTimer = setTimeout(() => {
      sweepTimer = null;
      sweepCovers();
    }, SWEEP_MIN_INTERVAL_MS);
  }

  function spawnRipple(element, clientX, clientY) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ripple = document.createElement('span');
    ripple.className = 'soda-folia-ripple';
    ripple.style.left = `${clientX - rect.left}px`;
    ripple.style.top = `${clientY - rect.top}px`;
    ripple.style.width = `${CONFIG.rippleSize}px`;
    ripple.style.height = `${CONFIG.rippleSize}px`;
    element.appendChild(ripple);
    setTimeout(() => ripple.remove(), CONFIG.rippleDuration * 1000);
  }

  function onPointerOver(event) {
    if (!(event.target instanceof Element)) return;
    const cover = event.target.closest(CONFIG.coverSelectors);
    if (cover) markCover(cover);
  }

  // --- .tilt-s hover: the 3D tilt that follows the pointer ---------------------------------
  // CSS side (installStyles + markCover): transform-style: preserve-3d; transition: 0.15s.
  // JS side: pointermove writes rotateX/rotateY from the pointer's position inside the cover
  // so the cover tips toward the cursor; pointerout resets it. The 0.15s transition eases both
  // the follow and the return, exactly the .tilt-s behaviour.
  const TILT = { maxDeg: 9, perspective: 700, scale: 1.04 };

  function tiltCover(cover, clientX, clientY) {
    if (!settings.tilt || !settings.coverEffects || gameModeEnabled()) return;
    const rect = cover.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (clientX - rect.left) / rect.width - 0.5;
    const py = (clientY - rect.top) / rect.height - 0.5;
    const rotateY = px * 2 * TILT.maxDeg;
    const rotateX = -py * 2 * TILT.maxDeg;
    cover.classList.add('is-tilting');
    cover.style.transform =
      'perspective(' + TILT.perspective + 'px) ' +
      'rotateX(' + rotateX.toFixed(2) + 'deg) ' +
      'rotateY(' + rotateY.toFixed(2) + 'deg) ' +
      'scale(' + TILT.scale + ')';
  }

  function untiltCover(cover) {
    cover.classList.remove('is-tilting');
    cover.style.transform = '';
  }

  // --- .press + .drag-rotate ----------------------------------------------------------------
  // pointerdown puts the cover "down" like a physical key (scale + a shorter bottom shadow), and
  // dragging it rotates it in 3D (that is what transform-style: preserve-3d is for). A drag never
  // counts as a click: past the movement threshold the following click is swallowed so the cover
  // is not armed/opened by accident.
  const DRAG = { degPerPx: 0.45, maxDeg: 34, threshold: 5, perspective: 700 };
  let press = null;
  let swallowNextClick = false;

  function pressScale(cover) {
    const computed = window.getComputedStyle(cover);
    const knob = computed.getPropertyValue('--scale').trim() || computed.getPropertyValue('--soda-folia-press-scale').trim();
    const value = Number.parseFloat(knob);
    return Number.isFinite(value) && value > 0.5 && value < 1 ? value : 0.92;
  }

  function writePressTransform(cover, rotateX = 0, rotateY = 0, pressed = true) {
    const scale = pressed ? pressScale(cover) : 1;
    const lift = pressed ? ' translateY(4px)' : '';
    cover.style.transform =
      'perspective(' + DRAG.perspective + 'px) ' +
      'rotateX(' + rotateX.toFixed(2) + 'deg) ' +
      'rotateY(' + rotateY.toFixed(2) + 'deg) ' +
      'scale(' + scale + ')' + lift;
  }

  function onPointerDown(event) {
    if (!(event.target instanceof Element) || event.button !== 0) return;
    if (!settings.coverEffects || gameModeEnabled()) return;
    const cover = event.target.closest(CONFIG.coverSelectors);
    if (!cover) return;
    if (!settings.press && !settings.dragRotate) return;
    markCover(cover);
    press = {
      cover,
      startX: event.clientX,
      startY: event.clientY,
      rotateX: 0,
      rotateY: 0,
      dragging: false,
      pointerId: event.pointerId,
    };
    cover.classList.add('is-press', 'is-tilting');
    writePressTransform(cover);
  }

  function onPointerMovePress(event) {
    if (!press) return;
    const dx = event.clientX - press.startX;
    const dy = event.clientY - press.startY;
    if (!press.dragging && Math.hypot(dx, dy) > DRAG.threshold) {
      if (!settings.dragRotate) return;
      press.dragging = true;
      press.cover.style.cursor = 'grabbing';
    }
    if (!press.dragging) return;
    press.rotateY = Math.max(-DRAG.maxDeg, Math.min(DRAG.maxDeg, dx * DRAG.degPerPx));
    press.rotateX = Math.max(-DRAG.maxDeg, Math.min(DRAG.maxDeg, -dy * DRAG.degPerPx));
    writePressTransform(press.cover, press.rotateX, press.rotateY, true);
  }

  function endPress() {
    if (!press) return;
    const { cover, dragging } = press;
    press = null;
    cover.classList.remove('is-press');
    if (dragging) {
      // A drag is not a click: the click event that follows would otherwise arm or open.
      swallowNextClick = true;
      window.setTimeout(() => {
        swallowNextClick = false;
      }, 400);
      // Ease back to flat (the 0.2s transform transition does the work).
      cover.classList.remove('is-tilting');
      cover.style.transform = '';
    } else {
      // A plain press: keep the hover tilt until the pointer leaves.
      untiltCover(cover);
    }
  }

  // Native image dragging would fight the 3D drag.
  function onDragStart(event) {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest(CONFIG.coverSelectors)) event.preventDefault();
  }

  function onPointerMove(event) {
    // While a press/drag owns the cover, the pointer-follow tilt stays out of the way.
    if (press && press.cover) {
      onPointerMovePress(event);
      return;
    }
    if (!(event.target instanceof Element)) return;
    const cover = event.target.closest(CONFIG.coverSelectors);
    if (cover) {
      markCover(cover);
      tiltCover(cover, event.clientX, event.clientY);
    }
  }

  function onPointerOut(event) {
    if (press) return;
    if (!(event.target instanceof Element)) return;
    const cover = event.target.closest(CONFIG.coverSelectors);
    if (!cover) return;
    if (event.relatedTarget && cover.contains(event.relatedTarget)) return;
    untiltCover(cover);
  }

  function disarmCover() {
    if (armTimer) {
      clearTimeout(armTimer);
      armTimer = null;
    }
    if (armedCover) {
      armedCover.classList.remove('is-armed');
      const hint = armedCover.querySelector(':scope > .soda-folia-armed-hint');
      if (hint) hint.remove();
    }
    armedCover = null;
  }

  function armCover(cover) {
    disarmCover();
    armedCover = cover;
    cover.classList.add('is-armed');
    const hint = document.createElement('span');
    hint.className = 'soda-folia-armed-hint';
    hint.textContent = CONFIG.armedHintText;
    hint.style.pointerEvents = 'none';
    cover.appendChild(hint);
    armTimer = setTimeout(disarmCover, armTimeoutMs());
  }

  function onClick(event) {
    // A drag just ended on this cover: the gesture was a rotate, not a click.
    if (swallowNextClick) {
      swallowNextClick = false;
      return;
    }
    if (!(event.target instanceof Element)) return;
    const cover = event.target.closest(CONFIG.coverSelectors);
    if (!cover) {
      // Any click outside the armed cover lapses the arm.
      if (armedCover) disarmCover();
      return;
    }
    markCover(cover);
    if (settings.ripple) spawnRipple(cover, event.clientX, event.clientY);

    if (armedCover === cover) {
      // Second click on the same cover inside the window: this one is ours alone.
      disarmCover();
      event.preventDefault();
      event.stopPropagation();
      if (!overlay) return;
      if (overlay.isOpen) overlay.close('armed-click');
      else overlay.open();
      return;
    }

    // First click: ripple only. No preventDefault / no stopPropagation, so Soda's own handler
    // still runs; the cover is armed for CONFIG.armTimeoutMs.
    armCover(cover);
  }

  // ---------------------------------------------------------------------------------------
  // Debug HUD (bottom-left, above the overlay, pointer-events: none)
  // ---------------------------------------------------------------------------------------

  function hudValue(value) {
    return value === undefined || value === null || value === '' ? '-' : String(value);
  }

  function playerSummary() {
    const player = overlay ? overlay.state : null;
    if (!player) {
      return { mediaId: '-', isPlaying: '-', isLoading: '-', progress: '-', duration: '-', name: '-' };
    }
    const playable = player.mediaDetail && player.mediaDetail.playable;
    const yesNo = (value) => (typeof value === 'boolean' ? (value ? '是' : '否') : '-');
    const seconds = (value) => (typeof value === 'number' && isFinite(value) ? `${value.toFixed(1)}s` : '-');
    return {
      mediaId: hudValue(player.mediaId),
      isPlaying: yesNo(player.isPlaying),
      isLoading: yesNo(player.isLoading),
      progress: seconds(player.progressSeconds),
      duration: seconds(player.durationSeconds),
      name: hudValue(playable && (playable.name || (playable.track && playable.track.title))),
    };
  }

  /** One line per style that has been on screen for at least one sample: `min/avg fps`. */
  function perfLines() {
    const entries = Object.entries(diag.perfByMode);
    if (!entries.length) return ['FPS 采样：尚无（打开后每秒采样一次）'];
    const cells = entries.map(([mode, b]) => `${mode} ${b.min}/${Math.round(b.sum / Math.max(1, b.n))}${b.n > 2 ? `×${b.n}` : ''}`);
    const lines = [];
    for (let i = 0; i < cells.length; i += 3) lines.push(`FPS 采样：${cells.slice(i, i + 3).join(' · ')}`);
    return lines;
  }

  function hudText() {
    // After a finished F10 sweep the panel becomes the report itself: the per-style frame rates
    // are the only thing worth reading, and the long diagnostic block would push half of them
    // out of the visible area. It expires after half a minute so the report never hides the
    // normal diagnostics for the rest of the session.
    if (diag.bench && diag.bench.finishedAt && performance.now() - diag.bench.finishedAt < 30000) {
      const p = diag.perf || {};
      return [
        `[soda-folia 帧率巡测] ${diag.bench.count} 个样式 · 每个停留 6s · 取预热后的 1s 采样`,
        `画面 ${p.width || '?'}x${p.height || '?'}@${p.dpr || '?'} · GPU=${hudValue(diag.gpu)}`,
        ...perfLines(),
      ].join('\n');
    }    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const player = playerSummary();
    const iframe = overlay ? overlay.iframe : null;
    const opened = Boolean(overlay && overlay.isOpen);
    const elapsed = (since) => (since ? `${Math.round(performance.now() - since)}ms` : '-');

    const loadLine = diag.loadFired
      ? `已触发 · 耗时 ${diag.loadMs}ms（累计 ${diag.loadCount} 次）`
      : diag.createdAt
        ? `未触发（创建后 ${elapsed(diag.createdAt)}）`
        : '未触发（iframe 尚未创建）';
    const readyLine = diag.readyReceived
      ? `已收到 · 距最近一次打开 ${diag.readyMs}ms（累计 ${diag.readyCount} 次）`
      : diag.openedAt
        ? `未收到（打开后 ${elapsed(diag.openedAt)}）`
        : '未收到（尚未打开过可视化）';
    const transportLine = `${diag.transport.status}${diag.transport.ms === null ? '' : ` · ${diag.transport.ms}ms`}`;
    const power = audioTap.lastPower;
    const marked = document.querySelectorAll('.soda-folia-cover[data-soda-folia-cover="1"]').length;

    return [
      `[soda-folia 调试] ${now} · 可视化：${opened ? '打开' : '关闭'}`,
      `iframe URL：${hudValue(iframe ? iframe.src : null)}`,
      `iframe 实际 href：${hudValue(diag.iframeHref)}`,
      `iframe load：${loadLine}`,
      `ready 消息：${readyLine}`,
      `transport get(player)：${transportLine} · onUpdate 回调：${diag.onUpdateCount} 次`,
      `player：mediaId=${player.mediaId} · isPlaying=${player.isPlaying} · isLoading=${player.isLoading}`,
      `player：进度=${player.progress} · 时长=${player.duration} · 歌名=${player.name}`,
      `音频：analyser=${audioTap.taps.length ? `已挂 ${audioTap.taps.length} 个源` : '未挂上'} · 最近 power=${power === null ? '-' : power.toFixed(3)}` +
        (audioTap.ctxInfoCache ? ` · ctx=${audioTap.ctxInfoCache.state} t=${audioTap.ctxInfoCache.t}s` : ''),
      `歌词：内容=${diag.lyricContentChars === null ? '-' : `${diag.lyricContentChars} 字`} · 翻译=${diag.lyricTranslationChars === null ? '-' : `${diag.lyricTranslationChars} 字`}`,
      ...(diag.lyricSample ? [`歌词开头：${diag.lyricSample}`] : []),
      `FPS：${diag.perf ? diag.perf.fps : '-'} · 画面 ${diag.perf ? `${diag.perf.width}x${diag.perf.height}@${diag.perf.dpr}` : '-'} · GPU=${hudValue(diag.gpu)}`,
      `字幕时钟：Δt 平均 ${diag.perf && diag.perf.timeJitter ? diag.perf.timeJitter.mean : '-'}ms · 最大 ${diag.perf && diag.perf.timeJitter ? diag.perf.timeJitter.max : '-'}ms · >40ms 停顿 ${diag.perf && diag.perf.timeJitter ? diag.perf.timeJitter.stalls : '-'} 次/s`,
      `字幕每帧步进：平均 ${diag.perf && diag.perf.clockStep ? diag.perf.clockStep.mean : '-'}ms · 最大 ${diag.perf && diag.perf.clockStep ? diag.perf.clockStep.max : '-'}ms · >40ms 跳变 ${diag.perf && diag.perf.clockStep ? diag.perf.clockStep.stalls : '-'} 次/s · 倒退 ${diag.perf && diag.perf.clockStep ? diag.perf.clockStep.back : '-'} 次/s`,
      `时钟源：${hudValue(diag.clockSource)} · 与媒体差 ${diag.clockErrorMs === undefined ? '-' : `${diag.clockErrorMs}ms`} · 辉光量化=${diag.glowQuantized ? '开' : '关'}`,
      `帧节奏：帧间隔平均 ${diag.perf && diag.perf.frameGap ? diag.perf.frameGap.mean : '-'}ms · 最长 ${diag.perf && diag.perf.frameGap ? diag.perf.frameGap.max : '-'}ms · >40ms 卡帧 ${diag.perf && diag.perf.frameGap ? diag.perf.frameGap.big : '-'} 次/s`,
      `音频稳定：power ${diag.rate2 && diag.rate2.powerMin !== null ? `${diag.rate2.powerMin}~${diag.rate2.powerMax}` : '-'} · 选源切换 ${diag.rate2 ? diag.rate2.tapSwitch : '-'} 次/s · 大幅跳变 ${diag.rate2 ? diag.rate2.powerJump : '-'} 次/s · isPlaying 翻转 ${diag.rate2 ? diag.rate2.playFlip : '-'} 次/s`,
      `巡测：${diag.bench ? (diag.bench.running ? `进行中 ${diag.bench.index}/${diag.bench.count}` : `完成 ${diag.bench.count}/${diag.bench.count}`) : '未开始（F10 开始）'}`,
      `主页面开销：推流 ${diag.rate ? diag.rate.push : '-'} 次/s · 封面扫描 ${diag.rate ? diag.rate.sweep : '-'} 次/s（${diag.rate ? diag.rate.sweepMs : '-'} ms/s）`,
      `封面：已标记 ${marked} 个 · armed=${armedCover ? '是' : '否'}`,
      `关闭：${diag.closeCount || 0} 次 · 最近原因=${hudValue(diag.closeReason)}` +
        (diag.closeStack && diag.closeStack.length ? ` · ${diag.closeStack[0]}` : ''),
      ...diag.hostLog.map((line) => `host: ${line}`),
      ...perfLines(),
    ].join('\n');
  }

  class DebugHud {
    constructor() {
      this.element = null;
      this.timer = null;
      this.visible = false;
    }

    start() {
      if (!this.element) {
        const pre = document.createElement('pre');
        pre.className = 'soda-folia-hud';
        pre.id = 'soda-folia-hud';
        // Hidden by default now that the integration works; F9 (or
        // window.__sodaFolia.hud(true)) brings it back for diagnosis.
        pre.style.display = 'none';
        document.body.appendChild(pre);
        this.element = pre;
      }
      if (this.timer) return;
      this.timer = setInterval(() => this.refresh(), CONFIG.hudIntervalMs);
    }

    refresh() {
      if (!this.element || !this.visible) return;
      this.trackRate();
      this.element.textContent = hudText();
      // The panel can grow past its max-height; keep the newest lines visible.
      this.element.scrollTop = this.element.scrollHeight;
    }

    /** Turns the running counters into "per second" numbers for the HUD. */
    trackRate() {
      const now = performance.now();
      if (this.lastRateAt) {
        const dt = Math.max(0.001, (now - this.lastRateAt) / 1000);
        diag.rate = {
          push: Math.round((diag.pushed - (this.lastPushed || 0)) / dt),
          sweep: Math.round((diag.sweeps - (this.lastSweeps || 0)) / dt),
          sweepMs: Math.round((diag.sweepMs - (this.lastSweepMs || 0)) / dt),
        };
      }
      this.lastRateAt = now;
      this.lastPushed = diag.pushed;
      this.lastSweeps = diag.sweeps;
      this.lastSweepMs = diag.sweepMs;
      // Audio/state stability, also per second.
      const dt2 = Math.max(0.001, (now - (this.lastRate2At || now - 1000)) / 1000);
      diag.rate2 = {
        tapSwitch: Math.round(((diag.tapSwitches || 0) - (this.lastTapSwitches || 0)) / dt2),
        powerJump: Math.round(diag.powerJumps / dt2),
        playFlip: Math.round(diag.playFlips / dt2),
        powerMin: diag.powerMin === null ? null : Math.round(diag.powerMin * 100) / 100,
        powerMax: diag.powerMax === null ? null : Math.round(diag.powerMax * 100) / 100,
      };
      this.lastRate2At = now;
      this.lastTapSwitches = diag.tapSwitches || 0;
      diag.powerJumps = 0;
      diag.playFlips = 0;
      diag.powerMin = null;
      diag.powerMax = null;
    }

    setVisible(visible) {
      this.visible = Boolean(visible);
      if (!this.element) return;
      this.element.style.display = this.visible ? '' : 'none';
      if (this.visible) this.refresh();
    }
  }

  function onEscape(event) {
    if (event.key !== 'Escape' || !overlay || !overlay.isOpen) return;
    event.preventDefault();
    event.stopPropagation();
    overlay.close('esc');
  }

  // ---------------------------------------------------------------------------------------
  // SoDalia page inside Soda's settings route
  // ---------------------------------------------------------------------------------------
  // Soda's settings page (pages/Setting.vue) is a list of `.menu-item` blocks with a matching
  // `.nav-item` per block. We append our own to both: the nav entry scrolls to our block, and the
  // block is written here because the settings live in this script, not in Soda's stores.
  // The nodes are cloned from Soda's own, so its scoped CSS (the data-v-* attribute) still applies.

  function sodaliaRow(label, hint, control) {
    const row = document.createElement('div');
    row.className = 'sodalia-row';
    const text = document.createElement('div');
    text.className = 'sodalia-row-text';
    const name = document.createElement('span');
    name.className = 'sodalia-row-label';
    name.textContent = label;
    text.appendChild(name);
    if (hint) {
      const note = document.createElement('span');
      note.className = 'sodalia-row-hint';
      note.textContent = hint;
      text.appendChild(note);
    }
    row.append(text, control);
    return row;
  }

  // 对齐 Setting.vue：一个 .menu-item 是「标题 + Card」，两者间距 12px。
  function sodaliaCard(title, rows) {
    const group = document.createElement('div');
    group.className = 'sodalia-group';
    const head = document.createElement('div');
    head.className = 'sodalia-group-title';
    head.textContent = title;
    const card = document.createElement('div');
    card.className = 'sodalia-card';
    rows.forEach((row) => card.appendChild(row));
    group.append(head, card);
    return group;
  }

  function sodaliaSwitch(key) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'sodalia-check';
    input.checked = Boolean(settings[key]);
    input.setAttribute('aria-label', key);
    input.addEventListener('change', () => {
      settings[key] = input.checked;
      persistSettings();
    });
    return input;
  }

  function sodaliaKeys() {
    const wrap = document.createElement('div');
    wrap.className = 'sodalia-keys';
    ['F7', 'F8', 'F9', 'F10', 'Esc', '双击封面', '右键'].forEach((label) => {
      const key = document.createElement('span');
      key.className = 'sodalia-key';
      key.textContent = label;
      wrap.appendChild(key);
    });
    return wrap;
  }

  function sodaliaLink(href, text) {
    const link = document.createElement('a');
    link.className = 'sodalia-link';
    link.href = href;
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = text;
    return link;
  }

  /** 磁吸文字：每个字符一个 span，靠近指针时朝指针方向偏移（.mag-text span 的过渡负责回弹）。 */
  function buildMagText(text) {
    const wrap = document.createElement('div');
    wrap.className = 'mag-text';
    wrap.setAttribute('aria-label', text);
    Array.from(text).forEach((character) => {
      const span = document.createElement('span');
      if (character === ' ') {
        span.className = 'is-space';
        span.innerHTML = '&nbsp;';
      } else {
        span.textContent = character;
      }
      wrap.appendChild(span);
    });

    const letters = () => Array.from(wrap.querySelectorAll('span'));
    wrap.addEventListener('pointermove', (event) => {
      letters().forEach((span) => {
        const rect = span.getBoundingClientRect();
        const dx = event.clientX - (rect.left + rect.width / 2);
        const dy = event.clientY - (rect.top + rect.height / 2);
        const distance = Math.hypot(dx, dy) || 1;
        const pull = Math.max(0, 1 - distance / 90);
        const shift = pull * 7;
        span.style.transform = `translate(${((dx / distance) * shift).toFixed(2)}px, ${((dy / distance) * shift).toFixed(2)}px)`;
      });
    });
    wrap.addEventListener('pointerleave', () => {
      letters().forEach((span) => {
        span.style.transform = '';
      });
    });
    return wrap;
  }

  function sodaliaButton(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `sodalia-btn ${className}`.trim();
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  /**
   * 卸载 / 重装。
   *
   * The renderer cannot rewrite the asar it was loaded from, so "uninstall" means: stop taking
   * over the page (no cover effects, no overlay, no shortcuts) from the next start on, drop
   * everything injected right now, and print the one command that restores the official file.
   * "Reinstall" clears that flag and reloads the page, which re-runs this script.
   */
  function uninstallSodalia(statusNode) {
    try {
      localStorage.setItem(DISABLED_KEY, '1');
    } catch (error) {
      /* storage blocked: the session still tears down below */
    }
    try {
      if (overlay) overlay.close('uninstall');
    } catch (error) {
      /* the overlay may not exist */
    }
    const element = document.querySelector('.soda-folia-overlay');
    if (element) element.remove();
    const hudElement = document.getElementById('soda-folia-hud');
    if (hudElement) hudElement.remove();
    document.querySelectorAll('[data-soda-folia-cover="1"]').forEach((cover) => {
      cover.removeAttribute('data-soda-folia-cover');
      cover.classList.remove('soda-folia-cover', 'is-tilting', 'is-armed');
      cover.style.transform = '';
    });
    if (statusNode) {
      statusNode.textContent =
        '已卸载：本页面的接管已停止，下次启动汽水不会再注入。要彻底恢复官方原版，请关闭汽水后执行：' +
        'Copy-Item "D:\\Soda Music\\3.9.0\\resources\\main.asar.backup-original" "D:\\Soda Music\\3.9.0\\resources\\main.asar" -Force';
    }
  }

  function reinstallSodalia() {
    try {
      localStorage.removeItem(DISABLED_KEY);
    } catch (error) {
      /* storage blocked */
    }
    window.location.reload();
  }

  // ---------------------------------------------------------------------------------------
  // 设置页里新增的控件：三档选择、插件列表、插件安装面板
  // ---------------------------------------------------------------------------------------

  function sodaliaChoice(key, options) {
    const wrap = document.createElement('div');
    wrap.className = 'soda-folia-chip-row';
    options.forEach((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'soda-folia-quality-option' + (settings[key] === option.value ? ' is-active' : '');
      button.textContent = option.label;
      button.addEventListener('click', () => {
        settings[key] = option.value;
        persistSettings();
        Array.prototype.forEach.call(wrap.children, (child) => child.classList.remove('is-active'));
        button.classList.add('is-active');
      });
      wrap.appendChild(button);
    });
    return wrap;
  }

  /**
   * 给用户复制给 AI Agent 的提示词。
   * 这份文本与 docs/PLUGINS-PROMPT.md 完全一致；改一处要同步另一处。
   */
  const PLUGIN_PROMPT = [
    '你是一名前端工程师，为 SoDalia（汽水音乐 × Folia 歌词可视化的桌面集成）写一个插件。',
    'SoDalia 运行在汽水的渲染进程里；插件是纯数据文件，扩展名 .SODAadd，内容是一个 JSON 对象。',
    '下面这份规范就是契约，逐条照做；做不到的条目要在输出前的自检里说明（但不要输出说明文字）。',
    ,
    '===== 一、输出格式 =====',
    '只输出一个 JSON 对象。不要 markdown 围栏，不要前后解释，不要注释。字段与约束：',
    '  id          必填  kebab-case，^[a-z0-9]+(-[a-z0-9]+)*$，2–32 字符，全局唯一',
    '  name        必填  中文显示名，≤8 字',
    '  version     必填  语义化版本，如 1.0.0',
    '  author      必填  ≤16 字',
    '  description 必填  一句话，≤30 字，写“它做什么”，不要写“这是一个插件”',
    '  category    必填  只能取：可视化 | 交互 | 性能 | 工具（决定它在插件页的分类里出现在哪）',
    '  code        必填  插件主体 JS，必须是单行 JSON 字符串：换行写 \\n，双引号写 \\"，反斜杠写 \\\\',
    '整份文件必须能被 JSON.parse 解析；code 内不允许出现未转义的换行、双引号或控制字符。',
    '大小上限：整份 ≤ 32KB；code ≤ 12KB。超了就删功能，不要压缩成一行天书。',
    ,
    '===== 二、运行时 API（只有这些）=====',
    'code 由 new Function(\"sodalia\", code) 在严格模式下执行，拿到一个参数 sodalia：',
    ,
    'sodalia.version        string   SoDalia 版本，例如 \"1.5.0\"。要按版本分支就自己比较。',
    'sodalia.engine()       string   当前可视化引擎：\"folia\" 或 \"mineradio\"（可视化没打开时返回上一次的选择）',
    'sodalia.on(event, fn)  void     订阅事件；同一事件可订阅多次；没有 off，插件被删后监听自然消失。四个事件：',
    '  \"state\"   fn(state)  state = {',
    '               song: { id, name, artist, album, coverUrl, durationSeconds } | null,',
    '               isPlaying: boolean, isLoading: boolean,',
    '               progressSeconds: number, durationSeconds: number',
    '             }  播放状态变化时触发（换歌、暂停/播放、进度大幅跳变），约 1Hz 兜底推送',
    '  \"frame\"   fn(frame)  frame = {',
    '               time: number,         // 播放位置（秒），已按显示帧插值，可直接当时间轴用',
    '               power: number,        // 0..1 总能量',
    '               bass: number,         // 0..1 低频（38–165Hz）',
    '               mid: number,          // 0..1 中频（2.6–6.2kHz）',
    '               treble: number,       // 0..1 高频（6.2kHz+）',
    '               lowMid, vocal         // 0..1，可选，可能缺失，取值前判空',
    '             }  约 72Hz 推送（不是 144）；暂停时仍然推送，但 power/bass 会衰减到 0',
    '  \"open\"    fn({ engine })     可视化打开时触发一次',
    '  \"close\"   fn({ reason })      可视化关闭时触发一次；reason 是内部字符串，别依赖它的取值',
    ,
    'sodalia.storage.get(key, fallback)  any   读插件私有存储；键名会自动加上插件 id 前缀，不会污染别人',
    'sodalia.storage.set(key, value)     void  写；value 必须可 JSON 化（不要塞 DOM、函数、循环引用）',
    'sodalia.toast(text)                 void  写一条调试日志（F9 HUD 的 hostLog 里可见）；不要每帧调用',
    ,
    '注意：没有歌词接口。state 里不带歌词文本，也不要在插件里尝试解析歌词——需要“跟着唱”的效果，',
    '就用 frame 里的频段与 time 做视觉，或者用 state 的 progressSeconds 画进度。',
    ,
    '===== 三、允许画什么、画在哪里 =====',
    '- 只能用标准浏览器 API：DOM / CSS / Canvas2D / WebGL / 只读 Web Audio / rAF。',
    '- 必须自建一个 position: fixed 的根容器（建议 id: sodalia-plugin-<你的id>），自己管理 z-index：',
    '    普通装饰        z-index 2147481000 左右',
    '    需要交互的面板   z-index 2147482000 左右（仍要低于 SoDalia 自己的 2147483000）',
    '- 容器默认 pointer-events: none；只有真正需要点击的子元素才改成 auto。',
    '- 安全区：顶部 0–56px 是 SoDalia 的顶栏（返回/样式/设置），右下角 12px 是引擎切换，',
    '  右上角是“退出可视化”。你的 UI 不要压在这些地方，否则用户点不到。',
    '- 多屏 / 缩放：用 devicePixelRatio 缩放 canvas（canvas.width = cssW * dpr），',
    '  监听 window.resize 重新尺寸；不要假设窗口是 1920×1080。',
    '- 可访问性：交互元素用 <button>，带 aria-label；键盘可达；不要只靠颜色传达状态。',
    ,
    '===== 四、禁区（出现任何一条即不合格）=====',
    '- 网络：fetch / XMLHttpRequest / WebSocket / navigator.sendBeacon / 动态 <script> / 外链字体图片。',
    '- 存储：localStorage / sessionStorage / indexedDB / cookie（要持久化只用 sodalia.storage）。',
    '- 动态执行：eval / new Function / setTimeout(\"code\") / 内联事件属性。',
    '- 越权：改 document.body 之外的结构、读写汽水自己的 DOM、改 document.title、',
    '  覆盖 window 上的全局函数、改 SoDalia 自己的元素样式。',
    '- 资源：不要引入任何外部依赖；图标用内联 SVG（16–18px，stroke-width 1.6，currentColor）。',
    '- 重活：不要在 frame 里创建 DOM / canvas / 正则 / 大数组；不要 setInterval 小于 100ms。',
    ,
    '===== 五、性能契约 =====',
    '- 预算：frame 回调单次 ≤ 1ms；整份插件常驻内存 ≤ 8MB；DOM 节点 ≤ 40 个。',
    '- 一次性的准备（建 DOM、量尺寸、生成渐变）放在模块顶层或 open 回调里，只做一次。',
    '- 自己的动画用 rAF，不要用 setInterval 驱动绘制；rAF 句柄要存起来。',
    '- close 时：停 rAF、容器 display:none、可选地断开自己的 audio 节点；不要 remove 监听（SoDalia 会复用）。',
    '- 暂停（isPlaying=false）时：降低更新频率，别继续跑满帧；恢复播放要能自动接上。',
    '- 换歌（state.song.id 变化）时：重置与歌曲绑定的状态（进度、调色、缓存）。',
    ,
    '===== 六、视觉规范（与 SoDalia 一致，不要自创体系）=====',
    '颜色：底 rgba(20,20,24,.82) / 卡片 rgba(255,255,255,.06) / 描边 rgba(255,255,255,.09)',
    '      主文字 rgba(255,255,255,.92) / 次文字 rgba(255,255,255,.55) / 弱文字 rgba(255,255,255,.35)',
    '      强调色只有一个：#23d18b（汽水绿），只用于主操作、选中、状态指示',
    '字体：系统字体栈 \"PingFang SC\", \"Microsoft YaHei\", system-ui, sans-serif；正文 12–13px，',
    '      标题 14px/600；数字用 font-variant-numeric: tabular-nums',
    '尺寸：圆角 8–12px；控件高度 28px；行内边距 12px；行间距 8px',
    '动效：150–250ms；只表达状态变化，不做编排；prefers-reduced-motion 下关掉',
    '禁止：渐变文字、emoji 当图标、玻璃模糊当装饰、硬偏移投影（box-shadow 4px 4px 0）、单边色条、',
    '      同一页面里两套圆角、两种强调色。',
    ,
    '===== 七、数据与边界情况 =====',
    '- state.song 可能是 null（还没播放）：所有依赖歌曲的 UI 要能显示空态，不要抛错。',
    '- song.coverUrl 可能是跨域图：可以 <img> 显示，但不要 getImageData（canvas 会被 taint 并抛错）。',
    '- durationSeconds 可能是 0（直播 / 还没拿到时长）：做除法前判 0。',
    '- progressSeconds 会跳变（用户拖动进度条）：不要当单调递增用。',
    '- 频段值可能全为 0（静音 / 没有音频源）：视觉要能静止，不要 NaN。',
    '- time 是播放位置，不是墙钟时间：暂停时它不变，别拿它算动画相位；动画相位用 performance.now()。',
    ,
    '===== 八、三个参考实现 =====',
    'A) 极简（随低频呼吸的圆点）—— 用来校准 CODE 的颗粒度：',
    '{\"id\":\"beat-dot\",\"name\":\"节拍点\",\"version\":\"1.0.0\",\"author\":\"you\",',
    ' \"description\":\"右上角一颗随低频呼吸的圆点\",\"category\":\"可视化\",',
    ' \"code\":\"var el=null;function mount(){el=document.createElement(\\\"div\\\");',
    'el.style.cssText=\\\"position:fixed;right:16px;top:56px;width:12px;height:12px;border-radius:50%;',
    'background:#23d18b;pointer-events:none;transition:transform 80ms linear\\\";document.body.appendChild(el);}',
    'mount();sodalia.on(\\\"frame\\\",function(f){if(!el)return;el.style.transform=\\\"scale(\\\"+(',
    '1+(f.bass||0)*1.6).toFixed(3)+\\\")\\\";});\"}',
    '}',
    ,
    'B) 带 UI（右下角的歌曲卡片：封面 + 歌名 + 进度条，点击折叠）',
    '  要点：open 时建容器；state 更新文案与封面（img.onerror 兜底）；close 时 display:none；',
    '        进度条宽度用 progressSeconds/durationSeconds，判 0；折叠状态存 sodalia.storage。',
    ,
    'C) Canvas（底部一条频谱柱，DPR 适配）',
    '  要点：canvas.width = cssW*dpr；每帧只 fillRect 与 clearRect；柱数固定（例如 48）；',
    '        用 bass/mid/treble 合成曲线，不要每帧重建渐变；resize 时重建 canvas 尺寸。',
    ,
    '===== 九、交付前自检（逐条过，不要输出勾选结果）=====',
    '1. JSON.parse 能解析整份文件；code 里没有未转义换行/双引号。',
    '2. 没有 fetch / XHR / WebSocket / localStorage / eval / 外链资源。',
    '3. frame 回调里没有创建 DOM、canvas、正则或大数组；没有 setInterval < 100ms。',
    '4. close 时停掉 rAF 并隐藏容器；再次 open 能正常恢复（不能出现两份 UI）。',
    '5. song 为 null、时长为 0、频段全 0 三种情况都不抛错、不显示 NaN。',
    '6. 所有交互元素是 <button> 且有 aria-label；键盘能操作。',
    '7. 颜色、圆角、字号来自第六节，没有自创第二套。',
    '8. 输出只有那一个 JSON。',
    ,
    '===== 十、最后 =====',
    '按上面所有约束实现我下面描述的插件。如果我的描述与约束冲突，以约束为准，并在实现里用最小改动绕开。',
    '我的插件需求：「（在这里写你想要的插件，一两句话即可）」',
  ].join('\n');

  // ---------------------------------------------------------------------------------------
  // 插件市场：直接从 GitHub 仓库拉 plugins/index.json，一键安装
  // ---------------------------------------------------------------------------------------
  // 仓库：https://github.com/ShirakawaFM/SoDalia/tree/main/plugins
  // raw.githubusercontent 在国内偶发不可达，所以带一个 jsDelivr 兜底；索引缓存 6 小时。
  const MARKET = {
    owner: 'ShirakawaFM',
    repo: 'SoDalia',
    branch: 'main',
    dir: 'plugins',
    ttlMs: 6 * 60 * 60 * 1000,
    key: 'sodalia_market_index_v1',
  };

  function marketBase() {
    return 'https://raw.githubusercontent.com/' + MARKET.owner + '/' + MARKET.repo + '/' + MARKET.branch + '/' + MARKET.dir + '/';
  }

  function marketMirror() {
    return 'https://cdn.jsdelivr.net/gh/' + MARKET.owner + '/' + MARKET.repo + '@' + MARKET.branch + '/' + MARKET.dir + '/';
  }

  function readMarketCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(MARKET.key) || 'null');
      if (!raw || !Array.isArray(raw.plugins)) return null;
      if (Date.now() - Number(raw.at || 0) > MARKET.ttlMs) return null;
      return raw;
    } catch (error) {
      return null;
    }
  }

  function writeMarketCache(index) {
    try {
      localStorage.setItem(MARKET.key, JSON.stringify({ at: Date.now(), plugins: index.plugins || [] }));
    } catch (error) {
      /* storage blocked */
    }
  }

  async function fetchText(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.text();
  }

  /** 依次尝试 raw.githubusercontent → jsDelivr。 */
  async function fetchMarketIndex(force) {
    if (!force) {
      const cached = readMarketCache();
      if (cached) return cached.plugins;
    }
    const errors = [];
    for (const base of [marketMirror(), marketBase()]) {
      try {
        const text = await fetchText(base + 'index.json' + (force ? '?t=' + Date.now() : ''));
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed.plugins) ? parsed.plugins : [];
        writeMarketCache({ plugins: list });
        return list;
      } catch (error) {
        errors.push(String((error && error.message) || error));
      }
    }
    throw new Error(errors.join(' / ') || '无法连接插件市场');
  }

  async function fetchMarketPlugin(entry) {
    const file = String(entry.file || entry.id + '.SODAadd');
    const errors = [];
    for (const base of [marketMirror(), marketBase()]) {
      try {
        const text = await fetchText(base + encodeURIComponent(file));
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed.code !== 'string' || !parsed.id) throw new Error('插件文件格式不对');
        return parsed;
      } catch (error) {
        errors.push(String((error && error.message) || error));
      }
    }
    throw new Error(errors.join(' / ') || '下载失败');
  }

  function installPluginPayload(parsed) {
    const plugin = {
      id: String(parsed.id),
      name: String(parsed.name || parsed.id),
      version: String(parsed.version || '1.0.0'),
      author: String(parsed.author || ''),
      description: String(parsed.description || ''),
      category: String(parsed.category || '工具'),
      code: String(parsed.code),
    };
    plugins = plugins.filter((entry) => entry.id !== plugin.id).concat(plugin);
    savePlugins(plugins);
    runPlugin(plugin);
    refreshPluginList();
    return plugin;
  }

  /** 插件市场：标题 / 标签页 / 搜索 / 分类 / 双列卡片（照 DSH 插件市场那页的骨架）。 */
  function openPluginDialog(initialTab) {
    const state = { tab: initialTab || 'market', query: '', category: 'all' };
    const marketState = { loading: false, error: '', plugins: null };

    const backdrop = document.createElement('div');
    backdrop.className = 'sodalia-modal sodalia-market';

    const shell = document.createElement('div');
    shell.className = 'sodalia-market-shell';
    shell.setAttribute('role', 'dialog');
    shell.setAttribute('aria-modal', 'true');
    shell.setAttribute('aria-label', 'SoDalia 插件');
    shell.tabIndex = -1;

    const head = document.createElement('div');
    head.className = 'sd-mp-head';
    const headText = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'sd-mp-title';
    title.textContent = '插件';
    const sub = document.createElement('p');
    sub.className = 'sd-mp-sub';
    sub.textContent = '来自 GitHub 的社区插件，或你自己的 .SODAadd';
    headText.append(title, sub);
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'sodalia-modal-close';
    closeButton.setAttribute('aria-label', '关闭');
    closeButton.textContent = '\u00d7';
    head.append(headText, closeButton);

    const tabs = document.createElement('div');
    tabs.className = 'sd-mp-tabs';
    const tabButtons = {};
    [
      { id: 'market', label: '插件市场' },
      { id: 'installed', label: '已安装' },
      { id: 'add', label: '添加插件' },
    ].forEach((tab) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sd-mp-tab';
      button.textContent = tab.label;
      button.addEventListener('click', () => {
        state.tab = tab.id;
        render();
      });
      tabs.appendChild(button);
      tabButtons[tab.id] = button;
    });
    const tabsNote = document.createElement('span');
    tabsNote.className = 'sd-mp-tabs-note';
    tabsNote.textContent = '本页面内运行 · 只装你信得过的代码';
    tabs.appendChild(tabsNote);

    const body = document.createElement('div');
    body.className = 'sd-mp-body';

    // --- 市场面板 -----------------------------------------------------------------------------
    const marketPanel = document.createElement('div');
    marketPanel.className = 'sd-mp-panel';

    const marketBar = document.createElement('div');
    marketBar.className = 'sd-mp-search-row';
    const marketInfo = document.createElement('span');
    marketInfo.className = 'sd-mp-market-info';
    marketInfo.textContent = '来源：github.com/' + MARKET.owner + '/' + MARKET.repo + '/plugins';
    const refreshButton = sodaliaButton('重新检查', '', () => {
      loadMarket(true);
    });
    marketBar.append(marketInfo, refreshButton);

    const marketGrid = document.createElement('div');
    marketGrid.className = 'sd-mp-grid';
    marketPanel.append(marketBar, marketGrid);

    // --- 已安装面板 ---------------------------------------------------------------------------
    const installedPanel = document.createElement('div');
    installedPanel.className = 'sd-mp-panel';

    const searchRow = document.createElement('div');
    searchRow.className = 'sd-mp-search-row';
    const searchWrap = document.createElement('div');
    searchWrap.className = 'sd-mp-search';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索已安装的插件';
    searchInput.className = 'sd-mp-search-input';
    searchInput.addEventListener('input', () => {
      state.query = searchInput.value.trim().toLowerCase();
      renderInstalled();
    });
    searchWrap.appendChild(searchInput);
    const installedCount = document.createElement('span');
    installedCount.className = 'sd-mp-count';
    searchRow.append(searchWrap, installedCount);

    const catRow = document.createElement('div');
    catRow.className = 'sd-mp-cats';
    const catLabel = document.createElement('span');
    catLabel.className = 'sd-mp-cats-label';
    catLabel.textContent = '分类';
    catRow.appendChild(catLabel);
    const CATEGORIES = ['全部', '可视化', '交互', '性能', '工具'];
    const catButtons = [];
    CATEGORIES.forEach((category, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sd-mp-cat';
      button.textContent = category;
      button.addEventListener('click', () => {
        state.category = index === 0 ? 'all' : category;
        renderInstalled();
      });
      catRow.appendChild(button);
      catButtons.push({ button, category: index === 0 ? 'all' : category });
    });

    const grid = document.createElement('div');
    grid.className = 'sd-mp-grid';
    installedPanel.append(searchRow, catRow, grid);

    // --- 添加面板 -----------------------------------------------------------------------------
    const addPanel = document.createElement('div');
    addPanel.className = 'sd-mp-panel sd-mp-add';

    const step1 = document.createElement('div');
    step1.className = 'sd-mp-step';
    step1.textContent = '① 把这段提示词发给 AI Agent';
    const promptBox = document.createElement('textarea');
    promptBox.className = 'sodalia-prompt sd-mp-prompt';
    promptBox.readOnly = true;
    promptBox.value = PLUGIN_PROMPT;
    const step1Actions = document.createElement('div');
    step1Actions.className = 'sd-mp-actions';
    const copyButton = sodaliaButton('复制提示词', '', () => {
      promptBox.select();
      try {
        document.execCommand('copy');
        copyButton.textContent = '已复制';
        setTimeout(() => { copyButton.textContent = '复制提示词'; }, 1600);
      } catch (error) {
        /* 忽略 */
      }
    });
    step1Actions.appendChild(copyButton);

    const step2 = document.createElement('div');
    step2.className = 'sd-mp-step';
    step2.textContent = '② 把生成的 .SODAadd 装进来';
    const importCard = document.createElement('div');
    importCard.className = 'sd-mp-card sd-mp-card-import';
    const importIcon = document.createElement('div');
    importIcon.className = 'sd-mp-icon';
    importIcon.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"></path><path d="M8 8l4-4 4 4"></path><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"></path></svg>';
    const importText = document.createElement('div');
    importText.className = 'sd-mp-card-text';
    const importName = document.createElement('div');
    importName.className = 'sd-mp-name';
    importName.textContent = '选择 .SODAadd 文件';
    const importDesc = document.createElement('div');
    importDesc.className = 'sd-mp-desc';
    importDesc.textContent = '也接受 .json。安装后立即生效，可在「已安装」里开关或删除。';
    importText.append(importName, importDesc);
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.SODAadd,.json,application/json';
    fileInput.className = 'sodalia-file sd-mp-file';
    const cardBody = document.createElement('div');
    cardBody.className = 'sd-mp-card-body';
    cardBody.append(importIcon, importText);
    importCard.append(cardBody, fileInput);

    const status = document.createElement('div');
    status.className = 'sd-mp-status';

    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed.code !== 'string' || !parsed.id) throw new Error('缺少 id 或 code');
          const plugin = installPluginPayload(parsed);
          status.textContent = '已安装：' + plugin.name;
          state.tab = 'installed';
          render();
        } catch (error) {
          status.textContent = '安装失败：' + (error && error.message);
        }
      };
      reader.readAsText(file);
    });

    addPanel.append(step1, promptBox, step1Actions, step2, importCard, status);
    body.append(marketPanel, installedPanel, addPanel);
    shell.append(head, tabs, body);
    backdrop.appendChild(shell);
    document.body.appendChild(backdrop);

    // --- 通用卡片 -----------------------------------------------------------------------------
    function cardShell(plugin, options) {
      const card = document.createElement('div');
      card.className = 'sd-mp-card';

      const bodyRow = document.createElement('div');
      bodyRow.className = 'sd-mp-card-body';
      const icon = document.createElement('div');
      icon.className = 'sd-mp-icon';
      icon.innerHTML = options.icon || '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M12 3v3M12 18v3M3 12h3M18 12h3"></path></svg>';
      const text = document.createElement('div');
      text.className = 'sd-mp-card-text';
      const name = document.createElement('div');
      name.className = 'sd-mp-name';
      name.textContent = plugin.name || plugin.id;
      const meta = document.createElement('div');
      meta.className = 'sd-mp-meta';
      meta.textContent = [plugin.version, plugin.author].filter(Boolean).join(' · ') || plugin.id;
      text.append(name, meta);
      bodyRow.append(icon, text);

      const desc = document.createElement('div');
      desc.className = 'sd-mp-desc';
      desc.textContent = plugin.description || '（没有说明）';

      const foot = document.createElement('div');
      foot.className = 'sd-mp-foot';
      const source = document.createElement('span');
      source.className = 'sd-mp-source';
      source.textContent = options.source || '本地';

      foot.append(source);
      if (options.controls) foot.append(options.controls);
      const tag = document.createElement('span');
      tag.className = 'sd-mp-tag';
      tag.textContent = plugin.category || '工具';
      foot.append(tag);

      card.append(bodyRow, desc, foot);
      return card;
    }

    // --- 市场渲染 -----------------------------------------------------------------------------
    function marketCard(entry) {
      const installed = plugins.find((item) => item.id === entry.id);
      const controls = document.createElement('button');
      controls.type = 'button';
      controls.className = 'sd-mp-install';
      const sameVersion = installed && installed.version === entry.version;
      controls.textContent = sameVersion ? '已安装' : (installed ? '更新' : '安装');
      controls.disabled = Boolean(sameVersion);
      controls.addEventListener('click', async () => {
        controls.disabled = true;
        controls.textContent = '安装中…';
        try {
          const payload = await fetchMarketPlugin(entry);
          const plugin = installPluginPayload({
            ...payload,
            category: payload.category || entry.category,
          });
          marketState.plugins = marketState.plugins || [];
          renderMarket();
          refreshPluginList();
          log('market install', plugin.name);
          controls.textContent = '已安装';
        } catch (error) {
          controls.disabled = false;
          controls.textContent = '重试';
          marketState.error = String((error && error.message) || error);
          renderMarket();
        }
      });
      return cardShell(entry, { source: 'GitHub', controls, icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18c-4 1-4-2-6-2"></path><path d="M15 21v-3a3 3 0 0 0-.9-2.4c3-.3 5.9-1.5 5.9-6.6a5 5 0 0 0-1.4-3.5 4.6 4.6 0 0 0-.1-3.5s-1.1-.3-3.5 1.3a12 12 0 0 0-6 0C6.6 1.7 5.5 2 5.5 2a4.6 4.6 0 0 0-.1 3.5A5 5 0 0 0 4 9c0 5 2.9 6.3 5.9 6.6A3 3 0 0 0 9 18v3"></path></svg>' });
    }

    function renderMarket() {
      marketGrid.textContent = '';
      if (marketState.loading) {
        const loading = document.createElement('div');
        loading.className = 'sd-mp-empty';
        loading.textContent = '正在从 GitHub 拉取插件列表…';
        marketGrid.appendChild(loading);
        return;
      }
      if (marketState.error && (!marketState.plugins || marketState.plugins.length === 0)) {
        const failure = document.createElement('div');
        failure.className = 'sd-mp-empty';
        failure.textContent = '拉取失败：' + marketState.error + '（点「重新检查」重试）';
        marketGrid.appendChild(failure);
        return;
      }
      const list = marketState.plugins || [];
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sd-mp-empty';
        empty.textContent = '市场里还没有插件。可以在插件仓库提 PR 添加。';
        marketGrid.appendChild(empty);
        return;
      }
      list.forEach((entry) => marketGrid.appendChild(marketCard(entry)));
    }

    async function loadMarket(force) {
      if (marketState.loading) return;
      marketState.loading = true;
      marketState.error = '';
      renderMarket();
      try {
        marketState.plugins = await fetchMarketIndex(force);
      } catch (error) {
        marketState.error = String((error && error.message) || error);
      } finally {
        marketState.loading = false;
        renderMarket();
      }
    }

    // --- 已安装渲染 ---------------------------------------------------------------------------
    function installedCard(plugin) {
      const controls = document.createElement('div');
      controls.className = 'sd-mp-controls';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'sodalia-check';
      settings.pluginEnabled = settings.pluginEnabled || {};
      toggle.checked = settings.pluginEnabled[plugin.id] !== false;
      toggle.setAttribute('aria-label', '启用 ' + (plugin.name || plugin.id));
      toggle.addEventListener('change', () => {
        settings.pluginEnabled[plugin.id] = toggle.checked;
        persistSettings();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'sodalia-btn is-danger';
      remove.textContent = '删除';
      remove.addEventListener('click', () => {
        plugins = plugins.filter((entry) => entry.id !== plugin.id);
        savePlugins(plugins);
        refreshPluginList();
        renderInstalled();
      });
      controls.append(toggle, remove);
      return cardShell(plugin, { source: '本地', controls });
    }

    function renderInstalled() {
      grid.textContent = '';
      const query = state.query;
      const list = plugins.filter((plugin) => {
        if (state.category !== 'all' && (plugin.category || '工具') !== state.category) return false;
        if (!query) return true;
        return (plugin.name + ' ' + plugin.id + ' ' + (plugin.description || '')).toLowerCase().indexOf(query) >= 0;
      });
      installedCount.textContent = String(plugins.length);
      catButtons.forEach(({ button, category }) => {
        button.classList.toggle('is-active', category === state.category);
      });
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sd-mp-empty';
        empty.textContent = plugins.length === 0
          ? '还没有安装插件。去「插件市场」看看，或切到「添加插件」导入 .SODAadd。'
          : '没有匹配的插件。换个关键词或分类试试。';
        grid.appendChild(empty);
        return;
      }
      list.forEach((plugin) => grid.appendChild(installedCard(plugin)));
    }

    function render() {
      Object.keys(tabButtons).forEach((id) => {
        tabButtons[id].classList.toggle('is-active', state.tab === id);
      });
      marketPanel.hidden = state.tab !== 'market';
      installedPanel.hidden = state.tab !== 'installed';
      addPanel.hidden = state.tab !== 'add';
      if (state.tab === 'market' && marketState.plugins === null && !marketState.error) loadMarket(false);
      if (state.tab === 'installed') renderInstalled();
    }

    // --- 关闭 --------------------------------------------------------------------------------
    let closed = false;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    const close = () => {
      if (closed) return;
      closed = true;
      backdrop.classList.add('is-closing');
      document.removeEventListener('keydown', onKey, true);
      setTimeout(() => backdrop.remove(), 180);
    };
    closeButton.addEventListener('click', close);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    document.addEventListener('keydown', onKey, true);

    render();
    requestAnimationFrame(() => {
      backdrop.classList.add('is-open');
      shell.focus();
    });
  }

  function buildPluginSection() {
    const group = document.createElement('div');
    group.className = 'sodalia-group';

    const head = document.createElement('div');
    head.className = 'sodalia-group-title';
    head.textContent = '插件 · ' + plugins.length + ' 个（.SODAadd）';

    const card = document.createElement('div');
    card.className = 'sodalia-card';
    group.append(head, card);

    const row = document.createElement('div');
    row.className = 'sodalia-row';
    const text = document.createElement('div');
    text.className = 'sodalia-row-text';
    const label = document.createElement('span');
    label.className = 'sodalia-row-label';
    label.textContent = '管理插件';
    const hint = document.createElement('span');
    hint.className = 'sodalia-row-hint';
    hint.textContent = plugins.length
      ? '已安装 ' + plugins.length + ' 个：开关、搜索、删除都在插件页里'
      : '还没有插件。插件页里可以复制提示词让 AI 写一个，也可以直接导入 .SODAadd';
    text.append(label, hint);

    const actions = document.createElement('div');
    actions.className = 'soda-folia-chip-row';
    const manage = sodaliaButton('插件市场', '', () => openPluginDialog('market'));
    const add = sodaliaButton('+ 添加插件', '', () => openPluginDialog('add'));
    actions.append(manage, add);

    row.append(text, actions);
    card.appendChild(row);
    return group;
  }

  function buildSodaliaPage() {
    const page = document.createElement('div');
    page.className = 'sodalia-page';

    // 这一栏只放 SODALIA BY SHIRAKAWAFM 的磁吸字样 + 卸载 / 重装。
    const hero = document.createElement('div');
    hero.className = 'sodalia-hero';
    const badge = document.createElement('div');
    badge.className = 'sodalia-badge';
    badge.textContent = 'SD';
    const status = document.createElement('div');
    status.className = 'sodalia-status';
    const actions = document.createElement('div');
    actions.className = 'sodalia-actions';

    const installButton = sodaliaButton('重装', '', () => reinstallSodalia());
    let confirming = false;
    const uninstallButton = sodaliaButton('卸载', 'is-danger', () => {
      if (!confirming) {
        confirming = true;
        uninstallButton.textContent = '确认卸载';
        uninstallButton.classList.add('is-confirm');
        window.setTimeout(() => {
          confirming = false;
          uninstallButton.textContent = '卸载';
          uninstallButton.classList.remove('is-confirm');
        }, 15000);
        return;
      }
      uninstallSodalia(status);
      uninstallButton.textContent = '已卸载';
      uninstallButton.disabled = true;
    });
    if (sodaliaDisabled()) {
      uninstallButton.textContent = '已卸载';
      uninstallButton.disabled = true;
      status.textContent = '当前处于卸载状态：封面效果与可视化不会启动。点「重装」恢复。';
    }
    actions.append(installButton, uninstallButton);
    hero.append(badge, buildMagText(`SODALIA BY ${SODALIA.author}`), actions);
    page.appendChild(hero);
    page.appendChild(status);

    // 封面交互
    const armInput = document.createElement('input');
    armInput.type = 'number';
    armInput.className = 'sodalia-input';
    armInput.min = '1';
    armInput.max = '8';
    armInput.step = '0.5';
    armInput.value = String(Math.round(armTimeoutMs() / 100) / 10);
    armInput.addEventListener('change', () => {
      settings.armMs = Math.round(Math.min(8, Math.max(0.8, Number(armInput.value) || 3)) * 1000);
      armInput.value = String(settings.armMs / 1000);
      persistSettings();
    });
    page.appendChild(
      sodaliaCard('封面交互', [
        sodaliaRow('悬停 3D 倾斜', '指针跟随倾斜，preserve-3d + 0.2s 过渡', sodaliaSwitch('tilt')),
        sodaliaRow('按下回弹', '按下缩小并下沉，底部投影随之缩短', sodaliaSwitch('press')),
        sodaliaRow('拖拽旋转', '按住封面拖动做 3D 旋转，拖动不会误触进入可视化', sodaliaSwitch('dragRotate')),
        sodaliaRow('第二击等待（秒）', '首次点击后，在这个时间内再点同一封面才进入可视化', armInput),
      ]),
    );

    // 退出与调试
    page.appendChild(
      sodaliaCard('退出与调试', [
        sodaliaRow('右键退出可视化', '在可视化画面里点右键关闭', sodaliaSwitch('rightClickExit')),
        sodaliaRow('快捷键', '可视化内可用', sodaliaKeys()),
      ]),
    );

    // 性能
    const perfNote = document.createElement('div');
    perfNote.className = 'sodalia-row-hint';
    perfNote.textContent =
      '帧率上限、歌词画质、辉光量化、静态模式等在可视化画面顶栏的「设置」里调整（那是 Folia 自己的设置项）。';
    page.appendChild(sodaliaCard('性能与画质', [perfNote]));

    // 游戏模式
    page.appendChild(
      sodaliaCard('游戏模式', [
        sodaliaRow(
          '游戏模式',
          '',
          sodaliaChoice('gameMode', [
            { value: 'auto', label: '自动' },
            { value: 'on', label: '开启' },
            { value: 'off', label: '关闭' },
          ]),
        ),
      ]),
    );

    // 插件
    page.appendChild(buildPluginSection());

    // 更多（十项）
    page.appendChild(
      sodaliaCard('更多', [
        sodaliaRow('封面交互总开关', '关掉后只保留双击进入可视化', sodaliaSwitch('coverEffects')),
        sodaliaRow('点击水波', '', sodaliaSwitch('ripple')),
        sodaliaRow('默认引擎', '下次进入可视化用哪个引擎', sodaliaChoice('engine', [
          { value: 'folia', label: 'Folia' },
          { value: 'mineradio', label: 'Mineradio' },
        ])),
        sodaliaRow('底部字幕', '', sodaliaChoice('subtitleMode', [
          { value: 'translation', label: '仅译文' },
          { value: 'both', label: '原文+译文' },
        ])),
        sodaliaRow('退出二次确认', '避免误触关掉可视化', sodaliaSwitch('confirmExit')),
        sodaliaRow('自动收起顶栏', '鼠标闲置 3 秒后淡出', sodaliaSwitch('autoHideChrome')),
        sodaliaRow('启动显示调试 HUD', '', sodaliaSwitch('hudDefault')),
        sodaliaRow('全局快捷键', 'F6–F10 / Esc', sodaliaSwitch('hotkeys')),
        sodaliaRow('暂停时停动效', '暂停后封面不再倾斜/漂移', sodaliaSwitch('idlePause')),
        sodaliaRow('掉帧自动降档', '低于 45fps 时把歌词画质降到 0.75×', sodaliaSwitch('perfGuard')),
      ]),
    );

    // 关于：版本、项目地址、署名与许可
    const versionRow = document.createElement('div');
    versionRow.className = 'sodalia-row-hint';
    versionRow.textContent = `${SODALIA.name} ${SODALIA.version} · ${SODALIA.codename} · ${SODALIA.tagline}`;
    const repoRow = document.createElement('div');
    repoRow.className = 'sodalia-row';
    const repoLabel = document.createElement('span');
    repoLabel.className = 'sodalia-row-label';
    repoLabel.textContent = '项目地址';
    repoRow.append(repoLabel, sodaliaLink(SODALIA.repo, SODALIA.repo));

    const legal = document.createElement('div');
    legal.className = 'sodalia-legal';
    legal.append(
      document.createTextNode('可视化由 '),
      sodaliaLink(SODALIA.upstream, 'Folia（folia-major，作者 chthollyphile）'),
      document.createTextNode(' 提供，按 AGPL-3.0 授权使用；SoDalia 是非官方集成，与汽水音乐及 Folia 作者无隶属关系。'),
      document.createElement('br'),
      document.createTextNode('SoDalia 自身代码同样以 AGPL-3.0 发布。'),
    );
    page.appendChild(sodaliaCard('关于', [versionRow, repoRow, legal]));

    return page;
  }

  function mountSodaliaSettings() {
    try {
      mountSodaliaSettingsInner();
    } catch (error) {
      log('settings mount failed', String(error && error.message));
    }
  }

  function mountSodaliaSettingsInner() {
    const nav = document.querySelector('.setting .nav');
    const menu = document.querySelector('.setting .menu');
    if (!nav || !menu) return;
    if (nav.querySelector('.sodalia-nav-item')) return;
    const navTemplate = nav.querySelector('.nav-item');
    const menuTemplate = menu.querySelector('.menu-item');
    if (!navTemplate || !menuTemplate) return;

    const navItem = navTemplate.cloneNode(false);
    navItem.classList.add('sodalia-nav-item');
    navItem.textContent = SODALIA.name;

    const menuItem = menuTemplate.cloneNode(false);
    menuItem.classList.add('sodalia-menu-item');
    const titleTemplate = menuTemplate.querySelector('.title');
    const title = titleTemplate ? titleTemplate.cloneNode(false) : document.createElement('span');
    title.textContent = SODALIA.name;
    menuItem.appendChild(title);
    menuItem.appendChild(buildSodaliaPage());

    nav.appendChild(navItem);
    menu.appendChild(menuItem);

    navItem.addEventListener('click', () => {
      menuItem.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function startSodaliaSettings() {
    mountSodaliaSettings();
    setInterval(mountSodaliaSettings, 800);
  }

  function boot() {
    installStyles();
    // The settings page always mounts: it is also the place where a disabled install is repaired.
    startSodaliaSettings();
    watchGameMode();
    plugins.forEach(runPlugin);
    if (sodaliaDisabled()) {
      log('SoDalia is uninstalled: cover effects and the visualizer stay off');
      return;
    }
    overlay = new VisualizerOverlay(transport);
    hud = new DebugHud();
    hud.start();
    if (settings.hudDefault) hud.setVisible(true);
    sweepCovers();
    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('pointerup', endPress, true);
    window.addEventListener('pointercancel', endPress, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('playing', (event) => tapNativeElement(event.target), true);
    new MutationObserver(() => scheduleSweep()).observe(document.body, { childList: true, subtree: true });
    // Capture phase: Soda's own key handlers that stopPropagation cannot hide Esc from us.
    document.addEventListener('keydown', onEscape, true);
    // F9 toggles the debug HUD (hidden by default). F7/F8 are the visualizer's mode shortcuts;
    // while the parent page owns the focus they are forwarded into the frame, so the shortcuts
    // behave the same whichever document received the key.
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'F9') {
          event.preventDefault();
          hud.setVisible(!hud.visible);
          return;
        }
        if (event.key === 'F10') {
          event.preventDefault();
          if (overlay && overlay.isOpen) overlay.startBenchmark();
          return;
        }
        if (event.key === 'F11' && overlay && overlay.isOpen) {
          event.preventDefault();
          overlay.toggleImmersive();
          return;
        }
        if ((event.key === 'F7' || event.key === 'F8') && overlay && overlay.isOpen) {
          event.preventDefault();
          overlay.post({ type: 'key', key: event.key });
          return;
        }
        // F6 切换引擎（Folia ⇄ Mineradio）：顶栏那颗胶囊在 iframe 上方不好点时，用它更稳。
        if (event.key === 'F6' && overlay && overlay.isOpen) {
          event.preventDefault();
          overlay.switchEngine(currentEngine() === 'folia' ? 'mineradio' : 'folia', overlay.engineButton);
        }
      },
      true,
    );
    log('overlay ready (piggyback transport)');
  }

  window.__sodaFolia = {
    open: () => overlay && overlay.open(),
    close: () => overlay && overlay.close(),
    toggle: () => overlay && overlay.isOpen ? overlay.close() : overlay && overlay.open(),
    isOpen: () => Boolean(overlay && overlay.isOpen),
    isArmed: () => Boolean(armedCover),
    hud: (visible) => hud && hud.setVisible(visible),
    diag: () => JSON.parse(JSON.stringify(diag)),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
