/*
 * host/bridge/audioAnalyser.ts
 *
 * Extracts real frequency-band energies from the audio Soda is already playing.
 *
 * Soda's PlayerEngineV4 routes the media element through an AudioContext
 * (`AudioContextManager`): MediaElementSource -> [audio effect worklet] -> GainNode -> destination.
 * That graph is in the renderer, so we can reach it: we patch
 * `AudioContext.prototype.createMediaElementSource` before Soda's engine creates it, and
 * insert our own AnalyserNode into the chain at that moment.
 *
 * We do NOT re-route the audio: our analyser is a passive tap. We connect the media source
 * to our analyser, and our analyser to a zero-gain sink, so the original chain is untouched
 * and nothing is heard twice.
 *
 * If the graph cannot be reached (Soda changes its engine, or the effect worklet rewires
 * it), the analyser reports silence and the visualizer still renders — the lyric animation
 * does not depend on the audio.
 */

export interface AudioBandsSnapshot {
  power: number;
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
  spectrum: Uint8Array;
}

const FREQUENCY_BANDS = [
  { name: 'bass', from: 20, to: 150 },
  { name: 'lowMid', from: 150, to: 400 },
  { name: 'mid', from: 400, to: 1200 },
  { name: 'vocal', from: 1000, to: 3500 },
  { name: 'treble', from: 3500, to: 12000 },
] as const;

/** Averages the magnitude in a frequency window, normalised against the FFT's full scale. */
function bandEnergy(analyser: AnalyserNode, frequencies: Uint8Array, sampleRate: number, from: number, to: number): number {
  const nyquist = sampleRate / 2;
  const binCount = frequencies.length;
  if (binCount === 0) return 0;

  const startBin = Math.max(0, Math.floor((from / nyquist) * binCount));
  const endBin = Math.min(binCount - 1, Math.ceil((to / nyquist) * binCount));
  if (endBin < startBin) return 0;

  let sum = 0;
  for (let i = startBin; i <= endBin; i += 1) sum += frequencies[i];
  const average = sum / (endBin - startBin + 1);
  return Math.min(1, average / 255);
}

export class AudioTap {
  private analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private frequencies: Uint8Array = new Uint8Array(0);
  private timeDomain: Uint8Array = new Uint8Array(0);
  private sink: GainNode | null = null;
  private installed = false;

  /**
   * Patches `createMediaElementSource` so the first media element Soda plays is tapped.
   * Must run before Soda's player engine creates its element.
   */
  install(): void {
    if (this.installed) return;
    this.installed = true;

    const proto = (window as any).AudioContext?.prototype;
    if (!proto?.createMediaElementSource) return;

    const original = proto.createMediaElementSource;
    const self = this;

    proto.createMediaElementSource = function patched(this: AudioContext, element: HTMLMediaElement) {
      const node = original.call(this, element);
      try {
        self.attach(this, node);
      } catch (error) {
        console.warn('[soda-folia] audio tap failed', error);
      }
      return node;
    };
  }

  private attach(context: AudioContext, source: MediaElementAudioSourceNode): void {
    if (this.analyser) return;

    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -10;

    // A passive tap: source -> analyser -> (silent sink). Soda's own chain keeps running.
    const sink = context.createGain();
    sink.gain.value = 0;

    source.connect(analyser);
    analyser.connect(sink);
    sink.connect(context.destination);

    this.analyser = analyser;
    this.source = source;
    this.sink = sink;
    this.frequencies = new Uint8Array(analyser.frequencyBinCount);
    this.timeDomain = new Uint8Array(analyser.fftSize);
  }

  /** True once we have a live tap on the audio graph. */
  get isAttached(): boolean {
    return this.analyser !== null;
  }

  /** Samples the current spectrum. Returns zeros when no tap is attached yet. */
  sample(): AudioBandsSnapshot {
    const analyser = this.analyser;
    if (!analyser) {
      return {
        power: 0,
        bass: 0,
        lowMid: 0,
        mid: 0,
        vocal: 0,
        treble: 0,
        spectrum: new Uint8Array(0),
      };
    }

    analyser.getByteFrequencyData(this.frequencies);
    analyser.getByteTimeDomainData(this.timeDomain);

    let rmsSum = 0;
    for (let i = 0; i < this.timeDomain.length; i += 1) {
      const centred = (this.timeDomain[i] - 128) / 128;
      rmsSum += centred * centred;
    }
    const rms = Math.sqrt(rmsSum / this.timeDomain.length);
    const power = Math.min(1, rms * 3.2);

    const sampleRate = analyser.context.sampleRate;
    const bands: Record<string, number> = {};
    for (const band of FREQUENCY_BANDS) {
      bands[band.name] = bandEnergy(analyser, this.frequencies, sampleRate, band.from, band.to);
    }

    return {
      power,
      bass: bands.bass,
      lowMid: bands.lowMid,
      mid: bands.mid,
      vocal: bands.vocal,
      treble: bands.treble,
      spectrum: this.frequencies,
    };
  }

  dispose(): void {
    try {
      this.source?.disconnect();
      this.analyser?.disconnect();
      this.sink?.disconnect();
    } catch {
      /* the graph may already be torn down */
    }
    this.analyser = null;
    this.source = null;
    this.sink = null;
  }
}
