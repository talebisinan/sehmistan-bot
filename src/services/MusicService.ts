import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnection,
  AudioPlayer,
  AudioResource,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  VoiceConnectionDisconnectReason,
  entersState,
} from "@discordjs/voice";
import { readdir } from "fs/promises";
import {
  buildFilterChain,
  PCM_OUTPUT_ARGS,
  pcmByteOffset,
  AUDIO_FILTERS,
  type AudioFilter,
} from "../shared/audioFilters";
import { formatDuration, sleep } from "../shared/format";
import { extractVideoId, isYouTubeUrl } from "../shared/youtube";
import type { VoiceBasedChannel } from "discord.js";
import { spawn, ChildProcess } from "child_process";
import {
  PlayableTrackResolver,
  type PlayableCollection,
  type PlayableTrack,
} from "./PlayableTrackResolver";
import { YtdlpService } from "./YtdlpService";
import { createReadStream, unlink } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PassThrough, Readable } from "stream";

export interface QueueItem {
  url: string;
  title: string;
  requestedBy: string;
  duration?: string;
  durationSec?: number;
  /** This song's own effect; without one it follows `/filter`. */
  filter?: AudioFilter;
}

export type LoopMode = "off" | "track" | "queue";

export interface SearchResult {
  url: string;
  title: string;
  duration?: string;
  durationSec: number;
  channelName?: string;
}

const IDLE_TIMEOUT_MS = 3 * 60 * 1000;

type PrefetchEntry = {
  url: string;
  path: string;
  ready: boolean;
  ytdlp: ChildProcess;
  ffmpeg: ChildProcess;
};

/** 2 seconds of raw PCM @ 48 kHz, stereo, 16-bit = 192 000 * 2 bytes */
const INITIAL_BUFFER_BYTES = 192_000 * 2;
// Signed-out YouTube streams can take ~9s to start (cookies: ~3s).
const PREFILL_TIMEOUT_MS = 15_000;
const MAX_PLAY_ATTEMPTS = 2;
const MAX_REJOIN_ATTEMPTS = 5;
/**
 * Prefetched audio is stored as raw PCM (~11.5 MB per minute), so only short
 * tracks are prefetched. Tracks with unknown duration (often live streams,
 * which never end) are never prefetched.
 */
const MAX_PREFETCH_DURATION_SEC = 15 * 60;
const TEMP_FILE_PREFIX = "sehmistan-";

/**
 * Deletes prefetch files left in the temp dir by a previous run that didn't
 * shut down cleanly. Call once at startup, before any playback starts.
 */
export async function cleanupStaleTempFiles(): Promise<void> {
  try {
    const stale = (await readdir(tmpdir())).filter(
      (name) => name.startsWith(TEMP_FILE_PREFIX) && name.endsWith(".pcm"),
    );
    for (const name of stale) unlink(join(tmpdir(), name), () => {});
    if (stale.length > 0) console.log(`🧹 Removed ${stale.length} stale prefetch file(s)`);
  } catch (error) {
    console.warn("⚠️ Could not clean up stale prefetch files:", error);
  }
}

type ResolvedTrack = PlayableTrack & {
  duration?: string;
};

/**
 * ffmpeg args decoding stdin to 48 kHz stereo s16le PCM, written to `output`,
 * starting `seekSeconds` in and with `filter` applied. `rawInput` marks stdin
 * as already being that PCM (a prefetched file).
 */
export function buildFfmpegArgs(
  seekSeconds: number,
  output: string,
  filter: AudioFilter = "off",
  rawInput = false,
): string[] {
  const args = rawInput ? [...PCM_OUTPUT_ARGS, "-i", "pipe:0"] : ["-i", "pipe:0"];
  const chain = buildFilterChain(filter, seekSeconds);
  if (chain) args.push("-af", chain);
  args.push(...PCM_OUTPUT_ARGS, "-loglevel", "error", output);
  return args;
}

/** Longest a {@link MusicService.playClip} clip may run before it's cut off. */
const MAX_CLIP_MS = 45_000;

/**
 * Waits until the PassThrough has at least INITIAL_BUFFER_BYTES of data
 * buffered before returning, so the player never starts on an empty stream.
 * Resolves early if the stream ends/errors (yt-dlp failure fast path),
 * and always resolves after PREFILL_TIMEOUT_MS at the latest.
 */
