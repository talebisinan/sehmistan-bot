import { spawn } from "child_process";
import { existsSync } from "fs";
import { join } from "path";
import type { Writable } from "stream";
import type { Guild, VoiceBasedChannel } from "discord.js";
import { buildFilterChain, PCM_BYTES_PER_SEC, PCM_OUTPUT_ARGS, type AudioFilter } from "../shared/audioFilters";
import { marchMix } from "../shared/marchSong";
import { LIVE_LINK } from "../shared/news";
import type { MentionNames } from "../shared/speech";
import { clipAccess } from "./clipAccess";
import type { LeylaClient } from "./LeylaClient";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";
import type { VoicevoxClient } from "./VoicevoxClient";

const SYNTH_TIMEOUT_MS = 30_000;
/** Hard stop for very slow readings; the text length limit normally keeps speech shorter. */
const MAX_SPEECH_SEC = 35;
/** What the Turkish dfki voice produces: 22.05 kHz mono s16le. */
const VOICE_INPUT_ARGS = ["-f", "s16le", "-ar", "22050", "-ac", "1", "-i", "pipe:0"];

export type SpeechResult = "spoken" | "busy" | "no-permission" | "talking" | "unavailable";

/** What to tell the user when something couldn't be said out loud. */
export const SPEECH_NOTES: Record<Exclude<SpeechResult, "spoken">, string> = {
  busy: "🔇 Not spoken: I'm busy in another voice channel, or a game is running.",
  "no-permission": "🔇 Not spoken: I can't join or speak in your voice channel.",
  talking: "🔇 Not spoken: I was still saying the last one.",
  unavailable: "🔇 Not spoken: no speech engine is installed here.",
};

/** How to read `guild`'s mentions out loud. */
export function mentionNames(guild: Guild): MentionNames {
  return {
    user: (id) => guild.members.cache.get(id)?.displayName,
    role: (id) => guild.roles.cache.get(id)?.name,
    channel: (id) => guild.channels.cache.get(id)?.name,
  };
}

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
    private readonly leyla: LeylaClient | null = null,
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
    return this.perform(channel, () => this.synthesize(text, effect));
  }

  /** Like {@link speak}, for anything that is more than one voice: plays the PCM `produce` makes. */
  async perform(channel: VoiceBasedChannel, produce: () => Promise<Buffer>): Promise<SpeechResult> {
    if (!this.isAvailable()) return "unavailable";
    const guildId = channel.guild.id;
    if (this.talking.has(guildId)) return "talking";
    const before = clipAccess(this.registry, channel);
    if (before !== "ok") return before;

    this.talking.add(guildId);
    try {
      const pcm = await produce();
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
   * `text` as raw 48 kHz stereo PCM with `effect` applied. Two of them are
   * their own voices, not effects, because no filter turns a man into a woman:
   * the anime girl talks, and "missile test" is a woman singing the text as a march.
   */
  async synthesize(text: string, effect: AudioFilter): Promise<Buffer> {
    if (effect === "anime" && this.voicevox) {
      const pcm = await this.voicevox.synthesize(text);
      return pcm.subarray(0, MAX_SPEECH_SEC * PCM_BYTES_PER_SEC);
    }
    if (effect === "missile" && this.voicevox) {
      const { pcm, finaleSec } = await this.voicevox.sing(text, MAX_SPEECH_SEC);
      return finishWithFfmpeg([...PCM_OUTPUT_ARGS, "-i", "pipe:0"], marchMix(finaleSec), (stdin) => stdin.end(pcm));
    }
    return this.synthesizeWithPiper(text, effect);
  }

  /** A `/haber` report over the live link, by Leyla, or if she isn't there in the bot's own voice. */
  async synthesizeReport(text: string): Promise<Buffer> {
    const voice =
      (await this.leyla?.speak(text).catch((error) => {
        console.error("❌ Leyla can't report, using the bot's own voice:", error);
        return null;
      })) ?? (await this.synthesizeWithPiper(text, "off"));
    return finishWithFfmpeg([...PCM_OUTPUT_ARGS, "-i", "pipe:0"], LIVE_LINK, (stdin) => stdin.end(voice));
  }

  private async synthesizeWithPiper(text: string, effect: AudioFilter): Promise<Buffer> {
    const dir = this.piperDir;
    if (!dir) throw new Error("No speech engine is installed");

    // The text goes in through stdin, never through a shell or an argument.
    const piper = spawn(join(dir, "piper"), ["--model", join(dir, "voice.onnx"), "--output-raw", "--quiet"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let errors = "";
    piper.stderr.on("data", (data: Buffer) => (errors += data.toString()));
    piper.stdin.on("error", ignoreEpipe);
    piper.stdout.on("error", ignoreEpipe);
    const crashed = new Promise<never>((_, reject) => piper.on("error", reject));
    try {
      const audio = finishWithFfmpeg(VOICE_INPUT_ARGS, buildFilterChain(effect), (stdin) => {
        piper.stdout.pipe(stdin);
        piper.stdin.end(`${text}\n`);
      });
      return await Promise.race([audio, crashed]);
    } catch (error) {
      if (errors.trim()) console.error("❌ Piper:", errors.trim().slice(0, 500));
      throw error;
    } finally {
      piper.kill("SIGKILL");
    }
  }
}

/** EPIPE just means the other side ended first; its exit is handled separately. */
function ignoreEpipe(error: NodeJS.ErrnoException): void {
  if (error.code !== "EPIPE") console.error("❌ speech pipe error:", error);
}

/** Runs what `feed` writes through ffmpeg's `chain` and collects it as raw PCM. */
function finishWithFfmpeg(
  inputArgs: string[],
  chain: string | null,
  feed: (stdin: Writable) => void,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(
      "ffmpeg",
      [
        ...inputArgs,
        ...(chain ? ["-af", chain] : []),
        "-t", String(MAX_SPEECH_SEC + 2),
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
    ffmpeg.stderr.on("data", (data: Buffer) => (errors += data.toString()));
    ffmpeg.stdin.on("error", ignoreEpipe);
    ffmpeg.on("error", finish);
    ffmpeg.on("close", () => finish(null));
    feed(ffmpeg.stdin);
  });
}
