import { lowpass, midiToHz, mixInto, noise, normalize, pcmFromSamples, render, SAMPLE_RATE, saw, sine } from "./synth";

/** Original sound effects for `/haber`, `/mahkeme` and `/bomba`, generated from scratch. No I/O. */

/** Computed the first time it's needed, then kept. */
function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

const seconds = (sec: number) => new Float32Array(Math.round(sec * SAMPLE_RATE));

// ── News ────────────────────────────────────────────────────────────────────

/** A sixteenth note at 132 bpm. */
const STEP_SEC = 60 / 132 / 4;
const BAR_STEPS = 16;

/** Synth brass: detuned saws an attack away from a trumpet section. */
function brass(notes: number[], sec: number, decay: number): Float32Array {
  const voices = notes.flatMap((note) => [midiToHz(note) * 0.996, midiToHz(note), midiToHz(note) * 1.005]);
  const sound = render(sec, (t) => {
    let sum = 0;
    for (const hz of voices) sum += saw(t, hz);
    return (sum / voices.length) * Math.min(1, t / 0.012) * Math.exp(-decay * t);
  });
  return normalize(lowpass(lowpass(sound, 3_800), 5_000), 0.8);
}

/** Kettledrum: a falling thump with a bit of skin. */
const timpani = once(() =>
  render(0.9, (t) => sine(t, 62 + 30 * Math.exp(-25 * t)) * Math.exp(-5 * t) + 0.35 * noise() * Math.exp(-70 * t)),
);

/** One note of the nervous strings (or wire service) ticking along underneath. */
function pluck(note: number): Float32Array {
  const hz = midiToHz(note);
  return lowpass(
    render(STEP_SEC * 0.95, (t) => 0.5 * (saw(t, hz) + saw(t, hz * 1.006)) * Math.min(1, t / 0.004) * Math.exp(-16 * t)),
    4_500,
  );
}

/** C minor for a bar, then A flat climbing to B flat. */
const OSTINATO = [
  72, 72, 75, 72, 79, 72, 75, 72, 72, 72, 75, 72, 79, 72, 75, 72,
  72, 72, 75, 72, 80, 72, 75, 72, 74, 74, 77, 74, 82, 74, 77, 74,
];
const C_MINOR = [48, 55, 60, 63, 67];
const A_FLAT = [44, 56, 60, 63, 68];
const B_FLAT = [46, 58, 62, 65, 70];
const STABS: Array<[step: number, chord: number[]]> = [
  [0, C_MINOR], [3, C_MINOR], [6, C_MINOR], [12, C_MINOR], [14, C_MINOR],
  [16, A_FLAT], [19, A_FLAT], [22, A_FLAT], [24, B_FLAT], [26, B_FLAT], [28, B_FLAT], [30, B_FLAT],
];
/** When the last chord lands; the reporter starts over its tail. */
export const NEWS_JINGLE_FINALE_SEC = 2 * BAR_STEPS * STEP_SEC;

/** The "SON DAKİKA" opening titles: racing strings, brass stabs and kettledrums. */
export const newsJingle = once(() => {
  const out = seconds(NEWS_JINGLE_FINALE_SEC + 2.2);
  OSTINATO.forEach((note, step) => mixInto(out, pluck(note), step * STEP_SEC, 0.3));
  for (const [step, chord] of STABS) {
    mixInto(out, brass(chord, 0.4, 7), step * STEP_SEC, 0.55);
    mixInto(out, timpani(), step * STEP_SEC, 0.5);
  }
  mixInto(out, brass([36, ...C_MINOR, 72, 75], 2.2, 1.8), NEWS_JINGLE_FINALE_SEC, 0.8);
  mixInto(out, timpani(), NEWS_JINGLE_FINALE_SEC, 0.9);
  return normalize(out, 0.75);
});

