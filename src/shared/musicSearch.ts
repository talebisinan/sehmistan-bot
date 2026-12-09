import { isAudioFilter, type AudioFilter } from "./audioFilters";

const PREFIX = "music-search";

/** ID of a `/pl` results dropdown: `music-search` or `music-search:<filter>`. */
export function musicSearchId(filter?: AudioFilter): string {
  return filter ? `${PREFIX}:${filter}` : PREFIX;
}

/** Null when `customId` isn't a `/pl` dropdown. */
export function parseMusicSearchId(customId: string): { filter?: AudioFilter } | null {
  const [prefix, filter] = customId.split(":");
  if (prefix !== PREFIX) return null;
  return filter && isAudioFilter(filter) ? { filter } : {};
}
