/** ffmpeg audio filters for `/filter`. Kept free of runtime logic so it's testable. */

export type AudioFilter =
  | "off"
  | "bassboost"
  | "earthquake"
  | "nightcore"
  | "chipmunk"
  | "anime"
  | "turbo"
  | "vaporwave"
  | "demon"
  | "8d"
  | "helicopter"
  | "drunk"
  | "underwater"
  | "cave"
  | "robot"
  | "phone"
  | "deepfried"
  | "soviet"
  | "karaoke";

interface AudioFilterSpec {
  label: string;
  /** One line for the panel's picker. */
  description: string;
  /** ffmpeg `-af` chain, or null for no filtering. */
  af: string | null;
  /** Chain for the bot's own voice in `/say`, when music and speech need different settings. */
  speechAf?: string;
  /**
   * Playback speed relative to the original. Filters that change the tempo
   * have to declare it, so the playback position can be scaled.
   */
  speed: number;
}

/**
 * Wraps an effect so it can be pushed hard safely: float samples in a known
 * rate and layout going in (no clipping between steps, mono sources work), and
 * a limiter coming out, so extreme settings don't turn into extreme volume.
 */
function effect(...steps: string[]): string {
  return [
    "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo",
    ...steps,
    "aresample=48000",
    "alimiter=limit=0.9:level=false",
  ].join(",");
}

/** Plays samples faster or slower, changing pitch and tempo together. */
const resample = (factor: number) => `asetrate=${Math.round(48_000 * factor)},aresample=48000`;

/** About ±3% pitch at 2 Hz, the most one slow `vibrato` can do; stack it for more. */
const WOBBLE = "vibrato=f=2:d=1";

