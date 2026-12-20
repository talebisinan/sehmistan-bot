import { newsBed, newsJingle, NEWS_JINGLE_FINALE_SEC, suspenseSting } from "./soundEffects";
import { mixInto, normalize, pcmFromSamples, SAMPLE_RATE, samplesFromPcm } from "./synth";

/** `/haber`: what the reporter says, and how the broadcast is put together. No Discord or I/O. */

export const HEADLINE_MAX_CHARS = 200;

/** Titles for the news card, picked at random. */
export const NEWS_TITLES = ["🚨 FLAŞ! FLAŞ! FLAŞ! 🚨", "🚨 SON DAKİKA 🚨"];

/**
 * The reporter's words. The headline goes in the middle of a live report on
 * purpose: read on its own, or after a lone "Son dakika!", it sounds robotic.
 */
export function newsReport(headline: string): string {
  const announced = /[.!?…]$/.test(headline) ? headline : `${headline}!`;
  return `Evet, şu anda olay yerindeyim. ${announced} Gelişmeler az sonra.`;
}

/** ffmpeg `-af` chain for a live link: narrower and punchier than a studio, but still clear. */
export const LIVE_LINK = [
  "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo",
  "highpass=f=250",
  "lowpass=f=5500",
  "equalizer=f=2200:t=q:w=1:g=3",
  "acompressor=threshold=0.1:ratio=3:attack=5:release=120:makeup=2",
  "alimiter=limit=0.9:level=false",
].join(",");

/** Upper case the Turkish way (i → İ), leaving mentions, emoji and links intact. */
export function headlineCase(text: string): string {
  return text
    .split(/(<[^<>\s]+>|https?:\/\/\S+)/)
    .map((part, i) => (i % 2 === 1 ? part : part.toLocaleUpperCase("tr-TR")))
    .join("");
}

/**
 * Puts the broadcast together: titles, the report with the newsroom ticking
 * along underneath, and a last "dan dan DAAAN". All PCM is 48 kHz stereo s16le.
 */
export function newsBroadcast(report: Buffer): Buffer {
  const voice = normalize(samplesFromPcm(report), 0.9);
  const sting = suspenseSting();
  const voiceAt = NEWS_JINGLE_FINALE_SEC + 1.1;
  const stingAt = voiceAt + voice.length / SAMPLE_RATE + 0.1;

  const out = new Float32Array(Math.ceil(stingAt * SAMPLE_RATE) + sting.length);
  mixInto(out, newsJingle());
  mixInto(out, newsBed(stingAt - voiceAt), voiceAt, 0.16);
  mixInto(out, voice, voiceAt);
  mixInto(out, sting, stingAt);
  return pcmFromSamples(out);
}
