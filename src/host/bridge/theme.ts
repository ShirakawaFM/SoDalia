/*
 * host/bridge/theme.ts
 *
 * Derives a Folia `Theme` from the current track's cover art, so the visualizer's palette
 * follows the song the way Folia's AI theme generation does.
 *
 * We extract the dominant colours from the cover with a canvas, then pick a dark/light base
 * and accent colours from them, matching the shape Folia's Theme expects.
 */

import type { Theme } from '../../folia/src/types';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const FALLBACK_DARK: Theme = {
  name: 'soda-dark',
  backgroundColor: '#09090b',
  primaryColor: 'rgba(255, 255, 255, 0.92)',
  accentColor: '#f7c918',
  secondaryColor: 'rgba(255, 255, 255, 0.55)',
  fontStyle: 'sans',
  animationIntensity: 'normal',
};

const FALLBACK_LIGHT: Theme = {
  name: 'soda-light',
  backgroundColor: '#fafafa',
  primaryColor: 'rgba(20, 20, 24, 0.92)',
  accentColor: '#1f5bc6',
  secondaryColor: 'rgba(20, 20, 24, 0.55)',
  fontStyle: 'sans',
  animationIntensity: 'normal',
};

function toHex({ r, g, b }: Rgb): string {
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  return `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };

  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / delta + 2) / 6;
  else h = ((rn - gn) / delta + 4) / 6;

  return { h: h * 360, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let rgb: [number, number, number];
  if (hp < 1) rgb = [c, x, 0];
  else if (hp < 2) rgb = [x, c, 0];
  else if (hp < 3) rgb = [0, c, x];
  else if (hp < 4) rgb = [0, x, c];
  else if (hp < 5) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const m = l - c / 2;
  return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}

/** Picks the most saturated, reasonably bright pixel as the accent. */
function pickAccent(pixels: Rgb[]): Rgb | null {
  let best: Rgb | null = null;
  let bestScore = -1;
  for (const pixel of pixels) {
    const { s, l } = rgbToHsl(pixel);
    if (l < 0.18 || l > 0.92) continue;
    const score = s * 2 + l;
    if (score > bestScore) {
      bestScore = score;
      best = pixel;
    }
  }
  return best;
}

/** Picks a dark, low-saturation colour as the backdrop. */
function pickBackdrop(pixels: Rgb[]): Rgb | null {
  let best: Rgb | null = null;
  let bestScore = -1;
  for (const pixel of pixels) {
    const { s, l } = rgbToHsl(pixel);
    if (l > 0.35) continue;
    const score = (0.35 - l) * 2 + s * 0.4;
    if (score > bestScore) {
      bestScore = score;
      best = pixel;
    }
  }
  return best;
}

async function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/**
 * Builds a theme from the cover. Returns the dark or light fallback when the cover cannot
 * be read (cross-origin restrictions, a missing cover).
 */
export async function themeFromCover(coverUrl: string | null, isDaylight: boolean): Promise<Theme> {
  const fallback = isDaylight ? FALLBACK_LIGHT : FALLBACK_DARK;
  if (!coverUrl) return fallback;

  const image = await loadImage(coverUrl);
  if (!image || !image.width || !image.height) return fallback;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;

  try {
    ctx.drawImage(image, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const pixels: Rgb[] = [];
    for (let i = 0; i < data.length; i += 4) {
      pixels.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
    }

    const accent = pickAccent(pixels);
    const backdrop = pickBackdrop(pixels);
    if (!accent) return fallback;

    const accentHsl = rgbToHsl(accent);
    const base = isDaylight ? FALLBACK_LIGHT : FALLBACK_DARK;

    // The backdrop keeps a hint of the cover's hue so the page feels tied to the song.
    const backdropHsl = backdrop ? rgbToHsl(backdrop) : { h: accentHsl.h, s: 0.2, l: 0.1 };
    const background = toHex(
      hslToRgb(
        backdropHsl.h,
        Math.min(0.35, backdropHsl.s * 0.8 + accentHsl.s * 0.12),
        isDaylight ? 0.94 : 0.08,
      ),
    );

    // A brighter sibling of the accent reads better against a dark backdrop.
    const accentForTheme = isDaylight
      ? hslToRgb(accentHsl.h, Math.min(1, accentHsl.s * 1.1), 0.42)
      : hslToRgb(accentHsl.h, Math.min(1, accentHsl.s * 1.05), Math.min(0.72, Math.max(0.52, accentHsl.l + 0.14)));

    const secondary = toHex(
      hslToRgb(
        (accentHsl.h + 28) % 360,
        accentHsl.s * 0.7,
        isDaylight ? 0.62 : 0.42,
      ),
    );

    return {
      ...base,
      name: 'soda-cover',
      backgroundColor: background,
      accentColor: toHex(accentForTheme),
      secondaryColor: secondary,
      primaryColor: base.primaryColor,
    };
  } catch {
    // A tainted canvas (the cover's CDN does not allow CORS) blocks getImageData.
    return fallback;
  }
}
