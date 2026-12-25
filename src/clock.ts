/** How often awake time is counted. */
const TICK_MS = 250;
/**
 * The longest gap between two ticks that counts. A longer gap means the computer slept, or this process was held
 * up, and counts as nothing.
 */
const LONGEST_AWAKE_GAP_MS = 1_000;

/** Looked up on each call rather than kept, so tests can replace `performance.now`. */
const steadyClock = () => performance.now();

/**
 * Adds up the time that passes while the computer is awake, given a tick at least every `LONGEST_AWAKE_GAP_MS`.
 * Node's clocks and timers keep counting while the computer sleeps on some systems, so the gap a sleep leaves
 * between two ticks is left out instead.
 */
function awakeStopwatch(clock: () => number) {
  let awakeMs = 0;
  let lastTick = clock();
  const counted = (gapMs: number) => (gapMs > LONGEST_AWAKE_GAP_MS ? 0 : gapMs);
  return {
    tick() {
      const now = clock();
      awakeMs += counted(now - lastTick);
      lastTick = now;
    },
    elapsedMs: () => awakeMs + counted(clock() - lastTick),
  };
}

/**
 * Like `setTimeout`, but calls `onTimeout` once `limitMs` has passed while the computer was awake, so a timeout
 * pending when it slept doesn't fire the moment it wakes. Returns a function that cancels it.
 */
export function setAwakeTimeout(onTimeout: () => void, limitMs: number, clock = steadyClock): () => void {
  const stopwatch = awakeStopwatch(clock);
  const timer = setInterval(
    () => {
      stopwatch.tick();
      if (stopwatch.elapsedMs() < limitMs) return;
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
  const stopwatch = awakeStopwatch(clock);
  const timer = setInterval(stopwatch.tick, TICK_MS);
  return {
    hasRunOut: () => stopwatch.elapsedMs() >= limitMs,
    stop: () => clearInterval(timer),
  };
}
