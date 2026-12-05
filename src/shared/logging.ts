/**
 * Prefixes every console line with an ISO timestamp. Imported first in
 * index.ts (for its side effect) so it applies before any other module logs.
 */
for (const level of ["log", "info", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => original(`[${new Date().toISOString()}]`, ...args);
}
