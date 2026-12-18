import { setTimeout as delay } from "node:timers/promises";
import type { DeviceInput, ScreenFraction } from "./device-input.js";
import type { Point } from "./screen.js";

/** Keys a gesture can press, by name. */
export type KeyName = "return" | "escape" | "delete" | "tab" | "space" | "right" | "left" | "down" | "up";

/** Their usages on the USB HID keyboard page. */
const KEY_USAGES: Readonly<Record<KeyName, number>> = {
  return: 40,
  escape: 41,
  delete: 42,
  tab: 43,
  space: 44,
  right: 79,
  left: 80,
  down: 81,
  up: 82,
};

/**
 * Gestures a person makes on the screen, in points from the top left, and the keys and buttons they press. Unlike
 * `tap`, `swipe` and `typeText`, they're sent live, the way a person's hand would be, without waiting for the app.
 */
export interface Gestures {
  /** Two quick taps, such as to zoom in. */
  doubleTap(at: Point): Promise<void>;
  /** A finger held down, such as to open a menu; 800 ms unless said. */
  longPress(at: Point, durationMs?: number): Promise<void>;
  /** A finger moved from `from` to `to` at the speed given, as it touches; 300 ms unless said. */
  drag(from: Point, to: Point, durationMs?: number): Promise<void>;
  /** Two fingers either side of `center`, moved from `fromDistance` apart to `toDistance`; 400 ms unless said. */
  pinch(center: Point, fromDistance: number, toDistance: number, durationMs?: number): Promise<void>;
  /** Two fingers `distance` apart around `center`, starting level, turned by `degrees` clockwise; 400 ms unless said. */
  rotate(center: Point, distance: number, degrees: number, durationMs?: number): Promise<void>;
  /** Presses and releases a key, such as Return. */
  pressKey(key: KeyName): Promise<void>;
  /** Presses the Home button, which sends the app to the background. */
  pressHome(): Promise<void>;
  /**
   * Enters text into what has focus as a person would: typed when a US keyboard can type it, else pasted. Unlike
   * `typeText`, it doesn't check that something has focus.
   */
  enterText(text: string): Promise<void>;
}

/** Where one or two fingers are, `progress` of the way through a gesture, from 0 to 1. */
type Fingers = (progress: number) => { one: Point; two?: Point };

const FRAME_MS = 16;
const DOUBLE_TAP_GAP_MS = 100;

/** Gestures sent through `input`, which is asked for as each gesture starts. */
export function gesturesOn(
  input: () => Promise<DeviceInput>,
  wait: (ms: number) => Promise<void> = (ms) => delay(ms),
): Gestures {
  /** Moves the fingers along `fingers` over `durationMs`, a step each frame, from touching down to lifting. */
  const stroke = async (fingers: Fingers, durationMs: number) => {
    checkDuration(durationMs);
    const device = await input();
    const fractionsAt = (progress: number) => {
      const { one, two } = fingers(progress);
      return [fraction(one, device), two && fraction(two, device)] as const;
    };
    const steps = Math.max(1, Math.round(durationMs / FRAME_MS));
    await device.touch("down", ...fractionsAt(0));
    for (let step = 1; step < steps; step += 1) {
      await wait(durationMs / steps);
      await device.touch("move", ...fractionsAt(step / steps));
    }
    await wait(durationMs / steps);
    await device.touch("up", ...fractionsAt(1));
  };
  const tap = async (at: Point) => {
    const device = await input();
    await device.touch("down", fraction(at, device));
    await device.touch("up", fraction(at, device));
  };
  // One gesture at a time, so two never mix their fingers, such as a tap lifting the finger of a drag.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (gesture: () => Promise<void>): Promise<void> => {
    const turn = queue.then(gesture);
    queue = turn.catch(() => undefined);
    return turn;
  };
  return {
    doubleTap: (at) =>
      inTurn(async () => {
        await tap(at);
        await wait(DOUBLE_TAP_GAP_MS);
        await tap(at);
      }),
    longPress: (at, durationMs = 800) => inTurn(() => stroke(() => ({ one: at }), durationMs)),
    drag: (from, to, durationMs = 300) =>
      inTurn(() => stroke((progress) => ({ one: between(from, to, progress) }), durationMs)),
    pinch: (center, fromDistance, toDistance, durationMs = 400) =>
      inTurn(() =>
        stroke((progress) => {
          const half = (fromDistance + (toDistance - fromDistance) * progress) / 2;
          return { one: { x: center.x - half, y: center.y }, two: { x: center.x + half, y: center.y } };
        }, durationMs),
      ),
    rotate: (center, distance, degrees, durationMs = 400) =>
      inTurn(() =>
        stroke((progress) => {
          const angle = (degrees * progress * Math.PI) / 180;
          const half = distance / 2;
          const offset = { x: Math.cos(angle) * half, y: Math.sin(angle) * half };
          return {
            one: { x: center.x - offset.x, y: center.y - offset.y },
            two: { x: center.x + offset.x, y: center.y + offset.y },
          };
        }, durationMs),
      ),
    pressKey: (key) =>
      inTurn(async () => {
        const device = await input();
        await device.sendKey(KEY_USAGES[key], "down");
        await device.sendKey(KEY_USAGES[key], "up");
      }),
    pressHome: () => inTurn(async () => (await input()).pressHome()),
    enterText: (text) => inTurn(async () => (await input()).enterText(text)),
  };
}

/** `point` as a fraction of the device's screen, kept on the screen. */
function fraction(point: Point, device: DeviceInput): ScreenFraction {
  const { width, height } = device.screenSize;
  return { x: clampToScreen(point.x / width), y: clampToScreen(point.y / height) };
}

const clampToScreen = (value: number) => Math.min(1, Math.max(0, value));

/** The longest a gesture may last, so a mistaken duration can't hold a finger down for good. */
const LONGEST_GESTURE_MS = 60_000;

function checkDuration(durationMs: number) {
  if (!(durationMs >= 0 && durationMs <= LONGEST_GESTURE_MS))
    throw new RangeError(`A gesture lasts 0 to ${LONGEST_GESTURE_MS} ms, not ${durationMs}.`);
}

const between = (from: Point, to: Point, progress: number): Point => ({
  x: from.x + (to.x - from.x) * progress,
  y: from.y + (to.y - from.y) * progress,
});
