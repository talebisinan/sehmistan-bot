import { PCM_BYTES_PER_SEC } from "./audioFilters";

/** A tiny synthesizer: mono float samples at 48 kHz, and PCM in and out. No I/O. */

export const SAMPLE_RATE = 48_000;

/** `sec` seconds of `wave`, a function from time in seconds to about -1…1. */
export function render(sec: number, wave: (t: number) => number): Float32Array {
  const samples = new Float32Array(Math.round(sec * SAMPLE_RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = wave(i / SAMPLE_RATE);
  return samples;
}

/** Adds `source` into `target` from `atSec`; whatever doesn't fit is dropped. */
export function mixInto(target: Float32Array, source: Float32Array, atSec = 0, gain = 1): void {
  const start = Math.round(atSec * SAMPLE_RATE);
  const end = Math.min(source.length, target.length - start);
  for (let i = 0; i < end; i++) target[start + i]! += source[i]! * gain;
}

/** Softens everything above `hz`, in place. */
export function lowpass(samples: Float32Array, hz: number): Float32Array {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / SAMPLE_RATE);
  let level = 0;
  for (let i = 0; i < samples.length; i++) samples[i] = level += k * (samples[i]! - level);
  return samples;
}

/** Scales to a peak of `peak`, in place. Silence stays silent. */
export function normalize(samples: Float32Array, peak = 0.9): Float32Array {
  let max = 0;
  for (const sample of samples) max = Math.max(max, Math.abs(sample));
  if (max > 0) for (let i = 0; i < samples.length; i++) samples[i]! *= peak / max;
  return samples;
}

export const sine = (t: number, hz: number) => Math.sin(2 * Math.PI * hz * t);
export const saw = (t: number, hz: number) => 2 * ((t * hz) % 1) - 1;
export const noise = () => Math.random() * 2 - 1;
export const midiToHz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** 48 kHz stereo s16le PCM to mono samples. */
export function samplesFromPcm(pcm: Buffer): Float32Array {
  const samples = new Float32Array(Math.floor(pcm.length / 4));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = (pcm.readInt16LE(i * 4) + pcm.readInt16LE(i * 4 + 2)) / 65_536;
  }
  return samples;
}

/** Mono samples to 48 kHz stereo s16le PCM, rounding off peaks instead of clipping them. */
export function pcmFromSamples(samples: Float32Array): Buffer {
  const pcm = Buffer.allocUnsafe(samples.length * 4);
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    const size = Math.abs(x);
    // Untouched up to 0.8, then bending towards 1.
    const soft = size <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((size - 0.8) / 0.2));
    const value = Math.round(soft * 32_767);
    pcm.writeInt16LE(value, i * 4);
    pcm.writeInt16LE(value, i * 4 + 2);
  }
  return pcm;
}

export function pcmSeconds(pcm: Buffer): number {
  return pcm.length / PCM_BYTES_PER_SEC;
}

export function silence(sec: number): Buffer {
  return pcmFromSamples(new Float32Array(Math.round(sec * SAMPLE_RATE)));
}
