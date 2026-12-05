import { spawn } from "child_process";
import { existsSync } from "fs";
import { isYouTubeUrl } from "../shared/youtube";

export interface YtdlpTrack {
  url: string;
  title: string;
  durationSec: number;
  channelName?: string;
}

export type YtdlpEntry = {
  id?: unknown;
  url?: unknown;
  webpage_url?: unknown;
  original_url?: unknown;
  title?: unknown;
  duration?: unknown;
  channel?: unknown;
  uploader?: unknown;
  /** Extractor that would handle the entry: "Youtube" for videos, "YoutubeTab" for channels/playlists. */
  ie_key?: unknown;
};

export type YtdlpResponse = YtdlpEntry & {
  entries?: unknown;
  _type?: unknown;
};

interface YtdlpRunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

const YTDLP_METADATA_TIMEOUT_MS = 45_000;
const YTDLP_UPDATE_TIMEOUT_MS = 120_000;
const YTDLP_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Single integration point for YouTube metadata/search/playlist/radio and stream
 * arguments. Audio is still piped by MusicService; this service owns yt-dlp's
 * argument contracts and JSON parsing.
 */
export class YtdlpService {
  private hasLoggedAuthConfig = false;
  private updateTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * When YTDLP_AUTO_UPDATE=true (set in the Docker image), runs `yt-dlp -U` now
   * and every 24h. Failures are logged and never fatal: an install from a
   * package manager simply refuses to self-update.
   */
  startAutoUpdate(): void {
    if (process.env.YTDLP_AUTO_UPDATE?.trim().toLowerCase() !== "true") return;
    void this.selfUpdate();
    this.updateTimer = setInterval(() => void this.selfUpdate(), YTDLP_UPDATE_INTERVAL_MS);
    this.updateTimer.unref();
  }

  stopAutoUpdate(): void {
    if (this.updateTimer) clearInterval(this.updateTimer);
    this.updateTimer = null;
  }

  async resolveTrack(searchOrUrl: string): Promise<YtdlpTrack> {
    if (isYouTubeUrl(searchOrUrl)) {
      try {
        return await this.fetchVideoInfo(searchOrUrl);
      } catch (error) {
        console.error("⚠️ yt-dlp video info failed:", error);
        return { url: searchOrUrl, title: "YouTube Video", durationSec: 0 };
      }
    }

    // Ask for a few: channel/playlist results (e.g. the artist's channel on top
    // of an artist search) are filtered out, and the first video wins.
    const [track] = await this.searchTracks(searchOrUrl, 5);
    if (!track) {
      throw new Error(
        this.hasCookies()
          ? `No YouTube results for "${searchOrUrl}"`
          : `No YouTube results for "${searchOrUrl}". YouTube hides age-restricted results from signed-out searches; set up YouTube cookies (see README) to find them.`,
      );
    }
    return track;
  }

  async searchTracks(query: string, limit: number): Promise<YtdlpTrack[]> {
    const response = await this.runJson(this.buildSearchArgs(query, limit), "search");
    return tracksFromResponse(response).slice(0, limit);
  }

  async fetchPlaylist(url: string, limit: number): Promise<YtdlpTrack[]> {
    const entries = await this.runJsonLines(this.buildPlaylistArgs(url, limit), "playlist");
    return tracksFromEntries(entries).slice(0, limit);
  }

  async fetchRadioTracks(videoId: string, limit: number): Promise<YtdlpTrack[]> {
    const radioUrl = `https://www.youtube.com/watch?v=${videoId}&list=RD${videoId}`;
    const entries = await this.runJsonLines(this.buildPlaylistArgs(radioUrl, limit), "radio");
    return tracksFromEntries(entries).slice(0, limit);
  }

  buildStreamArgs(url: string): string[] {
    return [...["-f", "bestaudio/best", "-o", "-", "--no-playlist"], ...this.sharedArgs(), url];
  }

