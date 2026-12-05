/*
 * host/sharedTheme.ts
 *
 * The visualizer page computes one theme from the album cover (`themeFromCover`) and hands it to
 * Folia's renderer. The chrome — the mode picker and the per-style settings panels — needs the
 * same object: Folia's panels destructure `theme.primaryColor` / `accentColor` /
 * `backgroundColor` without a guard (see `settingsPanels.tsx: TiltSettingsPanel`), so an undefined
 * theme blanks the whole panel.
 *
 * This module is the single place that holds it, plus a fallback with every field `Theme`
 * requires, so a panel can never receive `undefined`.
 */

import { useSyncExternalStore } from 'react';

import type { Theme } from '../folia/src/types';

const listeners = new Set<() => void>();

let currentTheme: Theme | null = null;

/** Folia's default dark palette, used until the real cover theme lands. */
export const FALLBACK_THEME: Theme = {
  name: 'SoDalia',
  backgroundColor: '#0b0d10',
  primaryColor: '#f4f4f5',
  accentColor: '#f7c918',
  secondaryColor: '#a1a1aa',
  fontStyle: 'sans',
  animationIntensity: 'normal',
};

export function publishTheme(theme: Theme | null): void {
  currentTheme = theme;
  listeners.forEach((listener) => listener());
}

export function getTheme(): Theme {
  return currentTheme ?? FALLBACK_THEME;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The theme the renderer is drawing with, or the fallback — never undefined. */
export function useSharedTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, getTheme);
}
