let lastUsed = 0;

/** Circé: a visiting browser used a locked Note, which the host's keyboard and mouse can't show. */
export function noteLockUsed(now = Date.now()): void {
  lastUsed = now;
}

/** How long locked Notes have gone unused: the host's own idle time, or less if a browser used one since. */
export function noteLockIdleSeconds(
  systemIdleSeconds: number,
  now = Date.now(),
): number {
  return Math.min(systemIdleSeconds, Math.max(0, now - lastUsed) / 1000);
}
