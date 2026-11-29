/*
 * host/bridge/sodaPlayback.ts
 *
 * Reads Soda Music's live playback state and turns it into the shape Folia's visualizer
 * expects: a song, a lyric clock, a cover URL, and audio band energies.
 *
 * Soda keeps its state in the main process and publishes it to the renderer through the
 * `sharedState` service. The slices we need:
 *
 *   player : { isPlaying, isLoading, progressSeconds, durationSeconds, mediaId, mediaDetail }
 *   queue  : { queue: { currentPlayable, playables: { byKey } } }
 *
 * `player.mediaDetail` is `{ playable, lyrics, video_model, ... }`. The lyrics are a
 * `TrackLyrics` with `content` in LRC or KRC form and `translations.cn` beside it.
 */

import type { LyricData, Line } from '../../folia/src/types';
import { parseLyricsByFormat } from '../../folia/src/utils/lyrics/parserCore';
import { detectTimedLyricFormat } from '../../folia/src/utils/lyrics/formatDetection';

export interface SodaSong {
  id: string;
  name: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  durationSeconds: number;
}

export interface SodaPlaybackState {
  song: SodaSong | null;
  isPlaying: boolean;
  isLoading: boolean;
  progressSeconds: number;
  durationSeconds: number;
  /** Soda's raw lyric payload, already in LRC/KRC text form. */
  lyricContent: string | null;
  lyricTranslation: string | null;
}

interface SodaUrlInfo {
  uri?: string;
  urls?: string[];
  template_prefix?: string;
}

export interface SodaPlayable {
  id?: string;
  name?: string;
  media_type?: string;
  cover_url?: SodaUrlInfo;
  artists?: Array<{ name?: string; artist_name?: string }>;
  album?: { title?: string; name?: string; url_cover?: SodaUrlInfo };
  duration?: number;
  track?: { title?: string; name?: string };
}

export interface SodaPlayerState {
  isPlaying?: boolean;
  isLoading?: boolean;
  progressSeconds?: number;
  durationSeconds?: number;
  mediaId?: string;
  mediaDetail?: {
    playable?: SodaPlayable;
    lyrics?: {
      content?: string;
      translations?: { cn?: string };
    };
  } | null;
}

export interface SodaQueueState {
  queue?: {
    currentPlayable?: { key?: string; id?: string };
    playables?: { byKey?: Record<string, SodaPlayable> };
  } | null;
}

const emptyState: SodaPlaybackState = {
  song: null,
  isPlaying: false,
  isLoading: false,
  progressSeconds: 0,
  durationSeconds: 0,
  lyricContent: null,
  lyricTranslation: null,
};

function pickString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Soda's CDN addresses a cover as `<base><uri>~<template_prefix>-crop-center:<w>:<h>.jpg`.
 * The same shape `src/utils/image.ts` builds, reproduced here so the visualizer can show
 * the same artwork the app shows.
 */
export function buildCoverUrl(urlInfo: SodaUrlInfo | undefined, width = 800): string | null {
  if (!urlInfo) return null;
  const base = urlInfo.urls?.[0];
  if (!base) return null;
  if (!urlInfo.uri) return base;
  const template = urlInfo.template_prefix
    ? `${urlInfo.template_prefix}-crop-center:${width}:${width}.jpg`
    : `c5_${width}x${width}.jpg`;
  return `${base}${urlInfo.uri}~${template}`;
}

function readSong(player: SodaPlayerState): SodaSong | null {
  const playable = player.mediaDetail?.playable;
  if (!playable) return null;

  const id = pickString(playable.id, player.mediaId);
  if (!id) return null;

  const artists = Array.isArray(playable.artists) ? playable.artists : [];
  const artist = artists
    .map((entry) => pickString(entry?.name, entry?.artist_name))
    .filter(Boolean)
    .join(', ');

  return {
    id,
    name: pickString(playable.name, playable.track?.title, playable.track?.name),
    artist,
    album: pickString(playable.album?.title, playable.album?.name),
    coverUrl: buildCoverUrl(playable.cover_url ?? playable.album?.url_cover),
    durationSeconds: Number(playable.duration ?? 0) / 1000 || Number(player.durationSeconds ?? 0),
  };
}

export function readPlaybackState(player: SodaPlayerState): SodaPlaybackState {
  const song = readSong(player);
  const lyrics = player.mediaDetail?.lyrics ?? null;
  return {
    song,
    isPlaying: Boolean(player.isPlaying),
    isLoading: Boolean(player.isLoading),
    progressSeconds: Number(player.progressSeconds ?? 0),
    durationSeconds: Number(player.durationSeconds ?? 0) || song?.durationSeconds || 0,
    lyricContent: typeof lyrics?.content === 'string' && lyrics.content.trim() ? lyrics.content : null,
    lyricTranslation:
      typeof lyrics?.translations?.cn === 'string' && lyrics.translations.cn.trim()
        ? lyrics.translations.cn
        : null,
  };
}

/**
 * Parses Soda's lyric text with Folia's own parser, so the rendered result matches Folia
 * exactly (same word timing, same interlude lines, same render hints).
 *
 * Soda's `lyrics.content` is LRC for most tracks and KRC for the karaoke ones. Folia's
 * format sniffer does not know KRC, so we look for KRC's word-timestamp markers ourselves
 * before falling back to the sniffer.
 */
export function parseSodaLyrics(content: string | null, translation: string | null): LyricData {
  if (!content || !content.trim()) {
    return { lines: [] };
  }

  // KRC: a line is `[start,duration]<wordStart,wordDuration>word`. The word tag can carry a
  // third field (<offset,duration,0> — Soda's payloads do), so accept both shapes. LRC never
  // has `<`. A two-field-only pattern failed to match Soda's real payloads, which silently
  // fell through to the LRC parser and produced lines without any timestamps.
  const looksLikeKrc = /<\d+,\d+(?:,\d+)?>/.test(content) && /^\[\d+,\d+\]/m.test(content);
  const format = looksLikeKrc ? ('krc' as const) : detectTimedLyricFormat(content);

  try {
    return parseLyricsByFormat(format, content, translation ?? '', { includeInterludes: true });
  } catch (error) {
    console.warn('[soda-folia] lyric parse failed', error);
    return { lines: [] };
  }
}

/** The line index that is active at `time`, matching Folia's own helper. */
export function findActiveLineIndex(lines: Line[], time: number): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line || time < line.startTime) continue;
    const end = line.renderHints?.renderEndTime ?? line.endTime;
    if (time <= end) return index;
  }
  return -1;
}
