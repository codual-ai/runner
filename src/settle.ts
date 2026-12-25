import { setTimeout as delay } from "node:timers/promises";
import { startTimeLimit } from "./clock.js";

const SETTLE_INTERVAL_MS = 250;
const SETTLE_LIMIT_MS = 5_000;

export interface SettleTiming {
  intervalMs: number;
  limitMs: number;
}

/**
 * The screen once two captures in a row are the same, so a screenshot right after launch isn't the launch screen.
 * A screen still changing at the limit (a spinner) gets its last capture.
 */
export async function settledCapture(
  capture: () => Promise<Uint8Array>,
  signal?: AbortSignal,
  { intervalMs, limitMs }: SettleTiming = { intervalMs: SETTLE_INTERVAL_MS, limitMs: SETTLE_LIMIT_MS },
): Promise<Uint8Array> {
  const limit = startTimeLimit(limitMs);
  try {
    let previous = await capture();
    for (;;) {
      await delay(intervalMs, undefined, signal === undefined ? {} : { signal });
      const current = await capture();
      if (Buffer.from(current).equals(previous) || limit.hasRunOut()) return current;
      previous = current;
    }
  } finally {
    limit.stop();
  }
}
