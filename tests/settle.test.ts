import { describe, expect, it } from "vitest";
import { settledCapture } from "../src/settle.js";

const frame = (value: number) => new Uint8Array([value]);
/** Captures that show each value in turn, then keep showing the last. */
function capturesOf(values: number[]) {
  const remaining = [...values];
  return async () => {
    const next = remaining.length > 1 ? remaining.shift() : remaining[0];
    return frame(next!);
  };
}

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
});
