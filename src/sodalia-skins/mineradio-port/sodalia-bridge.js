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
  // 只要它的**可视化模块**：像 Folia 一样，一页干净的舞台。
  // 隐藏 Mineradio 自己的仪表盘、资料库、播放条、面板、标题栏……只留 WebGL 画布，
  // 再用它自己的 setImmersiveMode(true) 进入沉浸态（镜头 / 粒子 / 3D 歌词都在这一态）。
  var settingStyles = document.createElement('style');
  settingStyles.textContent = [
    '.sodalia-mr-settings { position: fixed; left: 12px; top: 12px; z-index: 2147483600; font: 13px/1.4 "PingFang SC","Microsoft YaHei",system-ui,sans-serif; }',
    '@keyframes sodaliaFadeInDown { from { opacity: 0; transform: translateY(calc(var(--distance, 20px) * -1)); } to { opacity: 1; transform: translateY(0); } }',
    '.sodalia-mr-pill { animation: sodaliaFadeInDown var(--duration, .8s) ease-out both; padding: 6px 12px; border: 1px solid rgba(255,255,255,.22); border-radius: 999px; background: rgba(0,0,0,.55); color: #fff; cursor: pointer; opacity: .68; }',
    '.sodalia-mr-pill:hover { opacity: 1; border-color: rgba(247,201,24,.6); }',
    '.sodalia-mr-panel { display: none; margin-top: 8px; width: 320px; padding: 12px; border: 1px solid rgba(255,255,255,.1); border-radius: 12px; background: rgba(10,12,16,.94); color: rgba(255,255,255,.88); }',
    '.sodalia-mr-panel.is-open { display: block; animation: sodaliaFadeInDown var(--duration, .8s) ease-out both; }',
    '.sodalia-mr-title { font-size: 12px; font-weight: 600; letter-spacing: .08em; color: rgba(247,201,24,.85); margin: 2px 0 8px; }',
    '.sodalia-mr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }',
    '.sodalia-mr-item { animation: sodaliaFadeInDown var(--duration, .8s) ease-out both; padding: 6px 8px; border: 1px solid rgba(255,255,255,.12); border-radius: 8px; background: rgba(255,255,255,.04); color: rgba(255,255,255,.82); font-size: 12px; text-align: left; cursor: pointer; }',
    '.sodalia-mr-item:hover { background: rgba(255,255,255,.1); }',
    '.sodalia-mr-item.is-active { border-color: rgba(247,201,24,.75); background: rgba(247,201,24,.16); color: #fff; }',
    '.sodalia-mr-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }',
    '.sodalia-mr-range { width: 170px; accent-color: #f7c918; }',
  ].join('\n');
  (document.head || document.documentElement).appendChild(settingStyles);

  var style = document.createElement('style');
  style.textContent = [
    'html, body { background: #05070a !important; overflow: hidden !important; }',
    'body > * { visibility: hidden !important; }',
    'body > .sodalia-mr-settings { visibility: visible !important; }',
    '#canvas-container { visibility: visible !important; position: fixed !important; inset: 0 !important; }',
    '#canvas-container canvas { visibility: visible !important; }',
    // 歌词舞台是一个空的定位容器（歌词画在 WebGL 里），它的尺寸被用来算歌词的缩放与相机基准。
    // 之前它跟外壳一起被藏了，全屏时量到 0×0，歌词就"消失"了。
    '#stage-lyrics { visibility: visible !important; position: fixed !important; inset: 0 !important; pointer-events: none !important; }',
  ].join('\n');
  (document.head || document.documentElement).appendChild(style);

  // ------------------------------------------------------------------------------------
  // 尺寸对账：全屏 / 改窗口后，让 WebGL 画布、相机与歌词舞台重新对齐
  // ------------------------------------------------------------------------------------
  // Mineradio 自己的 resize 处理在切全屏这一瞬间可能先于布局完成触发，画布缓冲还停在旧尺寸，
  // 于是歌词被画到视口外——用户看到的就是"全屏后歌词没了"。这里在 resize / fullscreenchange
  // 之后补一次对账（延迟到下一帧再量，并再补一次 240ms 后的），幂等，只修不一致的情况。
  var lastViewport = { w: 0, h: 0 };

  function reconcileViewport(why) {
    var w = window.innerWidth;
    var h = window.innerHeight;
    if (!w || !h) return;

    var canvas = document.querySelector('#canvas-container canvas');
    if (canvas) {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var wantW = Math.round(w * dpr);
      var wantH = Math.round(h * dpr);
      // 只在明显不一致时改，避免和它自己的 setSize 打架
      if (canvas.width !== wantW || canvas.height !== wantH) {
        canvas.width = wantW;
        canvas.height = wantH;
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
      }
    }

    // 相机纵横比 + 歌词舞台基准（用它自己的函数，拿不到就跳过）
    try {
      if (window.camera && typeof window.camera.updateProjectionMatrix === 'function') {
        window.camera.aspect = w / h;
        window.camera.updateProjectionMatrix();
      }
      if (window.renderer && typeof window.renderer.setSize === 'function') {
        window.renderer.setSize(w, h, false);
      }
    } catch (error) {
      /* 它的构造函数签名可能不同，忽略 */
    }

    try {
      if (typeof window.requestStageLyricCameraSnap === 'function') window.requestStageLyricCameraSnap(0);
      if (typeof window.refreshStageLyricLayout === 'function') window.refreshStageLyricLayout();
      if (typeof window.setStageLyricViewBasisFromCameraOrQuaternion === 'function') {
        window.setStageLyricViewBasisFromCameraOrQuaternion(window.camera && window.camera.quaternion);
      }
    } catch (error) {
      /* 歌词模块还没加载完 */
    }

    if (lastViewport.w !== w || lastViewport.h !== h) {
      lastViewport.w = w;
      lastViewport.h = h;
      diag('viewport ' + w + 'x' + h + ' (' + why + ')');
    }
  }

  function scheduleReconcile(why) {
    requestAnimationFrame(function () {
      reconcileViewport(why);
      setTimeout(function () { reconcileViewport(why + '+240ms'); }, 240);
    });
  }

  window.addEventListener('resize', function () { scheduleReconcile('resize'); });
  document.addEventListener('fullscreenchange', function () { scheduleReconcile('fullscreenchange'); });
  document.addEventListener('webkitfullscreenchange', function () { scheduleReconcile('webkitfullscreen'); });
  // 进入沉浸态 / 关掉可视化时也补一次
  window.addEventListener('message', function (event) {
    var message = event.data;
    if (message && (message.type === 'state' || message.type === 'key')) scheduleReconcile('message');
  });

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
      // 让它的歌词舞台立刻按当前时间重排一次，而不是等下一轮内部 tick
      try {
        if (typeof window.tickLyricsParticles === 'function') window.tickLyricsParticles();
        if (typeof window.refreshStageLyricLayout === 'function') window.refreshStageLyricLayout();
      } catch (error) { /* 模块还没就绪 */ }
      root.lyricKey = content;
      root.lyricOk = true;
      diag('lyrics: ' + lines.length + ' lines (' + (isYrc ? 'yrc' : 'lrc') + ')');
    } catch (error) {
      diag('lyrics failed: ' + (error && error.message));
    }
  }

  // ------------------------------------------------------------------------------------
  // 封面：喂给它的 applyCoverCanvas（02-visual/15-ripples-cover-depth.js:559）
  //   · 它内部只做 coverTex.image = canvas 的纹理上传（跨域 canvas 允许上传，不需要读像素）
  //   · 深度/边缘图缺失时它会自动退回中性边缘，所以 tainted 的图也能用，只是浮雕弱一点
  //   · 先试 crossOrigin='anonymous'（能拿到干净 canvas 时用它的完整路径），失败再退普通加载
  // ------------------------------------------------------------------------------------
  function pushCover(img, url, tainted) {
    try {
      if (typeof applyCoverCanvas !== 'function') {
        diag('cover: applyCoverCanvas missing');
        return;
      }
      var size = 512;
      var canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      var context = canvas.getContext('2d');
      context.drawImage(img, 0, 0, size, size);
      applyCoverCanvas(canvas, url, { coverKey: url, deferHeavy: true, seamlessTrackSwitch: true });
      root.coverApplied = true;
      diag('cover: applied' + (tainted ? ' (tainted → neutral depth)' : ' (cors)'));
    } catch (error) {
      diag('cover failed: ' + (error && error.message));
    }
  }

  function feedCover(state) {
    var song = state && state.song;
    var url = song && song.coverUrl;
    if (!url) return;
    if (root.coverUrl === url && root.coverApplied) return;
    root.coverUrl = url;

    var clean = new Image();
    clean.crossOrigin = 'anonymous';
    clean.onload = function () { pushCover(clean, url, false); };
    clean.onerror = function () {
      // 图床不给 CORS 头时，crossOrigin 的加载会失败：退回普通加载（canvas 会 taint，但纹理仍可上传）
      var plain = new Image();
      plain.onload = function () { pushCover(plain, url, true); };
      plain.onerror = function () { diag('cover: image load failed'); };
      plain.src = url;
    };
    clean.src = url;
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
      feedCover(state);
    } else if (message.type === 'key') {
      if (message.key === 'F7') cyclePreset(-1);
      else if (message.key === 'F8') cyclePreset(1);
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

  // 13 套视觉预设（presetMeta 顺序）：F7 / F8 循环，和 Folia 那边"上下一个样式"的手感一致。
  var PRESET_COUNT = 13;
  function cyclePreset(delta) {
    try {
      var current = (typeof fx !== 'undefined' && fx && typeof fx.preset === 'number') ? fx.preset : 5;
      var next = ((current + delta) % PRESET_COUNT + PRESET_COUNT) % PRESET_COUNT;
      if (typeof setPreset !== 'function') { diag('setPreset missing'); return; }
      setPreset(next);
      var name = (typeof presetMeta !== 'undefined' && presetMeta[next] && presetMeta[next].name) || String(next);
      diag('预设 ' + (next + 1) + '/' + PRESET_COUNT + ' · ' + name);
    } catch (error) {
      diag('preset switch failed: ' + (error && error.message));
    }
  }

  // ------------------------------------------------------------------------------------
  // 设置面板：和 Folia 顶栏那颗「设置」同一套语言，切的是 Mineradio 自己的预设与强度
  // ------------------------------------------------------------------------------------
  function buildSettingsUi() {
    if (document.querySelector('.sodalia-mr-settings')) return;

    var host = document.createElement('div');
    host.className = 'sodalia-mr-settings';

    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'sodalia-mr-pill';
    pill.textContent = '设置';

    var panel = document.createElement('div');
    panel.className = 'sodalia-mr-panel';

    host.appendChild(pill);
    host.appendChild(panel);
    document.body.appendChild(host);

    pill.addEventListener('click', function (event) {
      event.stopPropagation();
      panel.classList.toggle('is-open');
    });

    function render() {
      var meta = (typeof presetMeta !== 'undefined' && presetMeta) || [];
      var current = (typeof fx !== 'undefined' && fx && typeof fx.preset === 'number') ? fx.preset : -1;
      panel.textContent = '';

      var title = document.createElement('div');
      title.className = 'sodalia-mr-title';
      title.textContent = '视觉预设 · ' + meta.length + ' 套（F7/F8 也可切换）';
      panel.appendChild(title);

      var grid = document.createElement('div');
      grid.className = 'sodalia-mr-grid';
      meta.forEach(function (entry, index) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'sodalia-mr-item' + (index === current ? ' is-active' : '');
        button.textContent = (index + 1) + '. ' + entry.name;
        button.title = entry.desc || '';
        button.addEventListener('click', function () {
          if (typeof setPreset === 'function') setPreset(index);
          render();
        });
        grid.appendChild(button);
      });
      panel.appendChild(grid);

      var row = document.createElement('div');
      row.className = 'sodalia-mr-row';
      var label = document.createElement('span');
      label.textContent = '强度';
      var range = document.createElement('input');
      range.type = 'range';
      range.min = '0.2';
      range.max = '1.8';
      range.step = '0.05';
      range.className = 'sodalia-mr-range';
      range.value = (typeof fx !== 'undefined' && fx && typeof fx.intensity === 'number') ? fx.intensity : 1;
      range.addEventListener('input', function () {
        if (typeof fx !== 'undefined' && fx) fx.intensity = Number(range.value);
        if (typeof syncFxUniforms === 'function') syncFxUniforms();
      });
      row.appendChild(label);
      row.appendChild(range);
      panel.appendChild(row);
    }

    render();
    // 不再每 1.5s 整块重建面板：那样按钮会被反复销毁重建，看起来一直在"跳"。
    // 只在面板被打开时同步一次选中态（改预设后由各自的点击处理刷新）。
    pill.addEventListener('click', function () {
      if (panel.classList.contains('is-open')) render();
    });
  }

  var immersiveTries = 0;

  function enterImmersive() {
    try {
      if (typeof setImmersiveMode === 'function') {
        setImmersiveMode(true);
        if (window.immersiveMode) {
          diag('immersive: on');
          return true;
        }
      }
    } catch (error) {
      diag('immersive failed: ' + (error && error.message));
    }
    return false;
  }

  function announce() {
    root.ready = true;
    var canvas = document.querySelector('#canvas-container canvas');
    diag('mineradio loaded: canvas=' + (canvas ? canvas.width + 'x' + canvas.height : 'none')
      + ' audio=' + (window.audio && window.audio.__sodaliaFake ? 'bridge' : typeof window.audio)
      + ' analyser=' + (window.analyser ? 'ok' : 'none'));
    parentWindow.postMessage({ type: 'ready' }, '*');
    requestAnimationFrame(tickPerf);

    // 设置面板：Folia 那颗「设置」的等价物，切 Mineradio 自己的预设
    setTimeout(function () {
      try { buildSettingsUi(); } catch (error) { diag('settings ui failed: ' + (error && error.message)); }
    }, 800);

    // 反复尝试进入沉浸态（最多 20 次 / 40 秒）
    var immersiveTimer = setInterval(function () {
      immersiveTries += 1;
      if (enterImmersive() || immersiveTries > 20) clearInterval(immersiveTimer);
    }, 2000);
  }

  // 尽早要一次完整状态：Mineradio 的歌词依赖 state，等父页下一次 1s 轮询会让字幕明显慢一拍。
  function requestStateEarly() {
    try { parentWindow.postMessage({ type: 'requestState' }, '*'); } catch (error) { /* 父页不在 */ }
  }
  requestStateEarly();
  setTimeout(requestStateEarly, 300);
  setTimeout(requestStateEarly, 1200);

  if (document.readyState === 'complete') {
    setTimeout(announce, 1200);
  } else {
    window.addEventListener('load', function () { setTimeout(announce, 1200); });
  }
})();
