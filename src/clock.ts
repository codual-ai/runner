/** A steady clock in milliseconds; tests pass a fake one. */
export type Clock = () => number;

/** Looked up on each call rather than kept, so tests can replace `performance.now`. */
const steadyClock: Clock = () => performance.now();

/**
 * The longest gap between two checks of a wait that still counts in full. A longer gap means the computer was asleep,
 * since a wait checks its time far more often than this while awake.
 */
const LONGEST_AWAKE_GAP_MS = 1_000;
/** How often an awake timeout checks its time: well under the longest gap, so no awake time goes uncounted. */
const CHECK_EVERY_MS = 250;

/** A time limit for a wait, which passes once the wait has used up its limit while the computer was awake. */
export interface Deadline {
  hasPassed(): boolean;
}

/**
 * A deadline `limitMs` from now. Node's clocks and timers keep counting while the computer sleeps on some systems, so
 * a wait pending on sleep would give up the moment it wakes. Instead each gap between two checks counts at most
 * `LONGEST_AWAKE_GAP_MS`, so the deadline must be checked at least that often while awake.
 */
export function deadline(limitMs: number, clock: Clock = steadyClock): Deadline {
  let lastCheck = clock();
  let awakeMs = 0;
  return {
    hasPassed() {
      const now = clock();
      awakeMs += Math.min(now - lastCheck, LONGEST_AWAKE_GAP_MS);
      lastCheck = now;
      return awakeMs >= limitMs;
    },
  };
}

/**
 * Like `setTimeout`, but calls `onTimeout` once `limitMs` has passed while the computer was awake. Returns a function
 * that cancels it.
 */
export function setAwakeTimeout(
  onTimeout: () => void,
  limitMs: number,
  clock: Clock = steadyClock,
): () => void {
  const limit = deadline(limitMs, clock);
  const timer = setInterval(
    () => {
      if (!limit.hasPassed()) return;
      clearInterval(timer);
      onTimeout();
    },
    Math.min(limitMs, CHECK_EVERY_MS),
  );
  return () => clearInterval(timer);
}
