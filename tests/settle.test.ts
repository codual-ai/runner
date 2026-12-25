import { afterEach, describe, expect, it, vi } from "vitest";
import { settledCapture } from "../src/settle.js";
import { sleepForAnHour } from "./helpers/sleep.js";

const frame = (value: number) => new Uint8Array([value]);
/** Captures that show each value in turn, then keep showing the last. */
function capturesOf(values: number[]) {
  const remaining = [...values];
  return async () => {
    const next = remaining.length > 1 ? remaining.shift() : remaining[0];
    return frame(next!);
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settledCapture", () => {
  it("waits for two captures in a row to match", async () => {
    const capture = capturesOf([1, 2, 3, 3, 4]);
    expect(await settledCapture(capture, undefined, { intervalMs: 0, limitMs: 1_000 })).toEqual(frame(3));
  });

  it("gives up with the last capture when the screen keeps changing", async () => {
    let count = 0;
    const capture = async () => {
      count += 1;
      return frame(count);
    };
    const settled = await settledCapture(capture, undefined, { intervalMs: 5, limitMs: 30 });
    expect(settled).toEqual(frame(count));
  });

  it("keeps waiting for the screen to settle after the computer sleeps", async () => {
    const values = capturesOf([1, 2, 3, 3]);
    let count = 0;
    const capture = async () => {
      count += 1;
      if (count === 2) sleepForAnHour();
      return values();
    };
    // Slower than the limit's timer, so it sees the clocks jump.
    expect(await settledCapture(capture, undefined, { intervalMs: 300, limitMs: 5_000 })).toEqual(frame(3));
  });

  it("gives up near its limit even when each capture is slow", async () => {
    let count = 0;
    const slowCapture = async () => {
      count += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      return frame(count);
    };
    const startedAt = performance.now();
    await settledCapture(slowCapture, undefined, { intervalMs: 0, limitMs: 2_000 });
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });
});
