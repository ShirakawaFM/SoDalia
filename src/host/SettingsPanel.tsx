/*
 * host/SettingsPanel.tsx
 *
 * Folia's own settings, reachable from the visualizer's control strip.
 *
 * Folia's settings *pages* cannot be mounted here: they live inside its settings dialog and drag in
 * the whole app shell (Navidrome, IndexedDB caches, mod browser, update checks) plus generated
 * modules our standalone build does not have. What they edit, however, is Folia's own stores — so
 * this panel drives exactly the same settings through the same actions, without the dialog shell.
 *
 * Rows: frame-rate cap, lyric canvas resolution, glow quantisation (the glyph-cache workaround),
 * static mode, daylight, vignette, visualizer opacity.
 */

import React, { useEffect, useState } from 'react';
import { requestPanel, subscribePanel } from './uiPanels';

import { useVisualizerSettingsStore } from '../folia/src/stores/useVisualizerSettingsStore';
import { useThemeSettingsStore } from '../folia/src/stores/useThemeSettingsStore';
import { LYRIC_RENDER_SCALES } from '../folia/src/utils/lyricRenderQuality';
import type { VisualizerFrameRate } from '../folia/src/types';

const FRAME_RATES: Array<{ value: VisualizerFrameRate; label: string }> = [
  { value: 'off', label: '不限制' },
  { value: 120, label: '120' },
  { value: 90, label: '90' },
  { value: 60, label: '60' },
];

const SettingRow: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <div className="soda-folia-setting-row">
    <div className="soda-folia-setting-text">
      <span className="soda-folia-setting-label">{label}</span>
      {hint && <span className="soda-folia-setting-hint">{hint}</span>}
    </div>
    <div className="soda-folia-setting-control">{children}</div>
  </div>
);

const Switch: React.FC<{ checked: boolean; onChange: (next: boolean) => void }> = ({ checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className={`soda-folia-switch${checked ? ' is-on' : ''}`}
    onClick={() => onChange(!checked)}
  >
    <span className="soda-folia-switch-knob" />
  </button>
);

export const SettingsPanel: React.FC = () => {
  const [open, setOpen] = useState(false);

  // 与「样式选择器」互斥
  useEffect(() => subscribePanel((panel) => setOpen(panel === 'settings')), []);

  const frameRate = useVisualizerSettingsStore((state) => state.visualizerFrameRate);
  const setFrameRate = useVisualizerSettingsStore((state) => state.handleSetVisualizerFrameRate);
  const quality = useVisualizerSettingsStore((state) => state.lyricRenderQuality);
  const setQuality = useVisualizerSettingsStore((state) => state.handleSetLyricRenderQuality);
  const glowQuantize = useVisualizerSettingsStore((state) => state.glowBlurQuantize);
  const toggleGlowQuantize = useVisualizerSettingsStore((state) => state.handleToggleGlowBlurQuantize);
  const opacity = useVisualizerSettingsStore((state) => state.visualizerOpacity);
  const setOpacity = useVisualizerSettingsStore((state) => state.handleSetVisualizerOpacity);
  const vignetteOff = useVisualizerSettingsStore((state) => state.disableVisualizerVignette);
  const toggleVignette = useVisualizerSettingsStore((state) => state.handleToggleDisableVisualizerVignette);
  const staticMode = useThemeSettingsStore((state) => state.staticMode);
  const toggleStaticMode = useThemeSettingsStore((state) => state.handleToggleStaticMode);
  const isDaylight = useThemeSettingsStore((state) => state.isDaylight);
  const setDaylight = useThemeSettingsStore((state) => state.setDaylightPreference);

  return (
    <div className="soda-folia-settings-entry">
      <button
        type="button"
        className="soda-folia-picker-toggle"
        onClick={() => requestPanel(open ? null : 'settings')}
        title="Folia 设置：帧率、歌词画质、辉光量化、静态模式"
      >
        <span>设置</span>
        <span className="soda-folia-picker-caret" />
      </button>

      {open && (
        <div className="soda-folia-settings-panel">
          <div className="soda-folia-settings-tabs">
            <span className="soda-folia-settings-title">Folia 设置</span>
            <button
              type="button"
              className="soda-folia-settings-close"
              onClick={() => requestPanel(null)}
              aria-label="关闭设置"
            >
              ×
            </button>
          </div>

          <div className="soda-folia-settings-page">
            <SettingRow label="帧率上限" hint="帧数不稳时先降到 90 或 60">
              <div className="soda-folia-chip-row">
                {FRAME_RATES.map((option) => (
                  <button
                    key={String(option.value)}
                    type="button"
                    className={`soda-folia-quality-option${frameRate === option.value ? ' is-active' : ''}`}
                    onClick={() => setFrameRate(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </SettingRow>

            <SettingRow label="辉光量化" hint="把辉光改成滤镜、模糊半径取整，避免文字抖/闪（关掉可对比原观感）">
              <Switch checked={glowQuantize} onChange={toggleGlowQuantize} />
            </SettingRow>

            <SettingRow label="歌词画质" hint="画布歌词的分辨率倍数">
              <div className="soda-folia-chip-row">
                {LYRIC_RENDER_SCALES.map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    className={`soda-folia-quality-option${quality.scale === scale ? ' is-active' : ''}`}
                    onClick={() => setQuality({ scale })}
                  >
                    {scale}×
                  </button>
                ))}
              </div>
            </SettingRow>

            <SettingRow label="静态模式" hint="停掉动效，只留歌词">
              <Switch checked={staticMode} onChange={toggleStaticMode} />
            </SettingRow>

            <SettingRow label="日间配色">
              <Switch checked={isDaylight} onChange={setDaylight} />
            </SettingRow>

            <SettingRow label="关闭暗角">
              <Switch checked={vignetteOff} onChange={toggleVignette} />
            </SettingRow>

            <SettingRow label="画面不透明度">
              <input
                className="soda-folia-range"
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(event) => setOpacity(Number(event.target.value))}
              />
            </SettingRow>
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPanel;
