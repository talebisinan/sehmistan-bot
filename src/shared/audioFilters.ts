/** ffmpeg audio filters for `/filter`. Kept free of runtime logic so it's testable. */

export type AudioFilter = "off" | "bassboost" | "nightcore" | "vaporwave" | "8d";

interface AudioFilterSpec {
  label: string;
  /** ffmpeg `-af` chain, or null for no filtering. */
  af: string | null;
  /**
   * Playback speed relative to the original. Filters that resample (nightcore,
   * vaporwave) change it, so the playback position has to be scaled.
   */
  speed: number;
}

export const AUDIO_FILTERS: Record<AudioFilter, AudioFilterSpec> = {
  off: { label: "Off", af: null, speed: 1 },
  bassboost: {
    label: "🔊 Bass boost",
    af: "bass=g=10:f=110:w=0.6,alimiter=limit=0.95",
    speed: 1,
  },
  // Pitch + tempo up together, like the original nightcore edits.
  nightcore: {
    label: "🌸 Nightcore",
    af: "aresample=48000,asetrate=60000,aresample=48000",
    speed: 1.25,
  },
  // Slowed down, pitched down, with a little echo.
  vaporwave: {
    label: "🌴 Vaporwave",
    af: "aresample=48000,asetrate=38400,aresample=48000,aecho=0.8:0.85:60:0.25",
    speed: 0.8,
  },
  // Sound slowly circling around your head (best with headphones).
  "8d": { label: "🎧 8D", af: "apulsator=hz=0.125", speed: 1 },
};

export const AUDIO_FILTER_NAMES = Object.keys(AUDIO_FILTERS) as AudioFilter[];

export function isAudioFilter(value: string): value is AudioFilter {
  return Object.hasOwn(AUDIO_FILTERS, value);
}

/**
 * The `-af` chain for decoding a song from `seekSec` with `filter` applied, or
 * null when no filtering is needed. Seeking uses `atrim` instead of `-ss`: on a
 * piped input both decode and discard, but `atrim` cuts in the song's own
 * timeline, before any speed-changing filter runs.
 */
export function buildFilterChain(filter: AudioFilter, seekSec = 0): string | null {
  const parts: string[] = [];
  if (seekSec > 0) parts.push(`atrim=start=${seekSec}`, "asetpts=PTS-STARTPTS");
  const af = AUDIO_FILTERS[filter].af;
  if (af) parts.push(af);
  return parts.length > 0 ? parts.join(",") : null;
}

/** Args for ffmpeg writing 48 kHz stereo s16le PCM — the format discord.js plays as Raw. */
export const PCM_OUTPUT_ARGS = ["-f", "s16le", "-ar", "48000", "-ac", "2"];

/** Bytes per second of that PCM: 48 000 samples × 2 channels × 2 bytes. */
export const PCM_BYTES_PER_SEC = 192_000;

/** Byte offset of `seconds` into raw PCM, aligned to a whole sample frame. */
export function pcmByteOffset(seconds: number): number {
  return Math.max(0, Math.floor(seconds * 48_000)) * 4;
}
