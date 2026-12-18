import { describe, expect, it } from "vitest";
import { gesturesOn } from "../src/gestures.js";
import { fakeInput } from "./helpers/fake-input.js";

/** Gestures on a fake input that waits no time; `sent` lists what they sent, without "touch " before touches. */
function fakeGestures() {
  const sent: string[] = [];
  const input = fakeInput(sent);
  const gestures = gesturesOn(
    async () => input,
    async () => undefined,
  );
  return { gestures, sent: () => sent.map((line) => line.replace(/^touch /, "")) };
}

/** A touch line's numbers, rounded to 3 places, so trigonometry compares exactly. */
const rounded = (line: string) =>
  line
    .split(" ")
    .slice(1)
    .map((value) => Number(Number(value).toFixed(3)));

describe("gestures", () => {
  it("double taps with two quick touches in one place, as a fraction of the screen", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.doubleTap({ x: 100, y: 200 });
    expect(sent()).toEqual(["down 0.25 0.25", "up 0.25 0.25", "down 0.25 0.25", "up 0.25 0.25"]);
  });

  it("holds a long press in one place until it lifts", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.longPress({ x: 200, y: 400 }, 32);
    expect(sent()).toEqual(["down 0.5 0.5", "move 0.5 0.5", "up 0.5 0.5"]);
  });

  it("drags a finger step by step from one place to another", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.drag({ x: 0, y: 400 }, { x: 400, y: 400 }, 64);
    expect(sent()).toEqual(["down 0 0.5", "move 0.25 0.5", "move 0.5 0.5", "move 0.75 0.5", "up 1 0.5"]);
  });

  it("pinches two fingers apart either side of the center", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.pinch({ x: 200, y: 400 }, 0, 200, 16);
    expect(sent()).toEqual(["down 0.5 0.5 0.5 0.5", "up 0.25 0.5 0.75 0.5"]);
  });

  it("turns two fingers around the center", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.rotate({ x: 200, y: 400 }, 200, 90, 16);
    const [down = "", up = ""] = sent();
    expect(rounded(down)).toEqual([0.25, 0.5, 0.75, 0.5]);
    expect(rounded(up)).toEqual([0.5, 0.375, 0.5, 0.625]);
  });

  it("keeps a place off the screen on its edge", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.doubleTap({ x: -50, y: 900 });
    expect(sent()[0]).toBe("down 0 1");
  });

  it("presses and releases a key by name, presses Home and enters text", async () => {
    const { gestures, sent } = fakeGestures();
    await gestures.pressKey("return");
    await gestures.pressHome();
    await gestures.enterText("Hello");
    expect(sent()).toEqual(["key 40 down", "key 40 up", "home", "text Hello"]);
  });

  it("refuses a duration that isn't a number of milliseconds up to a minute, before touching", async () => {
    const { gestures, sent } = fakeGestures();
    await expect(gestures.longPress({ x: 0, y: 0 }, Number.POSITIVE_INFINITY)).rejects.toThrow(RangeError);
    await expect(gestures.drag({ x: 0, y: 0 }, { x: 1, y: 1 }, -1)).rejects.toThrow(RangeError);
    expect(sent()).toEqual([]);
  });

  it("makes one gesture at a time, so a tap never lands inside a drag", async () => {
    const { gestures, sent } = fakeGestures();
    await Promise.all([
      gestures.drag({ x: 0, y: 400 }, { x: 400, y: 400 }, 32),
      gestures.doubleTap({ x: 0, y: 0 }),
    ]);
    expect(sent()).toEqual([
      "down 0 0.5",
      "move 0.5 0.5",
      "up 1 0.5",
      "down 0 0",
      "up 0 0",
      "down 0 0",
      "up 0 0",
    ]);
  });
});