/** "Dan, dan, DAAAN": what every shocking sentence needs. */
export const suspenseSting = once(() => {
  const out = seconds(2.4);
  const hits: Array<[sec: number, chord: number[], long: boolean]> = [
    [0, [36, 48, 55, 60, 63], false],
    [0.3, [36, 48, 55, 60, 63], false],
    [0.6, [30, 42, 54, 57, 60, 66], true],
  ];
  for (const [at, chord, long] of hits) {
    mixInto(out, brass(chord, long ? 1.8 : 0.3, long ? 2 : 6), at, long ? 0.9 : 0.65);
    mixInto(out, timpani(), at, long ? 0.9 : 0.6);
  }
  return normalize(out, 0.75);
});

/** The jingle's strings and a heartbeat bass, looping quietly under the reporter. */
const newsBedLoop = once(() => {
  const out = seconds(BAR_STEPS * STEP_SEC);
  for (let step = 0; step < BAR_STEPS; step++) {
    mixInto(out, pluck(OSTINATO[step]!), step * STEP_SEC, 0.25);
    if (step % 4 === 0) mixInto(out, pluck(36), step * STEP_SEC, 0.9);
  }
  return normalize(out, 0.8);
});

export function newsBed(sec: number): Float32Array {
  const out = seconds(sec);
  for (let at = 0; at < sec; at += BAR_STEPS * STEP_SEC) mixInto(out, newsBedLoop(), at);
  return out;
}

// ── Court ───────────────────────────────────────────────────────────────────

/** Three knocks of a judge's gavel in a big empty room. */
export const gavel = once(() => {
  const knock = render(
    0.25,
    (t) =>
      0.7 * sine(t, 310) * Math.exp(-32 * t) +
      0.5 * sine(t, 835) * Math.exp(-55 * t) +
      0.5 * noise() * Math.exp(-220 * t),
  );
  const out = seconds(1.5);
  for (const at of [0, 0.32, 0.64]) {
    [1, 0.35, 0.22, 0.12].forEach((gain, i) => mixInto(out, knock, at + i * 0.09, gain));
  }
  return pcmFromSamples(normalize(out, 0.8));
});

// ── Bomb ────────────────────────────────────────────────────────────────────

const BOOM_SEC = 2.8;

/** When the bomb ticks: once a second at first, about ten times a second at the end. */
export function tickTimes(fuseSec: number): number[] {
  const times: number[] = [];
  for (let t = 0; t < fuseSec - 0.05; t += 0.1 + 0.9 * (1 - t / fuseSec) ** 1.3) times.push(t);
  return times;
}

const tick = (hz: number) =>
  render(0.05, (t) => sine(t, hz) * Math.exp(-110 * t) + 0.3 * noise() * Math.exp(-400 * t));
const tickTock = once(() => [tick(2_300), tick(1_700)] as const);

const boom = once(() => {
  const rumble = lowpass(lowpass(render(BOOM_SEC, (t) => noise() * Math.exp(-2.2 * t)), 900), 1_800);
  const crack = render(0.3, (t) => noise() * Math.exp(-22 * t));
  const out = render(BOOM_SEC, (t) => 0.9 * sine(t, 38 + 50 * Math.exp(-9 * t)) * Math.exp(-2 * t));
  mixInto(out, normalize(rumble, 1), 0, 1.1);
  mixInto(out, crack, 0, 0.7);
  // Overdriven: it should sound like it's too much for the microphone.
  return normalize(out.map((x) => Math.tanh(2.2 * x)), 0.92);
});

/** A whole round of `/bomba`: the ticking, then the explosion at exactly `fuseSec`. */
export function bombAudio(fuseSec: number): Buffer {
  const out = seconds(fuseSec + BOOM_SEC);
  tickTimes(fuseSec).forEach((at, i) => mixInto(out, tickTock()[i % 2]!, at, 0.45 + 0.3 * (at / fuseSec)));
  mixInto(out, boom(), fuseSec);
  return pcmFromSamples(out);
}