  private async selfUpdate(): Promise<void> {
    try {
      const { code, stdout, stderr } = await this.run(["-U"], "self-update", YTDLP_UPDATE_TIMEOUT_MS);
      const summary = `${stdout}\n${stderr}`.trim().split("\n").pop() ?? "";
      if (code === 0) console.log(`🔄 yt-dlp update check: ${summary}`);
      else console.warn(`⚠️ yt-dlp self-update failed (${code}): ${summary}`);
    } catch (error) {
      console.warn("⚠️ yt-dlp self-update could not run:", error);
    }
  }

  private async fetchVideoInfo(url: string): Promise<YtdlpTrack> {
    const response = await this.runJson(
      ["--dump-single-json", "--skip-download", "--no-playlist", "--no-warnings", ...this.sharedArgs(), url],
      "video info",
    );
    const track = trackFromEntry(response);
    if (!track) throw new Error("yt-dlp returned no usable video info");
    return track;
  }

  private buildSearchArgs(query: string, limit: number): string[] {
    const safeLimit = Math.max(1, Math.min(limit, 25));
    return [
      "--dump-single-json",
      "--flat-playlist",
      "--skip-download",
      "--no-playlist",
      "--no-warnings",
      "--default-search",
      `ytsearch${safeLimit}`,
      ...this.sharedArgs(),
      query,
    ];
  }

  private buildPlaylistArgs(url: string, limit: number): string[] {
    return [
      "--flat-playlist",
      "--dump-json",
      "--skip-download",
      "--no-warnings",
      "--playlist-end",
      String(Math.max(1, limit)),
      ...this.sharedArgs(),
      url,
    ];
  }

  private sharedArgs(): string[] {
    const args: string[] = [];

    // Only override yt-dlp's player clients when asked: its built-in defaults are
    // kept current with YouTube, a hardcoded list here goes stale.
    const youtubePlayerClient = process.env.YTDLP_YOUTUBE_PLAYER_CLIENT?.trim();
    if (youtubePlayerClient) {
      args.push("--extractor-args", `youtube:player_client=${youtubePlayerClient}`);
    }

    const jsRuntimes = process.env.YTDLP_JS_RUNTIMES?.trim();
    if (jsRuntimes) args.push("--js-runtimes", jsRuntimes);

    const cookiesFile = process.env.YTDLP_COOKIES_FILE?.trim();
    const cookiesBrowser = process.env.YTDLP_COOKIES_BROWSER?.trim();
    if (cookiesFile) {
      args.push("--cookies", cookiesFile);
      this.logAuthConfigOnce(`🍪 yt-dlp cookies file: ${cookiesFile}`);
    } else if (cookiesBrowser) {
      args.push("--cookies-from-browser", cookiesBrowser);
      this.logAuthConfigOnce(`🍪 yt-dlp cookies-from-browser: ${cookiesBrowser}`);
    }

    return args;
  }

  private hasCookies(): boolean {
    return !!(process.env.YTDLP_COOKIES_FILE?.trim() || process.env.YTDLP_COOKIES_BROWSER?.trim());
  }

  /**
   * Logs the cookie setup once at startup, and warns when a configured cookie
   * path doesn't exist (e.g. the Docker volume for it isn't mounted).
   */
  checkCookieSetup(): void {
    const cookiesFile = process.env.YTDLP_COOKIES_FILE?.trim();
    const cookiesBrowser = process.env.YTDLP_COOKIES_BROWSER?.trim();

    if (cookiesFile) {
      if (!existsSync(cookiesFile)) {
        console.warn(`⚠️ YTDLP_COOKIES_FILE does not exist: ${cookiesFile}`);
      }
      return;
    }

    if (cookiesBrowser) {
      // BROWSER[+KEYRING][:PROFILE][::CONTAINER] — PROFILE may be a path.
      const profile = cookiesBrowser.split("::")[0]?.split(":")[1];
      if (profile?.startsWith("/") && !existsSync(profile)) {
        console.warn(`⚠️ Browser profile for YTDLP_COOKIES_BROWSER does not exist: ${profile}`);
      }
      return;
    }

    console.log(
      "ℹ️ No YouTube cookies configured: age-restricted videos and search results won't be available (see README)",
    );
  }

