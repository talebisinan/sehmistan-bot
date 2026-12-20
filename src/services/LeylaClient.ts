import { PCM_BYTES_PER_SEC } from "../shared/audioFilters";

/** Normally a few seconds, but she shares the processor with whatever else is running. */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * Leyla, the reporter of `/haber`: a woman's Turkish voice from a local
 * FreyaTTS engine (see `leyla/` and docker-compose.yml).
 */
export class LeylaClient {
  constructor(private readonly baseUrl: string) {}

  /** `text` in her voice, as raw 48 kHz stereo s16le PCM. */
  async speak(text: string): Promise<Buffer> {
    const response = await fetch(`${this.baseUrl}/speak`, {
      method: "POST",
      body: text,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Leyla answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const pcm = Buffer.from(await response.arrayBuffer());
    if (pcm.length < PCM_BYTES_PER_SEC / 10) throw new Error("Leyla didn't say anything");
    return pcm;
  }
}
