/** How often an awake timeout counts the time that has passed. */
const TICK_MS = 250;
/**
 * The longest gap between two ticks that's counted in full. A longer gap means the computer slept, or this process
 * was held up, and counts as one tick.
 */
const LONGEST_AWAKE_GAP_MS = 1_000;

/** Looked up on each call rather than kept, so tests can replace `performance.now`. */
const steadyClock = () => performance.now();

/**
 * Like `setTimeout`, but calls `onTimeout` once `limitMs` has passed while the computer was awake, and returns a
 * function that cancels it. Node's clocks and timers keep counting while the computer sleeps on some systems, so a
 * plain timeout pending when it slept would fire the moment it wakes. This one adds up the time between regular
 * ticks instead, and counts a gap far longer than a tick as one tick.
 */
export function setAwakeTimeout(onTimeout: () => void, limitMs: number, clock = steadyClock): () => void {
  let awakeMs = 0;
  let lastTick = clock();
  const timer = setInterval(
    () => {
      const now = clock();
      const gap = now - lastTick;
      lastTick = now;
      awakeMs += gap > LONGEST_AWAKE_GAP_MS ? TICK_MS : gap;
      if (awakeMs < limitMs) return;
      clearInterval(timer);
      onTimeout();
    },
    Math.min(limitMs, TICK_MS),
  );
  return () => clearInterval(timer);
}

/** A wait's time limit, which runs out once its time has passed while the computer was awake. */
export interface TimeLimit {
  hasRunOut(): boolean;
  /** Ends the limit's timer; call it however the wait ends. */
  stop(): void;
}

/** A time limit of `limitMs` from now, counting only time awake, for a wait that checks it in a loop. */
export function startTimeLimit(limitMs: number, clock = steadyClock): TimeLimit {
  let hasRunOut = false;
  const stop = setAwakeTimeout(
    () => {
      hasRunOut = true;
    },
    limitMs,
    clock,
  );
  return { hasRunOut: () => hasRunOut, stop };
}
