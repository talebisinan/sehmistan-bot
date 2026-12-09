import { spawn } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
import type { VoiceBasedChannel } from "discord.js";
import { buildSpeechChain, PCM_BYTES_PER_SEC, PCM_OUTPUT_ARGS, type AudioFilter } from "../shared/audioFilters";
import { clipAccess } from "./clipAccess";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";
import type { VoicevoxClient } from "./VoicevoxClient";

const SYNTH_TIMEOUT_MS = 30_000;
/** Hard stop for very slow readings; the text length limit normally keeps speech shorter. */
const MAX_SPEECH_SEC = 35;
/** What the Turkish dfki voice produces: 22.05 kHz mono s16le. */
const VOICE_INPUT_ARGS = ["-f", "s16le", "-ar", "22050", "-ac", "1", "-i", "pipe:0"];

export type SpeechResult = "spoken" | "busy" | "no-permission" | "talking" | "unavailable";

/**
 * The bot's voice: turns text into speech with Piper, a neural speech engine
 * running locally (the text never leaves this machine), and puts one of the
 * `/filter` effects on it. `piperDir` holds the `piper` binary and `voice.onnx`.
 */
export class SpeechService {
  /** Guilds with speech in progress: one sentence at a time, no pile-ups. */
  private readonly talking = new Set<string>();

  constructor(
    private readonly registry: MusicServiceRegistry,
    private readonly piperDir: string | null,
    private readonly voicevox: VoicevoxClient | null = null,
  ) {}

  isAvailable(): boolean {
    return this.piperDir !== null && existsSync(join(this.piperDir, "voice.onnx"));
  }

  /**
   * Says `text` in `channel` over any music, joining if the bot isn't in
   * voice. It stays afterwards (until the idle timeout), so a conversation
   * doesn't make it hop in and out for every sentence.
   */
  async speak(channel: VoiceBasedChannel, text: string, effect: AudioFilter): Promise<SpeechResult> {
    if (!this.isAvailable()) return "unavailable";
    const guildId = channel.guild.id;
    if (this.talking.has(guildId)) return "talking";
    const before = clipAccess(this.registry, channel);
    if (before !== "ok") return before;

    this.talking.add(guildId);
    try {
      const pcm = await this.synthesize(text, effect);
      // A quiz may have started, or the bot moved, while it was synthesising.
      const now = clipAccess(this.registry, channel);
      if (now !== "ok") return now;
      await this.registry.forGuild(guildId).playClip(channel, pcm);
      return "spoken";
    } finally {
      this.talking.delete(guildId);
    }
  }

  /**
   * `text` as raw 48 kHz stereo PCM with `effect` applied. The anime girl is
   * her own voice, not an effect: no filter turns a man into one.
   */
  async synthesize(text: string, effect: AudioFilter): Promise<Buffer> {
    if (effect === "anime" && this.voicevox) {
      const pcm = await this.voicevox.synthesize(text);
      return pcm.subarray(0, MAX_SPEECH_SEC * PCM_BYTES_PER_SEC);
    }
    return this.synthesizeWithPiper(text, effect);
  }

  private synthesizeWithPiper(text: string, effect: AudioFilter): Promise<Buffer> {
    const dir = this.piperDir;
    if (!dir) return Promise.reject(new Error("No speech engine is installed"));

    return new Promise((resolve, reject) => {
      // The text goes in through stdin, never through a shell or an argument.
      const piper = spawn(join(dir, "piper"), ["--model", join(dir, "voice.onnx"), "--output-raw", "--quiet"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      const chain = buildSpeechChain(effect);
      const ffmpeg = spawn(
        "ffmpeg",
        [
          ...VOICE_INPUT_ARGS,
          ...(chain ? ["-af", chain] : []),
          "-t", String(MAX_SPEECH_SEC),
          ...PCM_OUTPUT_ARGS,
          "-loglevel", "error",
          "pipe:1",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );

      const chunks: Buffer[] = [];
      let errors = "";
      let settled = false;
      const finish = (error: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        piper.kill("SIGKILL");
        ffmpeg.kill("SIGKILL");
        if (error) return reject(error);
        const pcm = Buffer.concat(chunks);
        if (pcm.length < PCM_BYTES_PER_SEC / 10) {
          return reject(new Error(`The speech engine produced no audio. ${errors.trim().slice(0, 300)}`.trim()));
        }
        resolve(pcm);
      };
      const timer = setTimeout(() => finish(new Error("Speaking timed out")), SYNTH_TIMEOUT_MS);

      ffmpeg.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      piper.stderr.on("data", (data: Buffer) => (errors += data.toString()));
      ffmpeg.stderr.on("data", (data: Buffer) => (errors += data.toString()));
      // EPIPE just means the other side ended first; its exit is handled below.
      const onPipeError = (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") console.error("❌ speech pipe error:", error);
      };
      piper.stdin.on("error", onPipeError);
      piper.stdout.on("error", onPipeError);
      ffmpeg.stdin.on("error", onPipeError);
      piper.on("error", finish);
      ffmpeg.on("error", finish);
      ffmpeg.on("close", () => finish(null));

      piper.stdout.pipe(ffmpeg.stdin);
      piper.stdin.end(`${text}\n`);
    });
  }
}
