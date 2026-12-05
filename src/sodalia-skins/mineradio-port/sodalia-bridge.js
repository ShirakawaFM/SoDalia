/*
 * SoDalia × Mineradio 桥
 *
 * Mineradio 的 `public/` 是**原样**搬过来的（Three.js + 105 个模块 + 原 index.html），
 * 这个文件只做它在 Electron 里本来依赖、而在汽水 iframe 里不存在的那几件事：
 *
 *   1. 播放时钟：它的歌词/镜头都读全局 `audio.currentTime`（见 02-visual/14 §stageLyricPlaybackSeconds）
 *      → 把 `audio` 换成一个代理，currentTime 返回汽水的时间。
 *   2. 频谱：它读 `analyser.getByteFrequencyData`，再由自己的 beatBandRms 算频段
 *      → 用父页推来的 FFT 填进它的数组，保留它原有的分析逻辑（不替换、不改写）。
 *   3. 网络：歌词/beatmap 走 `/api/*`，这里全部桩掉——歌词由父页直接给，交给它自己的
 *      `parseLyricText` / `parseYrcText` / `finalizeLyricLineDurations` / `attachLyricTranslations` 解析。
 *   4. 外观：只留 `#canvas-container`（WebGL 舞台），把客户端外壳隐藏。
 *   5. 出错可观测：任何异常都 post 给父页 HUD，否则 iframe 里一片黑无从查起。
 */
