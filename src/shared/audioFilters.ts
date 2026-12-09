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
  | "army"
  | "karaoke";

interface AudioFilterSpec {
  label: string;
  /** One line for the panel's picker. */
  description: string;
  /** ffmpeg `-af` chain, or null for no filtering. */
  af: string | null;
  /** Chain for the bot's own voice in `/say`, when speech needs something else than music. */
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

interface CrowdVoice {
  /** Pitch relative to the original; also makes the throat bigger or smaller. */
  pitch: number;
  delayMs: number;
  /** Left and right volume. */
  left: number;
  right: number;
}

/** Splits the sound into several copies that differ a little, like a group in unison. */
function crowd(voices: CrowdVoice[]): string {
  const ins = voices.map((_, i) => `[in${i}]`).join("");
  const outs = voices.map((_, i) => `[out${i}]`).join("");
  const copies = voices.map(({ pitch, delayMs, left, right }, i) => {
    const shift = pitch === 1 ? [] : [resample(pitch), `atempo=${1 / pitch}`];
    return `[in${i}]${[...shift, `adelay=${delayMs}:all=1`, `pan=stereo|c0=${left}*c0|c1=${right}*c1`].join(",")}[out${i}]`;
  });
  return `asplit=${voices.length}${ins};${copies.join(";")};${outs}amix=inputs=${voices.length}:duration=longest:normalize=0`;
}

/** A squad of men with different throats, reactions and places in the line. */
const SQUAD: CrowdVoice[] = [
  { pitch: 1.5, delayMs: 0, left: 0.8, right: 0.8 },
  { pitch: 1.38, delayMs: 14, left: 0.9, right: 0.4 },
  { pitch: 1.62, delayMs: 22, left: 0.4, right: 0.9 },
  { pitch: 1.28, delayMs: 31, left: 0.8, right: 0.25 },
  { pitch: 1.74, delayMs: 9, left: 0.25, right: 0.7 },
  { pitch: 1.45, delayMs: 47, left: 0.3, right: 0.8 },
  { pitch: 1.12, delayMs: 26, left: 0.7, right: 0.7 },
  { pitch: 1.56, delayMs: 55, left: 0.8, right: 0.3 },
];

/** ±15 cents and an octave below: thickens a song without putting it out of tune. */
const CHOIR: CrowdVoice[] = [
  { pitch: 1, delayMs: 0, left: 0.6, right: 0.6 },
  { pitch: 1.0087, delayMs: 21, left: 0.5, right: 0.15 },
  { pitch: 0.9914, delayMs: 33, left: 0.15, right: 0.5 },
  { pitch: 0.5, delayMs: 12, left: 0.45, right: 0.45 },
];

/**
 * A made-up march at 120 bpm, generated from scratch: bass drum on the beat,
 * a snare with a little roll into every second one, and low brass.
 */
const MARCH = (() => {
  const beat = "mod(t,0.5)";
  const drum = `0.55*sin(2*PI*62*${beat})*exp(-11*${beat})`;
  const hit = (every: number, at: number, loud: number) =>
    `${loud}*(random(0)-0.5)*exp(-28*mod(t+${every - at},${every}))`;
  const snare = [hit(1, 0.5, 0.75), hit(1, 0.75, 0.35), hit(1, 0.875, 0.45), hit(1, 0.25, 0.3)].join("+");
  // Eight beats, in semitones above A2: up the chord, then VI and VII home.
  const note = [0, 0, 7, 3, -4, -4, -2, -2].map((n, i) => `${n}*eq(mod(floor(t*2),8),${i})`).join("+");
  const saw = (ratio: number) => `(2*mod(t*${110 * ratio}*pow(2,(${note})/12),1)-1)`;
  const brass = `0.1*(${saw(1)}+0.8*${saw(1.5)}+0.6*${saw(2.004)})*min(1,25*${beat})*exp(-2.2*${beat})`;
  return `aevalsrc='${drum}+${snare}+${brass}':s=48000:c=mono,lowpass=f=5000,aformat=channel_layouts=stereo`;
})();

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
  // Modelled on army choir broadcasts: many men in unison, bright and loud,
  // in a big hall.
  army: {
    label: "🪖 Army choir",
    description: "Sung by a whole regiment in a huge hall",
    af: effect(
      crowd(CHOIR),
      "highpass=f=70",
      "equalizer=f=250:t=q:w=1:g=-3",
      "equalizer=f=1800:t=q:w=0.8:g=5",
      "treble=g=3:f=4000",
      "asoftclip=type=tanh",
      "aecho=0.8:0.75:70|130|230:0.35|0.28|0.2",
    ),
    speechAf: effect(
      crowd(SQUAD),
      "highpass=f=130",
      "equalizer=f=220:t=q:w=1:g=-7",
      "equalizer=f=1300:t=q:w=0.8:g=8",
      "equalizer=f=3200:t=q:w=0.8:g=9",
      "volume=2.5",
      "asoftclip=type=tanh",
      `apad=pad_dur=1[men];${MARCH},volume=0.6[march];[men][march]amix=inputs=2:duration=first:normalize=0`,
      "aecho=0.8:0.75:70|130|230:0.3|0.25|0.18",
    ),
    speed: 1,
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