export const AUDIO_FILTERS: Record<AudioFilter, AudioFilterSpec> = {
  off: { label: "Off", description: "The song as it is", af: null, speed: 1 },
  bassboost: {
    label: "🔊 Bass boost",
    description: "Way too much bass",
    af: effect("volume=0.5", "bass=g=18:f=100:w=0.7"),
    speed: 1,
  },
  earthquake: {
    label: "🌋 Earthquake",
    description: "Only the bass survives, distorted",
    af: effect("volume=0.5", "bass=g=28:f=70:w=0.9", "lowpass=f=2500", "asoftclip=type=tanh", "volume=0.8"),
    speed: 1,
  },
  nightcore: {
    label: "🌸 Nightcore",
    description: "Much faster and higher",
    af: effect(resample(1.35), "treble=g=3"),
    speed: 1.35,
  },
  chipmunk: {
    label: "🐿️ Chipmunk",
    description: "Squeaky voices, normal speed",
    af: effect(resample(1.7), `atempo=${1 / 1.7}`),
    speed: 1,
  },
  // Pitch up 1.7x but the voice's character (formants) only 1.2x: a small,
  // high voice instead of a chipmunk. Then bright, airy and a little fluttery.
  anime: {
    label: "🎀 Anime girl",
    description: "High, cute and sparkly, normal speed",
    af: effect(
      resample(1.2),
      `rubberband=tempo=${1 / 1.2}:pitch=1.42:formant=preserved:pitchq=quality`,
      "highpass=f=180",
      "treble=g=6:f=4000",
      "vibrato=f=5.5:d=0.12",
      "aecho=0.8:0.5:28:0.2",
      "volume=3",
    ),
    // The bot's own voice is a ~97 Hz man, so 1.7x only makes a higher man.
    // 3.3x lands around 320 Hz, where anime girls talk; a bit quicker, bright
    // and clean, with the chesty low end cut.
    speechAf: effect(
      resample(1.32),
      `rubberband=tempo=${1.08 / 1.32}:pitch=2.5:formant=preserved:pitchq=quality`,
      "highpass=f=260",
      "equalizer=f=450:t=q:w=1:g=-5",
      "equalizer=f=3200:t=q:w=0.9:g=7",
      "treble=g=8:f=5500",
      "volume=2.2",
    ),
    speed: 1,
  },
  turbo: {
    label: "⏩ Turbo",
    description: "Nearly double speed, normal pitch",
    af: effect("atempo=1.75"),
    speed: 1.75,
  },
  vaporwave: {
    label: "🌴 Vaporwave",
    description: "Very slow, deep and echoing",
    af: effect(resample(0.7), "aecho=0.8:0.8:90|180:0.4|0.25"),
    speed: 0.7,
  },
  demon: {
    label: "😈 Demon",
    description: "Voices from hell, normal speed",
    af: effect(resample(0.6), `atempo=${1 / 0.6}`, "bass=g=6", "aecho=0.8:0.7:40:0.35"),
    speed: 1,
  },
  // Best with headphones.
  "8d": {
    label: "🎧 8D",
    description: "Spins around your head, fast",
    af: effect("apulsator=mode=sine:hz=0.3:amount=1", "aecho=0.8:0.6:35:0.25", "volume=2.8"),
    speed: 1,
  },
  helicopter: {
    label: "🚁 Helicopter",
    description: "Chopped up by rotor blades",
    af: effect("tremolo=f=11:d=0.95", "volume=1.4"),
    speed: 1,
  },
  drunk: {
    label: "🥴 Drunk",
    description: "Wobbly and seasick",
    af: effect(WOBBLE, WOBBLE, WOBBLE, "aphaser=speed=0.4:decay=0.6", "volume=2.5"),
    speed: 1,
  },
  underwater: {
    label: "🌊 Underwater",
    description: "Heard from the bottom of a pool",
    af: effect("lowpass=f=350", "lowpass=f=500", WOBBLE, "aecho=0.8:0.7:70:0.4", "volume=2"),
    speed: 1,
  },
  cave: {
    label: "🦇 Cave",
    description: "Huge echoes",
    af: effect("aecho=0.7:0.7:250|500|900:0.55|0.4|0.3"),
    speed: 1,
  },
  robot: {
    label: "🤖 Robot",
    description: "Flat metallic voices",
    af: effect(
      "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75",
      "volume=4",
    ),
    speed: 1,
  },
  phone: {
    label: "📞 Phone",
    description: "Hold music on a terrible line",
    af: effect("highpass=f=600", "highpass=f=600", "lowpass=f=2600", "acrusher=bits=7:mix=0.5:samples=4", "volume=1.8"),
    speed: 1,
  },
  deepfried: {
    label: "🍟 Deep fried",
    description: "Crushed and distorted like a bad meme",
    af: effect("bass=g=12:f=110", "treble=g=8", "volume=4", "acrusher=bits=5:mix=0.7:samples=6", "asoftclip=type=hard", "volume=0.3"),
    speed: 1,
  },
  // A state-radio broadcast over loudspeakers on a huge square: the song slowed
  // to a march, doubled an octave down and thickened into a male choir, then
  // squeezed through an old mono speaker with echo, hiss and crackle.
  soviet: {
    label: "☭ Soviet",
    description: "Red Army choir on a crackly loudspeaker",
    af: effect(
      resample(0.92),
      `asplit[song][low];[low]${resample(0.5)},atempo=2,volume=1.1[choir];[song][choir]amix=inputs=2:duration=first:normalize=0`,
      "chorus=0.6:0.9:45|60|75:0.45|0.4|0.35:0.3|0.4|0.25:2|2.3|1.5",
      "pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1",
      "highpass=f=150",
      "lowpass=f=3200",
      "volume=1.5",
      "asoftclip=type=tanh",
      "aecho=0.8:0.75:140|290|480:0.4|0.3|0.2",
      "aeval='val(ch)+0.012*(random(0)-0.5)+0.35*(random(1)-0.5)*gt(random(2),0.9998)':c=same",
    ),
    speed: 0.92,
  },
  // Cancels what's identical in both channels, which is usually the vocals.
  karaoke: {
    label: "🎤 Karaoke",
    description: "Removes most vocals (you sing)",
    af: effect("pan=stereo|c0=c0-0.95*c1|c1=c1-0.95*c0", "bass=g=6:f=120", "volume=1.5"),
    speed: 1,
  },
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

/** The `-af` chain putting `filter` on the bot's speaking voice, or null for none. */
export function buildSpeechChain(filter: AudioFilter): string | null {
  return AUDIO_FILTERS[filter].speechAf ?? AUDIO_FILTERS[filter].af;
}
