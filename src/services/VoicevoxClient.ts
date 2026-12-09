import { PCM_BYTES_PER_SEC } from "../shared/audioFilters";
import { composeMarchWithin, type SungNote } from "../shared/marchSong";
import { turkishToKana, turkishToSyllables, type Syllable } from "../shared/turkishToKana";

/** 春日部つむぎ (Kasukabe Tsumugi), normal style: talks. */
const TSUMUGI = 8;
/** 波音リツ (Namine Ritsu): works out how to sing, then does so in "Queen" style. */
const RITSU_TEACHER = 6000;
const RITSU_QUEEN = 3065;
/** Both voices are free to use as long as they're credited. */
export const VOICEVOX_CREDIT = "VOICEVOX:春日部つむぎ, VOICEVOX:波音リツ";

const REQUEST_TIMEOUT_MS = 60_000;
/** The singing engine counts time in frames. */
const FRAMES_PER_SEC = 93.75;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

interface AccentPhrase {
  moras: Array<{ text: string }>;
}

/**
 * The women's voices of `/say`: a local VOICEVOX engine (see
 * docker-compose.yml). It only knows Japanese, so Turkish is spelled out in
 * Japanese sounds first; text that already is Japanese is read as it is. All
 * audio is raw 48 kHz stereo s16le PCM.
 */
export class VoicevoxClient {
  constructor(private readonly baseUrl: string) {}

  /** `text` spoken by the anime girl. */
  async synthesize(text: string): Promise<Buffer> {
    const response = await this.post(`/synthesis?speaker=${TSUMUGI}`, {
      accent_phrases: await this.pronounce(text),
      speedScale: 1,
      pitchScale: 0.03,
      intonationScale: 1.2,
      // She is recorded quietly compared to music.
      volumeScale: 1.75,
      prePhonemeLength: 0.1,
      postPhonemeLength: 0.1,
      outputSamplingRate: 48_000,
      outputStereo: true,
    });
    return pcmFromWav(Buffer.from(await response.arrayBuffer()));
  }

  /**
   * `text` sung to the march, without the band, and when its last note starts.
   * Text too long for `maxSec` loses its last words.
   */
  async sing(text: string, maxSec: number): Promise<{ pcm: Buffer; finaleSec: number }> {
    const song = composeMarchWithin(await this.syllables(text), maxSec);
    if (!song) throw new Error("Nothing in the text can be sung");

    const notes = toFrames(song.notes);
    const query = (await (await this.post(`/sing_frame_audio_query?speaker=${RITSU_TEACHER}`, { notes })).json()) as {
      f0: number[];
    };
    addVibrato(query.f0, notes);
    const response = await this.post(`/frame_synthesis?speaker=${RITSU_QUEEN}`, {
      ...query,
      outputSamplingRate: 48_000,
      outputStereo: true,
    });
    return { pcm: pcmFromWav(Buffer.from(await response.arrayBuffer())), finaleSec: song.finaleSec };
  }

  private async syllables(text: string): Promise<Syllable[]> {
    if (!JAPANESE.test(text)) return turkishToSyllables(text);
    return ((await this.pronounce(text)) as AccentPhrase[]).flatMap(({ moras }, i, phrases) =>
      moras.map((mora, j) => {
        const endsWord = j === moras.length - 1;
        return { before: [], core: mora.text, after: [], endsWord, endsClause: endsWord && i === phrases.length - 1 };
      }),
    );
  }

  private async pronounce(text: string): Promise<unknown> {
    const japanese = JAPANESE.test(text);
    const spoken = japanese ? text : turkishToKana(text);
    if (!spoken) throw new Error("Nothing in the text can be pronounced");
    const query = new URLSearchParams({ speaker: String(TSUMUGI), text: spoken, is_kana: String(!japanese) });
    return (await this.post(`/accent_phrases?${query}`)).json();
  }

  private async post(path: string, body?: unknown): Promise<Response> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`VOICEVOX answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    return response;
  }
}

/** The samples of a 48 kHz stereo 16-bit WAV file, without its headers. */
export function pcmFromWav(wav: Buffer): Buffer {
  if (wav.toString("latin1", 0, 4) !== "RIFF") throw new Error("VOICEVOX didn't return a WAV file");
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = wav.readUInt32LE(at + 4);
    const name = wav.toString("latin1", at, at + 4);
    if (name === "fmt " && wav.readUInt32LE(at + 16) !== PCM_BYTES_PER_SEC) {
      throw new Error("VOICEVOX returned an unexpected audio format");
    }
    if (name === "data") return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error("VOICEVOX returned a WAV file without audio");
}

interface FrameNote {
  key: number | null;
  frame_length: number;
  lyric: string;
}

/** Rounds against the running total, so the singing never drifts off the beat. */
export function toFrames(notes: SungNote[]): FrameNote[] {
  let sec = 0;
  let frames = 0;
  return notes.map((note) => {
    sec += note.sec;
    const frame_length = Math.round(sec * FRAMES_PER_SEC) - frames;
    frames += frame_length;
    return { key: note.key, frame_length, lyric: note.kana };
  });
}

/** A strong vibrato that grows while a note is held; short notes stay straight. */
export function addVibrato(f0: number[], notes: FrameNote[]): void {
  let start = 0;
  for (const note of notes) {
    for (let i = 0; note.key !== null && i < note.frame_length && start + i < f0.length; i++) {
      const sec = i / FRAMES_PER_SEC;
      const semitones = 0.45 * Math.min(1, Math.max(0, sec - 0.18) / 0.35);
      f0[start + i]! *= 2 ** ((semitones * Math.sin(2 * Math.PI * 5.8 * sec)) / 12);
    }
    start += note.frame_length;
  }
}
