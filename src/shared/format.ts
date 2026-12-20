import type { PermissionResolvable, PermissionsBitField } from "discord.js";

/** Formats seconds as `m:ss` or `h:mm:ss`. */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Text progress bar such as `▬▬▬🔘▬▬▬▬▬▬▬▬`. With an unknown duration (live
 * streams) the knob sits at the start.
 */
export function progressBar(positionSec: number, durationSec: number, width = 12): string {
  const ratio = durationSec > 0 ? Math.min(Math.max(positionSec / durationSec, 0), 1) : 0;
  const knob = Math.min(Math.floor(ratio * width), width - 1);
  return "▬".repeat(knob) + "🔘" + "▬".repeat(width - knob - 1);
}

/**
 * Parses a seek position given as `hh:mm:ss`, `mm:ss`, or a raw second count.
 * Returns -1 for unparseable input.
 */
export function parseSeekPosition(input: string): number {
  const trimmed = input.trim();

  if (/^\d+$/.test(trimmed)) return Number(trimmed);

  // h:mm:ss or m:ss — minutes/seconds after the first part must be 0–59.
  const match = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(trimmed);
  if (!match) return -1;

  const parts = match.slice(1).filter((part) => part !== undefined).map(Number);
  if (parts.slice(1).some((part) => part > 59)) return -1;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** Renders a bulleted list capped at `maxItems`, truncated to Discord's field limit. */
export function formatBulletedList(items: string[], maxItems = 20): string {
  const shown = items.slice(0, maxItems).map((name) => `• ${name}`);
  if (items.length > maxItems) {
    shown.push(`• ...and ${items.length - maxItems} more`);
  }
  return shown.join("\n").slice(0, 1024);
}

/** Renders a single ✅/❌ permission line for the `/perms` report. */
export function permissionLine(
  permissions: Readonly<PermissionsBitField> | null | undefined,
  permission: PermissionResolvable,
  label: string,
): string {
  return `${permissions?.has(permission) ? "✅" : "❌"} \`${label}\``;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Like {@link sleep}, but over as soon as `signal` aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
