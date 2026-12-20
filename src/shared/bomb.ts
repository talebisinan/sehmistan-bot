/** Pure `/bomba` rules. No Discord or I/O. */

export const BOMB_PREFIX = "bomba:";
export const BOMB_MIN_PLAYERS = 2;
/** One button each, four rows of five. */
export const BOMB_MAX_PLAYERS = 20;

const MIN_FUSE_SEC = 15;
const MAX_FUSE_SEC = 38;

/** Nobody is told how long it is, only how fast it ticks. */
export function pickFuseSec(random: () => number = Math.random): number {
  return MIN_FUSE_SEC + random() * (MAX_FUSE_SEC - MIN_FUSE_SEC);
}

/**
 * Who the holder may pass to: anyone still here, but not straight back to
 * whoever it came from, unless there's nobody else.
 */
export function passTargets(present: readonly string[], holder: string, previous: string | null): string[] {
  const others = present.filter((id) => id !== holder);
  const fresh = others.filter((id) => id !== previous);
  return fresh.length > 0 ? fresh : others;
}

/** `bomba:<game>:<user to pass to>` — the game ID makes old buttons harmless. */
export function bombButtonId(gameId: string, targetId: string): string {
  return `${BOMB_PREFIX}${gameId}:${targetId}`;
}

export function parseBombButtonId(customId: string): { gameId: string; targetId: string } | null {
  const match = /^bomba:(\d+):(\d+)$/.exec(customId);
  return match ? { gameId: match[1]!, targetId: match[2]! } : null;
}