  private logAuthConfigOnce(message: string): void {
    if (this.hasLoggedAuthConfig) return;
    console.log(message);
    this.hasLoggedAuthConfig = true;
  }

  private async runJson(args: string[], label: string): Promise<YtdlpResponse> {
    const { code, stdout, stderr } = await this.run(args, label);
    if (code !== 0) {
      throw new Error(`yt-dlp ${label} failed (${code}): ${stderr.trim() || "no stderr"}`);
    }
    try {
      return JSON.parse(stdout) as YtdlpResponse;
    } catch (error) {
      throw new Error(`yt-dlp ${label} returned invalid JSON`, { cause: error });
    }
  }

  /** Like runJson for `--dump-json` output; partial results survive a non-zero exit. */
  private async runJsonLines(args: string[], label: string): Promise<YtdlpEntry[]> {
    const { code, stdout, stderr } = await this.run(args, label);
    const entries = parseJsonLines(stdout);
    if (code !== 0 && entries.length === 0) {
      throw new Error(`yt-dlp ${label} failed (${code}): ${stderr.trim() || "no stderr"}`);
    }
    if (stderr.trim()) console.warn(`⚠️ yt-dlp ${label}:`, stderr.trim());
    return entries;
  }

  /** Runs yt-dlp to completion, killing it after `timeoutMs`. */
  private run(
    args: string[],
    label: string,
    timeoutMs = YTDLP_METADATA_TIMEOUT_MS,
  ): Promise<YtdlpRunResult> {
    return new Promise((resolve, reject) => {
      const proc = spawn("yt-dlp", args, { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        proc.kill("SIGKILL");
        reject(new Error(`yt-dlp ${label} timed out`));
      }, timeoutMs);

      proc.stdout?.on("data", (chunk) => (stdout += chunk.toString()));
      proc.stderr?.on("data", (chunk) => (stderr += chunk.toString()));

      proc.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      });

      proc.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }
}

// ── Pure parsing (exported for tests) ───────────────────────────────────────

export function parseJsonLines(raw: string): YtdlpEntry[] {
  return raw
    .split("\n")
    .filter((line) => line.trim().startsWith("{"))
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as YtdlpEntry];
      } catch {
        return [];
      }
    });
}

export function tracksFromEntries(entries: YtdlpEntry[]): YtdlpTrack[] {
  return entries
    .map((entry) => trackFromEntry(entry))
    .filter((track): track is YtdlpTrack => track !== null);
}

export function tracksFromResponse(response: YtdlpResponse): YtdlpTrack[] {
  const entries = Array.isArray(response.entries) ? (response.entries as YtdlpEntry[]) : [];
  if (entries.length === 0) {
    if (response._type === "playlist") return [];
    const track = trackFromEntry(response);
    return track ? [track] : [];
  }
  return tracksFromEntries(entries);
}

export function trackFromEntry(entry: YtdlpEntry): YtdlpTrack | null {
  const str = (value: unknown) => (typeof value === "string" ? value : undefined);

  // Channels and playlists show up in search results but aren't playable tracks.
  const ieKey = str(entry.ie_key);
  if (ieKey && ieKey !== "Youtube") return null;

  const url = normalizeVideoUrl(
    str(entry.webpage_url) ?? str(entry.original_url) ?? str(entry.url),
    str(entry.id),
  );
  if (!url) return null;

  return {
    url,
    title: str(entry.title) ?? "Unknown",
    durationSec:
      typeof entry.duration === "number" && Number.isFinite(entry.duration)
        ? Math.max(0, Math.floor(entry.duration))
        : 0,
    channelName: str(entry.channel) || str(entry.uploader) || undefined,
  };
}

function normalizeVideoUrl(
  rawUrl: string | undefined,
  rawId: string | undefined,
): string | null {
  if (rawUrl?.startsWith("http://") || rawUrl?.startsWith("https://")) return rawUrl;
  if (rawUrl?.startsWith("/watch")) return `https://www.youtube.com${rawUrl}`;
  const id = rawId ?? rawUrl;
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}
