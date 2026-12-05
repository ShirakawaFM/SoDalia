/*
 * host/VisualizerHost.tsx
 *
 * The visualizer page inside its iframe.
 *
 * It mounts Folia's own <VisualizerRenderer> with every lyric-animation mode Folia ships.
 * The props come from the parent frame (Soda Music's page), which owns the service bus and
 * the audio graph and pumps both in over postMessage.
 *
 * The prop assembly mirrors Folia's own `useVisualizerRendererModel`, minus the parts that
 * belong to Folia's app shell (the settings modal, the player panel, the OBS surfaces).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMotionValue } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';

import VisualizerRenderer from '../folia/src/components/visualizer/VisualizerRenderer';
import { getVisualizerRegistryEntry, VISUALIZER_REGISTRY } from '../folia/src/components/visualizer/registry';
import { useVisualizerBackgroundConfig } from '../folia/src/components/visualizer/useVisualizerBackgroundConfig';
import { useVisualizerTunings } from '../folia/src/components/visualizer/useVisualizerTunings';
import { useVisualizerStyleAssets } from '../folia/src/components/visualizer/useVisualizerStyleAssets';
import { useVisualizerSettingsStore } from '../folia/src/stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '../folia/src/stores/useThemeSettingsStore';
import { useTypographySettingsStore } from '../folia/src/stores/useTypographySettingsStore';
import { useAppViewStore } from '../folia/src/stores/useAppViewStore';
import type { Line, Theme } from '../folia/src/types';
import { NO_LYRIC_LINES } from '../folia/src/utils/lyrics/noLyricLines';

import { findActiveLineIndex, parseSodaLyrics } from './bridge/sodaPlayback';
import { isGlowBlurQuantized } from '../folia/src/utils/glowBlurQuantize';
import type { BridgeState, ParentToIframe } from './bridge/protocol';
import { themeFromCover } from './bridge/theme';
import { publishTheme } from './sharedTheme';
import { setImmersive, useImmersive } from './immersiveStore';
import PlayerBar from './PlayerBar';

const postToParent = (message: unknown) => {
  try {
    (window.parent as Window).postMessage(message, '*');
  } catch {
    /* the parent may be gone */
  }
};

/**
 * The parent polls `sharedState.get('player')` every second, so deep-equal state objects keep
 * arriving. Feeding each one to setState re-renders the whole renderer tree once per second
 * for nothing. The visible clock comes from the `frame` messages, so progressSeconds is
 * deliberately not compared here.
 */
const sameBridgeState = (a: BridgeState | null, b: BridgeState | null): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.isPlaying !== b.isPlaying || a.isLoading !== b.isLoading) return false;
  if (a.durationSeconds !== b.durationSeconds) return false;
  if (a.lyricContent !== b.lyricContent || a.lyricTranslation !== b.lyricTranslation) return false;
  const sa = a.song;
  const sb = b.song;
  if (Boolean(sa) !== Boolean(sb)) return false;
  if (!sa || !sb) return true;
  return (
    sa.id === sb.id &&
    sa.name === sb.name &&
    sa.artist === sb.artist &&
    sa.album === sb.album &&
    sa.coverUrl === sb.coverUrl &&
    sa.durationSeconds === sb.durationSeconds
  );
};

