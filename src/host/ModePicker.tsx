/*
 * host/ModePicker.tsx
 *
 * The visualizer page's own control strip: pick one of Folia's lyric-animation styles and
 * open that style's settings panel. Every mode Folia ships is listed here with its own
 * tuning panel, so no visualizer feature is lost in the standalone build.
 *
 * The panels are Folia's own components (`renderSettingsPanel` on each mode's registry
 * entry), so the controls are exactly Folia's.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { requestPanel, subscribePanel } from './uiPanels';
import { useTranslation } from 'react-i18next';

import { VISUALIZER_REGISTRY } from '../folia/src/components/visualizer/registry';
import { getVisualizerTuning } from '../folia/src/components/visualizer/tuningRegistry';
import { useVisualizerTunings } from '../folia/src/components/visualizer/useVisualizerTunings';
import { settingsTokens, SettingsKitThemeContext } from '../folia/src/components/modal/settings/kit/kitTheme';
import { kitMotionTokens, useKitReducedMotion } from '../folia/src/components/modal/settings/kit/motion';
import { useSharedTheme } from './sharedTheme';
import { LYRIC_RENDER_SCALES } from '../folia/src/utils/lyricRenderQuality';
import { useVisualizerSettingsStore } from '../folia/src/stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '../folia/src/stores/useThemeSettingsStore';
import type { VisualizerSettingsPanelProps } from '../folia/src/components/visualizer/definition';

interface ModePickerProps {
  /** Shown as a floating button; the panel opens over the stage. */
  compact?: boolean;
}

/**
 * 面板兜底：某个样式的调参组件如果抛错，就在原位显示「样式名 + 错误」，
 * 而不是给一个看起来能用、实际点了没反应的空面板。
 */
class PanelErrorBoundary extends React.Component<
  { mode: string; children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { mode: string; children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return { error: String((error as Error)?.message || error) };
  }

  componentDidUpdate(prev: { mode: string }) {
    if (prev.mode !== this.props.mode && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) {
      return (
        <div className="soda-folia-panel-error">
          <strong>{this.props.mode} 的调参面板加载失败</strong>
          <span>{this.state.error}</span>
        </div>
      );
    }
    return this.props.children;
  }
}

