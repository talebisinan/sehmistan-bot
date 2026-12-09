import type { Syllable } from "./turkishToKana";

/**
 * Sets text to an original march in A minor at 120 bpm, for the missile test voice of
 * `/say`: which note each syllable gets, and the drums and brass that go with
 * it. No I/O.
 */

const BEAT_SEC = 0.5;
const STEP_SEC = BEAT_SEC / 2;
/** Two beats of drums and brass before the singing. */
export const MARCH_INTRO_SEC = 2 * BEAT_SEC;
/** How long the quick consonants around a vowel last. */
const SHORT_SEC = 0.085;

/** Brass, one note per beat: semitones above A2 (A minor, then F and G). */
const BRASS = [0, 0, 7, 3, -4, -4, -2, -2];
/** The tune, one MIDI note per half beat, over two rounds of the brass. */
const TUNE = [
  69, 69, 72, 71, 72, 74, 76, 76, 77, 77, 76, 72, 74, 74, 71, 74,
  76, 76, 76, 74, 72, 74, 76, 72, 72, 72, 77, 76, 74, 71, 74, 71,
];
/** Where long notes settle: A, C or E over A minor, and so on. */
const CHORDS: Record<number, number[]> = { 0: [69, 72, 76], 1: [69, 72, 77], 2: [71, 74] };

export interface SungNote {
  /** MIDI note, or null for silence. */
  key: number | null;
  sec: number;
  kana: string;
}

export interface MarchSong {
  notes: SungNote[];
  /** When the last, long note starts: the brass comes home to A minor there. */
  finaleSec: number;
  totalSec: number;
}

/** Null when there's nothing to sing. */
export function composeMarch(syllables: Syllable[]): MarchSong | null {
  if (syllables.length === 0) return null;
  const notes: SungNote[] = [{ key: null, sec: MARCH_INTRO_SEC, kana: "" }];
  let step = Math.round(MARCH_INTRO_SEC / STEP_SEC);
  let finaleSec = 0;

  syllables.forEach((syllable, i) => {
    const last = i === syllables.length - 1;
    let steps = syllable.endsWord || syllable.after.length > 0 || syllable.before.length > 0 ? 2 : 1;
    // Clauses end on a long note that runs up to a beat.
    if (syllable.endsClause) steps = 4 + (step % 2);
    if (last) {
      steps = 8;
      finaleSec = step * STEP_SEC;
    }

    let key = TUNE[step % TUNE.length]!;
    if (last) key = 76;
    else if (steps > 2) key = nearest(CHORDS[chordAt(step)]!, key);

    const quick = syllable.before.length + syllable.after.length;
    const short = Math.min(SHORT_SEC, (steps * STEP_SEC * 0.5) / Math.max(1, quick));
    // ッ is a held breath, which can't be sung.
    const quickNote = (kana: string): SungNote =>
      kana === "ッ" ? { key: null, sec: short, kana: "" } : { key, sec: short, kana };
    const rest = syllable.endsClause && !last ? STEP_SEC : 0;
    notes.push(...syllable.before.map(quickNote));
    notes.push({ key, sec: steps * STEP_SEC - quick * short - rest, kana: syllable.core });
    notes.push(...syllable.after.map(quickNote));
    if (rest > 0) notes.push({ key: null, sec: rest, kana: "" });
    step += steps;
  });

  notes.push({ key: null, sec: 0.3, kana: "" });
  return { notes, finaleSec, totalSec: notes.reduce((sum, note) => sum + note.sec, 0) };
}

/** 0: A minor, 1: F, 2: G. */
function chordAt(step: number): 0 | 1 | 2 {
  const beat = Math.floor(step / 2) % BRASS.length;
  return beat < 4 ? 0 : beat < 6 ? 1 : 2;
}

function nearest(keys: number[], key: number): number {
  return keys.reduce((best, k) => (Math.abs(k - key) < Math.abs(best - key) ? k : best));
}

/**
 * ffmpeg source for the drums and brass, generated from scratch: bass drum on
 * the beat, a snare rolling into every second one, and low brass that lands on
 * A minor for the finale.
 */
export function marchBand(finaleSec: number): string {
  const beat = `mod(t,${BEAT_SEC})`;
  const drum = `0.55*sin(2*PI*62*${beat})*exp(-11*${beat})`;
  const hit = (at: number, loud: number) => `${loud}*(random(0)-0.5)*exp(-28*mod(t+${1 - at},1))`;
  const snare = [hit(0.5, 0.75), hit(0.75, 0.35), hit(0.875, 0.45), hit(0.25, 0.3)].join("+");
  const tune = BRASS.map((n, i) => `${n}*eq(mod(floor(t/${BEAT_SEC}),${BRASS.length}),${i})`).join("+");
  const note = `lt(t,${finaleSec})*(${tune})`;
  const saw = (ratio: number) => `(2*mod(t*${110 * ratio}*pow(2,(${note})/12),1)-1)`;
  const brass = `0.1*(${saw(1)}+0.8*${saw(1.5)}+0.6*${saw(2.004)})*min(1,25*${beat})*exp(-2.2*${beat})`;
  return `aevalsrc='${drum}+${snare}+${brass}':s=48000:c=mono,lowpass=f=5000,aformat=channel_layouts=stereo`;
}

/** The `-af` chain putting the dry singing in front of the band, in a big hall. */
export function marchMix(finaleSec: number): string {
  return [
    "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo",
    "highpass=f=180",
    "equalizer=f=2800:t=q:w=0.9:g=5",
    "treble=g=3:f=6000",
    "acompressor=threshold=0.1:ratio=3:attack=5:release=120:makeup=2",
    `apad=pad_dur=1[her];${marchBand(finaleSec)},volume=0.4[band];[her][band]amix=inputs=2:duration=first:normalize=0`,
    "aecho=0.8:0.75:80|150|260:0.3|0.22|0.16",
    "volume=1.8",
    "alimiter=limit=0.9:level=false",
  ].join(",");
}

/** Drops words off the end until the song fits, so it always gets its finale. */
export function composeMarchWithin(syllables: Syllable[], maxSec: number): MarchSong | null {
  for (let end = syllables.length; end > 0; end = syllables.findLastIndex((s, i) => i < end - 1 && s.endsWord) + 1) {
    const song = composeMarch(syllables.slice(0, end));
    if (song && song.totalSec <= maxSec) return song;
  }
  return null;
}
