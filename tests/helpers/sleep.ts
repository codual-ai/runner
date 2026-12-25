import { vi } from "vitest";

export const HOUR_MS = 60 * 60_000;

/** Moves every clock an hour ahead, as a computer that slept for an hour finds on waking. Undo with `vi.restoreAllMocks`. */
export function sleepForAnHour(): void {
  const wallClock = Date.now.bind(Date);
  const steadyClock = performance.now.bind(performance);
  vi.spyOn(Date, "now").mockImplementation(() => wallClock() + HOUR_MS);
  vi.spyOn(performance, "now").mockImplementation(() => steadyClock() + HOUR_MS);
}