export const ModePicker: React.FC<ModePickerProps> = ({ compact = false }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);

  // 与「设置」面板互斥：任一时刻只允许一个下拉面板展开
  useEffect(() => subscribePanel((panel) => setOpen(panel === 'picker')), []);

  const visualizerMode = useVisualizerSettingsStore((state) => state.visualizerMode);
  const setVisualizerMode = useVisualizerSettingsStore((state) => state.handleSetVisualizerMode);
  // Folia's lyric-canvas resolution knob (utils/lyricRenderQuality.ts). Every canvas style
  // (fume, diorama, machi, monet, ...) multiplies its own pixel density by it, so this is the
  // one control that actually buys frame rate back on a weak GPU or a big window.
  const renderQuality = useVisualizerSettingsStore((state) => state.lyricRenderQuality);
  const setRenderQuality = useVisualizerSettingsStore((state) => state.handleSetLyricRenderQuality);
  // 主题由 VisualizerHost 从封面算出后广播；这里拿共享值，拿不到就是完整兜底（面板会解构 theme.primaryColor）。
  const theme = useSharedTheme();
  const isDaylight = useThemeSettingsStore((state) => state.isDaylight);
  // 订阅式取 tuning：面板改完立刻拿到新值，渲染器也用同一份（VisualizerHost 里同一个 hook）。
  const tunings = useVisualizerTunings();
  const reducedMotion = useKitReducedMotion();

  const entries = useMemo(
    () => [...VISUALIZER_REGISTRY].sort((a, b) => a.order - b.order),
    [],
  );

  const activeEntry = entries.find((entry) => entry.mode === visualizerMode) ?? entries[0];
  const settingsEntry = entries.find((entry) => entry.mode === settingsFor) ?? null;

  const panelProps: VisualizerSettingsPanelProps | null = useMemo(() => {
    if (!settingsEntry?.renderSettingsPanel) return null;
    // The tuning's own declaration says where it is stored and which action saves a patch.
    const adapter = getVisualizerTuning(settingsEntry.mode);
    // 三级兜底：声明里的 setter → handleSet<Mode>Tuning → handleSetVisualizerTuning(mode, patch)。
    // 这样即便某个样式没声明好 setterKey，面板也不会变成"点了没反应"。
    const resolveSetter = (): ((p: object) => void) | undefined => {
      const state = useVisualizerSettingsStore.getState() as unknown as Record<string, unknown>;
      const declared = adapter?.settingsSetterKey ? state[adapter.settingsSetterKey] : undefined;
      if (typeof declared === 'function') return declared as (p: object) => void;
      const mode = settingsEntry.mode;
      const guess = 'handleSet' + mode.charAt(0).toUpperCase() + mode.slice(1) + 'Tuning';
      if (typeof state[guess] === 'function') return state[guess] as (p: object) => void;
      const generic = state.handleSetVisualizerTuning;
      if (typeof generic === 'function') {
        return (patch: object) => (generic as (m: string, p: object) => void)(mode, patch);
      }
      return undefined;
    };
    return {
      t,
      isDaylight,
      theme,
      controlCardBg: isDaylight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.06)',
      rangeInputClass: 'soda-folia-range',
      tuning: (tunings as unknown as Record<string, Record<string, unknown>>)[settingsEntry.mode] ?? {},
      onTuningChange: (patch: Record<string, unknown>) => {
        const setter = resolveSetter();
        if (typeof setter === 'function') setter(patch);
        // 保存反馈：面板轻轻亮一下，让"改了"这件事可见。
        if (typeof document !== 'undefined') {
          const body = document.querySelector('.soda-folia-settings-body');
          if (body) {
            body.classList.remove('is-saved');
            void (body as HTMLElement).offsetWidth;
            body.classList.add('is-saved');
            window.setTimeout(() => body.classList.remove('is-saved'), 420);
          }
        }
      },
      settings: useVisualizerSettingsStore.getState() as never,
    };
  }, [settingsEntry, t, theme, isDaylight, tunings]);

  const label = activeEntry ? t(activeEntry.labelKey, activeEntry.labelFallback) : '';

  return (
    <div className={`soda-folia-picker${compact ? ' is-compact' : ''}`}>
      <button
        type="button"
        className="soda-folia-picker-toggle"
        onClick={() => requestPanel(open ? null : 'picker')}
        title="歌词动画样式"
      >
        <span className="soda-folia-picker-label">{label}</span>
        <span className="soda-folia-picker-caret" />
      </button>

      {open && (
        <div className="soda-folia-picker-panel">
          <div className="soda-folia-picker-grid">
            {entries.map((entry) => (
              <div
                key={entry.mode}
                role="button"
                tabIndex={0}
                className={`soda-folia-mode${entry.mode === visualizerMode ? ' is-active' : ''}`}
                title={`${t(entry.labelKey, entry.labelFallback)} · 点击切换，齿轮进入调参`}
                onClick={() => {
                  setVisualizerMode(entry.mode as never, { notify: false });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setVisualizerMode(entry.mode as never, { notify: false });
                  }
                }}
              >
                {entry.glyph ? (
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {entry.glyph}
                  </svg>
                ) : (
                  <span className="soda-folia-mode-dot" />
                )}
                <span className="soda-folia-mode-name">{t(entry.labelKey, entry.labelFallback)}</span>
                <button
                  type="button"
                  className="soda-folia-mode-gear"
                  aria-label={`调参：${t(entry.labelKey, entry.labelFallback)}`}
                  title="打开该模式的调参面板"
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpen(true);
                    setSettingsFor(entry.mode);
                  }}
                >
                  ⚙
                </button>
              </div>
            ))}
          </div>

          {settingsEntry && panelProps && (
            <div className="soda-folia-settings">
              <div className="soda-folia-settings-head">
                <span>{t(settingsEntry.labelKey, settingsEntry.labelFallback)}</span>
                <button type="button" onClick={() => setSettingsFor(null)} aria-label="关闭设置">
                  ×
                </button>
              </div>
              <div
                className="st-window soda-folia-settings-body"
                style={{
                  ...settingsTokens(isDaylight, theme),
                  ...kitMotionTokens(reducedMotion),
                  // Folia 的设置窗会把 --text-primary 一起设在根上；宿主页没有它，kit 的颜色会算不出来。
                  '--text-primary': isDaylight ? '#111111' : '#f4f4f5',
                } as React.CSSProperties}
              >
                <SettingsKitThemeContext.Provider value={{ isDaylight, theme }}>
                  <PanelErrorBoundary mode={settingsEntry.mode}>
                    {settingsEntry.renderSettingsPanel(panelProps)}
                  </PanelErrorBoundary>
                </SettingsKitThemeContext.Provider>
              </div>
            </div>
          )}

          <div className="soda-folia-quality">
            <span className="soda-folia-quality-label">画质</span>
            <div className="soda-folia-quality-options">
              {LYRIC_RENDER_SCALES.map((scale) => (
                <button
                  key={scale}
                  type="button"
                  className={`soda-folia-quality-option${renderQuality.scale === scale ? ' is-active' : ''}`}
                  title={
                    scale === 1
                      ? '样式默认像素密度（最清晰）'
                      : `${scale}× 渲染分辨率，帧率更高、字略软`
                  }
                  onClick={() => setRenderQuality({ scale })}
                >
                  {scale}×
                </button>
              ))}
            </div>
            <span className="soda-folia-quality-hint">帧率不够时先降到 0.75×</span>
          </div>
        </div>
      )}
    </div>
  );
};

/** Collects every mode's stored tuning into one bundle, the way Folia's own registry does. */
function collectTunings(state: unknown): Record<string, unknown> {
  const bundle: Record<string, unknown> = {};
  for (const entry of VISUALIZER_REGISTRY) {
    const value = (state as Record<string, unknown>)[`${entry.mode}Tuning`];
    if (value !== undefined) bundle[entry.mode] = value;
  }
  return bundle;
}

function capitalize(value: string): string {
  return value.length ? value[0].toUpperCase() + value.slice(1) : value;
}

export default ModePicker;