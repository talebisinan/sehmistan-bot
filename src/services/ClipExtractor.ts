import { spawn } from "child_process";
import { PCM_BYTES_PER_SEC, PCM_OUTPUT_ARGS } from "../shared/audioFilters";
import type { YtdlpService } from "./YtdlpService";

const EXTRACT_TIMEOUT_MS = 90_000;

export interface ClipOptions {
  startSec: number;
  durationSec: number;
  /** Seconds of fade-out at the end (default 0.25). */
  fadeOutSec?: number;
}

/**
 * The `-af` chain cutting `durationSec` from `startSec`, evening out the
 * loudness (so a quiet song and a blown-out meme come out alike), with a short
 * fade in and out so the clip doesn't start or stop with a click.
 */
export function buildClipFilter({ startSec, durationSec, fadeOutSec = 0.25 }: ClipOptions): string {
  const fadeOut = Math.min(fadeOutSec, durationSec / 2);
  return [
    `atrim=start=${startSec}:duration=${durationSec}`,
    "asetpts=PTS-STARTPTS",
    "loudnorm=I=-16:TP=-1.5:LRA=11",
    "afade=t=in:d=0.05",
    `afade=t=out:st=${Math.max(0, durationSec - fadeOut)}:d=${fadeOut}`,
  ].join(",");
}

/**
 * Cuts a short clip out of a YouTube video into memory as raw PCM (the format
 * {@link MusicService.playClip} plays). Used for join sounds and quiz rounds.
 */
export class ClipExtractor {
  constructor(private readonly ytdlp: YtdlpService) {}

  extract(url: string, options: ClipOptions): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const ytdlp = spawn("yt-dlp", this.ytdlp.buildStreamArgs(url), {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const ffmpeg = spawn(
        "ffmpeg",
        [
          "-i", "pipe:0",
          "-af", buildClipFilter(options),
          // -t as well as atrim: ffmpeg stops reading (and yt-dlp downloading)
          // as soon as the clip is complete.
          "-t", String(options.durationSec),
          ...PCM_OUTPUT_ARGS,
          "-loglevel", "error",
          "pipe:1",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );

      const chunks: Buffer[] = [];
      let ytdlpError = "";
      let ffmpegError = "";
      let settled = false;

      const finish = (error: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ytdlp.kill("SIGKILL");
        ffmpeg.kill("SIGKILL");
        if (error) return reject(error);
        const pcm = Buffer.concat(chunks);
        // Less than ~0.2 s of audio means the cut missed the video.
        if (pcm.length < PCM_BYTES_PER_SEC / 5) {
          const reason = ytdlpError.match(/ERROR:.*/)?.[0] ?? ffmpegError.trim();
          return reject(
            new Error(
              reason
                ? `Couldn't cut the clip: ${reason}`
                : "Couldn't cut the clip: is the start time past the end of the video?",
            ),
          );
        }
        resolve(pcm);
      };

      const timer = setTimeout(() => finish(new Error("Cutting the clip timed out")), EXTRACT_TIMEOUT_MS);

      ytdlp.stderr!.on("data", (data: Buffer) => (ytdlpError += data.toString()));
      ffmpeg.stderr!.on("data", (data: Buffer) => (ffmpegError += data.toString()));
      ffmpeg.stdout!.on("data", (chunk: Buffer) => chunks.push(chunk));

      // EPIPE is expected: ffmpeg closes its input once it has the clip.
      const ignoreEpipe = (e: NodeJS.ErrnoException) => {
        if (e.code !== "EPIPE") console.error("❌ clip pipe error:", e);
      };
      ytdlp.stdout!.on("error", ignoreEpipe);
      ffmpeg.stdin!.on("error", ignoreEpipe);
      ytdlp.stdout!.pipe(ffmpeg.stdin!);

      ytdlp.on("error", (e) => finish(e));
      ffmpeg.on("error", (e) => finish(e));
      ffmpeg.on("close", () => finish(null));
    });
  }
}
