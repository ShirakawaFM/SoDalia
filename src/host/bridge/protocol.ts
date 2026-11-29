/*
 * host/bridge/protocol.ts
 *
 * The message protocol between the Soda Music page (the parent) and the visualizer iframe.
 *
 * The visualizer lives in an iframe so Folia's global stylesheet (Tailwind's preflight)
 * cannot touch Soda's layout. The parent owns the two things the iframe cannot reach:
 * Soda's service bus (the preload's `window.transportPort`) and the audio graph (the
 * AnalyserNode tapped off Soda's AudioContext). It pumps both into the iframe.
 */

export interface BridgeSong {
  id: string;
  name: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  durationSeconds: number;
}

export interface BridgeState {
  /** The playing track, or null when nothing is playing. */
  song: BridgeSong | null;
  isPlaying: boolean;
  isLoading: boolean;
  progressSeconds: number;
  durationSeconds: number;
  /** Soda's raw lyric text (LRC or KRC). */
  lyricContent: string | null;
  /** The translation track, in the same format. */
  lyricTranslation: string | null;
}

/** Per-frame message: the clock and the band energies. */
export interface BridgeFrame {
  type: 'frame';
  /** The playback position in seconds, already interpolated. */
  time: number;
  power: number;
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
  /** Raw FFT magnitudes, transferred as a buffer. */
  spectrum?: Uint8Array;
}

export interface BridgeStateMessage {
  type: 'state';
  state: BridgeState;
}

/** The iframe asks the parent to seek (a click on a lyric line). */
export interface BridgeSeekMessage {
  type: 'seek';
  time: number;
}

export type ParentToIframe = BridgeFrame | BridgeStateMessage;
export type IframeToParent = BridgeSeekMessage | { type: 'ready' } | { type: 'exit' };
