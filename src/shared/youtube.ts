/**
 * YouTube URL helpers. These parse the hostname instead of searching for
 * "youtube.com" anywhere in the string, which also matched look-alikes such as
 * `notyoutube.com` or a search query that merely mentions the site.
 */

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

/** Parses user input as a URL, accepting a missing scheme (`youtu.be/abc`). */
function parseUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (/\s/.test(trimmed)) return null;
  for (const candidate of [trimmed, `https://${trimmed}`]) {
    try {
      const url = new URL(candidate);
      if (url.protocol === "http:" || url.protocol === "https:") return url;
    } catch {}
  }
  return null;
}

/** True when the input is any http(s) URL (with or without scheme for YouTube). */
export function looksLikeUrl(input: string): boolean {
  try {
    new URL(input.trim());
    return true;
  } catch {
    return isYouTubeUrl(input);
  }
}

export function isYouTubeUrl(input: string): boolean {
  const url = parseUrl(input);
  return url !== null && YOUTUBE_HOSTS.has(url.hostname.toLowerCase());
}

/** `youtube.com/playlist?list=...` (not a video that happens to carry a list). */
export function isYouTubePlaylistUrl(input: string): boolean {
  const url = parseUrl(input);
  return (
    url !== null &&
    isYouTubeUrl(input) &&
    url.pathname === "/playlist" &&
    !!url.searchParams.get("list")
  );
}

/** Video ID from watch, youtu.be, shorts, live and embed URLs; null otherwise. */
export function extractVideoId(input: string): string | null {
  const url = parseUrl(input);
  if (!url || !isYouTubeUrl(input)) return null;

  if (url.hostname.toLowerCase() === "youtu.be") {
    return url.pathname.slice(1).split("/")[0] || null;
  }

  const fromQuery = url.searchParams.get("v");
  if (fromQuery) return fromQuery;

  const match = /^\/(?:shorts|live|embed)\/([^/?#]+)/.exec(url.pathname);
  return match?.[1] ?? null;
}