function waitForInitialBuffer(stream: PassThrough): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (stream.readableLength >= INITIAL_BUFFER_BYTES) {
      resolve(true);
      return;
    }

    let resolved = false;
    const cleanup = (reason?: string) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      stream.removeListener("readable", onReadable);
      stream.removeListener("error", onErr);
      stream.removeListener("end", onDone);
      stream.removeListener("close", onDone);

      const hasAudio = stream.readableLength > 0;
      if (reason) {
        const suffix = hasAudio ? "starting with partial buffer" : "no audio buffered";
        console.warn(`⚠️  Pre-fill: ${reason} — ${suffix}`);
      }
      resolve(hasAudio);
    };

    const timer = setTimeout(() => cleanup("timeout"), PREFILL_TIMEOUT_MS);
    // The readable event fires in paused mode whenever new data is pushed into
    // the internal buffer, so we check readableLength on each arrival.
    const onReadable = () => {
      if (stream.readableLength >= INITIAL_BUFFER_BYTES) cleanup();
    };
    const onErr = () => cleanup("stream error");
    const onDone = () => cleanup("stream ended before buffer was full");

    stream.on("readable", onReadable);
    stream.on("error", onErr);
    stream.on("end", onDone);
    stream.on("close", onDone);
  });
}

export class MusicService {
  private queue: QueueItem[] = [];
  private connection: VoiceConnection | null = null;
  private player: AudioPlayer | null = null;
  private isPlaying = false;
  /** Guards against concurrent playNext() calls (e.g. during await waitForInitialBuffer). */
  private isLoadingNext = false;
  /** Guards against concurrent reconnect attempts. */
  private isReconnecting = false;
  /** Set by jumpTo() when a song is being buffered — tells playNext to abort the current load. */
  private abortLoad = false;
  private currentSong: QueueItem | null = null;
  /**
   * Bumped by disconnect(). Async work (a load waiting on its buffer, a
   * scheduled retry) captures it and drops its result if it changed, so stale
   * work can never touch a newer session's queue or player.
   */
  private session = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  private pendingSeek: number | null = null;
  /** Set by skip()/jumpTo() so track-loop moves on instead of replaying. */
  private skipRequested = false;
  private loopMode: LoopMode = "off";
  /** Resource of the current song, for its playback position. */
  private currentResource: AudioResource | null = null;
  /** Where in the song the current resource started (after a seek). */
  private currentOffsetSec = 0;
  private ytdlpProcess: ChildProcess | null = null;
  private ffmpegProcess: ChildProcess | null = null;
  private currentFileStream: ReturnType<typeof createReadStream> | null = null;
  /** Keyed by video URL; supports pre-fetching the next 2 songs simultaneously. */
  private prefetchCache = new Map<string, PrefetchEntry>();
  /** Tracks per-URL play attempt counts for the retry logic. */
  private playAttempts = new Map<string, number>();
  private filter: AudioFilter = "off";
  /** Speed of the filter the current resource was started with. */
  private currentSpeed = 1;
  private readonly changeListeners = new Set<() => void>();
  /**
   * Set while something else owns voice (a quiz): play/radio refuse with this
   * message instead of queueing music on top of it.
   */
  private lockReason: string | null = null;
  /** Serialises playClip() calls so overlapping clips play one after another. */
  private clipChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly resolver: PlayableTrackResolver,
    private readonly ytdlp: YtdlpService,
  ) {}

  async play(
    channel: VoiceBasedChannel,
    urlOrQuery: string,
    requestedBy: string = "Unknown",
    filter?: AudioFilter,
  ): Promise<{ title: string; duration?: string; queued: number }> {
    this.assertUnlocked();
    const collection = await this.resolver.resolveCollection(urlOrQuery);
    if (collection) {
      return this.playCollection(channel, collection, requestedBy, filter);
    }

    const { url, title, durationSec = 0 } = await this.resolveTrack(urlOrQuery);
    this.assertUnlocked();
    const item = this.createQueueItem(url, title, durationSec, requestedBy, filter);
    this.queue.push(item);
    this.notifyChange();
    await this.ensurePlayback(channel);
    return { title: item.title, duration: item.duration, queued: 1 };
  }

  async startRadio(
    channel: VoiceBasedChannel,
    queryOrUrl: string | null,
    requestedBy: string,
    filter?: AudioFilter,
  ): Promise<{
    seedTitle: string;
    queued: number;
    tracks: Array<{ url: string; title: string; duration?: string }>;
  }> {
    this.assertUnlocked();
    let seedUrl: string;
    let seedTitle: string;

    if (!queryOrUrl) {
      const current = this.getCurrentSong();
      if (!current)
        throw new Error(
          "Nothing is playing. Provide a song name to start the radio.",
        );
      seedUrl = current.url;
      seedTitle = current.title;
    } else {
      const resolved = await this.resolveTrack(queryOrUrl);
      seedUrl = resolved.url;
      seedTitle = resolved.title;
    }

    const videoId = extractVideoId(seedUrl);
    if (!videoId)
      throw new Error(
        "Could not extract a YouTube video ID to seed the radio.",
      );

    const tracks = await this.ytdlp.fetchRadioTracks(videoId, 25);

    // Filter out the seed song if it is already playing.
    const currentUrl = this.getCurrentSong()?.url;
    const filtered = tracks.filter((t) => t.url !== currentUrl);

    if (filtered.length === 0)
      throw new Error("Radio returned no tracks. Try a different song.");

    const queueItems = filtered.map((t) =>
      this.createQueueItem(t.url, t.title, t.durationSec, requestedBy, filter),
    );

    this.assertUnlocked();
    for (const item of queueItems) {
      this.queue.push(item);
    }
    this.notifyChange();

    await this.ensurePlayback(channel);

    // Return the snapshot captured BEFORE ensurePlayback shifted items off the queue.
    return {
      seedTitle,
      queued: queueItems.length,
      tracks: queueItems.map((item) => ({
        url: item.url,
        title: item.title,
        duration: item.duration,
      })),
    };
  }

  private async playCollection(
    channel: VoiceBasedChannel,
    collection: PlayableCollection,
    requestedBy: string,
    filter?: AudioFilter,
  ): Promise<{ title: string; duration?: string; queued: number }> {
    if (collection.tracks.length === 0)
      throw new Error("Playlist is empty or unavailable");

    this.assertUnlocked();
    for (const track of collection.tracks) {
      this.queue.push(
        this.createQueueItem(
          track.url,
          track.title,
          track.durationSec,
          requestedBy,
          filter,
        ),
      );
    }
    this.notifyChange();

    await this.ensurePlayback(channel);

    const firstTrack = collection.tracks[0]!;
    const first = this.createQueueItem(
      firstTrack.url,
      firstTrack.title,
      firstTrack.durationSec,
      requestedBy,
    );
    return {
      title: first.title,
      duration: first.duration,
      queued: collection.tracks.length,
    };
  }

  async searchTracks(query: string): Promise<SearchResult[]> {
    const results = await this.ytdlp.searchTracks(query, 5);
    return results.map((track) => ({
      url: track.url,
      title: track.title,
      duration:
        track.durationSec > 0 ? formatDuration(track.durationSec) : undefined,
      durationSec: track.durationSec,
      channelName: track.channelName,
    }));
  }

  seek(seconds: number): boolean {
    if (!this.currentSong || !this.player) return false;
    this.pendingSeek = seconds;
    this.queue.unshift(this.currentSong);
    this.player.stop();
    return true;
  }

  private async initConnection(channel: VoiceBasedChannel): Promise<void> {
    console.log(
      `🔊 Joining voice channel: ${channel.name} (${channel.id}) in ${channel.guild.name} (${channel.guild.id})`,
    );

    const conn = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    try {
      await entersState(conn, VoiceConnectionStatus.Ready, 45_000);
      console.log(`✅ Voice connection ready in ${channel.name}`);
    } catch (error) {
      console.error(
        `❌ Failed to establish voice connection to ${channel.name} (${channel.id}) in ${channel.guild.name} (${channel.guild.id})`,
        error,
      );
      conn.destroy();
      throw new Error(
        `Could not join voice channel ${channel.name}. Check Connect/Speak permissions and whether Discord voice is reachable.`,
        { cause: error },
      );
    }

    this.connection = conn;
    this.setupConnectionListeners(conn);

    if (!this.player) {
      this.player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
      });
      this.setupPlayerListeners();
    }

    this.connection.subscribe(this.player);
  }

  /**
   * Reconnect handling per the @discordjs/voice guide: close code 4014 means we
   * were kicked or moved. If moved, the library reconnects on its own within a
   * few seconds (and we follow); if kicked, we stop instead of forcing our way
   * back in. Other drops get a few spaced-out rejoin attempts.
   */
  private setupConnectionListeners(conn: VoiceConnection): void {
    conn.on(VoiceConnectionStatus.Disconnected, async (_oldState, newState) => {
      if (this.connection !== conn || this.isReconnecting) return;
      this.isReconnecting = true;

      try {
        if (
          newState.reason === VoiceConnectionDisconnectReason.WebSocketClose &&
          newState.closeCode === 4014
        ) {
          try {
            await entersState(conn, VoiceConnectionStatus.Connecting, 5_000);
            console.log("🔀 Moved to another voice channel — following");
          } catch {
            console.log("👋 Removed from the voice channel — stopping playback");
            if (this.connection === conn) this.disconnect();
          }
        } else if (conn.rejoinAttempts < MAX_REJOIN_ATTEMPTS) {
          await sleep((conn.rejoinAttempts + 1) * 5_000);
          if (
            this.connection === conn &&
            conn.state.status === VoiceConnectionStatus.Disconnected
          ) {
            console.warn(
              `⚠️  Voice connection lost — rejoining (attempt ${conn.rejoinAttempts + 1}/${MAX_REJOIN_ATTEMPTS})`,
            );
            conn.rejoin();
          }
        } else {
          console.error("❌ Could not rejoin voice — giving up");
          if (this.connection === conn) this.disconnect();
        }
      } finally {
        this.isReconnecting = false;
      }
    });
  }

  private setupPlayerListeners(): void {
    if (!this.player) return;

    this.player.on(AudioPlayerStatus.Idle, () => {
      this.isPlaying = false;
      const finished = this.currentSong;
      const wasSeek = this.pendingSeek !== null;
      const wasSkip = this.skipRequested;
      const seekSec = this.pendingSeek ?? 0;
      this.pendingSeek = null;
      this.skipRequested = false;
      this.currentResource = null;

      // A seek already re-queued the song itself; stop() cleared currentSong.
      if (finished && !wasSeek) this.requeueForLoop(finished, wasSkip);
      this.playNext(seekSec);
    });

    this.player.on(AudioPlayerStatus.Playing, () => {
      console.log("🎶 Audio started playing");
    });

    this.player.on("error", (error) => {
      console.error("❌ Player error:", error);
      this.isPlaying = false;
      this.isLoadingNext = false;
      this.currentSong = null;
      this.pendingSeek = null;
      this.playNext();
    });
  }

  private killCurrentProcesses(): void {
    if (this.currentFileStream) {
      this.currentFileStream.destroy();
      this.currentFileStream = null;
    }
    if (this.ytdlpProcess) {
      this.ytdlpProcess.kill("SIGKILL");
      this.ytdlpProcess = null;
    }
    if (this.ffmpegProcess) {
      this.ffmpegProcess.kill("SIGKILL");
      this.ffmpegProcess = null;
    }
  }

  private startIdleTimer(): void {
    this.idleTimer = setTimeout(() => {
      console.log("💤 Idle timeout — disconnecting");
      this.disconnect();
    }, IDLE_TIMEOUT_MS);
  }

  private cancelIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private createQueueItem(
    url: string,
    title: string,
    durationSec: number,
    requestedBy: string,
    filter?: AudioFilter,
  ): QueueItem {
    return {
      url,
      title,
      requestedBy,
      duration: durationSec > 0 ? formatDuration(durationSec) : undefined,
      durationSec,
      filter,
    };
  }

  private async ensurePlayback(channel: VoiceBasedChannel): Promise<void> {
    if (!this.connection) await this.initConnection(channel);
    if (!this.isPlaying && !this.isLoadingNext) this.playNext();
  }

  private startPrefetch(item: QueueItem): void {
    if (this.prefetchCache.has(item.url)) return;
    const durationSec = item.durationSec ?? 0;
    if (durationSec <= 0 || durationSec > MAX_PREFETCH_DURATION_SEC) return;

    const tmpPath = join(
      tmpdir(),
      `${TEMP_FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}.pcm`,
    );
    // stderr is ignored, not piped: nothing reads it here, and yt-dlp's progress
    // output would fill an unread pipe and stall the download.
    const ytdlp = spawn("yt-dlp", this.ytdlp.buildStreamArgs(item.url), {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const ffmpeg = spawn("ffmpeg", buildFfmpegArgs(0, tmpPath), {
      stdio: ["pipe", "ignore", "ignore"],
    });

    ytdlp.stdout!.pipe(ffmpeg.stdin!);
    ytdlp.stdout!.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code !== "EPIPE")
        console.error("❌ prefetch yt-dlp stdout error:", e);
    });
    ffmpeg.stdin!.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code !== "EPIPE")
        console.error("❌ prefetch ffmpeg stdin error:", e);
    });

    const entry: PrefetchEntry = {
      url: item.url,
      path: tmpPath,
      ready: false,
      ytdlp,
      ffmpeg,
    };
    this.prefetchCache.set(item.url, entry);

    ffmpeg.on("close", (code) => {
      if (this.prefetchCache.get(item.url) !== entry) return;
      if (code === 0) {
        entry.ready = true;
        console.log(`📦 Prefetched: ${item.title}`);
      } else {
        this.cancelPrefetchFor(item.url);
      }
    });

    ytdlp.on("error", () => this.cancelPrefetchFor(item.url));
    ffmpeg.on("error", () => this.cancelPrefetchFor(item.url));
  }

  private cancelPrefetchFor(url: string): void {
    const entry = this.prefetchCache.get(url);
    if (!entry) return;
    this.prefetchCache.delete(url);
    entry.ytdlp.kill("SIGKILL");
    entry.ffmpeg.kill("SIGKILL");
    unlink(entry.path, () => {});
  }

  private cancelAllPrefetches(): void {
    for (const url of [...this.prefetchCache.keys()]) {
      this.cancelPrefetchFor(url);
    }
  }

  private setupProcessHandlers(
    ytdlp: ChildProcess,
    ffmpeg: ChildProcess,
  ): void {
    const onFatal = (name: string) => (err: Error) => {
      console.error(`❌ ${name} process error:`, err);
      this.currentSong = null;
    };
    const onStream = (name: string) => (err: Error) => {
      if ((err as NodeJS.ErrnoException).code !== "EPIPE")
        console.error(`❌ ${name} stream error:`, err);
    };

    ytdlp.on("error", onFatal("yt-dlp"));
    ffmpeg.on("error", onFatal("ffmpeg"));
    ffmpeg.stdin!.on("error", onStream("ffmpeg stdin"));
    ytdlp.stdout!.on("error", onStream("yt-dlp stdout"));
  }

  /** Runs playNext after `delayMs`, unless the session ended in the meantime. */
  private schedulePlayNext(delayMs: number): void {
    const session = this.session;
    setTimeout(() => {
      if (session === this.session) void this.playNext();
    }, delayMs);
  }

  private async playNext(seekSeconds = 0): Promise<void> {
    if (this.isLoadingNext) return;
    this.isLoadingNext = true;
    const session = this.session;
    this.cancelIdleTimer();

    if (this.queue.length === 0) {
      this.isPlaying = false;
      this.currentSong = null;
      this.isLoadingNext = false;
      this.startIdleTimer();
      this.notifyChange();
      return;
    }

    const item = this.queue.shift()!;
    const filter = item.filter ?? this.filter;

    try {
      console.log(`🎵 Loading: ${item.title}`);
      this.killCurrentProcesses();

      const prefetched = this.prefetchCache.get(item.url);
      if (prefetched?.ready) {
        this.prefetchCache.delete(item.url);

        const fileStream = createReadStream(prefetched.path, {
          start: pcmByteOffset(seekSeconds),
          highWaterMark: 10 * 1024 * 1024,
        });
        this.currentFileStream = fileStream;

        const cleanupFile = () => unlink(prefetched.path, () => {});
        fileStream.on("close", cleanupFile);
        fileStream.on("error", cleanupFile);

        // The prefetch is unfiltered PCM; with a filter on, run it through
        // ffmpeg. The byte offset above already did the seek.
        let audio: Readable = fileStream;
        if (filter !== "off") {
          const ffmpeg = spawn("ffmpeg", buildFfmpegArgs(0, "pipe:1", filter, true), {
            stdio: ["pipe", "pipe", "ignore"],
          });
          this.ffmpegProcess = ffmpeg;
          ffmpeg.on("error", (e) => console.error("❌ ffmpeg filter process error:", e));
          ffmpeg.stdin!.on("error", (e: NodeJS.ErrnoException) => {
            if (e.code !== "EPIPE") console.error("❌ ffmpeg filter stdin error:", e);
          });
          fileStream.pipe(ffmpeg.stdin!);
          audio = ffmpeg.stdout!;
        }

        const resource = createAudioResource(audio, {
          inputType: StreamType.Raw,
        });
        this.currentSong = item;
        this.currentResource = resource;
        this.currentOffsetSec = seekSeconds;
        this.currentSpeed = AUDIO_FILTERS[filter].speed;
        this.playAttempts.delete(item.url);
        this.player!.play(resource);
        this.isPlaying = true;
        this.isLoadingNext = false;
        console.log(`▶️  Now playing (buffered): ${item.title}`);
      } else {
        if (this.prefetchCache.has(item.url)) this.cancelPrefetchFor(item.url);

        const ytdlp = spawn("yt-dlp", this.ytdlp.buildStreamArgs(item.url), {
          stdio: ["ignore", "pipe", "pipe"],
        });
        this.ytdlpProcess = ytdlp;

        const ffmpeg = spawn("ffmpeg", buildFfmpegArgs(seekSeconds, "pipe:1", filter), {
          stdio: ["pipe", "pipe", "pipe"],
        });
        this.ffmpegProcess = ffmpeg;

        let ytdlpFailed = false;
        ytdlp.stderr!.on("data", (data: Buffer) => {
          const msg = data.toString();
          if (msg.includes("ERROR")) {
            ytdlpFailed = true;
            console.error("❌ yt-dlp error:", msg);
          }
        });

        ffmpeg.stderr!.on("data", (data: Buffer) => {
          const msg = data.toString();
          if (
            ytdlpFailed ||
            msg.includes("Error writing trailer") ||
            msg.includes("Error closing file") ||
            msg.includes("Error muxing a packet") ||
            msg.includes("Error submitting a packet")
          )
            return;
          if (msg.includes("Error") || msg.includes("error"))
            console.error("❌ ffmpeg error:", msg);
        });

        this.setupProcessHandlers(ytdlp, ffmpeg);
        ytdlp.stdout!.pipe(ffmpeg.stdin!);

        const buffer = new PassThrough({ highWaterMark: 10 * 1024 * 1024 });
        ffmpeg.stdout!.pipe(buffer);

        const hasInitialAudio = await waitForInitialBuffer(buffer);

        // disconnect() ran while we were buffering: this load belongs to a dead
        // session. Don't touch any state; a newer session may already be loading.
        if (session !== this.session) {
          buffer.destroy();
          ytdlp.kill("SIGKILL");
          ffmpeg.kill("SIGKILL");
          return;
        }

        if (!hasInitialAudio) {
          throw new Error(
            "yt-dlp/ffmpeg produced no audio. If this is an age-restricted video, set up YouTube cookies (see README).",
          );
        }

        // jumpTo() may have been called while we were buffering — abort this load
        // and let playNext() restart cleanly with the new head of queue.
        if (this.abortLoad) {
          this.abortLoad = false;
          this.killCurrentProcesses();
          this.isLoadingNext = false;
          this.schedulePlayNext(0);
          return;
        }

        const resource = createAudioResource(buffer, {
          inputType: StreamType.Raw,
        });
        this.currentSong = item;
        this.currentResource = resource;
        this.currentOffsetSec = seekSeconds;
        this.currentSpeed = AUDIO_FILTERS[filter].speed;
        this.playAttempts.delete(item.url);
        this.player!.play(resource);
        this.isPlaying = true;
        this.isLoadingNext = false;
        console.log(`▶️  Now playing: ${item.title}`);
      }

      console.log(`🔊 Player state: ${this.player!.state.status}`);
      this.refreshPrefetch();
      this.notifyChange();
    } catch (error) {
      console.error("❌ Playback error:", error);
      if (session !== this.session) return;
      this.killCurrentProcesses();
      this.currentSong = null;

      const attempts = (this.playAttempts.get(item.url) ?? 0) + 1;
      if (attempts < MAX_PLAY_ATTEMPTS) {
        console.log(
          `🔄 Retrying "${item.title}" (attempt ${attempts + 1}/${MAX_PLAY_ATTEMPTS})`,
        );
        this.playAttempts.set(item.url, attempts);
        this.queue.unshift(item);
        this.isLoadingNext = false;
        this.schedulePlayNext(2_000);
      } else {
        console.log(
          `⏭️  Giving up on "${item.title}" after ${attempts} attempt(s)`,
        );
        this.playAttempts.delete(item.url);
        this.isLoadingNext = false;
        this.schedulePlayNext(0);
      }
    }
  }

  /** Prefetches the next two queued songs and drops prefetches no longer needed. */
  private refreshPrefetch(): void {
    const next = this.queue.slice(0, 2);
    const nextUrls = new Set(next.map((item) => item.url));
    for (const url of [...this.prefetchCache.keys()]) {
      if (!nextUrls.has(url)) this.cancelPrefetchFor(url);
    }
    for (const item of next) this.startPrefetch(item);
  }

  /**
   * Puts a finished song back per the loop mode: `track` replays it (unless
   * it was skipped, which moves on), `queue` sends it to the back.
   */
  private requeueForLoop(song: QueueItem, wasSkip: boolean): void {
    if (this.loopMode === "track" && !wasSkip) this.queue.unshift(song);
    else if (this.loopMode === "queue") this.queue.push(song);
  }

  skip(): boolean {
    if (!this.isPlaying) return false;
    this.skipRequested = true;
    this.player!.stop();
    return true;
  }

  /** Pauses playback; false when nothing is playing or it's already paused. */
  pause(): boolean {
    if (!this.player || !this.isPlaying || this.isPaused()) return false;
    const paused = this.player.pause();
    this.notifyChange();
    return paused;
  }

  /** Resumes paused playback; false when not paused. */
  resume(): boolean {
    if (!this.player || !this.isPaused()) return false;
    const resumed = this.player.unpause();
    this.notifyChange();
    return resumed;
  }

  isPaused(): boolean {
    return this.player?.state.status === AudioPlayerStatus.Paused;
  }

  /** Shuffles the upcoming queue (not the current song). Returns its length. */
  shuffle(): number {
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.queue[i], this.queue[j]] = [this.queue[j]!, this.queue[i]!];
    }
    if (this.isPlaying) this.refreshPrefetch();
    this.notifyChange();
    return this.queue.length;
  }

  /** Removes the song at 1-based queue `position`; null when out of range. */
  remove(position: number): QueueItem | null {
    if (!Number.isInteger(position) || position < 1 || position > this.queue.length) {
      return null;
    }
    const [removed] = this.queue.splice(position - 1, 1);
    if (this.isPlaying) this.refreshPrefetch();
    this.notifyChange();
    return removed ?? null;
  }

  setLoopMode(mode: LoopMode): void {
    this.loopMode = mode;
    this.notifyChange();
  }

  getLoopMode(): LoopMode {
    return this.loopMode;
  }

  /**
   * Sets the audio filter for this and every later song, except queued songs
   * that were added with their own. The current song is restarted from where it
   * is, since ffmpeg can't change filters mid-stream.
   */
  setFilter(filter: AudioFilter): void {
    const before = this.getFilter();
    if (filter === before && filter === this.filter) return;
    this.filter = filter;
    // An explicit change beats the filter the current song was queued with.
    if (this.currentSong) this.currentSong.filter = undefined;
    const position = this.getPositionSec();
    if (filter !== before && position !== null && this.isPlaying) this.seek(Math.floor(position));
    this.notifyChange();
  }

  /** The filter in effect: the current song's own, or the one from `/filter`. */
  getFilter(): AudioFilter {
    return this.currentSong?.filter ?? this.filter;
  }

  /** Seconds into the current song, or null when nothing is playing. */
  getPositionSec(): number | null {
    if (!this.currentSong || !this.currentResource) return null;
    // A speed-changing filter plays more (or less) of the song per real second.
    const playedSec = (this.currentResource.playbackDuration / 1000) * this.currentSpeed;
    return this.currentOffsetSec + playedSec;
  }

  /** Calls `listener` whenever the song, queue, or a playback setting changes. */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private notifyChange(): void {
    for (const listener of this.changeListeners) {
      try {
        listener();
      } catch (error) {
        console.error("❌ Music change listener failed:", error);
      }
    }
  }

  /** Makes play/radio refuse with `reason` until {@link unlock}. */
  lock(reason: string): void {
    this.lockReason = reason;
  }

  unlock(): void {
    this.lockReason = null;
  }

  isLocked(): boolean {
    return this.lockReason !== null;
  }

  private assertUnlocked(): void {
    if (this.lockReason) throw new Error(this.lockReason);
  }

  /** True while a song is playing, loading, or waiting in the queue. */
  isBusy(): boolean {
    return this.isPlaying || this.isLoadingNext || this.queue.length > 0;
  }

  /** The voice channel the bot is connected to for this guild, if any. */
  getVoiceChannelId(): string | null {
    return this.connection?.joinConfig.channelId ?? null;
  }

  /**
   * Plays a short raw PCM clip (48 kHz stereo s16le) in `channel` on top of the
   * music: the music player pauses while it's swapped out, then carries on.
   * Joins the channel if the bot isn't in voice, and with `leaveAfter` leaves
   * again once the clip is done, unless music started meanwhile. Clips are
   * queued, never overlapped. Does nothing if the bot is in another channel.
   */
  playClip(
    channel: VoiceBasedChannel,
    pcm: Buffer,
    options: { leaveAfter?: boolean; signal?: AbortSignal } = {},
  ): Promise<void> {
    const run = this.clipChain.then(() => this.playClipNow(channel, pcm, options));
    this.clipChain = run.catch(() => {});
    return run;
  }

  private async playClipNow(
    channel: VoiceBasedChannel,
    pcm: Buffer,
    { leaveAfter = false, signal }: { leaveAfter?: boolean; signal?: AbortSignal },
  ): Promise<void> {
    if (signal?.aborted) return;
    if (this.connection && this.getVoiceChannelId() !== channel.id) return;
    if (!this.connection) await this.initConnection(channel);
    // A clip counts as activity: don't let the idle timeout cut it (or a quiz) off.
    this.cancelIdleTimer();

    const session = this.session;
    const connection = this.connection!;
    const clipPlayer = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });
    clipPlayer.on("error", (error) => console.error("❌ Clip player error:", error));
    const onAbort = () => clipPlayer.stop(true);
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      connection.subscribe(clipPlayer);
      clipPlayer.play(createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw }));
      const clipMs = (pcm.length / 192_000) * 1000;
      await entersState(clipPlayer, AudioPlayerStatus.Idle, Math.min(clipMs + 5_000, MAX_CLIP_MS));
    } catch {
      // Timed out: stopped below either way.
    } finally {
      signal?.removeEventListener("abort", onAbort);
      clipPlayer.removeAllListeners();
      clipPlayer.stop(true);
      // disconnect() ran meanwhile: that connection and player are gone.
      if (session === this.session && this.connection === connection) {
        if (this.player) connection.subscribe(this.player);
        if (!this.isBusy()) {
          if (leaveAfter) this.disconnect();
          else if (!this.idleTimer) this.startIdleTimer();
        }
      }
    }
  }

  jumpTo(url: string): string | null {
    const idx = this.queue.findIndex((item) => item.url === url);
    if (idx === -1) return null;
    const target = this.queue[idx]!;
    this.queue.splice(0, idx); // target is now at queue[0]

    if (this.isLoadingNext) {
      // playNext is suspended inside await waitForInitialBuffer — set the abort flag
      // so it cleans up and re-runs, picking up the target from queue[0].
      this.abortLoad = true;
    } else if (this.isPlaying) {
      // Normal case: a song is playing => stop it => Idle fires => playNext picks up target.
      // Counts as a skip so track-loop doesn't put the current song back in front.
      this.skipRequested = true;
      this.player?.stop();
    } else {
      // Nothing is playing or loading — kick off playback directly.
      this.playNext();
    }

    this.notifyChange();
    return target.title;
  }

  stop(): boolean {
    const hadAnything = this.isPlaying || this.queue.length > 0;
    this.queue = [];
    this.cancelAllPrefetches();
    this.abortLoad = false;
    // Cleared first so the Idle handler has no finished song to loop back in.
    this.currentSong = null;
    if (this.isPlaying) this.player?.stop();
    this.notifyChange();
    return hadAnything;
  }

  private async resolveTrack(searchOrUrl: string): Promise<ResolvedTrack> {
    if (isYouTubeUrl(searchOrUrl)) {
      console.log("🔗 YouTube URL detected");
    } else {
      console.log(`🔍 Searching for: ${searchOrUrl}`);
    }

    const track = await this.resolver.resolveTrack(searchOrUrl);
    const duration =
      track.durationSec > 0 ? formatDuration(track.durationSec) : undefined;
    console.log(`✅ Found via yt-dlp: ${track.title}`);
    return { ...track, duration };
  }

  getCurrentSong(): QueueItem | null {
    return this.currentSong;
  }

  getQueue(): QueueItem[] {
    return [...this.queue];
  }

  disconnect(): void {
    this.session++;
    this.cancelIdleTimer();
    this.cancelAllPrefetches();
    this.killCurrentProcesses();
    this.queue = [];
    this.isPlaying = false;
    this.isLoadingNext = false;
    this.isReconnecting = false;
    this.abortLoad = false;
    this.currentSong = null;
    this.currentResource = null;
    this.pendingSeek = null;
    this.skipRequested = false;
    this.loopMode = "off";
    this.filter = "off";
    this.currentSpeed = 1;
    this.playAttempts.clear();
    if (this.connection) {
      if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) {
        this.connection.destroy();
      }
      this.connection = null;
    }
    if (this.player) {
      // Detach first: otherwise stopping fires Idle → playNext() on this
      // abandoned player, which could start the next session's queue.
      this.player.removeAllListeners();
      this.player.stop(true);
      this.player = null;
    }
    this.notifyChange();
  }

  getQueueLength(): number {
    return this.queue.length;
  }
}
