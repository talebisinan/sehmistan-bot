import { PCM_BYTES_PER_SEC } from "../shared/audioFilters";
import { turkishToKana } from "../shared/turkishToKana";

/** 春日部つむぎ (Kasukabe Tsumugi), normal style. Her terms require {@link VOICEVOX_CREDIT}. */
const TSUMUGI = 8;
export const VOICEVOX_CREDIT = "VOICEVOX:春日部つむぎ";

const REQUEST_TIMEOUT_MS = 30_000;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

/**
 * The anime girl voice of `/say`: a local VOICEVOX engine (see
 * docker-compose.yml). It only knows Japanese, so Turkish is spelled out in
 * Japanese sounds first; text that already is Japanese is read as it is.
 */
export class VoicevoxClient {
  constructor(private readonly baseUrl: string) {}

  /** `text` spoken as raw 48 kHz stereo s16le PCM. */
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
