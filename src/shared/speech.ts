/** Turns chat text into something a speech engine can read. No Discord or I/O. */

/** Longest text read out loud: roughly half a minute of speech. */
export const SPEECH_MAX_CHARS = 400;
/** Sung text takes about three times as long. */
export const SONG_MAX_CHARS = 180;

export interface MentionNames {
  user(id: string): string | undefined;
  role(id: string): string | undefined;
  channel(id: string): string | undefined;
}

/**
 * Replaces mentions with names and custom emoji with theirs, drops links and
 * Markdown, and puts everything on one line (the engine speaks line by line).
 * Returns "" when nothing pronounceable is left.
 */
export function toSpeakable(text: string, names: MentionNames): string {
  const spoken = text
    .replace(/<@!?(\d+)>/g, (_, id: string) => names.user(id) ?? "")
    .replace(/<@&(\d+)>/g, (_, id: string) => names.role(id) ?? "")
    .replace(/<#(\d+)>/g, (_, id: string) => names.channel(id) ?? "")
    .replace(/<a?:(\w+):\d+>/g, (_, name: string) => name.replace(/_/g, " "))
    .replace(/https?:\/\/\S+/gi, "link")
    .replace(/[*_~`|#>\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(spoken) ? spoken : "";
}

/** Cuts at a word boundary so the last word isn't chopped in half. */
export function truncateSpeech(text: string, max = SPEECH_MAX_CHARS): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const head = text.slice(0, max);
  const space = head.lastIndexOf(" ");
  return { text: (space > max / 2 ? head.slice(0, space) : head).trimEnd(), cut: true };
}