(function () {
  'use strict';

  var parentWindow = window.parent;
  var root = {
    time: 0,
    duration: 0,
    playing: false,
    spectrum: null,
    state: null,
    ready: false,
  };
  window.__SODALIA_BRIDGE__ = root;

  function diag(line) {
    try {
      parentWindow.postMessage({ type: 'diag', line: String(line).slice(0, 200) }, '*');
    } catch (error) {
      /* 父页不在 */
    }
  }

  window.addEventListener('error', function (event) {
    diag('mineradio error: ' + (event.message || '') + ' @' + (event.filename || '') + ':' + (event.lineno || 0));
  });
  window.addEventListener('unhandledrejection', function (event) {
    diag('mineradio rejection: ' + String((event.reason && event.reason.message) || event.reason || ''));
  });

  // ------------------------------------------------------------------------------------
  // 1. 网络桩：它的歌词/beatmap/封面代理都走 /api/*
  // ------------------------------------------------------------------------------------
  var API_STUB = '{}';
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') === 0 || url.indexOf('api/') === 0) {
      return Promise.resolve(new Response(API_STUB, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return nativeFetch ? nativeFetch(input, init) : Promise.reject(new Error('fetch unavailable'));
  };

  var nativeOpen = XMLHttpRequest.prototype.open;
  var nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__sodaliaApi = String(url || '').indexOf('/api/') === 0 || String(url || '').indexOf('api/') === 0;
    return nativeOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__sodaliaApi) {
      var self = this;
      setTimeout(function () {
        try {
          Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
          Object.defineProperty(self, 'status', { value: 200, configurable: true });
          Object.defineProperty(self, 'responseText', { value: API_STUB, configurable: true });
          Object.defineProperty(self, 'response', { value: API_STUB, configurable: true });
          if (typeof self.onreadystatechange === 'function') self.onreadystatechange();
          if (typeof self.onload === 'function') self.onload();
        } catch (error) {
          /* 忽略 */
        }
      }, 0);
      return;
    }
    return nativeSend.apply(this, arguments);
  };

  // 启动动画跳过（它自己的 preload-mode 认这个键）
  try {
    localStorage.setItem('mineradio-startup-fast-skip-v1', '1');
  } catch (error) {
    /* 忽略 */
  }

  // ------------------------------------------------------------------------------------
  // 2. 只留舞台
  // ------------------------------------------------------------------------------------
  // 只藏掉"它不是播放器"的部分：桌面窗口标题栏、启动动画、使用引导。
  // 其余 UI（FX 面板、预设网格、歌词布局、可视化设置）**全部保留** —— 那些就是
  // Mineradio 的可视化功能入口，藏掉就等于把功能阉了。
  var style = document.createElement('style');
  style.textContent = [
    'html, body { background: #05070a !important; }',
    '#desktop-titlebar, #startup-splash, #splash-canvas, #visual-guide-canvas, #idle-guide-canvas { display: none !important; }',
    // 汽水自己已经有一层播放控制；它的底部播放条/左侧资料库在这里没有意义，收起来但不影响可视化面板
    '#playback-dock, #player-dock, #library-sidebar, #soda-conflict-bar { display: none !important; }',
  ].join('\n');
  (document.head || document.documentElement).appendChild(style);

  // ------------------------------------------------------------------------------------
  // 3. 歌词：交给它自己的解析器
  // ------------------------------------------------------------------------------------
  function applyLyrics(state) {
    var content = state && typeof state.lyricContent === 'string' ? state.lyricContent : '';
    if (!content.trim()) return;
    if (root.lyricKey === content && root.lyricOk) return;

    try {
      // 三种常见形态：YRC/KRC（[startMs,durMs]<字标签>）、QRC（[mm:ss]<字标签>）、纯 LRC。
      // 有字标签但没有毫秒行首的，先剥掉标签再交给 LRC 解析器——否则标签会被当成歌词显示。
      var hasTags = /<[^<>\n]*\d[^<>\n]*>/.test(content);
      var krcHeader = /^\[\d+,\d+\]/m.test(content);
      var isYrc = hasTags && krcHeader;
      var lines = null;
      if (isYrc && typeof parseYrcText === 'function') {
        lines = parseYrcText(content);
      } else if (typeof parseLyricText === 'function') {
        lines = parseLyricText(hasTags ? content.replace(/<[^<>\n]*>/g, '') : content);
      }
      if (!lines || !lines.length) {
        diag('lyrics: parser produced 0 lines');
        return;
      }
      if (typeof finalizeLyricLineDurations === 'function') finalizeLyricLineDurations(lines);

      var translation = state.lyricTranslation;
      if (translation && typeof translation === 'string' && translation.trim()
          && typeof buildLyricTranslationPayload === 'function'
          && typeof attachLyricTranslations === 'function') {
        var payload = buildLyricTranslationPayload({ lrc: translation, tlyric: translation });
        var merged = attachLyricTranslations(lines, payload);
        if (merged && merged.length) lines = merged;
      }

      // 兜底：不管走的是哪个解析分支，行文本与字级文本里都不允许残留 <...> 标签
      var tagPattern = /<[^<>]*>/g;
      lines.forEach(function (line) {
        if (typeof line.text === 'string') line.text = line.text.replace(tagPattern, '').trim();
        if (Array.isArray(line.words)) {
          line.words.forEach(function (word) {
            if (typeof word.text === 'string') word.text = word.text.replace(tagPattern, '');
          });
        }
      });

      window.lyricsLines = lines;
      root.lyricKey = content;
      root.lyricOk = true;
      diag('lyrics: ' + lines.length + ' lines (' + (isYrc ? 'yrc' : 'lrc') + ')');
    } catch (error) {
      diag('lyrics failed: ' + (error && error.message));
    }
  }

  // ------------------------------------------------------------------------------------
  // 4. 播放时钟 / 频谱：写进它的全局
  // ------------------------------------------------------------------------------------
  var fakeAudio = {
    __sodaliaFake: true,
    volume: 1,
    muted: false,
    readyState: 4,
    src: '',
    play: function () { return Promise.resolve(); },
    pause: function () {},
    load: function () {},
    addEventListener: function () {},
    removeEventListener: function () {},
    dispatchEvent: function () { return true; },
  };
  Object.defineProperty(fakeAudio, 'currentTime', {
    configurable: true,
    get: function () { return root.time; },
    set: function () {},
  });
  Object.defineProperty(fakeAudio, 'paused', {
    configurable: true,
    get: function () { return !root.playing; },
  });
  Object.defineProperty(fakeAudio, 'duration', {
    configurable: true,
    get: function () { return root.duration || 0; },
  });

  function makeAnalyser() {
    var shim = {
      fftSize: 2048,
      frequencyBinCount: 1024,
      smoothingTimeConstant: 0.1,
      minDecibels: -100,
      maxDecibels: -30,
      connect: function () {},
      disconnect: function () {},
      getByteFrequencyData: function (array) {
        if (!array) return;
        var spectrum = root.spectrum;
        if (spectrum && spectrum.length) {
          var ratio = spectrum.length / array.length;
          for (var i = 0; i < array.length; i += 1) {
            array[i] = spectrum[Math.min(spectrum.length - 1, Math.floor(i * ratio))];
          }
        } else {
          array.fill(0);
        }
      },
      getByteTimeDomainData: function (array) {
        if (!array) return;
        // 用频段能量合成一条"像波形"的曲线，够它的 RMS 分支用
        var level = root.bands ? Math.min(1, root.bands.power) : 0;
        for (var i = 0; i < array.length; i += 1) {
          array[i] = 128 + Math.sin((i / array.length) * Math.PI * 8) * level * 60;
        }
      },
      getFloatFrequencyData: function (array) {
        if (!array) return;
        array.fill(-100);
      },
    };
    return shim;
  }

  var fakeCtx = {
    state: 'running',
    sampleRate: 44100,
    currentTime: 0,
    resume: function () { return Promise.resolve(); },
    suspend: function () { return Promise.resolve(); },
    createAnalyser: makeAnalyser,
    createGain: function () {
      return { gain: { value: 1, setValueAtTime: function () {}, linearRampToValueAtTime: function () {} }, connect: function () {}, disconnect: function () {} };
    },
  };

  function installGlobals() {
    // 它自己会在播放时 new Audio()，这里持续压住，保证 currentTime 永远来自汽水。
    if (!window.audio || !window.audio.__sodaliaFake) window.audio = fakeAudio;
    window.playing = root.playing;
    if (!window.analyser) window.analyser = makeAnalyser();
    if (!window.beatAnalyser) window.beatAnalyser = makeAnalyser();
    if (!window.audioCtx) window.audioCtx = fakeCtx;
  }

  setInterval(installGlobals, 400);
  installGlobals();

  // ------------------------------------------------------------------------------------
  // 5. 父页消息
  // ------------------------------------------------------------------------------------
  window.addEventListener('message', function (event) {
    var message = event.data;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'state') {
      var state = message.state || {};
      root.state = state;
      root.duration = Number(state.durationSeconds) || 0;
      root.playing = Boolean(state.isPlaying);
      if (state.isPlaying) root.time = Number(state.progressSeconds) || root.time;
      applyLyrics(state);
    } else if (message.type === 'frame') {
      root.time = Number(message.time) || 0;
      root.bands = {
        power: Number(message.power) || 0,
        bass: Number(message.bass) || 0,
        mid: Number(message.mid) || 0,
        treble: Number(message.treble) || 0,
      };
      if (message.spectrum) root.spectrum = message.spectrum;
    }
  });

  // ------------------------------------------------------------------------------------
  // 6. 就绪 + 性能上报
  // ------------------------------------------------------------------------------------
  var frames = 0;
  var since = performance.now();
  function tickPerf() {
    frames += 1;
    var now = performance.now();
    if (now - since >= 1000) {
      parentWindow.postMessage({ type: 'perf', engine: 'mineradio', fps: Math.round((frames * 1000) / (now - since)), mode: 'stage' }, '*');
      frames = 0;
      since = now;
    }
    requestAnimationFrame(tickPerf);
  }

  function announce() {
    root.ready = true;
    var canvas = document.querySelector('#canvas-container canvas');
    diag('mineradio loaded: canvas=' + (canvas ? canvas.width + 'x' + canvas.height : 'none')
      + ' audio=' + (window.audio && window.audio.__sodaliaFake ? 'bridge' : typeof window.audio)
      + ' analyser=' + (window.analyser ? 'ok' : 'none'));
    parentWindow.postMessage({ type: 'ready' }, '*');
    requestAnimationFrame(tickPerf);
  }

  if (document.readyState === 'complete') {
    setTimeout(announce, 1200);
  } else {
    window.addEventListener('load', function () { setTimeout(announce, 1200); });
  }
})();