export const VisualizerHost: React.FC = () => {
  const [state, setState] = useState<BridgeState | null>(null);
  const [lines, setLines] = useState<Line[]>(NO_LYRIC_LINES);
  const [currentLineIndex, setCurrentLineIndex] = useState(-1);
  const [theme, setTheme] = useState<Theme | null>(null);
  const immersive = useImmersive();

  // Folia's per-frame signals. These must be MotionValues, never React state.
  const currentTime = useMotionValue(0);
  const audioPower = useMotionValue(0);
  const bass = useMotionValue(0);
  const lowMid = useMotionValue(0);
  const mid = useMotionValue(0);
  const vocal = useMotionValue(0);
  const treble = useMotionValue(0);
  const spectrum = useMotionValue(new Uint8Array(0));
  // 自适应峰值的记忆（归一化用），不参与渲染，所以放 ref。
  const peaks = useRef({ power: 0, bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 });

  const audioBands = useMemo(
    () => ({ bass, lowMid, mid, vocal, treble, spectrum }),
    [bass, lowMid, mid, spectrum, treble, vocal],
  );

  const linesRef = useRef<Line[]>(NO_LYRIC_LINES);
  const lineIndexRef = useRef(-1);
  const stateRef = useRef<BridgeState | null>(null);
  /**
   * The lyric clock. The parent sends `time` at a modest rate (every other display frame), and
   * this page advances it locally on every display frame in between. Without that the text moves
   * in steps of the message interval while the scene (its own rAF) glides — the "subtitle twitch".
   */
  const clockRef = useRef({ time: 0, at: 0, playing: false });

  // --- Folia store defaults the visualizer reads -------------------------------------------

  const visualizerMode = useVisualizerSettingsStore((state) => state.visualizerMode);
  const visualizerOpacity = useVisualizerSettingsStore((state) => state.visualizerOpacity);
  const isDaylight = useThemeSettingsStore((state) => state.isDaylight);
  const staticMode = useThemeSettingsStore((state) => state.staticMode);
  // zustand v5 hands `selector(getState())` straight to useSyncExternalStore. A selector that
  // builds a new object on every call is an ever-changing snapshot, which React answers with
  // "Maximum update depth exceeded" (minified error #185) during the very first render. Every
  // multi-field selector therefore has to go through useShallow, the way Folia's own hooks do.
  const typography = useTypographySettingsStore(useShallow((state) => ({
    lyricsFontScale: state.lyricsFontScale,
    subtitleFontScale: state.subtitleFontScale,
    subtitleOverlayOpacity: state.subtitleOverlayOpacity,
    subtitleOverlayBackground: state.subtitleOverlayBackground,
    subtitleUpcomingLyricsBlur: state.subtitleUpcomingLyricsBlur,
    showHarmonySubtitle: state.showHarmonySubtitle,
    harmonySubtitleBackground: state.harmonySubtitleBackground,
    showSubtitleTranslation: state.showSubtitleTranslation,
    subtitleContentMode: state.subtitleContentMode,
    subtitleOverlayLayout: state.subtitleOverlayLayout,
  })));
  const tunings = useVisualizerTunings();
  const backgroundConfig = useVisualizerBackgroundConfig();
  const assets = useVisualizerStyleAssets();

  // Folia's model hides the lyrics unless the app is on the player view. We always are.
  useEffect(() => {
    try {
      useAppViewStore.getState().setView('player');
    } catch (error) {
      console.warn('[soda-folia] could not set the player view', error);
    }
    postToParent({ type: 'diag', line: '宿主已挂载' });
  }, []);

  // --- The parent frame's messages ------------------------------------------------------------

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = event.data as ParentToIframe | undefined;
      if (!message || typeof message !== 'object') return;

      if (message.type === 'state') {
        if (!sameBridgeState(stateRef.current, message.state)) {
          setState(message.state);
        }
        stateRef.current = message.state;
        clockRef.current.playing = Boolean(message.state?.isPlaying && !message.state?.isLoading);
        return;
      }

      if (message.type === 'immersive') {
          setImmersive(Boolean(message.on));
          return;
        }
        if (message.type === 'frame') {
        const j = jitter.current;
        if (j.last !== null) {
          const deltaMs = (message.time - j.last) * 1000;
          if (deltaMs >= 0) {
            j.sum += deltaMs;
            j.n += 1;
            j.max = Math.max(j.max, deltaMs);
            if (deltaMs > 40) j.stalls += 1;
          } else {
            j.stalls += 1; // the clock went backwards: a seek or a resync
          }
        }
        j.last = message.time;
        // Store the anchor; the display-rate loop in the probe effect advances it every frame.
        clockRef.current.time = message.time;
        clockRef.current.at = performance.now();
        // 频段归一化：父页给的是「采样值」（RMS 与 0..255 的平均），量级很小，
        // Folia 的样式直接拿去驱动动画几乎看不出起伏。这里做自适应峰值 + 软膝，
        // 把信号拉成 0..1 的有用动态范围（峰值慢衰减，安静段落也会自己降下来）。
        const norm = (value: number | undefined, key: 'power' | 'bass' | 'lowMid' | 'mid' | 'vocal' | 'treble'): number => {
          const raw = Number.isFinite(value) ? Math.max(0, value as number) : 0;
          const peakRef = peaks.current;
          const peak = Math.max(raw, peakRef[key] * 0.995, 0.02);
          peakRef[key] = peak;
          const scaled = Math.min(1, raw / peak);
          return Math.pow(scaled, 0.7);
        };
        audioPower.set(norm(message.power, 'power'));
        bass.set(norm(message.bass, 'bass'));
        lowMid.set(norm(message.lowMid, 'lowMid'));
        mid.set(norm(message.mid, 'mid'));
        vocal.set(norm(message.vocal, 'vocal'));
        treble.set(norm(message.treble, 'treble'));
        if (message.spectrum) spectrum.set(message.spectrum);

        const nextIndex = findActiveLineIndex(linesRef.current, message.time);
        if (nextIndex !== lineIndexRef.current) {
          lineIndexRef.current = nextIndex;
          setCurrentLineIndex(nextIndex);
          postToParent({ type: 'diag', line: `当前行=${nextIndex}` });
        }
      }
    };

    window.addEventListener('message', onMessage);
    postToParent({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [audioPower, bass, currentTime, lowMid, mid, spectrum, treble, vocal]);

  // --- Lyrics ---------------------------------------------------------------------------------

  const lyricKey = `${state?.lyricContent ?? ''}|${state?.lyricTranslation ?? ''}`;

  useEffect(() => {
    // Only the lyric payload re-parses. The parent pushes a fresh state object every second;
    // with `state` in the deps this ran every second and reset the active line each time.
    // stateRef.current always holds the state that produced the current lyricKey.
    const current = stateRef.current;
    if (!current) return;
    const parsed = parseSodaLyrics(current.lyricContent, current.lyricTranslation);
    postToParent({
      type: 'diag',
      line:
        `歌词解析: ${parsed.lines.length} 行` +
        (parsed.lines[0] ? ` · 首行 ${parsed.lines[0].startTime}s` : ''),
    });
    linesRef.current = parsed.lines;
    setLines(parsed.lines);
    lineIndexRef.current = -1;
    setCurrentLineIndex(-1);
  }, [lyricKey]);

  // --- Theme ----------------------------------------------------------------------------------

  const coverUrl = state?.song?.coverUrl ?? null;

  useEffect(() => {
    let cancelled = false;
    themeFromCover(coverUrl, isDaylight).then((next) => {
      if (!cancelled) {
        setTheme(next);
        // 顶栏的调参面板也要用同一份主题（它们会解构 theme.primaryColor）。
        publishTheme(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl, isDaylight]);

  // --- Keyboard ---------------------------------------------------------------------------------
  // F7/F8 walk the registry in the picker's own order; F9 asks the parent page for its debug HUD.
  // The parent forwards the same keys while it holds the focus, so the shortcuts work no matter
  // which document received the key. Without this the only way to change the mode is the picker.
  const setVisualizerMode = useVisualizerSettingsStore((state) => state.handleSetVisualizerMode);

  const cycleMode = useCallback(
    (step: number) => {
      const list = VISUALIZER_REGISTRY.map((item) => item.mode);
      if (!list.length) return;
      const at = list.indexOf(visualizerMode as never);
      const next = list[(((at < 0 ? 0 : at) + step) % list.length + list.length) % list.length];
      if (next && next !== visualizerMode) setVisualizerMode(next as never, { notify: false });
    },
    [setVisualizerMode, visualizerMode],
  );

  useEffect(() => {
    postToParent({ type: 'diag', line: `模式=${visualizerMode}` });
  }, [visualizerMode]);

  // The parent's benchmark walks the whole registry; it needs the real list (ids and count),
  // not a hard-coded 18 in the overlay script.
  useEffect(() => {
    postToParent({ type: 'modes', modes: VISUALIZER_REGISTRY.map((item) => item.mode) });
  }, []);

  // --- Frame-rate probe ---------------------------------------------------------------------
  // A few styles (the three.js / pixi ones) are heavy enough to drop the whole renderer process
  // below 60fps. The parent page shares that process, so its own requestAnimationFrame count is
  // the honest number for "how smooth is this mode". Report it once a second together with the
  // WebGL implementation, so a software rasteriser (SwiftShader) is visible immediately.
  //
  // The same report carries the *lyric clock* jitter: for every `frame` message we record how much
  // the time value moved since the previous one. A smooth clock gives ~1 frame per message; a
  // clock that only moves when the 1s poll lands shows stalls of ~1000ms. That is the objective
  // form of "字幕抽搐" and it is independent of the frame rate.
  const jitter = useRef({
    last: null as number | null, // previous message time (anchor spacing)
    sum: 0, n: 0, max: 0, stalls: 0,
    lastClock: null as number | null, // previous value written to currentTime
    clockSum: 0, clockN: 0, clockMax: 0, clockStalls: 0, clockBack: 0,
  });

  useEffect(() => {
    const startedAt = performance.now();
    let frames = 0;
    let last = performance.now();
    let raf = 0;
    let renderer = 'no-webgl';
    // Frame pacing: an average FPS of 144 can still hide severe jitter (a 50ms stall followed by
    // catch-up frames). Text motion is the first thing that looks wrong then.
    let gapSum = 0;
    let gapN = 0;
    let gapMax = 0;
    let gapBig = 0;
    let lastTickAt = 0;
    try {
      const canvas = document.createElement('canvas');
      const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
      if (gl) {
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        renderer = String(
          (info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unknown',
        ).slice(0, 80);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch {
      renderer = 'webgl-error';
    }
    const tick = () => {
      // Advance the lyric clock to "now" on every display frame, from the last anchor the parent
      // sent. The messages only correct it; the motion itself is display-rate and therefore smooth
      // no matter how often the parent posts.
      const anchor = clockRef.current;
      if (anchor.at) {
        const advanced = anchor.playing
          ? anchor.time + Math.min((performance.now() - anchor.at) / 1000, 1)
          : anchor.time;
        // Measure what the text actually sees: the step this frame applied to the clock. A smooth
        // display-rate clock gives ~7ms at 144Hz; a clock that only moves when a message lands
        // shows 0ms most frames and a big jump on the others.
        const j = jitter.current;
        if (j.lastClock !== null) {
          const stepMs = (advanced - j.lastClock) * 1000;
          if (stepMs >= 0) {
            j.clockSum += stepMs;
            j.clockN += 1;
            j.clockMax = Math.max(j.clockMax, stepMs);
            if (stepMs > 40) j.clockStalls += 1;
          } else {
            j.clockBack += 1;
          }
        }
        j.lastClock = advanced;
        currentTime.set(advanced);
      }
      frames += 1;
      const now = performance.now();
      if (lastTickAt) {
        const gap = now - lastTickAt;
        gapSum += gap;
        gapN += 1;
        gapMax = Math.max(gapMax, gap);
        if (gap > 40) gapBig += 1;
      }
      lastTickAt = now;
      if (now - last >= 1000) {
        const j = jitter.current;
        const mean = j.n > 0 ? j.sum / j.n : 0;
        postToParent({
          type: 'perf',
          mode: visualizerMode,
          fps: Math.round((frames * 1000) / (now - last)),
          uptime: Math.round(now - startedAt),
          gpu: renderer,
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio,
          timeJitter: { mean: Math.round(mean * 10) / 10, max: Math.round(j.max), stalls: j.stalls },
          clockStep: {
            mean: j.clockN > 0 ? Math.round((j.clockSum / j.clockN) * 10) / 10 : 0,
            max: Math.round(j.clockMax),
            stalls: j.clockStalls,
            back: j.clockBack,
          },
          frameGap: {
            mean: gapN > 0 ? Math.round((gapSum / gapN) * 10) / 10 : 0,
            max: Math.round(gapMax),
            big: gapBig,
          },
          glowQuantized: isGlowBlurQuantized(),
        });
        j.sum = 0; j.n = 0; j.max = 0; j.stalls = 0;
        j.clockSum = 0; j.clockN = 0; j.clockMax = 0; j.clockStalls = 0; j.clockBack = 0;
        gapSum = 0; gapN = 0; gapMax = 0; gapBig = 0;
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [currentTime, visualizerMode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F7' || event.key === 'F8') {
        event.preventDefault();
        cycleMode(event.key === 'F8' ? 1 : -1);
      } else if (event.key === 'F9') {
        event.preventDefault();
        postToParent({ type: 'hud' });
      } else if (event.key === 'F10') {
        event.preventDefault();
        postToParent({ type: 'benchmark' });
      }
    };
    const onMessage = (event: MessageEvent) => {
      const message = event.data as { type?: string; key?: string } | undefined;
      if (message?.type === 'key' && (message.key === 'F7' || message.key === 'F8')) {
        cycleMode(message.key === 'F8' ? 1 : -1);
      }
      if (message?.type === 'cycle') cycleMode(1);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('message', onMessage);
    };
  }, [cycleMode]);

  // --- Seek -----------------------------------------------------------------------------------

  const onLyricLineSeek = useCallback((lyricTimeSec: number) => {
    postToParent({ type: 'diag', line: `点击歌词 seek ${lyricTimeSec.toFixed(2)}s` });
    postToParent({ type: 'seek', time: lyricTimeSec });
  }, []);

  const entry = getVisualizerRegistryEntry(visualizerMode);
  const song = state?.song ?? null;

  if (!theme) {
    return <div className="soda-folia-loading" />;
  }

  return (
    <div className="soda-folia-stage" data-ready={state ? '1' : '0'}>
      <VisualizerRenderer
        mode={visualizerMode}
        animateStyleSwitch
        currentTime={currentTime}
        duration={state?.durationSeconds ?? song?.durationSeconds ?? 0}
        currentLineIndex={currentLineIndex}
        lines={lines}
        theme={theme}
        subtitleTheme={theme}
        isDaylight={isDaylight}
        audioPower={audioPower}
        audioBands={audioBands}
        songTitle={song?.name ?? null}
        songArtist={song?.artist ?? null}
        songAlbum={song?.album ?? null}
        coverUrl={coverUrl}
        showText
        seed={song?.id ?? 'soda'}
        staticMode={staticMode}
        backgroundStaticMode={false}
        paused={!state?.isPlaying}
        visualizerOpacity={visualizerOpacity}
        background={backgroundConfig}
        lyricsFontScale={typography.lyricsFontScale}
        subtitleFontScale={typography.subtitleFontScale}
        subtitleOverlayOpacity={typography.subtitleOverlayOpacity}
        subtitleOverlayBackground={typography.subtitleOverlayBackground}
        subtitleUpcomingLyricsBlur={typography.subtitleUpcomingLyricsBlur}
        showHarmonySubtitle={typography.showHarmonySubtitle}
        harmonySubtitleBackground={typography.harmonySubtitleBackground}
        isPlayerChromeHidden={false}
        hideTranslationSubtitle={false}
        showSubtitleTranslation={typography.showSubtitleTranslation}
        subtitleContentMode={typography.subtitleContentMode}

        subtitleOverlayLayout={'translation'}
        visualizerTunings={tunings}
        isPanelOpen={false}
        onLyricLineSeek={entry.seeksOnLineClick ? onLyricLineSeek : undefined}
        {...assets}
      />
      {immersive && (
        <PlayerBar
          currentTime={currentTime}
          duration={state?.durationSeconds ?? song?.durationSeconds ?? 0}
          playing={Boolean(state?.isPlaying)}
          theme={theme ?? FALLBACK_THEME}
        />
      )}
    </div>
  );
};

export default VisualizerHost;
